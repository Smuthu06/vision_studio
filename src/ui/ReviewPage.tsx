/**
 * Review: finished test runs, after the bench has stopped. Works without Start and changes nothing
 * on the hardware. The list comes from the run folders under [logging] root (each with its run.json);
 * a run's DuckDB files are opened read-only by the Rust core (src-tauri/src/runs.rs), which answers
 * small, aggregated results: the page never reads raw rows of a long run.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { reviewCall } from "../platform";
import type { RunFile } from "../core/runFile";
import { Icon } from "./icons";

type Json = Record<string, unknown>;
export interface RunRow {
  folder: string; name: string; state: "recording" | "incomplete" | "finished";
  logFiles: number; bytes: number; hasSequenceResults: boolean; run: Partial<RunFile>;
}
interface RunList { root: string; exists: boolean; runs: RunRow[] }
interface Summary { channels: string[]; frames: number; drops: number; failedI2c: number; logErrors: number; badFiles: number }
interface Series { channel: string; name: string; points: Array<[number, number | null, number | null, number | null]> }
interface Table { columns: string[]; rows: unknown[][]; total?: number }

const STATE_TEXT: Record<RunRow["state"], string> = { recording: "In progress", incomplete: "Incomplete", finished: "Finished" };
const STATE_HINT: Record<RunRow["state"], string> = {
  recording: "The backend is still writing this run's log: it opens here once logging ends",
  incomplete: "Logging never ended in Vision Studio (it was closed, or crashed): the run opens with what was written",
  finished: "",
};
const TABS = ["overview", "frames", "i2c", "errors", "sequence", "files"] as const;
type Tab = typeof TABS[number];
const TAB_TEXT: Record<Tab, string> = { overview: "Overview", frames: "Frames", i2c: "I2C", errors: "Errors", sequence: "Sequence", files: "Files" };
const I2C_RECORDS = [["I2C_RegisterMonitor", "Register monitoring"], ["I2C_Error_Count", "Error counters"], ["I2C_Temperature", "Temperature"],
  ["I2C_Transaction", "Transactions"]] as const;
const FRAME_SIGNALS = ["FPS", "Frame Counter", "EL Frame Counter", "Width", "Height"];
const COLORS = ["#4f8ff7", "#f2994a", "#27ae60", "#bb6bd9", "#eb5757", "#2d9cdb", "#f2c94c", "#9b51e0"];

const parseLocal = (t?: string | null) => (t ? new Date(t.replace(" ", "T")).getTime() : NaN);
const duration = (a?: string | null, b?: string | null) => {
  const ms = parseLocal(b) - parseLocal(a);
  if (!Number.isFinite(ms) || ms < 0) return "";
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
};
const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);
/** DuckDB's epoch_ms of a local timestamp without zone: shown as written (UTC fields) */
const clock = (ms: number) => new Date(ms).toISOString().slice(11, 19);
const cell = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : String(v));
const verdictText = (v?: string | null) => (v ? v[0].toUpperCase() + v.slice(1) : "");

export function ReviewPage({ hidden, toast }: { hidden: boolean; toast: (t: string, kind?: "info" | "error") => void }) {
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
    if (filter === "problems" && !(r.run.verdict === "failed" || r.run.verdict === "error" || (s && s !== "error" && (s.drops || s.failedI2c || s.badFiles)))) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [r.name, r.run.tester?.name, r.run.cameraModel, r.run.label, r.run.sequence?.title, r.run.operator, r.run.startedAt, ...(r.run.channels ?? [])]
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
                    {r.run.verdict ? <> · <span className={`v-${r.run.verdict}`}>{verdictText(r.run.verdict)}</span></> : null}</span>
                  <span className="muted small">{r.run.cameraModel} · {(r.run.channels ?? []).join(", ")}{r.run.endedAt ? ` · ${duration(r.run.startedAt, r.run.endedAt)}` : ""}</span>
                  {r.run.label && <span className="small review-label">{r.run.label}</span>}
                  <span className="muted small" data-testid="review-run-summary">
                    {r.state === "recording" ? "Logging…" : s === undefined ? "…" : s === "error" ? "Log could not be read"
                      : `${s.frames} frames · ${s.drops} dropped · ${s.failedI2c} failed I2C${s.badFiles ? ` · ${s.badFiles} file problem${s.badFiles > 1 ? "s" : ""}` : ""}`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>
      <section className="review-detail">
        {current ? <RunDetail key={`${current.folder}:${current.state}`} row={current} toast={toast} />
          : <div className="review-empty"><Icon name="activity" size={36} /><b>Choose a run</b>
            <p className="muted">Each Start logging is one run: its folder holds the backend's DuckDB log and Vision Studio's run.json.</p></div>}
      </section>
    </div>
  );
}

