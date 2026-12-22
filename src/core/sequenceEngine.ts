/**
 * Runs a sequence (src/core/sequence.ts) step by step. The engine knows no UI and no NATS client:
 * everything it does goes through `SeqExec`, so the app wires it to the bench and the tests to fakes.
 */
import {
  FEATURES, limitText, meets, normHex, type Limit, type Sequence, type SeqStep,
} from "./sequence";
import {
  TOPIC, channelPayload, connectPayload, firstFrames, frameGrabPayload, i2cResponseText, replyNumber,
  replyPaths, sendI2cPayload, showImagePayload, type CommandReply, type FrameRow, type GrabType,
} from "./vision";

export type StepStatus = "pending" | "running" | "passed" | "failed" | "skipped" | "error" | "aborted";
export type Verdict = "passed" | "failed" | "aborted" | "error";

export interface Measurement {
  name: string;
  value: number | string | null;
  unit: string;
  /** the limit as text, e.g. "11.5 … 12.5 V"; empty when nothing is checked */
  limit: string;
  ok: boolean | null;
}

export interface StepResult {
  id: string;
  title: string;
  feature: string;
  requirementId?: string;
  cleanup: boolean;
  status: StepStatus;
  message: string;
  measurements: Measurement[];
  attempts: number;
  startedAt: number | null;
  endedAt: number | null;
  /** files the backend saved (SnapImage) */
  files: string[];
}

export interface RunResult {
  sequenceId: string;
  title: string;
  version: string;
  tester: string;
  startedAt: number;
  endedAt: number | null;
  verdict: Verdict | null;
  steps: StepResult[];
  /** who ran it and remarks, typed by the operator (optional) */
  operator?: string;
}

export type PromptAnswer = "pass" | "fail" | "timeout" | "aborted";

export interface SeqExec {
  /** one NATS request; null when the backend did not answer */
  request(title: string, subject: string, payload: unknown): Promise<CommandReply | null>;
  /** the latest frame information of a channel (undefined: none yet) */
  frameInfo(cameraModel: string, channel: string): { at: number; frames: FrameRow[] } | undefined;
  /** the virtual channels of a channel, by name, as in the tester */
  vcs(cameraModel: string, channel: string): string[];
  /** asks the operator; resolves when answered, timed out or aborted */
  prompt(req: { stepId: string; message: string; timeoutMs: number | null; cameraModel?: string; channel?: string }, signal: AbortSignal): Promise<PromptAnswer>;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  now(): number;
  /** where SnapImage saves when the step gives no path */
  snapFolder?: string;
}

class Aborted extends Error { constructor() { super("Aborted"); } }
class Failed extends Error {}

/** Sleeps in small slices so Pause and Abort act quickly. */
export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new Aborted()); return; }
    const t = setTimeout(() => { signal.removeEventListener("abort", on); resolve(); }, ms);
    const on = () => { clearTimeout(t); reject(new Aborted()); };
    signal.addEventListener("abort", on, { once: true });
  });
}

export interface RunnerHooks {
  onChange(result: RunResult): void;
}

/**
 * One run of a sequence. `start()` resolves when the run (including cleanup) has ended.
 * `pause()` holds before the next step; `abort()` stops the current step and runs cleanup.
 */
export class SequenceRunner {
  readonly result: RunResult;
  private abortCtl = new AbortController();
  private paused = false;
  private resumeWait: (() => void) | null = null;
  private aborted = false;

  constructor(private seq: Sequence, private exec: SeqExec, private hooks: RunnerHooks, tester: string) {
    const mk = (s: SeqStep, cleanup: boolean): StepResult => ({
      id: s.id, title: s.title, feature: s.feature, requirementId: s.requirementId, cleanup,
      status: "pending", message: s.disabled ? "Disabled in the sequence" : "", measurements: [], attempts: 0,
      startedAt: null, endedAt: null, files: [],
    });
    this.result = {
      sequenceId: seq.sequenceId, title: seq.title, version: seq.version, tester,
      startedAt: exec.now(), endedAt: null, verdict: null,
      steps: [...seq.steps.map((s) => mk(s, false)), ...seq.cleanup.map((s) => mk(s, true))],
    };
  }

