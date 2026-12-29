/**
 * Sequence (Open bench › Sequence): open a *.sequence.json, check it against the running tester,
 * run it step by step, answer operator checks, save the result.
 *
 * The page stays mounted while the bench is shown (only hidden), so a result survives a look at
 * Cockpit or Classic. While a sequence runs, App locks the view switch and Stop.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FEATURES, RESULT_KIND, checkSequence, loggingProblems, type Feature, type Problem, type Sequence, type TesterShape } from "../core/sequence";
import {
  SequenceRunner, abortableSleep, counts, type PromptAnswer, type RunResult, type SeqExec, type StepResult, type StepStatus,
} from "../core/sequenceEngine";
import { wireSubject, type CommandReply, type FrameRow } from "../core/vision";
import type { Json } from "../core/schema";
import { logModel } from "../core/measurements";
import type { Decision } from "../core/runFile";
import { saveFile } from "../platform";
import { Icon, type UiIconName } from "./icons";
import { TileCanvas } from "./Cockpit";
import { FEATURE_ICON } from "./SequenceEditor";
import { useLiveImage } from "./VcPanels";

/** own: it is in the sequence folder */
export interface SequenceFile { name: string; text: string; own: boolean }

export interface SequenceBench {
  tester: TesterShape;
  request(title: string, subject: string, payload: unknown): Promise<CommandReply | null>;
  frameInfo(cameraModel: string, channel: string): { at: number; frames: FrameRow[] } | undefined;
  isRecording(what: "Logging" | "I2CMonitoring", cameraModel: string, channel?: string): boolean;
  fault(cameraModel: string, type: "embeddedLine" | "i2c", name: string): Json | undefined;
  fusaRule(cameraModel: string, name: string): Json | undefined;
  flashEvents(on: (m: { subject: string; payload: string }) => void): Promise<() => void>;
  /** image sizes of the channel's first VC (for the live picture in operator checks) */
  sizes(cameraModel: string, channel: string): Array<[number, number]> | null;
  /** a run starts / has ended (run.json and sequence_results.duckdb in the run's log folder) */
  onRunStart?(seq: Sequence, file: SequenceFile | null): void;
  onRunEnd?(result: RunResult, decisions: Decision[]): void;
}

interface PromptState {
  stepId: string; message: string; timeoutMs: number | null; cameraModel?: string; channel?: string;
  since: number; answer: (a: PromptAnswer) => void;
}

const STATUS: Record<StepStatus, { label: string; icon: UiIconName }> = {
  pending: { label: "Pending", icon: "clock" },
  running: { label: "Running", icon: "spinner" },
  passed: { label: "Passed", icon: "check" },
  failed: { label: "Failed", icon: "x" },
  skipped: { label: "Skipped", icon: "arrowDown" },
  error: { label: "Error", icon: "error" },
  aborted: { label: "Aborted", icon: "stop" },
};

const stamp = (t: number) => {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};
const secs = (a: number | null, b: number | null) => (a === null || b === null ? "" : `${((b - a) / 1000).toFixed(1)} s`);