function RunDetail({ row, toast }: { row: RunRow; toast: (t: string, kind?: "info" | "error") => void }) {
  const [tab, setTab] = useState<Tab>(row.state === "recording" ? "files" : "overview");
  const tabs = TABS.filter((t) => t !== "sequence" || row.hasSequenceResults || row.run.mode === "sequence");
  const r = row.run;
  return (
    <div className="review-run-detail" data-testid="review-detail">
      <div className="review-detail-head">
        <div>
          <span className="muted small mono">{row.folder}</span>
          <h2>{r.tester?.name ?? row.name} · {r.cameraModel}</h2>
          <span className="small">{r.startedAt?.slice(0, 19)}{r.endedAt ? ` – ${r.endedAt.slice(11, 19)} (${duration(r.startedAt, r.endedAt)})` : ""}
            {" · "}{r.mode === "sequence" ? `Sequence ${r.sequence?.title ?? ""} v${r.sequence?.version ?? ""}` : "Manual session"}</span>
        </div>
        <span className="spacer" />
        {r.verdict && <span className={`review-verdict v-${r.verdict}`} data-testid="review-verdict">{verdictText(r.verdict)}</span>}
        <span className={`review-state st-${row.state}`} title={STATE_HINT[row.state]} data-testid="review-state">{STATE_TEXT[row.state]}</span>
      </div>
      {row.state !== "finished" && <div className={`review-banner st-${row.state}`} data-testid="review-banner">{STATE_HINT[row.state]}</div>}
      <div className="review-tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}
            disabled={row.state === "recording" && t !== "files"} data-testid={`review-tab-${t}`}>{TAB_TEXT[t]}</button>
        ))}
      </div>
      <div className="review-body">
        {tab === "overview" && <Overview row={row} toast={toast} />}
        {tab === "frames" && <Frames folder={row.folder} />}
        {tab === "i2c" && <I2c folder={row.folder} channels={r.channels ?? []} />}
        {tab === "errors" && <Errors folder={row.folder} />}
        {tab === "sequence" && <SequenceTab folder={row.folder} />}
        {tab === "files" && <Files folder={row.folder} recording={row.state === "recording"} />}
      </div>
    </div>
  );
}