  get isPaused() { return this.paused; }

  pause() { this.paused = true; this.emit(); }
  resume() { this.paused = false; this.resumeWait?.(); this.resumeWait = null; this.emit(); }
  abort() {
    if (this.aborted) return;
    this.aborted = true;
    this.abortCtl.abort();
    this.resume();
  }

  private emit() { this.hooks.onChange({ ...this.result, steps: this.result.steps.map((s) => ({ ...s, measurements: [...s.measurements], files: [...s.files] })) }); }

  async start(): Promise<RunResult> {
    this.result.startedAt = this.exec.now();
    this.emit();
    let stop = false;
    for (let i = 0; i < this.seq.steps.length; i++) {
      const step = this.seq.steps[i];
      const r = this.result.steps[i];
      if (stop || this.aborted) { r.status = this.aborted ? "aborted" : "skipped"; if (!r.message) r.message = this.aborted ? "Not run: aborted" : "Not run: an earlier step failed"; continue; }
      if (this.paused) await new Promise<void>((res) => { this.resumeWait = res; });
      if (this.aborted) { r.status = "aborted"; r.message = "Not run: aborted"; continue; }
      await this.runStep(step, r, this.abortCtl.signal);
      if ((r.status === "failed" || r.status === "error") && (step.onFail ?? this.seq.onStepFail) === "stop") stop = true;
    }
    // cleanup: always, with its own signal (Abort has already been pressed)
    const cleanupSignal = new AbortController().signal;
    for (let i = 0; i < this.seq.cleanup.length; i++)
      await this.runStep(this.seq.cleanup[i], this.result.steps[this.seq.steps.length + i], cleanupSignal);
    this.result.endedAt = this.exec.now();
    this.result.verdict = verdictOf(this.result.steps, this.aborted);
    this.emit();
    return this.result;
  }

  private async runStep(step: SeqStep, r: StepResult, signal: AbortSignal) {
    if (step.disabled) { r.status = "skipped"; this.emit(); return; }
    r.status = "running";
    r.startedAt = this.exec.now();
    this.emit();
    const tries = step.retries + 1;
    for (let attempt = 1; attempt <= tries; attempt++) {
      r.attempts = attempt;
      r.measurements = [];
      r.files = [];
      r.message = attempt > 1 ? `Attempt ${attempt} of ${tries}…` : "";
      this.emit();
      try {
        const outcome = await withTimeout(this.feature(step, r, signal), step.timeoutMs, signal);
        r.status = outcome.status;
        r.message = outcome.message;
        if (r.measurements.some((m) => m.ok === false)) {
          r.status = "failed";
          r.message = r.measurements.filter((m) => m.ok === false).map((m) => `${m.name} ${fmt(m.value)}${unitOf(m)} not ${m.limit}`).join("; ");
        }
      } catch (e) {
        if (e instanceof Aborted || signal.aborted) { r.status = "aborted"; r.message = "Aborted"; break; }
        r.status = e instanceof Failed ? "failed" : "error";
        r.message = (e as Error).message;
      }
      if (r.status !== "failed" && r.status !== "error") break;
      if (attempt < tries) { try { await this.exec.sleep(500, signal); } catch { r.status = "aborted"; r.message = "Aborted"; break; } }
    }
    r.endedAt = this.exec.now();
    this.emit();
  }

  private check(r: StepResult, step: SeqStep, name: string, value: number | string | null, always = true) {
    const lim: Limit | undefined = step.expected[name];
    const unit = FEATURES[step.feature].checks[name] ?? "";
    if (!lim && !always) return;
    r.measurements.push({ name, value, unit, limit: lim ? limitText(lim, unit) : "", ok: lim ? meets(value, lim) : null });
  }

  private async send(title: string, subject: string, payload: unknown): Promise<CommandReply> {
    const reply = await this.exec.request(title, subject, payload);
    if (!reply) throw new Error("No reply from the backend");
    if (!reply.ok) throw new Failed(`Refused: ${reply.message}`);
    return reply;
  }

