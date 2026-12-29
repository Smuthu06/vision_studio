/**
 * Runs a sequence (src/core/sequence.ts) step by step. The engine knows no UI and no NATS client:
 * everything it does goes through `SeqExec`, so the app wires it to the bench and the tests to fakes.
 */
import {
  FEATURES, limitText, meets, normHex, type Limit, type Sequence, type SeqStep,
} from "./sequence";
import {
  TOPIC, channelPayload, connectPayload, firstFrames, frameGrabPayload, i2cResponseText, replyNumber,
  i2cCheckPayload, imagePayload, loggingPayload, readElInfo, replyPaths, saveElPayload, sendI2cFilePayload, sendI2cPayload, showImagePayload, type CommandReply, type FrameRow, type GrabType,
} from "./vision";
import { elFaultPayload, i2cFaultPayload, parseFaultReply } from "./faultInjection";
import { fusaPayload, parseFusaReply } from "./fusa";
import {
  QUERY_TOPIC, buildQuery, errorCountView, failed as rowFailed, parseQueryReply, queryPayload, registerView, showTime, signalName, type LogKind, type LogRow,
} from "./measurements";
import { flashFwPayload, flashPercent, parseFlashComplete, parseFlashProgress, type FlashProgress } from "./flash";
import type { Json } from "./schema";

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
  /** what the step works on, for the Channel column of Review */
  cameraModel?: string;
  channel?: string;
  cleanup: boolean;
  status: StepStatus;
  message: string;
  measurements: Measurement[];
  attempts: number;
  startedAt: number | null;
  endedAt: number | null;
  /** percent done, while a firmware is written */
  progress?: number | null;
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
  /** the channels of a camera model, by name, as in the tester */
  channels(cameraModel: string): string[];
  /** the camera model to name in a channel's log queries, when another one has a channel of the same name */
  logModel(cameraModel: string, channel: string): string | undefined;
  /** is logging / continuous monitoring on already, before the sequence touches it? */
  isRecording(what: Recording, cameraModel: string, channel?: string): boolean;
  /** a fault of the project's camera model, by name (undefined: not there) */
  fault(cameraModel: string, type: "embeddedLine" | "i2c", name: string): Json | undefined;
  /** a reaction analysis rule of the project's camera model, by its fault name */
  fusaRule(cameraModel: string, name: string): Json | undefined;
  /** listens to the flashing progress (vision.cameraflash.*); resolves once it really listens, to the function that ends it */
  flashEvents(on: (m: { subject: string; payload: string }) => void): Promise<() => void>;
  /** asks the operator; resolves when answered, timed out or aborted */
  prompt(req: { stepId: string; message: string; timeoutMs: number | null; cameraModel?: string; channel?: string }, signal: AbortSignal): Promise<PromptAnswer>;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  now(): number;
  /** where SnapImage saves when the step gives no path */
  snapFolder?: string;
}

