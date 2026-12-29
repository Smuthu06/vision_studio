/**
 * Review: finished test runs, after the bench has stopped. Works without Start and changes nothing
 * on the hardware. The list comes from the run folders under [logging] root (each with its run.json);
 * a run's DuckDB files are opened read-only by the Rust core (src-tauri/src/runs.rs), which answers
 * small, aggregated results: the page never reads raw rows of a long run.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { reviewCall } from "../platform";
import type { RunFile } from "../core/runFile";
import { Failures, FramesTab, I2cTab } from "./ReviewTabs";
import { inPick, streamLabel, useQuery, Loading, cell, clock, I2C_RECORDS, type Json, type Pick, type Stream, type Target} from "./reviewShared";
import { Icon } from "./icons";

export interface RunRow {
  folder: string; name: string; state: "recording" | "incomplete" | "finished";
  logFiles: number; bytes: number; hasSequenceResults: boolean; run: Partial<RunFile>;
}
interface RunList { root: string; exists: boolean; runs: RunRow[] }
interface Summary { channels: Array<{ model: string; channel: string }>; frames: number; drops: number; failures: number; failedTransactions: number; logErrors: number; badFiles: number }

const STATE_TEXT: Record<RunRow["state"], string> = { recording: "In progress", incomplete: "Incomplete", finished: "Finished" };
const STATE_HINT: Record<RunRow["state"], string> = {
  recording: "The backend is still writing this run's log: it opens here once logging ends",
  incomplete: "Logging never ended in Vision Studio (it was closed, or crashed): the run opens with what was written",
  finished: "",
};
const TABS = ["overview", "frames", "i2c", "failures", "sequence", "files"] as const;
type Tab = typeof TABS[number];
const TAB_TEXT: Record<Tab, string> = { overview: "Overview", frames: "Frames", i2c: "I2C", failures: "Failures", sequence: "Sequence", files: "Files" };
const parseLocal = (t?: string | null) => (t ? new Date(t.replace(" ", "T")).getTime() : NaN);
const duration = (a?: string | null, b?: string | null) => {
  const ms = parseLocal(b) - parseLocal(a);
  if (!Number.isFinite(ms) || ms < 0) return "";
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
};
const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);
/** The camera models that logged into a run, each with its channels. */
const camerasOf = (r: Partial<RunFile>) => (r.cameras?.length ? r.cameras : [{ cameraModel: r.cameraModel ?? "?", channels: r.channels ?? [] }]);
const camerasText = (r: Partial<RunFile>) => camerasOf(r).map((c) => `${c.cameraModel} · ${c.channels.join(", ")}`).join("  +  ");
const verdictText = (v?: string | null) => (v ? v[0].toUpperCase() + v.slice(1) : "");