  private async feature(step: SeqStep, r: StepResult, signal: AbortSignal): Promise<{ status: StepStatus; message: string }> {
    const p = step.params;
    const cm = String(p.cameraModel ?? "");
    const ch = String(p.channel ?? "");
    const where = cm ? `${cm} › ${ch}` : "";
    const title = `Sequence · ${step.title}${where ? ` – ${where}` : ""}`;
    switch (step.feature) {
      case "Wait":
        await this.exec.sleep(Number(p.ms) || 0, signal);
        return { status: "passed", message: `Waited ${Number(p.ms) || 0} ms` };

      case "HardwareControl": {
        const action = String(p.action);
        if (action === "powerOn" || action === "powerOff") {
          const reply = await this.send(title, action === "powerOn" ? TOPIC.powerEnable : TOPIC.powerDisable, channelPayload(cm, ch));
          return { status: "passed", message: reply.message };
        }
        if (action === "connect") {
          const reply = await this.send(title, TOPIC.connect, connectPayload(cm, [ch]));
          const ms = firstFrames(reply, [ch])[ch] ?? null;
          this.check(r, step, "firstFrameMs", ms);
          return { status: "passed", message: ms === null ? reply.message : `Connected · first frame ${ms} ms` };
        }
        if (action === "firstFrame") {
          const reply = await this.send(title, TOPIC.getFirstFrame, channelPayload(cm, ch));
          this.check(r, step, "firstFrameMs", replyNumber(reply, "first frame", "firstFrame", "first_frame"));
          return { status: "passed", message: reply.message };
        }
        // measurePower
        const v = await this.send(`${title} (voltage)`, TOPIC.getVoltage, channelPayload(cm, ch));
        const c = await this.send(`${title} (current)`, TOPIC.getCurrent, channelPayload(cm, ch));
        this.check(r, step, "voltage", replyNumber(v, "voltage", "Voltage"));
        this.check(r, step, "current", replyNumber(c, "current", "Current"));
        return { status: "passed", message: "Measured" };
      }

      case "FrameAnalysis": {
        const duration = Number(p.durationMs ?? 5000);
        const vc = p.vc === undefined ? null : Number(p.vc);
        const startAt = this.exec.now();
        const samples: FrameRow[] = [];
        let lastAt = -1;
        while (this.exec.now() - startAt < duration) {
          await this.exec.sleep(Math.min(250, Math.max(10, duration)), signal);
          const info = this.exec.frameInfo(cm, ch);
          if (!info || info.at === lastAt || info.at < startAt) continue;
          lastAt = info.at;
          const row = vc === null ? info.frames[0] : info.frames.find((f) => Number(f.vc) === vc);
          if (row) samples.push(row);
        }
        if (!samples.length) throw new Failed(`No frame information from ${where} in ${duration / 1000} s – is the channel connected and streaming?`);
        const fpss = samples.map((s) => s.fps).filter((x): x is number => x !== null);
        const avg = fpss.length ? round(fpss.reduce((a, b) => a + b, 0) / fpss.length, 2) : null;
        const last = samples[samples.length - 1];
        const d0 = samples.find((s) => s.frameDrops !== null)?.frameDrops ?? null;
        const drops = d0 === null || last.frameDrops === null ? null : Math.max(0, last.frameDrops - d0);
        this.check(r, step, "fps", avg);
        if (step.expected.fpsMin) this.check(r, step, "fpsMin", fpss.length ? Math.min(...fpss) : null);
        this.check(r, step, "width", last.imageWidth);
        this.check(r, step, "height", last.imageHeight);
        this.check(r, step, "bitRate", last.bitRate);
        this.check(r, step, "drops", drops);
        return { status: "passed", message: `${samples.length} samples in ${duration / 1000} s` };
      }

      case "I2CTransaction": {
        const op = p.operation === "Write" ? "Write" : "Read";
        const reply = await this.send(title, TOPIC.sendI2c, sendI2cPayload(cm, ch, {
          operation: op, slave: String(p.slave), mode: p.mode === "8 Bit" ? "8 Bit" : "16 Bit", data: String(p.data),
          count: op === "Read" ? Number(p.count ?? 1) : 0,
        }));
        if (op === "Write") return { status: "passed", message: "Written" };
        const bytes = i2cBytes(reply);
        const text = bytes ? bytes.map((b) => b.toString(16).toUpperCase().padStart(2, "0")).join(" ") : (i2cResponseText(reply) ?? null);
        this.check(r, step, "response", text);
        return { status: "passed", message: bytes ? `Read ${text}` : reply.message };
      }

      case "SnapImage": {
        const fmtName = String(p.format ?? "BMP+RAW");
        const types: GrabType[] = fmtName === "BMP" ? ["Image"] : fmtName === "RAW" ? ["Raw_BigEndian"] : ["Image", "Raw_BigEndian"];
        const folder = String(p.path ?? this.exec.snapFolder ?? "");
        for (const t of types) {
          const reply = await this.send(`${title} (${t === "Image" ? "BMP" : "RAW"})`, TOPIC.frameGrab, frameGrabPayload(cm, ch, t, folder));
          r.files.push(...replyPaths(reply));
        }
        return { status: "passed", message: r.files.length ? `Saved ${r.files.length} file(s)` : `Saved (${fmtName})` };
      }

      case "ImageVisualization": {
        const vcs = this.exec.vcs(cm, ch);
        const vc = typeof p.vc === "string" && p.vc ? p.vc : vcs[0];
        if (!vc) throw new Error(`${where} has no virtual channel`);
        await this.send(title, TOPIC.showImage, showImagePayload(cm, ch, vc));
        if (!step.uiView?.prompt) return { status: "passed", message: `Showing ${vc}` };
        return this.ask(step, step.uiView.prompt, signal, cm, ch);
      }

      case "OperatorPrompt":
        return this.ask(step, String(p.message), signal, cm || undefined, ch || undefined);
    }
  }