/** One Review query, loaded when the tab opens (again when `deps` change). */
function useQuery<T>(op: string, args: Json, deps: unknown[]): { data: T | null; error: string; loading: boolean } {
  const [st, setSt] = useState<{ data: T | null; error: string; loading: boolean }>({ data: null, error: "", loading: true });
  useEffect(() => {
    let live = true;
    setSt((s) => ({ ...s, loading: true }));
    reviewCall<T>(op, args).then((data) => live && setSt({ data, error: "", loading: false }), (e) => live && setSt({ data: null, error: (e as Error).message, loading: false }));
    return () => { live = false; };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return st;
}

function Loading({ error, loading }: { error: string; loading: boolean }) {
  if (error) return <div className="review-error" role="alert">{error}</div>;
  return loading ? <p className="muted small"><Icon name="spinner" size={13} className="spin" /> Reading the log…</p> : null;
}

function Overview({ row }: { row: RunRow; toast: (t: string, kind?: "info" | "error") => void }) {
  const q = useQuery<Json>("overview", { folder: row.folder }, [row.folder]);
  const o = q.data;
  const r = row.run;
  const be = (r.versions?.backend ?? {}) as Json;
  const channels = (o?.channels ?? []) as Json[];
  const i2c = (o?.i2c ?? []) as Json[];
  const temps = (o?.temperatures ?? []) as Json[];
  const counters = (o?.errorCounters ?? []) as Json[];
  return (
    <div className="review-overview">
      <dl className="review-facts" data-testid="review-facts">
        <dt>Tester</dt><dd>{r.tester?.name}{r.tester?.file ? <span className="muted"> ({r.tester.file})</span> : null}</dd>
        <dt>Project</dt><dd>{r.project?.name ?? "–"}</dd>
        <dt>Mode</dt><dd>{r.mode === "sequence" ? "Sequence" : "Manual session"}</dd>
        {r.sequence && <><dt>Sequence</dt><dd>{r.sequence.title} · {r.sequence.sequenceId} v{r.sequence.version}{r.sequence.file ? ` · ${r.sequence.file}` : ""}
          {r.sequence.gitCommit ? <span className="mono small"> · git {r.sequence.gitCommit.slice(0, 10)}{r.sequence.gitCommit.endsWith("+changes") ? " + changes" : ""}</span> : null}</dd></>}
        <dt>Operator</dt><dd>{r.operator ?? "–"}</dd>
        <dt>Channels</dt><dd>{r.cameraModel} · {(r.channels ?? []).join(", ")}</dd>
        <dt>Versions</dt><dd>Vision Studio {r.versions?.visionStudio ?? "?"}{Object.entries(be).map(([k, v]) => ` · ${k} ${String(v)}`).join("")}</dd>
        {r.endReason && <><dt>Ended</dt><dd>{r.endReason}</dd></>}
      </dl>
      <Loading error={q.error} loading={q.loading} />
      {o && <>
        <h3>Channels</h3>
        <table className="review-table" data-testid="review-channels">
          <thead><tr><th>Channel</th><th>Frames</th><th>FPS avg</th><th>min … max</th><th>Size</th><th>Dropped (FPGA)</th><th>Dropped (EL)</th><th>From – to</th></tr></thead>
          <tbody>{channels.map((c) => (
            <tr key={String(c.channel)} data-testid={`review-ch-${String(c.channel)}`}>
              <td>{String(c.channel) || "(no name)"}</td><td>{cell(c.frames)}</td><td>{cell(c.fps_avg)}</td><td>{cell(c.fps_min)} … {cell(c.fps_max)}</td>
              <td>{cell(c.width)} × {cell(c.height)}</td>
              <td className={Number(c.fpga_drops) ? "bad" : ""} data-field="fpga-drops">{cell(c.fpga_drops)}</td>
              <td className={Number(c.el_drops) ? "bad" : ""} data-field="el-drops">{cell(c.el_drops)}</td>
              <td className="mono small">{typeof c.first === "number" ? `${clock(c.first)} – ${clock(Number(c.last))}` : ""}</td>
            </tr>))}
            {!channels.length && <tr><td colSpan={8} className="muted">No frame records in the log</td></tr>}
          </tbody>
        </table>
        <h3>I2C</h3>
        <table className="review-table" data-testid="review-i2c-summary">
          <thead><tr><th>Records</th><th>Rows</th><th>Failed</th><th>Channels</th></tr></thead>
          <tbody>{i2c.map((x) => <tr key={String(x.record)}><td>{I2C_RECORDS.find(([k]) => k === x.record)?.[1] ?? String(x.record)}</td>
            <td>{cell(x.rows)}</td><td className={Number(x.failed) ? "bad" : ""}>{cell(x.failed)}</td><td>{cell(x.channels)}</td></tr>)}
            {!i2c.length && <tr><td colSpan={4} className="muted">No I2C records in the log</td></tr>}</tbody>
        </table>
        {counters.length > 0 && <table className="review-table">
          <thead><tr><th>Error counter</th><th>Channel</th><th>First</th><th>Last</th><th>Rise</th></tr></thead>
          <tbody>{counters.map((c, i) => <tr key={i}><td>{String(c.name)}</td><td>{String(c.channel)}</td><td>{cell(c.first)}</td><td>{cell(c.last)}</td>
            <td className={Number(c.increase) > 0 ? "bad" : ""}>{cell(c.increase)}</td></tr>)}</tbody>
        </table>}
        {temps.length > 0 && <table className="review-table">
          <thead><tr><th>Temperature</th><th>Channel</th><th>min</th><th>avg</th><th>max</th><th>Limits</th></tr></thead>
          <tbody>{temps.map((t, i) => {
            const out = (t.max_limit !== null && Number(t.max) > Number(t.max_limit)) || (t.min_limit !== null && Number(t.min) < Number(t.min_limit));
            return <tr key={i}><td>{String(t.name)}</td><td>{String(t.channel)}</td><td>{cell(t.min)}</td><td>{cell(t.avg)}</td><td className={out ? "bad" : ""}>{cell(t.max)} {String(t.units ?? "")}</td>
              <td>{t.min_limit !== null || t.max_limit !== null ? `${cell(t.min_limit)} … ${cell(t.max_limit)}` : "–"}</td></tr>;
          })}</tbody>
        </table>}
        <p className="small">Logger errors: <b>{cell(o.logErrors)}</b></p>
      </>}
    </div>
  );
}

/** Lines over time, one per channel; drag across it to zoom. */
function Chart({ series, onZoom, height = 220, testid }: { series: Series[]; onZoom?: (a: number, b: number) => void; height?: number; testid?: string }) {
  const W = 900, H = height, L = 56, R = 12, T = 10, B = 26;
  const pts = series.flatMap((s) => s.points);
  const [drag, setDrag] = useState<{ a: number; b: number } | null>(null);
  if (!pts.length) return <p className="muted small">Nothing to draw</p>;
  const x0 = Math.min(...pts.map((p) => p[0])), x1 = Math.max(...pts.map((p) => p[0]));
  const ys = pts.flatMap((p) => [p[2], p[3]]).filter((v): v is number => typeof v === "number");
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (y0 === y1) { y0 -= 1; y1 += 1; }
  const pad = (y1 - y0) * 0.08; y0 -= pad; y1 += pad;
  const sx = (x: number) => L + ((x - x0) / Math.max(1, x1 - x0)) * (W - L - R);
  const sy = (y: number) => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);
  const ux = (px: number) => x0 + ((px - L) / (W - L - R)) * (x1 - x0);
  const toSvg = (e: React.PointerEvent<SVGSVGElement>) => { const b = e.currentTarget.getBoundingClientRect(); return ((e.clientX - b.left) / b.width) * W; };
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => y0 + f * (y1 - y0));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="review-chart" data-testid={testid} role="img" aria-label="Chart"
      onPointerDown={onZoom ? (e) => { const x = toSvg(e); setDrag({ a: x, b: x }); e.currentTarget.setPointerCapture(e.pointerId); } : undefined}
      onPointerMove={drag ? (e) => setDrag({ ...drag, b: toSvg(e) }) : undefined}
      onPointerUp={drag ? () => { const [a, b] = [Math.min(drag.a, drag.b), Math.max(drag.a, drag.b)]; setDrag(null); if (b - a > 8 && onZoom) onZoom(Math.round(ux(a)), Math.round(ux(b))); } : undefined}>
      {ticks.map((t, i) => <g key={i}><line x1={L} x2={W - R} y1={sy(t)} y2={sy(t)} className="grid" /><text x={L - 6} y={sy(t) + 4} textAnchor="end">{Math.abs(t) >= 1000 ? t.toFixed(0) : t.toFixed(2)}</text></g>)}
      <text x={L} y={H - 6}>{clock(x0)}</text><text x={W - R} y={H - 6} textAnchor="end">{clock(x1)}</text>
      {series.map((s, i) => {
        const c = COLORS[i % COLORS.length];
        const line = s.points.filter((p) => p[1] !== null).map((p) => `${sx(p[0]).toFixed(1)},${sy(p[1] as number).toFixed(1)}`).join(" ");
        const band = s.points.filter((p) => p[2] !== null && p[3] !== null);
        const area = band.length > 1 ? `${band.map((p) => `${sx(p[0]).toFixed(1)},${sy(p[3] as number).toFixed(1)}`).join(" ")} ${band.slice().reverse().map((p) => `${sx(p[0]).toFixed(1)},${sy(p[2] as number).toFixed(1)}`).join(" ")}` : "";
        return <g key={`${s.channel}/${s.name}`} data-channel={s.channel}>{area && <polygon points={area} fill={c} opacity={0.15} />}<polyline points={line} fill="none" stroke={c} strokeWidth={1.5} /></g>;
      })}
      {drag && <rect x={Math.min(drag.a, drag.b)} y={T} width={Math.abs(drag.b - drag.a)} height={H - T - B} className="brush" />}
    </svg>
  );
}