export function ReviewPage({ hidden }: { hidden: boolean }) {
  const [list, setList] = useState<RunList | null>(null);
  const [error, setError] = useState("");
  const [root, setRoot] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "sequence" | "manual" | "problems">("all");
  const [picked, setPicked] = useState<string | null>(null);
  const [summaries, setSummaries] = useState<Record<string, Summary | "error">>({});
  const busy = useRef(false);

  const load = useCallback(async (at?: string) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const l = await reviewCall<RunList>("list", at ? { root: at } : {});
      setList(l);
      setRoot((r) => r || l.root);
      setError("");
    } catch (e) { setError((e as Error).message); } finally { busy.current = false; }
  }, []);
  useEffect(() => { if (!hidden) void load(root || undefined); }, [hidden]); // eslint-disable-line react-hooks/exhaustive-deps
  // a run that is still being written: look again every 5 s
  const recording = list?.runs.some((r) => r.state === "recording");
  useEffect(() => {
    if (hidden || !recording) return;
    const t = window.setInterval(() => void load(root || undefined), 5000);
    return () => window.clearInterval(t);
  }, [hidden, recording, root, load]);

  // the short results, one run after another (newest first)
  useEffect(() => {
    if (hidden || !list) return;
    let stop = false;
    void (async () => {
      for (const r of list.runs) {
        if (stop) return;
        if (r.state === "recording" || summaries[r.folder] !== undefined) continue;
        const s = await reviewCall<Summary>("summary", { folder: r.folder }).catch(() => "error" as const);
        if (!stop) setSummaries((m) => ({ ...m, [r.folder]: s }));
      }
    })();
    return () => { stop = true; };
  }, [hidden, list]); // eslint-disable-line react-hooks/exhaustive-deps

  const runs = useMemo(() => (list?.runs ?? []).filter((r) => {
    const s = summaries[r.folder];
    if (filter === "sequence" && r.run.mode !== "sequence") return false;
    if (filter === "manual" && r.run.mode === "sequence") return false;
    if (filter === "problems" && !(r.run.verdict === "failed" || r.run.verdict === "error" || (s && s !== "error" && (s.drops || s.failures || s.failedTransactions || s.badFiles)))) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [r.name, r.run.tester?.name, camerasText(r.run), r.run.label, r.run.sequence?.title, r.run.operator, r.run.startedAt]
      .some((x) => typeof x === "string" && x.toLowerCase().includes(q));
  }), [list, summaries, filter, query]);
  const current = list?.runs.find((r) => r.folder === picked) ?? null;

  return (
    <div className="review" hidden={hidden} data-testid="review">
      <aside className="review-list">
        <div className="review-head">
          <b>Test runs</b>
          <span className="spacer" />
          <button type="button" className="icon-btn" title="Look again" aria-label="Refresh" onClick={() => void load(root || undefined)} data-testid="review-refresh">
            <Icon name="refresh" size={15} /></button>
        </div>
        <form className="review-root" onSubmit={(e) => { e.preventDefault(); setSummaries({}); setPicked(null); void load(root); }}>
          <input value={root} onChange={(e) => setRoot(e.target.value)} aria-label="Run folders" title="Where the backend makes its run folders ([logging] root in the INI)"
            className="mono small" data-testid="review-root" />
        </form>
        <div className="review-tools">
          <input type="search" placeholder="Search tester, camera, channel, date…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search runs" />
          <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label="Show">
            <option value="all">All</option><option value="sequence">Sequences</option><option value="manual">Manual</option><option value="problems">With problems</option>
          </select>
        </div>
        {error && <div className="review-error" role="alert">{error}</div>}
        {list && !list.exists && <p className="muted small review-note">The folder does not exist yet: the backend makes it at the first Start logging.</p>}
        {list?.exists && !list.runs.length && <p className="muted small review-note">No runs yet. Each Start logging makes one, and Vision Studio writes its run.json.</p>}
        <ul className="review-runs" data-testid="review-runs">
          {runs.map((r) => {
            const s = summaries[r.folder];
            return (
              <li key={r.folder}>
                <button type="button" className={`review-run ${picked === r.folder ? "on" : ""}`} onClick={() => setPicked(r.folder)}
                  data-testid={`review-run-${r.name}`} data-state={r.state}>
                  <span className="review-run-top">
                    <b>{r.run.startedAt?.slice(0, 19) ?? r.name}</b>
                    <span className={`review-state st-${r.state}`} title={STATE_HINT[r.state]}>{STATE_TEXT[r.state]}</span>
                  </span>
                  <span className="small">{r.run.tester?.name ?? "?"} · {r.run.mode === "sequence" ? `Sequence ${r.run.sequence?.title ?? ""}` : "Manual"}
                    {r.run.verdict ? <> · <span className={`v-${r.run.verdict}`}>{r.run.mode === "sequence" ? verdictText(r.run.verdict) : `Sequence ${r.run.verdict}`}</span></> : null}</span>
                  <span className="muted small">{camerasText(r.run)}{r.run.endedAt ? ` · ${duration(r.run.startedAt, r.run.endedAt)}` : ""}</span>
                  {r.run.label && <span className="small review-label">{r.run.label}</span>}
                  <span className="muted small" data-testid="review-run-summary">
                    {r.state === "recording" ? "Logging…" : s === undefined ? "…" : s === "error" ? "Log could not be read"
                      : `${s.frames} frames · ${s.drops} dropped · ${s.failures} failed${s.badFiles ? ` · ${s.badFiles} file problem${s.badFiles > 1 ? "s" : ""}` : ""}`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>
      <section className="review-detail">
        {current ? <RunDetail key={`${current.folder}:${current.state}`} row={current}
          summary={summaries[current.folder] === "error" ? undefined : summaries[current.folder] as Summary | undefined} />
          : <div className="review-empty"><Icon name="activity" size={36} /><b>Choose a run</b>
            <p className="muted">Each Start logging is one run: its folder holds the backend's DuckDB log and Vision Studio's run.json.</p></div>}
      </section>
    </div>
  );
}

function RunDetail({ row, summary }: { row: RunRow; summary?: Summary }) {
  const [tab, setTab] = useState<Tab>(row.state === "recording" ? "files" : "overview");
  const tabs = TABS.filter((t) => t !== "sequence" || row.hasSequenceResults || row.run.mode === "sequence");
  const r = row.run;
  const [pick, setPick] = useState<Pick>({ model: "", channel: "" });
  /** from Frames to a failure, and back to the chart */
  const [target, setTarget] = useState<Target | null>(null);
  const show = (t: Target) => { setTarget(t); setPick((p) => (inPick(t, p) ? p : { model: t.model, channel: t.channel })); setTab(t.to); };
  // from the log; until that is read, from run.json
  const channels: Stream[] = summary?.channels ?? camerasOf(r).flatMap((c) => c.channels.map((channel) => ({ model: c.cameraModel, channel })));
  const several = new Set(channels.map((c) => c.model)).size > 1;
  return (
    <div className="review-run-detail" data-testid="review-detail">
      <div className="review-detail-head">
        <div>
          <span className="muted small mono">{row.folder}</span>
          <h2>{r.tester?.name ?? row.name} · {camerasOf(r).map((c) => c.cameraModel).join(" + ")}</h2>
          <span className="small">{r.startedAt?.slice(0, 19)}{r.endedAt ? ` – ${r.endedAt.slice(11, 19)} (${duration(r.startedAt, r.endedAt)})` : ""}
            {" · "}{r.mode === "sequence" ? `Sequence ${r.sequence?.title ?? ""} v${r.sequence?.version ?? ""}` : "Manual session"}</span>
        </div>
        <span className="spacer" />
        {r.verdict && <span className={`review-verdict v-${r.verdict}`} data-testid="review-verdict" title="Result of the sequence's own steps and checks. Failed samples of the log are counted in Failures.">Sequence {r.verdict}</span>}
        <span className={`review-state st-${row.state}`} title={STATE_HINT[row.state]} data-testid="review-state">{STATE_TEXT[row.state]}</span>
      </div>
      {row.state !== "finished" && <div className={`review-banner st-${row.state}`} data-testid="review-banner">{STATE_HINT[row.state]}</div>}
      {row.state !== "recording" && channels.length > 1 && <ChannelPick channels={channels} pick={pick} onPick={setPick} />}
      <div className="review-tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => { setTarget(null); setTab(t); }}
            disabled={row.state === "recording" && t !== "files"} data-testid={`review-tab-${t}`}>{TAB_TEXT[t]}{t === "failures" && summary && summary.failures > 0 && <span className="review-count">{summary.failures > 999 ? "999+" : summary.failures}</span>}</button>
        ))}
      </div>
      <div className="review-body">
        {tab === "overview" && <Overview row={row} pick={pick} several={several} />}
        {tab === "frames" && <FramesTab folder={row.folder} pick={pick} several={several} target={target} onShow={show} />}
        {tab === "i2c" && <I2cTab folder={row.folder} pick={pick} several={several} />}
        {tab === "failures" && <Failures folder={row.folder} pick={pick} several={several} target={target} onShow={show} />}
        {tab === "sequence" && <SequenceTab folder={row.folder} pick={pick} several={several} />}
        {tab === "files" && <Files folder={row.folder} recording={row.state === "recording"} />}
      </div>
    </div>
  );
}

/** Camera model and channel for every tab: All, one camera model, or one of its channels. */
function ChannelPick({ channels, pick, onPick }: { channels: Stream[]; pick: Pick; onPick: (p: Pick) => void }) {
  const models = [...new Set(channels.map((c) => c.model))];
  const button = (label: string, p: Pick, title: string) => {
    const on = pick.model === p.model && pick.channel === p.channel;
    return <button key={`${p.model}/${p.channel}`} type="button" aria-pressed={on} className={on ? "on" : ""} title={title} onClick={() => onPick(p)}
      data-testid={`review-pick-${p.model || "all"}${p.channel ? `-${p.channel}` : ""}`}>{label}</button>;
  };
  return (
    <div className="review-pick" data-testid="review-pick" role="group" aria-label="Camera model and channel">
      <span className="seg">{button("All", { model: "", channel: "" }, "Every camera model and channel")}</span>
      {models.map((m) => (
        <span key={m} className="review-pick-model">
          {models.length > 1 && <span className="seg">{button(m || "(no camera model)", { model: m, channel: "" }, `All channels of ${m}`)}</span>}
          <span className="seg">{channels.filter((c) => c.model === m).map((c) => button(c.channel || "(no name)", { model: m, channel: c.channel }, `${m} › ${c.channel}`))}</span>
        </span>
      ))}
    </div>
  );
}

function Overview({ row, pick, several }: { row: RunRow; pick: Pick; several: boolean }) {
  const q = useQuery<Json>("overview", { folder: row.folder }, [row.folder]);
  const o = q.data;
  const r = row.run;
  const be = (r.versions?.backend ?? {}) as Json;
  const channels = ((o?.channels ?? []) as Json[]).filter((c) => inPick(c, pick));
  // one line per record type, over the chosen channels
  const i2c = I2C_RECORDS.map(([record, label]) => {
    const own = ((o?.i2c ?? []) as Json[]).filter((x) => x.record === record && inPick(x, pick));
    const sum = (k: string) => own.reduce((n, x) => n + Number(x[k] ?? 0), 0);
    return { record, label, rows: sum("rows"), failed: sum("failed"), channels: own.length };
  }).filter((x) => x.rows);
  const name = (c: Json) => streamLabel(c, several);
  const temps = ((o?.temperatures ?? []) as Json[]).filter((c) => inPick(c, pick));
  const counters = ((o?.errorCounters ?? []) as Json[]).filter((c) => inPick(c, pick));
  return (
    <div className="review-overview">
      <dl className="review-facts" data-testid="review-facts">
        <dt>Tester</dt><dd>{r.tester?.name}{r.tester?.file ? <span className="muted"> ({r.tester.file})</span> : null}</dd>
        <dt>Project</dt><dd>{r.project?.name ?? "–"}</dd>
        <dt>Mode</dt><dd>{r.mode === "sequence" ? "Sequence" : "Manual session"}</dd>
        {r.sequence && <><dt>Sequence</dt><dd>{r.sequence.title} · {r.sequence.sequenceId} v{r.sequence.version}{r.sequence.file ? ` · ${r.sequence.file}` : ""}
          {r.sequence.gitCommit ? <span className="mono small"> · git {r.sequence.gitCommit.slice(0, 10)}{r.sequence.gitCommit.endsWith("+changes") ? " + changes" : ""}</span> : null}</dd></>}
        <dt>Operator</dt><dd>{r.operator ?? "–"}</dd>
        <dt>Channels</dt><dd>{camerasOf(r).map((c) => <div key={c.cameraModel}>{c.cameraModel} · {c.channels.join(", ")}</div>)}</dd>
        <dt>Versions</dt><dd>Vision Studio {r.versions?.visionStudio ?? "?"}{Object.entries(be).map(([k, v]) => ` · ${k} ${String(v)}`).join("")}</dd>
        {r.endReason && <><dt>Ended</dt><dd>{r.endReason}</dd></>}
      </dl>
      <Loading error={q.error} loading={q.loading} />
      {o && <>
        <h3>Channels</h3>
        <table className="review-table" data-testid="review-channels">
          <thead><tr><th>Channel</th><th>Frames</th><th>FPS avg</th><th>min … max</th><th>Size</th><th>Failed</th><th>Dropped (FPGA)</th><th>Dropped (EL)</th><th>From – to</th></tr></thead>
          <tbody>{channels.map((c) => (
            <tr key={name(c)} data-testid={`review-ch-${name(c)}`}>
              <td>{name(c)}</td><td>{cell(c.frames)}</td><td>{cell(c.fps_avg)}</td><td>{cell(c.fps_min)} … {cell(c.fps_max)}</td>
              <td>{cell(c.width)} × {cell(c.height)}</td>
              <td className={Number(c.failed) ? "bad" : ""} data-field="failed">{cell(c.failed)}</td>
              <td className={Number(c.fpga_drops) ? "bad" : ""} data-field="fpga-drops">{cell(c.fpga_drops)}</td>
              <td className={Number(c.el_drops) ? "bad" : ""} data-field="el-drops">{cell(c.el_drops)}</td>
              <td className="mono small">{typeof c.first === "number" ? `${clock(c.first)} – ${clock(Number(c.last))}` : ""}</td>
            </tr>))}
            {!channels.length && <tr><td colSpan={9} className="muted">No frame records in the log</td></tr>}
          </tbody>
        </table>
        <h3>I2C</h3>
        <table className="review-table" data-testid="review-i2c-summary">
          <thead><tr><th>Records</th><th>Rows</th><th>Failed</th><th>Channels</th></tr></thead>
          <tbody>{i2c.map((x) => <tr key={x.record}><td>{x.label}</td>
            <td>{cell(x.rows)}</td><td className={x.failed ? "bad" : ""}>{cell(x.failed)}</td><td>{cell(x.channels)}</td></tr>)}
            {!i2c.length && <tr><td colSpan={4} className="muted">No I2C records in the log</td></tr>}</tbody>
        </table>
        {counters.length > 0 && <table className="review-table">
          <thead><tr><th>Error counter</th><th>Channel</th><th>First</th><th>Last</th><th>Rise</th></tr></thead>
          <tbody>{counters.map((c, i) => <tr key={i}><td>{String(c.name)}</td><td>{name(c)}</td><td>{cell(c.first)}</td><td>{cell(c.last)}</td>
            <td className={Number(c.increase) > 0 ? "bad" : ""}>{cell(c.increase)}</td></tr>)}</tbody>
        </table>}
        {temps.length > 0 && <table className="review-table">
          <thead><tr><th>Temperature</th><th>Channel</th><th>min</th><th>avg</th><th>max</th><th>Limits</th></tr></thead>
          <tbody>{temps.map((t, i) => {
            const out = (t.max_limit !== null && Number(t.max) > Number(t.max_limit)) || (t.min_limit !== null && Number(t.min) < Number(t.min_limit));
            return <tr key={i}><td>{String(t.name)}</td><td>{name(t)}</td><td>{cell(t.min)}</td><td>{cell(t.avg)}</td><td className={out ? "bad" : ""}>{cell(t.max)} {String(t.units ?? "")}</td>
              <td>{t.min_limit !== null || t.max_limit !== null ? `${cell(t.min_limit)} … ${cell(t.max_limit)}` : "–"}</td></tr>;
          })}</tbody>
        </table>}
        <p className="small">Logger errors: <b>{cell(o.logErrors)}</b></p>
      </>}
    </div>
  );
}

function SequenceTab({ folder, pick, several }: { folder: string; pick: Pick; several: boolean }) {
  const q = useQuery<{ run: Json; steps: Json[]; checks: Json[]; decisions: Json[] } | null>("sequence", { folder }, [folder]);
  if (q.error || q.loading) return <Loading error={q.error} loading={q.loading} />;
  if (!q.data) return <p className="muted">No sequence results in this folder (sequence_results.duckdb): the sequence did not end in Vision Studio.</p>;
  const { checks, decisions } = q.data;
  const cam = (s: Json) => ({ model: String(s.camera_model ?? ""), channel: String(s.channel ?? "") });
  // a step without a camera model (Wait, a question) belongs to every one; one without a channel to the whole camera model
  const steps = q.data.steps.filter((s) => { const c = cam(s); return !c.model || ((!pick.model || c.model === pick.model) && (!pick.channel || !c.channel || c.channel === pick.channel)); });
  return (
    <div>
      <table className="review-table" data-testid="review-steps">
        <thead><tr><th>#</th><th>Step</th><th>Channel</th><th>Feature</th><th>Status</th><th>Message</th><th>Checks</th></tr></thead>
        <tbody>{steps.map((s) => {
          const own = checks.filter((c) => c.step_id === s.step_id);
          return <tr key={String(s.step_no)} className={s.status === "failed" || s.status === "error" ? "bad" : ""} data-step={String(s.step_id)}>
            <td>{s.cleanup ? "" : String(s.step_no)}</td><td>{String(s.title)}{s.requirement_id ? <span className="muted small"> · {String(s.requirement_id)}</span> : null}</td>
            <td data-field="channel">{cam(s).model ? (cam(s).channel ? streamLabel(cam(s), several) : several ? `${cam(s).model} › all` : "All") : ""}</td><td>{String(s.feature)}</td><td className={`st-${String(s.status)}`}>{String(s.status)}</td><td className="small">{String(s.message ?? "")}</td>
            <td className="small">{own.map((c) => `${String(c.name)} ${cell(c.value)}${c.unit ? ` ${String(c.unit)}` : ""}${c.limit_text ? ` (${String(c.limit_text)})` : ""}${c.ok === false ? " NOK" : ""}`).join(" · ")}</td>
          </tr>;
        })}</tbody>
      </table>
      {steps.length < q.data.steps.length && <p className="muted small">{q.data.steps.length - steps.length} step(s) of other channels are hidden.</p>}
      {decisions.length > 0 && <>
        <h3>Operator decisions</h3>
        <table className="review-table" data-testid="review-decisions">
          <thead><tr><th>Time</th><th>Step</th><th>Question</th><th>Answer</th></tr></thead>
          <tbody>{decisions.map((d, i) => <tr key={i}><td className="mono small">{String(d.answered_at ?? "")}</td><td>{String(d.step_id)}</td><td>{String(d.question)}</td><td>{String(d.answer)}</td></tr>)}</tbody>
        </table>
      </>}
    </div>
  );
}

function Files({ folder, recording }: { folder: string; recording: boolean }) {
  const q = useQuery<Json[]>("files", { folder }, [folder]);
  return (
    <div>
      {recording && <p className="small">The newest file is still being written by the backend, so it shows as locked; the run opens once logging ends.</p>}
      <Loading error={q.error} loading={q.loading} />
      {q.data && <table className="review-table" data-testid="review-files">
        <thead><tr><th>File</th><th>Size</th><th>State</th><th>Rows</th><th>From – to</th></tr></thead>
        <tbody>{q.data.map((f) => (
          <tr key={String(f.name)} className={f.state === "damaged" || f.state === "missing" ? "bad" : ""} data-state={String(f.state)} data-file={String(f.name)}>
            <td className="mono small">{String(f.name)}</td><td>{bytes(Number(f.bytes ?? 0))}</td>
            <td className="wrap" title={String(f.message ?? "")}>{({ ok: "OK", locked: "Being written", damaged: "Damaged", missing: "Missing" } as Record<string, string>)[String(f.state)] ?? String(f.state)}
              {f.message ? <span className="muted small"> – {String(f.message).slice(0, 120)}</span> : null}</td>
            <td>{cell(f.rows)}</td><td className="mono small">{f.first ? `${String(f.first)} – ${String(f.last).slice(11)}` : ""}</td>
          </tr>))}</tbody>
      </table>}
    </div>
  );
}