  private async ask(step: SeqStep, message: string, signal: AbortSignal, cameraModel?: string, channel?: string) {
    const timeoutMs = step.uiView?.timeoutMs ?? null;
    const a = await this.exec.prompt({ stepId: step.id, message, timeoutMs, cameraModel, channel }, signal);
    if (a === "aborted") throw new Aborted();
    if (a === "timeout") return { status: "skipped" as const, message: `No answer within ${Math.round((timeoutMs ?? 0) / 1000)} s` };
    return a === "pass" ? { status: "passed" as const, message: "Operator: Pass" } : { status: "failed" as const, message: "Operator: Fail" };
  }
}

function withTimeout<T>(p: Promise<T>, ms: number | undefined, signal: AbortSignal): Promise<T> {
  if (!ms) return p;
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Timed out after ${ms / 1000} s`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
    signal.addEventListener("abort", () => clearTimeout(t), { once: true });
  });
}

/** Overall verdict: aborted wins, then error, then failed; skipped steps do not fail a run. */
export function verdictOf(steps: StepResult[], aborted: boolean): Verdict {
  if (aborted) return "aborted";
  const main = steps.filter((s) => !s.cleanup);
  if (main.some((s) => s.status === "error")) return "error";
  if (main.some((s) => s.status === "failed")) return "failed";
  return "passed";
}

export function counts(steps: StepResult[]) {
  const c = { passed: 0, failed: 0, skipped: 0, error: 0, aborted: 0, pending: 0, running: 0 };
  for (const s of steps) if (!s.cleanup) c[s.status]++;
  return c;
}

/** The bytes of an I2C read reply ({"response":[{"response":[55]}]}), or null. */
export function i2cBytes(reply: CommandReply): number[] | null {
  const list = (reply.json?.response ?? reply.data?.response) as unknown;
  const first = Array.isArray(list) ? list[0] : null;
  const resp = first && typeof first === "object" ? (first as Record<string, unknown>).response : null;
  if (!Array.isArray(resp)) return null;
  const bytes = resp.map(Number).filter((n) => Number.isFinite(n));
  return bytes.length === resp.length ? bytes : null;
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
const fmt = (v: number | string | null) => (v === null ? "—" : typeof v === "number" ? String(round(v, 3)) : v);
const unitOf = (m: Measurement) => (m.unit && m.unit !== "hex" && m.value !== null ? ` ${m.unit}` : "");
export { normHex };