function Legend({ series }: { series: Series[] }) {
  return <div className="review-legend">{series.map((s, i) => <span key={`${s.channel}/${s.name}`}><i style={{ background: COLORS[i % COLORS.length] }} />{s.channel || "(no name)"}{s.name && series.some((x) => x.name !== s.name) ? ` ${s.name}` : ""}</span>)}</div>;
}

function Frames({ folder }: { folder: string }) {
  const [signal, setSignal] = useState("FPS");
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const q = useQuery<{ series: Series[] }>("frames", { folder, points: 600, ...(zoom ? { from: zoom[0], to: zoom[1] } : {}) }, [folder, zoom?.[0], zoom?.[1]]);
  const d = useQuery<{ totals: Json[]; events: Json[] }>("drops", { folder, limit: 500 }, [folder]);
  const series = (q.data?.series ?? []).filter((s) => s.name === signal);
  return (
    <div>
      <div className="review-row">
        <div className="seg" role="radiogroup" aria-label="Signal">
          {FRAME_SIGNALS.map((s) => <button key={s} type="button" role="radio" aria-checked={signal === s} className={signal === s ? "on" : ""} onClick={() => setSignal(s)}>{s}</button>)}
        </div>
        <span className="spacer" />
        {zoom ? <button type="button" className="btn btn-sm" onClick={() => setZoom(null)} data-testid="review-unzoom">Whole run</button> : <span className="muted small">Drag across the chart to zoom</span>}
      </div>
      <Loading error={q.error} loading={q.loading} />
      {q.data && <><Chart series={series} onZoom={(a, b) => setZoom([a, b])} testid="review-frame-chart" /><Legend series={series} /></>}
      <h3>Frame drops</h3>
      <p className="muted small">A jump of a channel's FPGA or EL frame counter by more than 1 is a dropped frame.</p>
      <Loading error={d.error} loading={d.loading} />
      {d.data && <>
        <table className="review-table" data-testid="review-drop-totals">
          <thead><tr><th>Channel</th><th>Counter</th><th>Jumps</th><th>Frames dropped</th></tr></thead>
          <tbody>{d.data.totals.map((t, i) => <tr key={i}><td>{String(t.channel)}</td><td>{String(t.signal)}</td><td>{cell(t.gaps)}</td><td className={Number(t.dropped) ? "bad" : ""}>{cell(t.dropped)}</td></tr>)}</tbody>
        </table>
        {d.data.events.length > 0 && <table className="review-table" data-testid="review-drops">
          <thead><tr><th>Time</th><th>Channel</th><th>Counter</th><th>From</th><th>To</th><th>Dropped</th></tr></thead>
          <tbody>{d.data.events.slice(0, 200).map((e, i) => <tr key={i}><td className="mono small">{String(e.time)}</td><td>{String(e.channel)}</td><td>{String(e.signal)}</td>
            <td>{cell(e.before)}</td><td>{cell(e.after)}</td><td>{cell(e.dropped)}</td></tr>)}</tbody>
        </table>}
      </>}
    </div>
  );
}