type Recording = "Logging" | "I2CMonitoring";
class Aborted extends Error { constructor(what = "") { super(what ? `Aborted ${what}` : "Aborted"); } }
class Failed extends Error {}
/** what happened on the backend is not known: trying again could do harm */
class Unclear extends Error {}
class TimedOut extends Error {}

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
  /** logging and monitoring that this run started and that ends with it */
  private recordings = new Map<string, { feature: Recording; cameraModel: string; channel?: string }>();
  /** what was on before the run changed it */
  private onBefore = new Map<string, boolean>();
  /** channel + log → the newest row when this run started its monitoring */
  private monitoredFrom = new Map<string, string>();
  /** a firmware is being written: nothing else may happen to the camera until this ends (it never rejects) */
  private flashing: Promise<FlashEnd> | null = null;
  /** the part of a flashing step that runs now */
  private flashPart = "";
  /** the flash memory was erased and no firmware written since */
  private erased = false;
  /** the request that is waiting for its answer, and when it was sent */
  private inFlight: { reply: Promise<CommandReply | null>; since: number } | null = null;
  /** faults this run switched on (or tried to) and has not switched off */
  private activeFaults = new Map<string, { cameraModel: string; type: "embeddedLine" | "i2c"; fault: string }>();

  constructor(private seq: Sequence, private exec: SeqExec, private hooks: RunnerHooks, tester: string) {
    const mk = this.newResult;
    this.result = {
      sequenceId: seq.sequenceId, title: seq.title, version: seq.version, tester,
      startedAt: exec.now(), endedAt: null, verdict: null,
      steps: [...seq.steps.map((s) => mk(s, false)), ...seq.cleanup.map((s) => mk(s, true))],
    };
  }

  private newResult(s: SeqStep, cleanup: boolean): StepResult {
    return {
      id: s.id, title: s.title, feature: s.feature, requirementId: s.requirementId, cleanup,
      ...(typeof s.params.cameraModel === "string" ? { cameraModel: s.params.cameraModel } : {}), ...(typeof s.params.channel === "string" ? { channel: s.params.channel } : {}),
      status: "pending", message: s.disabled ? "Disabled in the sequence" : "", measurements: [], attempts: 0,
      startedAt: null, endedAt: null, files: [],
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
    // safety: no fault stays on after the sequence, whatever failed or was aborted
    const autoOff = async (step: SeqStep) => {
      const r = this.newResult(step, true);
      this.result.steps.push(r);
      await this.runStep(step, r, cleanupSignal);
    };
    for (const f of [...this.activeFaults.values()])
      await autoOff({ id: `auto-off:${f.cameraModel}:${f.type}:${f.fault}`, title: `Switch off fault “${f.fault}”`, feature: "FaultInjection",
        params: { ...f, action: "disable" }, expected: {}, retries: 1 });
    // logging and monitoring end with the sequence too; logging last, so that it still sees everything above
    const left = [...this.recordings.values()];
    for (const cameraModel of new Set(left.filter((x) => x.feature === "I2CMonitoring").map((x) => x.cameraModel))) {
      const on = left.filter((x) => x.feature === "I2CMonitoring" && x.cameraModel === cameraModel).map((x) => x.channel!);
      const all = on.length > 1 && on.length === this.exec.channels(cameraModel).length;
      for (const channel of all ? [undefined] : on)
        await autoOff({ id: `auto-stop:monitoring:${cameraModel}${channel ? `:${channel}` : ""}`, title: `Stop continuous monitoring – ${cameraModel}${channel ? ` › ${channel}` : ""}`,
          feature: "I2CMonitoring", params: { cameraModel, action: "stop", ...(channel ? { channel } : {}) }, expected: {}, retries: 1 });
    }
    for (const { cameraModel } of left.filter((x) => x.feature === "Logging"))
      await autoOff({ id: `auto-stop:logging:${cameraModel}`, title: `Stop logging – ${cameraModel}`, feature: "Logging", params: { cameraModel, action: "stop" }, expected: {}, retries: 1 });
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
      // a timed-out attempt is cancelled too: its question closes and it sends nothing more
      const attemptCtl = new AbortController();
      const cancel = () => attemptCtl.abort();
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted) cancel();
      try {
        const outcome = await withTimeout(this.feature(step, r, attemptCtl.signal), step.timeoutMs, signal);
        r.status = outcome.status;
        r.message = outcome.message;
        if (r.measurements.some((m) => m.ok === false)) {
          r.status = "failed";
          r.message = r.measurements.filter((m) => m.ok === false).map((m) => `${m.name} ${fmt(m.value)}${unitOf(m)} not ${m.limit}`).join("; ");
        }
      } catch (e) {
        if (e instanceof Aborted || signal.aborted) { r.status = "aborted"; r.message = e instanceof Aborted ? e.message : `Aborted. ${(e as Error).message}`; break; }
        r.status = e instanceof Failed ? "failed" : "error";
        r.message = (e as Error).message;
        if (e instanceof Unclear) break;
        if (e instanceof TimedOut) {
          cancel();
          if (this.flashing) await this.lateFlash(step, r);
          else await this.lateAnswer(step, r, signal);
          if (signal.aborted) { r.status = "aborted"; r.message = `Aborted. ${r.message}`; break; }
          if (step.feature === "CameraFlashing") break;      // never start over by itself after a cut-off flashing
        }
      } finally {
        signal.removeEventListener("abort", cancel);
        cancel();
      }
      if (r.status !== "failed" && r.status !== "error") break;
      if (attempt < tries) { try { await this.exec.sleep(500, signal); } catch { r.status = "aborted"; r.message = "Aborted"; break; } }
    }
    if (step.feature === "CameraFlashing" && this.erased && r.status !== "passed" && step.params.action !== "erase")
      r.message += ". The flash memory may be erased without a new firmware: flash the camera again before using it";
    delete r.progress;
    r.endedAt = this.exec.now();
    this.emit();
  }

  /**
   * Writes a firmware and waits for its end. Deliberately not cancellable: the backend cannot stop it, and a power off or
   * another request in between could leave the camera without a working firmware. Never rejects.
   */
  private async writeFirmware(r: StepResult, signal: AbortSignal, title: string, cm: string, ch: string, path: string): Promise<FlashEnd> {
    const t0 = this.exec.now();
    const forever = new AbortController().signal;
    let last: FlashProgress | null = null, end: FlashEnd | null = null, sent = false, heard = t0;
    const seconds = () => round((this.exec.now() - t0) / 1000, 1);
    let stop: () => void;
    try {
      // listen first: a short flash may be over before the answer to flashFW has arrived
      stop = await this.exec.flashEvents((m) => {
        if (!sent || end) return;
        if (m.subject.endsWith(".complete")) {
          const c = parseFlashComplete(m.payload);
          if (c) end = c.completed ? { kind: "ok", bytes: c.written ?? last?.total ?? null, seconds: seconds() } : { kind: "failed", why: "the backend reports it did not complete" };
        } else {
          const p = parseFlashProgress(m.payload);
          if (!p) return;
          last = p;
          if (p.error) end = { kind: "failed", why: `${p.error} at ${p.written} of ${p.total} bytes` };
        }
        heard = this.exec.now();
      });
    } catch (e) { return { kind: "refused", why: `Not started: no progress messages (${(e as Error).message})` }; }
    try {
      sent = true;
      const reply = await this.exec.request(`${title} (firmware)`, TOPIC.flashFw, flashFwPayload(cm, ch, path)).catch(() => null);
      if (reply && !reply.ok) return { kind: "refused", why: `Refused: ${reply.message}` };
      heard = Math.max(heard, this.exec.now());
      while (!end) {
        // without an answer it may have started all the same: progress tells
        const patience = reply || last ? FLASH_SILENCE_MS : LATE_MS;
        if (this.exec.now() - heard > patience)
          return { kind: "unknown", why: reply || last ? `no progress for ${patience / 1000} s${last ? ` after ${(last as FlashProgress).written} of ${(last as FlashProgress).total} bytes` : ""}` : "no answer from the backend" };
        const pct = flashPercent(last);
        r.progress = pct;
        const text = `Writing the firmware${last ? `: ${(last as FlashProgress).written} of ${(last as FlashProgress).total} bytes${pct !== null ? ` (${pct.toFixed(0)} %)` : ""}` : "…"}`
          + (signal.aborted ? ". Stopping when it is written: interrupting it could damage the camera" : "");
        if (r.message !== text) { r.message = text; this.emit(); }
        await this.exec.sleep(200, forever);
      }
      return end;
    } finally { stop(); }
  }

  /** The Timeout passed while a firmware is written: wait for its end all the same. */
  private async lateFlash(step: SeqStep, r: StepResult) {
    const end = await this.flashing!;
    this.flashing = null;
    const limit = `${(step.timeoutMs ?? 0) / 1000} s`;
    if (end.kind === "ok") this.erased = false;
    r.message = end.kind === "ok" ? `Too slow: the firmware was written completely, but the step's Timeout is ${limit}. Raise the Timeout or leave it empty`
      : `Timed out after ${limit}. Firmware: ${end.why}`;
  }

  /**
   * The step's Timeout has passed while the backend still works on a request. Wait for that answer before the next
   * step (the backend is busy until then) and say what became of it: a request that was only slow is not a refused one.
   */
  private async lateAnswer(step: SeqStep, r: StepResult, signal: AbortSignal) {
    const f = this.inFlight;
    if (!f) return;
    r.message += " – waiting for the backend to finish…";
    this.emit();
    const reply = await Promise.race([f.reply.catch(() => null), this.exec.sleep(LATE_MS, signal).then(() => null, () => null)]);
    this.inFlight = null;
    const limit = `${(step.timeoutMs ?? 0) / 1000} s`;
    if (!reply) { r.message = `Timed out after ${limit}: no answer from the backend`; return; }
    const took = `${round((this.exec.now() - f.since) / 1000, 1)} s`;
    if (step.feature === "CameraFlashing") {
      r.message = `Timed out after ${limit} during “${this.flashPart}” (${reply.ok ? "finished" : reply.message} after ${took}); what comes after it was not started`;
      return;
    }
    if (reply.ok) r.files = replyPaths(reply);
    r.message = reply.ok
      ? `Too slow: the backend did it (${reply.message}), but answered after ${took} and this step's Timeout is ${limit}. Raise the Timeout or leave it empty`
      : `Timed out after ${limit}; the backend answered after ${took}: ${reply.message}`;
  }

  /**
   * Notes logging or monitoring that is about to be switched on, before the request: one without an answer may still
   * have done it. What was on before the sequence is not switched off at its end.
   */
  private recordingOn(feature: Recording, cameraModel: string, channel: string | undefined, endsWithRun: boolean) {
    const key = `${feature}|${cameraModel}|${channel ?? ""}`;
    if (!this.onBefore.has(key)) this.onBefore.set(key, this.exec.isRecording(feature, cameraModel, channel));
    if (endsWithRun && !this.onBefore.get(key)) this.recordings.set(key, { feature, cameraModel, channel });
    else this.recordings.delete(key);
  }

  /** The logs that a later step checks "since the start" for this channel: only these need their newest row now. */
  private kindsCheckedSinceStart(cameraModel: string, channel: string): LogKind[] {
    return [...new Set(this.seq.steps.filter((s) => s.feature === "I2CMonitoring" && !s.disabled && s.params.action === "check" && s.params.window === "start"
      && s.params.cameraModel === cameraModel && s.params.channel === channel).map((s) => String(s.params.log ?? "registers") as LogKind))];
  }

  private async queryLog(signal: AbortSignal, title: string, cameraModel: string, channel: string, kind: LogKind, limit: number): Promise<LogRow[]> {
    const reply = await this.send(signal, `${title} (log)`, QUERY_TOPIC, queryPayload(buildQuery(channel, kind, limit, this.exec.logModel(cameraModel, channel))));
    return parseQueryReply(replyText(reply));
  }

  private check(r: StepResult, step: SeqStep, name: string, value: number | string | null, always = true) {
    const lim: Limit | undefined = step.expected[name];
    const unit = FEATURES[step.feature].checks[name]?.unit ?? "";
    if (!lim && !always) return;
    r.measurements.push({ name, value, unit, limit: lim ? limitText(lim, unit) : "", ok: lim ? meets(value, lim) : null });
  }

  /** One request; throws without a reply, and when the step was cancelled meanwhile. */
  private async ask1(signal: AbortSignal, title: string, subject: string, payload: unknown): Promise<CommandReply> {
    if (signal.aborted) throw new Aborted();
    const sent = this.exec.request(title, subject, payload);
    this.inFlight = { reply: sent, since: this.exec.now() };
    const reply = await sent;
    if (signal.aborted) throw new Aborted();   // the step has ended meanwhile: lateAnswer reports this one
    this.inFlight = null;
    if (!reply) throw new Error("No reply from the backend");
    return reply;
  }
  private async send(signal: AbortSignal, title: string, subject: string, payload: unknown): Promise<CommandReply> {
    const reply = await this.ask1(signal, title, subject, payload);
    if (!reply.ok) throw new Failed(`Refused: ${reply.message}`);
    return reply;
  }

  private async feature(step: SeqStep, r: StepResult, signal: AbortSignal): Promise<{ status: StepStatus; message: string }> {
    const p = step.params;
    const cm = String(p.cameraModel ?? "");
    const ch = String(p.channel ?? "");
    const where = ch ? `${cm} › ${ch}` : cm;
    const title = `Sequence · ${step.title}${where ? ` – ${where}` : ""}`;
    switch (step.feature) {
      case "Wait":
        await this.exec.sleep(Number(p.ms) || 0, signal);
        return { status: "passed", message: `Waited ${Number(p.ms) || 0} ms` };

      case "HardwareControl": {
        const action = String(p.action);
        if (action === "powerOn" || action === "powerOff") {
          const reply = await this.send(signal, title, action === "powerOn" ? TOPIC.powerEnable : TOPIC.powerDisable, channelPayload(cm, ch));
          return { status: "passed", message: reply.message };
        }
        if (action === "connect") {
          const reply = await this.send(signal, title, TOPIC.connect, connectPayload(cm, [ch]));
          const ms = firstFrames(reply, [ch])[ch] ?? null;
          this.check(r, step, "firstFrameMs", ms);
          return { status: "passed", message: ms === null ? reply.message : `Connected · first frame ${ms} ms` };
        }
        if (action === "firstFrame") {
          const reply = await this.send(signal, title, TOPIC.getFirstFrame, channelPayload(cm, ch));
          this.check(r, step, "firstFrameMs", replyNumber(reply, "first frame", "firstFrame", "first_frame"));
          return { status: "passed", message: reply.message };
        }
        // measurePower
        const v = await this.send(signal, `${title} (voltage)`, TOPIC.getVoltage, channelPayload(cm, ch));
        const c = await this.send(signal, `${title} (current)`, TOPIC.getCurrent, channelPayload(cm, ch));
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
        const reply = await this.send(signal, title, TOPIC.sendI2c, sendI2cPayload(cm, ch, {
          operation: op, slave: String(p.slave), mode: p.mode === "8 Bit" ? "8 Bit" : "16 Bit", data: String(p.data),
          count: op === "Read" ? Number(p.count ?? 1) : 0,
        }));
        if (op === "Write") return { status: "passed", message: "Written" };
        const bytes = i2cBytes(reply);
        const text = bytes ? bytes.map((b) => b.toString(16).toUpperCase().padStart(2, "0")).join(" ") : (i2cResponseText(reply) ?? null);
        this.check(r, step, "response", text);
        return { status: "passed", message: bytes ? `Read ${text}` : reply.message };
      }

      case "I2CMonitoring": {
        const action = String(p.action);
        if (action === "start" || action === "stop") {
          const on = action === "start";
          const list = ch ? [ch] : this.exec.channels(cm);
          if (!list.length) throw new Error(`${cm} has no channels in the tester`);
          const refused: string[] = [];
          for (const c of list) {
            if (on) {
              // where a later check "since the start" begins
              for (const kind of this.kindsCheckedSinceStart(cm, c)) this.monitoredFrom.set(`${cm}|${c}|${kind}`, showTime((await this.queryLog(signal, title, cm, c, kind, 1))[0]?.timestamp ?? ""));
              this.recordingOn("I2CMonitoring", cm, c, p.atEnd !== "keep");
            }
            const reply = await this.ask1(signal, list.length > 1 ? `${title} › ${c}` : title, TOPIC.i2cCheck, i2cCheckPayload(cm, c, on));
            if (!reply.ok) refused.push(`${c}: ${reply.message}`);
            if (on ? !reply.ok : reply.ok) this.recordings.delete(`I2CMonitoring|${cm}|${c}`);
          }
          if (refused.length) throw new Failed(`Refused${list.length > 1 ? ` for ${refused.length} of ${list.length} channels` : ""}: ${refused.join("; ")}`);
          return { status: "passed", message: `Monitoring ${on ? "started" : "stopped"}${list.length > 1 ? ` on ${list.length} channels` : ""}` };
        }
        const kind = String(p.log ?? "registers") as LogKind;
        const query = (limit: number) => this.queryLog(signal, title, cm, ch, kind, limit);
        // only rows newer than the newest one then count: both times come from the bench PC's clock
        const since = p.window === "start";
        let before: string, period: string;
        if (since) {
          const from = this.monitoredFrom.get(`${cm}|${ch}|${kind}`);
          if (from === undefined) throw new Failed("Monitoring was not started by a step before");
          [before, period] = [from, "since monitoring was started"];
        } else {
          before = showTime((await query(1))[0]?.timestamp ?? "");
          const duration = Number(p.durationMs ?? 10000);
          await this.exec.sleep(duration, signal);
          period = `in ${duration / 1000} s`;
        }
        const all = (await query(LOG_ROWS)).filter((x) => showTime(x.timestamp) > before);
        const want = String(p.signal ?? "").trim().toLowerCase();
        const name = (x: LogRow) => (kind === "errorCount" ? errorCountView(x).error : kind === "registers" ? registerView(x).error : signalName(x.type, x.device));
        const rows = want ? all.filter((x) => [name(x), signalName(x.type, x.device)].some((n) => n.toLowerCase() === want)) : all;
        if (!rows.length) {
          const seen = [...new Set(all.map(name))];
          throw new Failed(want && seen.length ? `“${String(p.signal)}” was not logged; the log has ${seen.slice(0, 8).join(", ")}`
            : `Nothing was logged for ${where} ${period} – is continuous monitoring running?`);
        }
        const values = rows.map((x) => x.value).filter((v): v is number => v !== null);
        const bad = rows.filter((x) => rowFailed(x.status));
        this.check(r, step, "failed", bad.length);
        this.check(r, step, "rows", rows.length);
        this.check(r, step, "min", values.length ? values.reduce((a, b) => Math.min(a, b)) : null);
        this.check(r, step, "max", values.length ? values.reduce((a, b) => Math.max(a, b)) : null);
        if (kind === "errorCount") {
          const range = new Map<string, [number, number]>();       // rows are newest first: [newest, oldest]
          for (const x of rows) {
            if (x.value === null) continue;
            const e = range.get(x.type);
            if (e) e[1] = x.value; else range.set(x.type, [x.value, x.value]);
          }
          this.check(r, step, "increase", range.size ? Math.max(...[...range.values()].map(([a, b]) => a - b)) : null);
        }
        const badNames = [...new Set(bad.map(name))];
        return { status: "passed", message: `${rows.length} rows ${period}${badNames.length ? ` · failed: ${badNames.slice(0, 5).join(", ")}` : ""}`
          + (all.length >= LOG_ROWS ? ` (only the newest ${LOG_ROWS} were read)` : "") };
      }

      case "Logging": {
        const action = String(p.action) as "start" | "stop" | "pause" | "resume";
        if (action === "start") this.recordingOn("Logging", cm, undefined, p.atEnd !== "keep");
        const reply = await this.ask1(signal, title, action === "start" || action === "stop" ? TOPIC.loggingStartStop : TOPIC.loggingPauseResume, loggingPayload(cm, action));
        if (action === "start" ? !reply.ok : action === "stop" && reply.ok) this.recordings.delete(`Logging|${cm}|`);
        if (!reply.ok) throw new Failed(`Refused: ${reply.message}`);
        r.files.push(...replyPaths(reply));
        return { status: "passed", message: `Logging ${{ start: "started", stop: "stopped", pause: "paused", resume: "resumed" }[action]}` };
      }

      case "EmbeddedLine": {
        if (p.action === "save") {
          const [position, lines] = [Number(p.position ?? 0), Number(p.lines ?? 1)];
          const reply = await this.send(signal, title, TOPIC.saveEl, saveElPayload(cm, ch, position, lines));
          r.files.push(...replyPaths(reply));
          return { status: "passed", message: `Saved ${lines} frame(s) of line ${position}` };
        }
        const el = readElInfo(await this.send(signal, title, TOPIC.getElInfo, imagePayload(cm, ch)));
        const want = String(p.item ?? "").trim();
        if (want) {
          const row = el.rows.find((x) => x.name.trim().toLowerCase() === want.toLowerCase());
          if (!row) throw new Failed(`“${want}” is not in the embedded line (${el.rows.map((x) => x.name).slice(0, 8).join(", ") || "empty"})`);
          this.check(r, step, "data", row.hex);
          this.check(r, step, "value", elValue(row.calculated, step.expected.value));
        }
        this.check(r, step, "items", el.rows.length);
        this.check(r, step, "bitErrors", el.bitwise.filter((x) => x.errors.trim()).length);
        return { status: "passed", message: `${el.rows.length} item(s), ${el.bitwise.length} bitwise` };
      }

      case "FaultInjection": {
        const type = p.type === "i2c" ? "i2c" : "embeddedLine";
        const name = String(p.fault);
        const on = p.action === "enable";
        const fault = this.exec.fault(cm, type, name);
        if (!fault) throw new Error(`Fault “${name}” is not available for ${cm}`);
        const key = `${cm}|${type}|${name}`;
        // before sending: a request without an answer may still have switched it on
        if (on) this.activeFaults.set(key, { cameraModel: cm, type, fault: name });
        const reply = await this.ask1(signal, title, type === "i2c" ? TOPIC.setI2cFault : TOPIC.setElFault,
          type === "i2c" ? i2cFaultPayload(cm, [fault], on) : elFaultPayload(cm, fault, on));
        const res = parseFaultReply(replyText(reply));
        if (!res.ok || !reply.ok) throw new Failed(`Refused: ${res.message || reply.message}`);
        if (!on) this.activeFaults.delete(key);
        return { status: "passed", message: `Fault “${name}” is ${on ? "on" : "off"}` };
      }

      case "FusaCheck": {
        const name = String(p.rule);
        const rule = this.exec.fusaRule(cm, name);
        if (!rule) throw new Error(`Rule “${name}” is not available for ${cm}`);
        const res = parseFusaReply(replyText(await this.ask1(signal, title, TOPIC.fusaCheck, fusaPayload(rule, ch, cm))));
        if (res.pass === null || (!res.pass && !res.status)) throw new Error(res.message);   // no verdict: the check did not run
        this.check(r, step, "timeMs", res.time);
        this.check(r, step, "data", res.data || null);
        const after = res.time !== null ? ` ${res.pass ? "in" : "after"} ${res.time} ms` : "";
        if (!res.pass) throw new Failed(`${name}: ${res.message}${after}`);
        return { status: "passed", message: `${name}: passed${after}` };
      }

      case "CameraFlashing": {
        const action = String(p.action ?? "all");
        const does = (part: string) => action === "all" || action === part;
        const part = (name: string) => { this.flashPart = name; r.message = `${name}…`; this.emit(); };
        const done: string[] = [];
        if (does("serdes")) {
          part("Initialize SerDes");
          await this.send(signal, `${title} (initialize SerDes)`, TOPIC.connect, connectPayload(cm, [ch]));
          done.push("SerDes initialized");
        }
        if (does("bootLoader")) {
          part("Flash boot loader");
          await this.send(signal, `${title} (boot loader)`, TOPIC.sendI2cFile, sendI2cFilePayload(cm, ch, String(p.bootLoader).trim()));
          done.push("boot loader flashed");
        }
        if (does("erase")) {
          part("Erase flash memory");
          if (signal.aborted) throw new Aborted();
          this.erased = true;          // before sending: a lost answer does not mean that nothing was erased
          await this.send(signal, `${title} (erase)`, TOPIC.sendI2cFile, sendI2cFilePayload(cm, ch, String(p.erase).trim()));
          done.push("flash memory erased");
        }
        if (does("firmware")) {
          part("Flash firmware");
          if (signal.aborted) throw new Aborted();
          this.flashing = this.writeFirmware(r, signal, title, cm, ch, String(p.firmware).trim());
          const end = await this.flashing;
          this.flashing = null;
          if (end.kind === "ok") this.erased = false;
          if (signal.aborted) throw new Aborted(end.kind === "ok" ? "after the firmware was written completely" : `while the firmware was written: ${end.why}`);
          if (end.kind === "refused") throw new Failed(end.why);
          if (end.kind === "failed") throw new Failed(`Firmware flashing failed: ${end.why}`);
          if (end.kind !== "ok") throw new Unclear(`Firmware flashing: ${end.why}. It may still be running: check the camera before going on`);
          this.check(r, step, "bytes", end.bytes);
          this.check(r, step, "seconds", end.seconds);
          done.push(`firmware written${end.bytes !== null ? ` (${end.bytes} bytes in ${end.seconds} s)` : ""}`);
        }
        const text = done.join(", ");
        return { status: "passed", message: text.charAt(0).toUpperCase() + text.slice(1) };
      }

      case "SnapImage": {
        const fmtName = String(p.format ?? "BMP+RAW");
        const types: GrabType[] = fmtName === "BMP" ? ["Image"] : fmtName === "RAW" ? ["Raw_BigEndian"] : ["Image", "Raw_BigEndian"];
        const folder = String(p.path ?? this.exec.snapFolder ?? "");
        for (const t of types) {
          const reply = await this.send(signal, `${title} (${t === "Image" ? "BMP" : "RAW"})`, TOPIC.frameGrab, frameGrabPayload(cm, ch, t, folder));
          r.files.push(...replyPaths(reply));
        }
        return { status: "passed", message: r.files.length ? `Saved ${r.files.length} file(s)` : `Saved (${fmtName})` };
      }

      case "ImageVisualization": {
        const vcs = this.exec.vcs(cm, ch);
        const vc = typeof p.vc === "string" && p.vc ? p.vc : vcs[0];
        if (!vc) throw new Error(`${where} has no virtual channel`);
        await this.send(signal, title, TOPIC.showImage, showImagePayload(cm, ch, vc));
        if (!step.uiView?.prompt) return { status: "passed", message: `Showing ${vc}` };
        return this.ask(step, step.uiView.prompt, signal, cm, ch);
      }

      case "OperatorPrompt":
        // the question comes with this channel's picture: switch the live image to it first
        if (cm) {
          const vc = this.exec.vcs(cm, ch)[0];
          if (vc) await this.send(signal, title, TOPIC.showImage, showImagePayload(cm, ch, vc));
        }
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
    const t = setTimeout(() => reject(new TimedOut(`Timed out after ${ms / 1000} s`)), ms);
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

type FlashEnd = { kind: "ok"; bytes: number | null; seconds: number } | { kind: "refused" | "failed" | "unknown"; why: string };
/** A flash without any message for this long is given up on. */
const FLASH_SILENCE_MS = 120000;
/** How long a late answer is waited for at most (the NATS timeout of the INI usually ends it earlier). */
const LATE_MS = 30000;
/** Rows read from the monitoring log for one step. */
const LOG_ROWS = 5000;
/** The reply as text again, for the parsers of the Run pages (pretty: the plain text when it is not an object). */
const replyText = (r: CommandReply) => (r.json ? JSON.stringify(r.json) : r.pretty);
/** "500 us" → 500 when the limit is a number, else the text as it is. */
function elValue(text: string, lim?: Limit): number | string {
  const numeric = !!lim && (lim.min !== undefined || lim.max !== undefined || typeof lim.equals === "number");
  const m = numeric ? text.trim().match(/^[-+]?\d+(\.\d+)?(e[-+]?\d+)?/i) : null;
  return m ? Number(m[0]) : text;
}
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
const fmt = (v: number | string | null) => (v === null ? "—" : typeof v === "number" ? String(round(v, 3)) : v);
const unitOf = (m: Measurement) => (m.unit && m.unit !== "hex" && m.value !== null ? ` ${m.unit}` : "");
export { normHex };