export function SequencePage({ bench, hidden, onRunning, toast, file, topic, onOpen, onNew, onEdit }: {
  bench: SequenceBench;
  hidden: boolean;
  onRunning: (running: boolean) => void;
  toast: (text: string, kind?: "info" | "error") => void;
  /** the opened sequence (App: from the sequence folder, another folder, or the editor) */
  file: SequenceFile | null;
  /** the topic prefix of the INI, for the request names */
  topic?: string;
  onOpen: () => void;
  onNew: () => void;
  onEdit: () => void;
}) {
  const [result, setResult] = useState<RunResult | null>(null);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const runner = useRef<SequenceRunner | null>(null);
  const benchRef = useRef(bench);
  benchRef.current = bench;

  // checked again when the tester changes (a new Start)
  const parsed = useMemo(() => (file ? checkSequence(file.text, bench.tester) : null), [file, bench.tester]);
  const seq: Sequence | null = parsed?.seq ?? null;
  const problems: Problem[] = parsed?.problems ?? [];

  useEffect(() => { onRunning(running); }, [running, onRunning]);
  useEffect(() => () => runner.current?.abort(), []);

  // another file, or the same one edited: the old result does not belong to it
  useEffect(() => { setResult(null); setPicked(null); }, [file]);

  // Start warns again when logging does not start the sequence (Review would miss the run, or split it)
  const [confirmLog, setConfirmLog] = useState<string[] | null>(null);
  useEffect(() => { setConfirmLog(null); }, [file]);
  const askRun = () => {
    if (!seq || running) return;
    const warn = loggingProblems(seq).map((p) => p.message);
    if (warn.length) { setConfirmLog(warn); return; }
    void start();
  };

  const start = useCallback(async () => {
    setConfirmLog(null);
    if (!seq || running) return;
    const decisions: Decision[] = [];
    const exec: SeqExec = {
      request: (t, s, p) => benchRef.current.request(t, s, p),
      frameInfo: (cm, ch) => benchRef.current.frameInfo(cm, ch),
      vcs: (cm, ch) => benchRef.current.tester.cameras.find((c) => c.name === cm)?.channels.find((c) => c.name === ch)?.vcs ?? [],
      logModel: (cm, ch) => logModel(benchRef.current.tester.cameras, cm, ch),
      channels: (cm) => benchRef.current.tester.cameras.find((c) => c.name === cm)?.channels.map((c) => c.name) ?? [],
      isRecording: (what, cm, ch) => benchRef.current.isRecording(what, cm, ch),
      fault: (cm, type, name) => benchRef.current.fault(cm, type, name),
      fusaRule: (cm, name) => benchRef.current.fusaRule(cm, name),
      flashEvents: (on) => benchRef.current.flashEvents(on),
      prompt: (req, signal) => new Promise<PromptAnswer>((resolve) => {
        let done = false;
        const answer = (a: PromptAnswer) => {
          if (done) return;
          done = true;
          decisions.push({ stepId: req.stepId, question: req.message, answer: a, at: Date.now() });
          window.clearTimeout(timer);
          setPrompt(null);
          resolve(a);
        };
        const timer = req.timeoutMs ? window.setTimeout(() => answer("timeout"), req.timeoutMs) : 0;
        signal.addEventListener("abort", () => answer("aborted"), { once: true });
        setPrompt({ ...req, since: Date.now(), answer });
        setPicked(req.stepId);
      }),
      sleep: abortableSleep,
      now: () => Date.now(),
    };
    const r = new SequenceRunner(seq, exec, {
      onChange: (res) => {
        setResult(res);
        const cur = res.steps.find((s) => s.status === "running");
        if (cur) setPicked(cur.id);
      },
    }, bench.tester.name);
    runner.current = r;
    // both at once (not only by the effect above, one render later): Stop and the view switch are locked from the first moment
    setRunning(true);
    onRunning(true);
    setPaused(false);
    benchRef.current.onRunStart?.(seq, file);
    try {
      const res = await r.start();
      benchRef.current.onRunEnd?.(res, decisions);
      toast(`Sequence ${res.verdict === "passed" ? "passed" : res.verdict}: ${seq.title}`, res.verdict === "passed" ? "info" : "error");
    } finally {
      setRunning(false);
      setPaused(false);
      runner.current = null;
    }
  }, [seq, running, bench.tester.name, toast, onRunning, file]);

  const pause = () => { const r = runner.current; if (!r) return; if (r.isPaused) r.resume(); else r.pause(); setPaused(r.isPaused); };
  const abort = () => runner.current?.abort();

  const saveResult = async () => {
    if (!result) return;
    const text = `${JSON.stringify({ schemaVersion: 1, kind: RESULT_KIND, file: file?.name, ...result }, null, 2)}\n`;
    const saved = await saveFile(text, `${result.sequenceId}_${stamp(result.startedAt)}_result.json`, null, true);
    if (saved) toast(`Result saved as ${saved.name}`, "info");
  };

  // P / F answer the operator check
  useEffect(() => {
    if (!prompt || hidden) return;
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "p" || e.key === "P") { e.preventDefault(); prompt.answer("pass"); }
      if (e.key === "f" || e.key === "F") { e.preventDefault(); prompt.answer("fail"); }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [prompt, hidden]);

  const steps: StepResult[] = result?.steps ?? (seq ? [...seq.steps.map((s) => ({ s, cleanup: false })), ...seq.cleanup.map((s) => ({ s, cleanup: true }))]
    .map(({ s, cleanup }): StepResult => ({ id: s.id, title: s.title, feature: s.feature, requirementId: s.requirementId, cleanup,
      status: "pending", message: s.disabled ? "Disabled in the sequence" : "", measurements: [], attempts: 0, startedAt: null, endedAt: null, files: [] })) : []);
  const done = steps.filter((s) => !s.cleanup && s.status !== "pending" && s.status !== "running").length;
  const total = steps.filter((s) => !s.cleanup).length;
  const c = counts(steps);
  const shown = steps.find((s) => s.id === picked) ?? steps.find((s) => s.status === "running") ?? steps[0] ?? null;
  const def = seq && shown ? [...seq.steps, ...seq.cleanup].find((s) => s.id === shown.id) : undefined;
  const errors = problems.filter((p) => p.level === "error");

  return (
    <div className="seq-page" hidden={hidden} data-testid="sequence-page">
      <div className="seq-bar">
        <div className="seq-title">
          <span className="muted small">Sequence{file ? ` · ${file.name}` : ""}</span>
          <b>{seq ? seq.title : file ? "Cannot run this file" : "No sequence open"}</b>
          {seq && <span className="muted small mono">{seq.sequenceId}{seq.version ? ` · v${seq.version}` : ""} · {total} steps{seq.cleanup.length ? ` + ${seq.cleanup.length} cleanup` : ""}</span>}
        </div>
        {seq && (
          <div className="seq-progress" aria-label={`${done} of ${total} steps done`}>
            <div className="seq-progress-track"><div className={`seq-progress-fill v-${result?.verdict ?? "run"}`} style={{ width: `${total ? (done / total) * 100 : 0}%` }} /></div>
            <span className="mono small" data-testid="seq-counts">{c.passed} passed · {c.failed + c.error} failed · {c.skipped} skipped</span>
          </div>
        )}
        <span className="spacer" />
        {!running && <button type="button" className="btn btn-sm" onClick={onOpen} data-testid="seq-open"><Icon name="folder" size={14} />Open…</button>}
        {!running && file && <button type="button" className="btn btn-sm" onClick={onEdit} data-testid="seq-edit"><Icon name="gear" size={14} />Edit</button>}
        {!running && result?.endedAt && <button type="button" className="btn btn-sm" onClick={() => void saveResult()} data-testid="seq-save"><Icon name="save" size={14} />Save result</button>}
        {running && <button type="button" className="btn btn-sm" onClick={pause} data-testid="seq-pause"><Icon name={paused ? "play" : "pause"} size={14} />{paused ? "Resume" : "Pause"}</button>}
        {running && <button type="button" className="btn btn-sm btn-danger" onClick={abort} data-testid="seq-abort"><Icon name="stop" size={14} />Abort</button>}
        {!running && seq && <button type="button" className="btn btn-sm btn-primary" onClick={askRun} data-testid="seq-run">
          <Icon name="play" size={14} />{result ? "Run again" : "Run"}</button>}
      </div>

      {result?.verdict && !running && (
        <div className={`seq-verdict v-${result.verdict}`} data-testid="seq-verdict">
          <Icon name={result.verdict === "passed" ? "check" : result.verdict === "aborted" ? "stop" : "error"} size={18} />
          <b>{result.verdict === "passed" ? "Passed" : result.verdict === "failed" ? "Failed" : result.verdict === "aborted" ? "Aborted" : "Error"}</b>
          <span>{c.passed} of {total} steps passed{c.skipped ? ` · ${c.skipped} skipped` : ""} · {secs(result.startedAt, result.endedAt)}</span>
        </div>
      )}
      {confirmLog && !running && (
        <div className="seq-verdict v-paused seq-log-warn" role="alertdialog" aria-label="Logging is not the first step" data-testid="seq-log-warn">
          <Icon name="warning" size={16} />
          <span><b>Logging</b> {confirmLog.join(" · ")}</span>
          <span className="spacer" />
          <button type="button" className="btn btn-sm" onClick={() => setConfirmLog(null)}>Cancel</button>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => void start()} data-testid="seq-run-anyway">Run anyway</button>
        </div>
      )}
      {running && paused && <div className="seq-verdict v-paused"><Icon name="pause" size={16} /><b>Paused</b><span>after the current step – Resume to go on</span></div>}

      {problems.length > 0 && (
        <div className={`seq-problems ${errors.length ? "has-errors" : ""}`} data-testid="seq-problems">
          <b>{errors.length ? `${errors.length} problem${errors.length > 1 ? "s" : ""} – choose Edit to fix ${errors.length > 1 ? "them" : "it"}` : "Warnings"}</b>
          <ul>{problems.map((p, i) => <li key={i} className={p.level}><Icon name={p.level === "error" ? "error" : "warning"} size={13} />
            {p.path && <code>{p.path}</code>} {p.message}</li>)}</ul>
        </div>
      )}

      {!file ? (
        <div className="seq-empty">
          <Icon name="route" size={36} />
          <b>Run a test sequence on this bench</b>
          <p className="muted">Each step powers, connects, measures, reads I2C, injects a fault, snaps an image or asks the operator, and its results are checked against limits.
            The file is checked against the running tester first.</p>
          <div className="row-gap">
            <button type="button" className="btn btn-primary" onClick={onOpen}><Icon name="folder" size={15} />Open sequence…</button>
            <button type="button" className="btn" onClick={onNew} data-testid="seq-new"><Icon name="plus" size={15} />New sequence for this tester</button>
          </div>
        </div>
      ) : steps.length > 0 && (
        <div className="seq-body">
          <ol className="seq-steps" data-testid="seq-steps">
            {steps.map((s, i) => {
              const first = s.cleanup && !steps[i - 1]?.cleanup;
              return (
                <li key={s.id} className={s.cleanup && first ? "first-cleanup" : ""}>
                  {first && <div className="seq-group">Cleanup – always runs</div>}
                  <button type="button" className={`seq-step st-${s.status} ${shown?.id === s.id ? "on" : ""}`} onClick={() => setPicked(s.id)}
                    data-testid={`seq-step-${s.id}`} data-status={s.status}>
                    <span className={`seq-ico st-${s.status}`}><Icon name={STATUS[s.status].icon} size={14} className={s.status === "running" ? "spin" : undefined} /></span>
                    <span className="seq-step-text">
                      <span className="seq-step-title">{s.cleanup ? "" : `${steps.filter((x, j) => !x.cleanup && j <= i).length}. `}{s.title}</span>
                      <span className="seq-step-sub muted small"><Icon name={FEATURE_ICON[s.feature as Feature] ?? "help"} size={11} /> {FEATURES[s.feature as keyof typeof FEATURES]?.label ?? s.feature}{s.requirementId ? ` · ${s.requirementId}` : ""}</span>
                    </span>
                    <span className="mono small muted">{secs(s.startedAt, s.endedAt)}</span>
                  </button>
                </li>
              );
            })}
          </ol>

          <div className="seq-main">
            {prompt && <PromptCard prompt={prompt} bench={bench} />}
            {shown && (!prompt || prompt.stepId !== shown.id) && (
              <section className="seq-detail" data-testid="seq-detail">
                <div className="seq-detail-head">
                  <span className={`seq-badge st-${shown.status}`}><Icon name={STATUS[shown.status].icon} size={13} className={shown.status === "running" ? "spin" : undefined} />{STATUS[shown.status].label}</span>
                  <h3>{shown.title}</h3>
                  <span className="spacer" />
                  {shown.attempts > 1 && <span className="muted small">{shown.attempts} attempts</span>}
                </div>
                {def?.intent && <p className="seq-intent">{def.intent}</p>}
                {typeof shown.progress === "number" && <div className="flash-progress" role="progressbar" aria-label="Firmware" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(shown.progress)} data-testid="seq-flash-progress">
                  <div className="flash-bar" style={{ width: `${shown.progress}%` }} /></div>}
                {shown.message && <p className={`seq-message st-${shown.status}`} data-testid="seq-message">{shown.message}</p>}
                {shown.measurements.length > 0 && (
                  <table className="seq-table" data-testid="seq-measurements">
                    <thead><tr><th>Result</th><th>Measured</th><th>Limit</th><th /></tr></thead>
                    <tbody>{shown.measurements.map((m) => (
                      <tr key={m.name} className={m.ok === false ? "bad" : ""}>
                        <td>{FEATURES[shown.feature as Feature]?.checks[m.name]?.label ?? m.name}</td>
                        <td className="mono">{m.value === null ? "—" : String(m.value)}{m.value !== null && m.unit && m.unit !== "hex" ? <small> {m.unit}</small> : null}</td>
                        <td className="mono muted">{m.limit || "not checked"}</td>
                        <td>{m.ok === true ? <span className="ok">OK</span> : m.ok === false ? <span className="bad">NOK</span> : ""}</td>
                      </tr>))}</tbody>
                  </table>
                )}
                {shown.files.length > 0 && <ul className="seq-files">{shown.files.map((f) => <li key={f} className="mono small">{f}</li>)}</ul>}
                {def && (
                  <details className="seq-def">
                    <summary>Step definition</summary>
                    <dl>
                      <dt>Feature</dt><dd>{FEATURES[def.feature].label} – {FEATURES[def.feature].summary}</dd>
                      {FEATURES[def.feature].subjects.length > 0 && <><dt>Requests</dt><dd className="mono small">{FEATURES[def.feature].subjects.map((s) => wireSubject(s, topic)).join(", ")}</dd></>}
                      <dt>Parameters</dt><dd><code>{JSON.stringify(def.params)}</code></dd>
                      {Object.keys(def.expected).length > 0 && <><dt>Expected</dt><dd><code>{JSON.stringify(def.expected)}</code></dd></>}
                      <dt>On failure</dt><dd>{def.retries ? `${def.retries} retr${def.retries > 1 ? "ies" : "y"}, then ` : ""}{(def.onFail ?? seq?.onStepFail) === "continue" ? "continue" : "stop the sequence"}{def.timeoutMs ? ` · timeout ${def.timeoutMs / 1000} s` : ""}</dd>
                    </dl>
                  </details>
                )}
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function PromptCard({ prompt, bench }: { prompt: PromptState; bench: SequenceBench }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!prompt.timeoutMs) return;
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, [prompt.timeoutMs]);
  const sizes = prompt.cameraModel && prompt.channel ? bench.sizes(prompt.cameraModel, prompt.channel) : null;
  const live = useLiveImage(sizes !== null, sizes, undefined, 66);
  const left = prompt.timeoutMs ? Math.max(0, Math.ceil((prompt.since + prompt.timeoutMs - now) / 1000)) : null;
  return (
    <section className="seq-prompt" data-testid="seq-prompt" role="dialog" aria-label="Operator check">
      <div className="seq-prompt-head">
        <span className="seq-badge st-running"><Icon name="flag" size={13} />Operator check</span>
        {prompt.cameraModel && <span className="muted small">{prompt.cameraModel} › {prompt.channel}</span>}
        <span className="spacer" />
        {left !== null && <span className="mono small" data-testid="seq-countdown" title="No answer in time: the step is skipped">{left} s</span>}
      </div>
      <div className="seq-prompt-row">
        <p className="seq-prompt-q">{prompt.message}</p>
        <div className="seq-prompt-actions">
          <button type="button" className="btn btn-pass" onClick={() => prompt.answer("pass")} data-testid="seq-pass"><Icon name="check" size={16} />Pass <kbd>P</kbd></button>
          <button type="button" className="btn btn-fail" onClick={() => prompt.answer("fail")} data-testid="seq-fail"><Icon name="x" size={16} />Fail <kbd>F</kbd></button>
        </div>
      </div>
      {sizes && (
        <div className="seq-prompt-image">
          <TileCanvas frame={live.frame} />
          {!live.frame && <span className="muted small">{live.error || "Waiting for the live image…"}</span>}
        </div>
      )}

    </section>
  );
}