function I2c({ folder, channels }: { folder: string; channels: string[] }) {
  const [record, setRecord] = useState<string>("I2C_RegisterMonitor");
  const [channel, setChannel] = useState("");
  const [page, setPage] = useState(0);
  const PAGE = 200;
  useEffect(() => setPage(0), [record, channel]);
  const q = useQuery<Table>("i2c", { folder, record, channel, limit: PAGE, offset: page * PAGE }, [folder, record, channel, page]);
  const t = useQuery<{ series: Series[] }>("temperatures", { folder, points: 300 }, [folder, record === "I2C_Temperature"]);
  const total = Number(q.data?.total ?? 0);
  return (
    <div>
      <div className="review-row">
        <div className="seg" role="radiogroup" aria-label="Records">
          {I2C_RECORDS.map(([k, label]) => <button key={k} type="button" role="radio" aria-checked={record === k} className={record === k ? "on" : ""} onClick={() => setRecord(k)}
            data-testid={`review-i2c-${k}`}>{label}</button>)}
        </div>
        <select value={channel} onChange={(e) => setChannel(e.target.value)} aria-label="Channel">
          <option value="">All channels</option>{channels.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      {record === "I2C_Temperature" && t.data && (t.data.series.length ? <><Chart series={t.data.series.filter((s) => !channel || s.channel === channel)} height={180} testid="review-temp-chart" />
        <Legend series={t.data.series.filter((s) => !channel || s.channel === channel)} /></> : null)}
      <Loading error={q.error} loading={q.loading} />
      {q.data && <>
        <DataTable table={q.data} testid="review-i2c-table" bad={(row, cols) => row[cols.indexOf("status")] === "Failed"} />
        <div className="review-row small">
          <span className="muted">{total ? `${page * PAGE + 1}–${Math.min(total, (page + 1) * PAGE)} of ${total}, newest first` : "No rows"}</span>
          <span className="spacer" />
          <button type="button" className="btn btn-sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</button>
          <button type="button" className="btn btn-sm" disabled={(page + 1) * PAGE >= total} onClick={() => setPage(page + 1)}>Older</button>
        </div>
      </>}
    </div>
  );
}

function DataTable({ table, testid, bad }: { table: Table; testid?: string; bad?: (row: unknown[], cols: string[]) => boolean }) {
  return (
    <div className="review-scroll">
      <table className="review-table" data-testid={testid}>
        <thead><tr>{table.columns.map((c) => <th key={c}>{c.replace(/_/g, " ")}</th>)}</tr></thead>
        <tbody>{table.rows.map((r, i) => <tr key={i} className={bad?.(r, table.columns) ? "bad" : ""}>{r.map((v, j) => <td key={j}>{cell(v)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function Errors({ folder }: { folder: string }) {
  const q = useQuery<Table>("errors", { folder, limit: 2000 }, [folder]);
  const d = useQuery<{ totals: Json[] }>("drops", { folder, limit: 1 }, [folder]);
  const dropped = (d.data?.totals ?? []).filter((t) => Number(t.dropped) > 0);
  return (
    <div>
      <h3>Frame errors</h3>
      {dropped.length ? <ul className="review-groups" data-testid="review-frame-errors">{dropped.map((t, i) =>
        <li key={i}><b>{String(t.channel)}</b> · {String(t.signal)}: {cell(t.dropped)} frame(s) dropped in {cell(t.gaps)} jump(s)</li>)}</ul>
        : <p className="muted small">No dropped frames</p>}
      <h3>Logger errors</h3>
      <Loading error={q.error} loading={q.loading} />
      {q.data && (q.data.rows.length ? <DataTable table={q.data} testid="review-log-errors" /> : <p className="muted small">The log has no error messages</p>)}
    </div>
  );
}

function SequenceTab({ folder }: { folder: string }) {
  const q = useQuery<{ run: Json; steps: Json[]; checks: Json[]; decisions: Json[] } | null>("sequence", { folder }, [folder]);
  if (q.error || q.loading) return <Loading error={q.error} loading={q.loading} />;
  if (!q.data) return <p className="muted">No sequence results in this folder (sequence_results.duckdb): the sequence did not end in Vision Studio.</p>;
  const { steps, checks, decisions } = q.data;
  return (
    <div>
      <table className="review-table" data-testid="review-steps">
        <thead><tr><th>#</th><th>Step</th><th>Feature</th><th>Status</th><th>Message</th><th>Checks</th></tr></thead>
        <tbody>{steps.map((s) => {
          const own = checks.filter((c) => c.step_id === s.step_id);
          return <tr key={String(s.step_no)} className={s.status === "failed" || s.status === "error" ? "bad" : ""} data-step={String(s.step_id)}>
            <td>{s.cleanup ? "" : String(s.step_no)}</td><td>{String(s.title)}{s.requirement_id ? <span className="muted small"> · {String(s.requirement_id)}</span> : null}</td>
            <td>{String(s.feature)}</td><td className={`st-${String(s.status)}`}>{String(s.status)}</td><td className="small">{String(s.message ?? "")}</td>
            <td className="small">{own.map((c) => `${String(c.name)} ${cell(c.value)}${c.unit ? ` ${String(c.unit)}` : ""}${c.limit_text ? ` (${String(c.limit_text)})` : ""}${c.ok === false ? " NOK" : ""}`).join(" · ")}</td>
          </tr>;
        })}</tbody>
      </table>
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
            <td title={String(f.message ?? "")}>{({ ok: "OK", locked: "Being written", damaged: "Damaged", missing: "Missing" } as Record<string, string>)[String(f.state)] ?? String(f.state)}
              {f.message ? <span className="muted small"> – {String(f.message).slice(0, 120)}</span> : null}</td>
            <td>{cell(f.rows)}</td><td className="mono small">{f.first ? `${String(f.first)} – ${String(f.last).slice(11)}` : ""}</td>
          </tr>))}</tbody>
      </table>}
    </div>
  );
}
