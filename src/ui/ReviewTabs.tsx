/**
 * Review › Frames, I2C and Failures. Every query goes to the Rust core (src-tauri/src/runs.rs), which reads the
 * run's DuckDB files; the page gets at most some hundred points or rows at a time.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  DataTable, I2C_RECORDS, Loading, RECORD_TEXT, cell, clock, inPick, streamLabel, useQuery, type Json, type Pick, type Stream, type Table, type Target,
} from "./reviewShared";

interface Series extends Stream {
  name: string;
  /** ms, average, minimum, maximum of a bucket (one logged sample, once zoomed in far enough) */
  points: Array<[number, number | null, number | null, number | null]>;
  /** ms, value, status of the failed samples (the first 300) */
  fails: Array<[number, number | null, string]>;
  failed: number;
}
interface SeriesReply { series: Series[]; raw: boolean }

const FRAME_SIGNALS = ["FPS", "Frame Counter", "EL Frame Counter", "Width", "Height"];
// red is kept for failures
const COLORS = ["#4f8ff7", "#f2994a", "#27ae60", "#bb6bd9", "#2d9cdb", "#c9a227", "#8e6bff", "#7a8ba8"];
const streamKey = (s: Stream) => `${s.model}/${s.channel}/${s.vc ?? ""}`;

// ------------------------------------------------------------------------------------------ chart
interface Hit { series: Series; ms: number }

/**
 * Lines over time. Drag across it to zoom, click a point for its details; failed samples are red diamonds.
 * `range`: the time axis, so that stacked charts line up. `axis`: the times under the chart.
 */
function Chart({ series, color, range, onZoom, onPoint, marked, height = 220, axis = true, testid, label }: {
  series: Series[]; color: (s: Series) => string; range?: [number, number]; onZoom?: (a: number, b: number) => void; onPoint?: (h: Hit) => void;
  /** the selected moment */
  marked?: number | null; height?: number; axis?: boolean; testid?: string; label: string;
}) {
  const W = 900, H = height, L = 56, R = 12, T = 10, B = axis ? 26 : 8;
  const [drag, setDrag] = useState<{ a: number; b: number } | null>(null);
  const pts = series.flatMap((s) => s.points);
  if (!pts.length) return <p className="muted small">Nothing to draw</p>;
  const times = pts.map((p) => p[0]);
  const [x0, x1] = range ?? [times.reduce((a, b) => Math.min(a, b)), times.reduce((a, b) => Math.max(a, b))];
  const ys = [...pts.flatMap((p) => [p[2], p[3]]), ...series.flatMap((s) => s.fails.map((f) => f[1]))].filter((v): v is number => typeof v === "number");
  let y0 = ys.length ? ys.reduce((a, b) => Math.min(a, b)) : 0, y1 = ys.length ? ys.reduce((a, b) => Math.max(a, b)) : 1;
  if (y0 === y1) { y0 -= 1; y1 += 1; }
  const pad = (y1 - y0) * 0.1, low = y0;
  y0 -= pad; y1 += pad;
  if (low >= 0 && y0 < 0) y0 = 0; // counters and rates never go below zero
  const sx = (x: number) => L + ((x - x0) / Math.max(1, x1 - x0)) * (W - L - R);
  const sy = (y: number) => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);
  const ux = (px: number) => x0 + ((Math.min(W - R, Math.max(L, px)) - L) / (W - L - R)) * (x1 - x0);
  const at = (e: React.PointerEvent<SVGSVGElement>) => { const b = e.currentTarget.getBoundingClientRect(); return [((e.clientX - b.left) / b.width) * W, ((e.clientY - b.top) / b.height) * H]; };
  const pickPoint = (px: number, py: number) => {
    let best: { h: Hit; d: number } | null = null;
    const near = (s: Series, ms: number, v: number | null, bonus: number) => {
      const d = Math.hypot(sx(ms) - px, (v === null ? H - B : sy(v)) - py) - bonus;
      if (!best || d < best.d) best = { h: { series: s, ms }, d };
    };
    for (const s of series) {
      for (const f of s.fails) near(s, f[0], f[1], 8);          // a failed sample wins against the line it is on
      for (const p of s.points) near(s, p[0], p[1], 0);
    }
    if (best && onPoint) onPoint((best as { h: Hit }).h);
  };
  const step = (y1 - y0) / (H < 150 ? 2 : 4);
  const ticks = Array.from({ length: H < 150 ? 3 : 5 }, (_, i) => y0 + i * step);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="review-chart" data-testid={testid} role="img" aria-label={label}
      onPointerDown={onZoom || onPoint ? (e) => { const [x] = at(e); setDrag({ a: x, b: x }); e.currentTarget.setPointerCapture(e.pointerId); } : undefined}
      onPointerMove={drag ? (e) => setDrag({ ...drag, b: at(e)[0] }) : undefined}
      onPointerUp={drag ? (e) => {
        const [a, b] = [Math.min(drag.a, drag.b), Math.max(drag.a, drag.b)];
        setDrag(null);
        if (b - a > 8) onZoom?.(Math.floor(ux(a)), Math.ceil(ux(b))); else pickPoint(...(at(e) as [number, number]));
      } : undefined}>
      {ticks.map((t, i) => <g key={i}><line x1={L} x2={W - R} y1={sy(t)} y2={sy(t)} className="grid" /><text x={L - 6} y={sy(t) + 4} textAnchor="end">{Math.abs(t) >= 1000 ? t.toFixed(0) : t.toFixed(2)}</text></g>)}
      {axis && <><text x={L} y={H - 6}>{clock(x0)}</text><text x={W - R} y={H - 6} textAnchor="end">{clock(x1)}</text></>}
      {series.map((s) => {
        const c = color(s);
        const line = s.points.filter((p) => p[1] !== null).map((p) => `${sx(p[0]).toFixed(1)},${sy(p[1] as number).toFixed(1)}`).join(" ");
        const band = s.points.filter((p) => p[2] !== null && p[3] !== null);
        const area = band.length > 1 ? `${band.map((p) => `${sx(p[0]).toFixed(1)},${sy(p[3] as number).toFixed(1)}`).join(" ")} ${band.slice().reverse().map((p) => `${sx(p[0]).toFixed(1)},${sy(p[2] as number).toFixed(1)}`).join(" ")}` : "";
        return <g key={`${streamKey(s)}/${s.name}`} data-channel={s.channel} data-model={s.model}>{area && <polygon points={area} fill={c} opacity={0.15} />}
          <polyline points={line} fill="none" stroke={c} strokeWidth={1.5} /></g>;
      })}
      {typeof marked === "number" && marked >= x0 && marked <= x1 && <line x1={sx(marked)} x2={sx(marked)} y1={T} y2={H - B} className="mark" />}
      {series.flatMap((s) => s.fails.map((f, i) => {
        const x = sx(f[0]), y = f[1] === null ? H - B : sy(f[1]);
        return <path key={`${streamKey(s)}/${s.name}/${i}`} d={`M${x} ${y - 5}L${x + 5} ${y}L${x} ${y + 5}L${x - 5} ${y}Z`} className="fail"><title>{`${clock(f[0], true)} · ${cell(f[1])} · ${f[2]}`}</title></path>;
      }))}
      {drag && <rect x={Math.min(drag.a, drag.b)} y={T} width={Math.abs(drag.b - drag.a)} height={H - T - B} className="brush" />}
    </svg>
  );
}

/** A colour per stream, the same in every chart whatever is filtered. */
function useColors(series: Series[]) {
  return useMemo(() => {
    const keys = [...new Set(series.map(streamKey))];
    return (s: Series) => COLORS[Math.max(0, keys.indexOf(streamKey(s))) % COLORS.length];
  }, [series]);
}

function Legend({ series, color, name }: { series: Series[]; color: (s: Series) => string; name: (s: Series) => string }) {
  return <div className="review-legend">{series.map((s) => <span key={`${streamKey(s)}/${s.name}`}><i style={{ background: color(s) }} />{name(s)}</span>)}</div>;
}

// ------------------------------------------------------------------------------------------ frames
export function FramesTab({ folder, pick, several, target, onShow }: { folder: string; pick: Pick; several: boolean; target: Target | null; onShow: (t: Target) => void }) {
  const to = target?.to === "frames" ? target : null;
  const [signals, setSignals] = useState<string[]>([to && FRAME_SIGNALS.includes(to.name) ? to.name : "FPS"]);
  const [stacked, setStacked] = useState(true);
  const [zoom, setZoom] = useState<[number, number] | null>(to ? [to.ms - 2000, to.ms + 2000] : null);
  const [hit, setHit] = useState<{ stream: Stream; name: string; ms: number } | null>(null);
  const q = useQuery<SeriesReply>("frames", { folder, signals, points: 900, ...(zoom ? { from: zoom[0], to: zoom[1] } : {}) }, [folder, signals.join(), zoom?.[0], zoom?.[1]]);
  const all = useMemo(() => q.data?.series ?? [], [q.data]);
  const color = useColors(all);
  const series = all.filter((s) => inPick(s, pick) && signals.includes(s.name));
  const streams = [...new Map(series.map((s) => [streamKey(s), s])).values()];
  const times = series.flatMap((s) => [s.points[0]?.[0], s.points[s.points.length - 1]?.[0]]).filter((t): t is number => typeof t === "number");
  const range = zoom ?? (times.length ? [Math.min(...times), Math.max(...times)] as [number, number] : undefined);
  // one strip per channel and signal, or one chart per signal with every channel in it
  const charts = stacked ? streams.flatMap((st) => FRAME_SIGNALS.filter((n) => signals.includes(n)).map((n) => ({ id: `${streamKey(st)}/${n}`, title: streamLabel(st, several), name: n, series: series.filter((s) => s.name === n && streamKey(s) === streamKey(st)) })))
    : FRAME_SIGNALS.filter((n) => signals.includes(n)).map((n) => ({ id: n, title: n, name: n, series: series.filter((s) => s.name === n) }));
  const shown = charts.filter((c) => c.series.length);
  const toggle = (n: string) => setSignals((x) => (x.includes(n) ? (x.length > 1 ? x.filter((y) => y !== n) : x) : [...x, n]));
  const d = useQuery<{ totals: Json[]; events: Json[] }>("drops", { folder, ...pick, limit: 200 }, [folder, pick.model, pick.channel]);
  return (
    <div>
      <div className="review-row">
        <div className="seg" role="group" aria-label="Signals">
          {FRAME_SIGNALS.map((s) => <button key={s} type="button" aria-pressed={signals.includes(s)} className={signals.includes(s) ? "on" : ""} onClick={() => toggle(s)} data-testid={`review-signal-${s}`}>{s}</button>)}
        </div>
        <div className="seg" role="radiogroup" aria-label="Layout">
          <button type="button" role="radio" aria-checked={stacked} className={stacked ? "on" : ""} onClick={() => setStacked(true)}>Stacked</button>
          <button type="button" role="radio" aria-checked={!stacked} className={!stacked ? "on" : ""} onClick={() => setStacked(false)}>One chart</button>
        </div>
        <span className="spacer" />
        {zoom ? <button type="button" className="btn btn-sm" onClick={() => setZoom(null)} data-testid="review-unzoom">Whole run</button> : <span className="muted small">Drag to zoom, click a point for its details</span>}
      </div>
      <Loading error={q.error} loading={q.loading && !q.data} />
      {q.data && <div className="review-strips" data-testid="review-frame-charts" data-raw={q.data.raw}>
        {shown.map((c, i) => (
          <div key={c.id} className="review-strip" data-testid={i ? undefined : "review-frame-chart"} data-strip={c.title} data-signal={c.name}>
            <div className="review-strip-name"><b>{c.title}</b>{stacked && <span className="muted small">{c.name}</span>}
              {c.series.some((s) => s.failed) && <span className="small bad" data-field="failed">{c.series.reduce((n, s) => n + s.failed, 0)} failed</span>}</div>
            <Chart series={c.series} color={color} range={range} onZoom={(a, b) => setZoom([a, b])} marked={hit?.ms ?? to?.ms} height={stacked ? 120 : 220} axis={i === shown.length - 1 || !stacked}
              onPoint={(h) => setHit({ stream: h.series, name: h.series.name, ms: h.ms })} label={`${c.name} of ${c.title}`} />
          </div>
        ))}
        {!shown.length && <p className="muted small">No frame records for this choice</p>}
        {!stacked && <Legend series={streams} color={color} name={(s) => streamLabel(s, several)} />}
        {shown.length > 0 && <p className="muted small">{q.data.raw ? "Every logged sample is drawn." : "Each point stands for several samples (average; the shade is minimum to maximum). Zoom in for every sample."}</p>}
      </div>}
      {hit && <PointDetails folder={folder} hit={hit} several={several} onShow={onShow} onClose={() => setHit(null)} />}
      <h3>Dropped frames</h3>
      <p className="muted small">A jump of a channel's FPGA or EL frame counter by more than 1 is a dropped frame.</p>
      <Loading error={d.error} loading={d.loading} />
      {d.data && <>
        <table className="review-table" data-testid="review-drop-totals">
          <thead><tr><th>Channel</th><th>Counter</th><th>Jumps</th><th>Frames dropped</th></tr></thead>
          <tbody>{d.data.totals.map((t, i) => <tr key={i}><td>{streamLabel(t, several)}</td><td>{String(t.signal)}</td><td>{cell(t.gaps)}</td><td className={Number(t.dropped) ? "bad" : ""}>{cell(t.dropped)}</td></tr>)}</tbody>
        </table>
        {d.data.events.length > 0 && <div className="review-scroll"><table className="review-table" data-testid="review-drops">
          <thead><tr><th>Time</th><th>Channel</th><th>Counter</th><th>From</th><th>To</th><th>Dropped</th></tr></thead>
          <tbody>{d.data.events.map((e, i) => <tr key={i}><td className="mono small">{String(e.time)}</td><td>{streamLabel(e, several)}</td><td>{String(e.signal)}</td>
            <td>{cell(e.before)}</td><td>{cell(e.after)}</td><td>{cell(e.dropped)}</td></tr>)}</tbody>
        </table></div>}
      </>}
    </div>
  );
}

/** The logged row behind a clicked point, with its metadata. */
function PointDetails({ folder, hit, several, onShow, onClose }: {
  folder: string; hit: { stream: Stream; name: string; ms: number }; several: boolean; onShow: (t: Target) => void; onClose: () => void;
}) {
  const { stream: st, name, ms } = hit;
  const q = useQuery<Json | null>("sample", { folder, record: "Frame_Measurement", name, model: st.model, channel: st.channel, ms, ...(typeof st.vc === "number" ? { vc: st.vc } : {}) },
    [folder, name, streamKey(st), ms]);
  const x = q.stale ? null : q.data;
  let meta = String(x?.metadata ?? "");
  try { meta = JSON.stringify(JSON.parse(meta), null, 2); } catch { /* shown as logged */ }
  return (
    <section className="review-card" data-testid="review-point" aria-label="Selected point">
      <div className="review-row"><b>{streamLabel(st, several)} · {name}</b><span className="spacer" />
        {x?.bad === true && <button type="button" className="btn btn-sm" onClick={() => onShow({ to: "failures", model: st.model, channel: st.channel, vc: st.vc, name, ms: Number(x.ms), time: String(x.time) })}>Show in Failures</button>}
        <button type="button" className="btn btn-sm" onClick={onClose}>Close</button></div>
      <Loading error={q.error} loading={q.loading} />
      {x && <>
        <dl className="review-facts">
          <dt>Time</dt><dd className="mono">{String(x.time)}</dd>
          <dt>Value</dt><dd>{cell(x.value)}</dd>
          <dt>Status</dt><dd className={x.bad ? "bad" : ""} data-field="status">{String(x.status ?? "") || "–"}</dd>
          <dt>Measurement</dt><dd className="mono">{String(x.measurement_type)}</dd>
          <dt>File</dt><dd className="mono">{String(x.file ?? "")}</dd>
        </dl>
        {meta && <details><summary>Metadata</summary><pre className="review-meta">{meta}</pre></details>}
      </>}
    </section>
  );
}

// ------------------------------------------------------------------------------------------ I2C
export function I2cTab({ folder, pick, several }: { folder: string; pick: Pick; several: boolean }) {
  const [record, setRecord] = useState<string>("I2C_RegisterMonitor");
  const [page, setPage] = useState(0);
  const PAGE = 200;
  useEffect(() => setPage(0), [record, pick.model, pick.channel]);
  const q = useQuery<Table>("i2c", { folder, record, ...pick, limit: PAGE, offset: page * PAGE }, [folder, record, pick.model, pick.channel, page]);
  const t = useQuery<SeriesReply>("temperatures", { folder, points: 300 }, [folder], record !== "I2C_Temperature");
  const all = useMemo(() => t.data?.series ?? [], [t.data]);
  const keys = useMemo(() => all.map((s) => `${streamKey(s)}/${s.name}`), [all]);
  const color = (s: Series) => COLORS[Math.max(0, keys.indexOf(`${streamKey(s)}/${s.name}`)) % COLORS.length];     // a line per sensor here
  const temps = all.filter((s) => inPick(s, pick));
  const total = Number(q.data?.total ?? 0);
  return (
    <div>
      <div className="review-row">
        <div className="seg" role="radiogroup" aria-label="Records">
          {I2C_RECORDS.map(([k, label]) => <button key={k} type="button" role="radio" aria-checked={record === k} className={record === k ? "on" : ""} onClick={() => setRecord(k)}
            data-testid={`review-i2c-${k}`}>{label}</button>)}
        </div>
      </div>
      {record === "I2C_Temperature" && temps.length > 0 && <><Chart series={temps} color={color} height={180} testid="review-temp-chart" label="Temperatures" />
        <Legend series={temps} color={color} name={(s) => `${streamLabel(s, several)} ${s.name}`} /></>}
      <Loading error={q.error} loading={q.loading} />
      {q.data && !q.stale && <>
        <DataTable table={q.data} testid="review-i2c-table" hide={several ? [] : ["camera_model"]} />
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

// ------------------------------------------------------------------------------------------ failures
interface Failure extends Stream { time: string; ms: number; record: string; name: string; value: number | null; units: string | null; status: string }
interface FailuresReply { total: number; offset: number; groups: Array<Stream & { record: string; name: string; n: number; statuses: string; first: string; last: string }>; rows: Failure[]; failedTransactions: number }
const PAGE = 200;
const same = (a: Failure, t: Target) => a.time === t.time && a.name === t.name && a.model === t.model && a.channel === t.channel && (a.vc ?? null) === (t.vc ?? null);

export function Failures({ folder, pick, several, target, onShow }: { folder: string; pick: Pick; several: boolean; target: Target | null; onShow: (t: Target) => void }) {
  const to = target?.to === "failures" ? target : null;
  const [name, setName] = useState(to?.name ?? "");
  /** null: the page with the failure asked for from a chart (the core finds it) */
  const [asked, setPage] = useState<number | null>(to?.time ? null : 0);
  const [sel, setSel] = useState<Failure | null>(null);
  const q = useQuery<FailuresReply>("failures", { folder, ...pick, name, limit: PAGE, ...(asked === null ? { at: to?.time } : { offset: asked * PAGE }) }, [folder, pick.model, pick.channel, name, asked]);
  const f = q.data;
  const page = asked ?? Math.floor((f?.offset ?? 0) / PAGE);
  const choice = `${pick.model}/${pick.channel}/${name}`, before = useRef(choice);
  useEffect(() => { if (before.current !== choice) { before.current = choice; setPage(0); } }, [choice]);
  // the one asked for from the chart, else the first of the list
  useEffect(() => { if (f && !q.loading) setSel((s) => (to && f.rows.find((x) => same(x, to))) || (s && f.rows.find((x) => x.time === s.time && x.name === s.name && streamKey(x) === streamKey(s))) || f.rows[0] || null); }, [f, q.loading]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = [...new Set((f?.groups ?? []).map((g) => g.name))];
  const at = sel && f ? f.rows.indexOf(sel) : -1;
  return (
    <div>
      <Loading error={q.error} loading={q.loading && !f} />
      {f && !f.total && !name && <p data-testid="review-no-failures">No failed measurements{pick.model || pick.channel ? " on this channel" : ""}.</p>}
      {f && (f.total > 0 || name) && <div className="review-failures">
        <div className="review-failure-list" aria-busy={q.stale}>
          <div className="review-row">
            <b data-testid="review-failure-total">{f.total} failure{f.total === 1 ? "" : "s"}</b><span className="spacer" />
            <select value={name} onChange={(e) => setName(e.target.value)} aria-label="Measurement">
              <option value="">All measurements</option>{names.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div className="review-scroll">
            <table className="review-table" data-testid="review-failure-table">
              <thead><tr><th>Time</th><th>Channel</th><th>Measurement</th><th>Value</th><th>Status</th></tr></thead>
              <tbody>{f.rows.map((x, i) => (
                <tr key={i} className={`pickable ${x === sel ? "sel" : ""}`} onClick={() => setSel(x)}>
                  <td className="mono small"><button type="button" className="review-link" aria-pressed={x === sel} onClick={(e) => { e.stopPropagation(); setSel(x); }}>{x.time.slice(11, 23)}</button></td>
                  <td>{streamLabel(x, several)}</td><td>{x.name}</td><td>{cell(x.value)}{x.value !== null && x.units === "C" ? " °C" : ""}</td><td className="bad">{x.status}</td>
                </tr>))}</tbody>
            </table>
          </div>
          <div className="review-row small">
            <span className="muted">{f.total > PAGE ? `${page * PAGE + 1}–${Math.min(f.total, (page + 1) * PAGE)} of ${f.total}, oldest first` : "Oldest first"}</span><span className="spacer" />
            {f.total > PAGE && <><button type="button" className="btn btn-sm" disabled={!page} onClick={() => setPage(page - 1)}>Earlier</button>
              <button type="button" className="btn btn-sm" disabled={(page + 1) * PAGE >= f.total} onClick={() => setPage(page + 1)}>Later</button></>}
          </div>
        </div>
        {sel && <Context folder={folder} x={sel} several={several}
          onChart={() => onShow({ to: "frames", model: sel.model, channel: sel.channel, vc: sel.vc, name: sel.name, ms: sel.ms })}
          onPrev={at > 0 ? () => setSel(f.rows[at - 1]) : undefined} onNext={at >= 0 && at < f.rows.length - 1 ? () => setSel(f.rows[at + 1]) : undefined} />}
      </div>}
      {f && f.failedTransactions > 0 && <p className="small">{f.failedTransactions} failed I2C transaction(s): see I2C › Transactions.</p>}
      <p className="muted small">Failed means every status except Passed, Skipped and OK.</p>
      <DropFacts folder={folder} pick={pick} several={several} />
      <LoggerErrors folder={folder} />
    </div>
  );
}

const NUM = (label: string, v: number, set: (n: number) => void) => (
  <label className="review-num small">{label} ± <input type="number" min={1} max={60000} value={v} onChange={(e) => { const n = Number(e.target.value); if (n > 0) set(n); }} /> ms</label>);
/** Seconds before / after the failure: −9.993 s, +0.007 s */
const offset = (us: number) => `${us < 0 ? "−" : "+"}${(Math.abs(us) / 1e6).toFixed(3)} s`;

/** What the channel logged around a failure. */
function Context({ folder, x, several, onChart, onPrev, onNext }: { folder: string; x: Failure; several: boolean; onChart: () => void; onPrev?: () => void; onNext?: () => void }) {
  const [frameMs, setFrameMs] = useState(100);
  const [atMs, setAtMs] = useState(500);
  const q = useQuery<{ frames: Json[]; i2c: Json[]; step: string | null; truncated: boolean }>("failureContext", { folder, model: x.model, channel: x.channel, time: x.time, frameMs, atMs },
    [folder, streamKey(x), x.time, frameMs, atMs]);
  const c = q.stale ? null : q.data;
  // one line per frame: the rows of one moment and VC
  const frames = useMemo(() => {
    const m = new Map<string, { time: string; dt: number; vc: number | null; cells: Record<string, Json> }>();
    for (const r of c?.frames ?? []) {
      const k = `${String(r.time)}/${String(r.vc)}`;
      if (!m.has(k)) m.set(k, { time: String(r.time), dt: Number(r.dt), vc: r.vc as number | null, cells: {} });
      m.get(k)!.cells[String(r.name)] = r;
    }
    return [...m.values()];
  }, [c]);
  const signals = FRAME_SIGNALS.filter((s) => frames.some((f) => f.cells[s]));
  const vcs = frames.some((f) => typeof f.vc === "number");
  const nearest = frames.reduce((a, f) => (Math.abs(f.dt) < Math.abs(a) ? f.dt : a), Infinity);
  const last = new Map<string, number>();
  const rows = frames.map((f) => ({ ...f, jumps: Object.fromEntries(signals.map((s) => {
    const v = f.cells[s]?.value; const k = `${s}/${f.vc}`; const p = last.get(k);
    if (typeof v === "number") last.set(k, v);
    return [s, s.endsWith("Counter") && typeof v === "number" && p !== undefined && v - p > 1 ? v - p - 1 : 0];
  })) as Record<string, number> }));
  const cellOf = (r: Json, k: "before" | "at" | "after") => {
    if (r[`${k}_dt`] === null || r[`${k}_dt`] === undefined) return <td className="muted">–</td>;
    const dt = Number(r[`${k}_dt`]), status = String(r[`${k}_status`] ?? ""), v = String(r[`${k}_value`] ?? "");
    return <td className={r[`${k}_bad`] ? "bad" : ""} title={status} data-field={k}>{v === "" ? status || "no value" : cell(Number(v))}{v !== "" && r[`${k}_bad`] ? ` ${status}` : ""}
      {dt !== 0 && <span className="muted small"> {offset(dt)}</span>}</td>;
  };
  return (
    <section className="review-context" data-testid="review-context" aria-label="Around the failure">
      <div className="review-row">
        <div><h3>{x.name}{x.value !== null ? ` = ${cell(x.value)}` : ""} on {streamLabel(x, several)}</h3>
          <span className="small muted">{x.time.slice(0, 23)} · {x.status}{c?.step ? ` · during step “${c.step}”` : ""}</span></div>
        <span className="spacer" />{NUM("Frames", frameMs, setFrameMs)}{NUM("I2C", atMs, setAtMs)}
      </div>
      <Loading error={q.error} loading={q.loading} />
      {c && <>
        <h4>Frames around it</h4>
        {rows.length ? <div className="review-scroll review-scroll-sm"><table className="review-table" data-testid="review-context-frames">
          <thead><tr><th>Time</th>{vcs && <th>VC</th>}{signals.map((s) => <th key={s}>{s}</th>)}</tr></thead>
          <tbody>{rows.map((f) => <tr key={`${f.time}/${f.vc}`} className={f.dt === nearest ? "sel" : ""}><td className="mono small">{f.time.slice(11, 23)}</td>{vcs && <td>{cell(f.vc)}</td>}
            {signals.map((s) => <td key={s} className={f.cells[s]?.bad || f.jumps[s] ? "bad" : ""}>{cell(f.cells[s]?.value)}{f.jumps[s] ? <span className="small"> ({f.jumps[s]} dropped)</span> : null}</td>)}</tr>)}</tbody>
        </table></div> : <p className="muted small">No frames of this channel within ± {frameMs} ms</p>}
        {c.truncated && <p className="muted small">Only the first 3000 values are shown.</p>}
        <h4>I2C before, at and after</h4>
        {c.i2c.length ? <table className="review-table" data-testid="review-context-i2c">
          <thead><tr><th>Record</th><th>Measurement</th><th>Before</th><th>At the failure</th><th>After</th></tr></thead>
          <tbody>{c.i2c.map((r) => <tr key={`${String(r.record)}/${String(r.name)}`} data-name={String(r.name)}><td>{RECORD_TEXT[String(r.record)] ?? String(r.record)}</td><td>{String(r.name)}{r.units ? <span className="muted small"> {String(r.units)}</span> : null}</td>
            {cellOf(r, "before")}{cellOf(r, "at")}{cellOf(r, "after")}</tr>)}</tbody>
        </table> : <p className="muted small">No I2C monitoring of this channel in the log</p>}
      </>}
      <div className="review-row">
        <button type="button" className="btn btn-sm" disabled={!onPrev} onClick={onPrev}>Previous failure</button>
        <button type="button" className="btn btn-sm" disabled={!onNext} onClick={onNext}>Next failure</button>
        <span className="spacer" /><button type="button" className="btn btn-sm" onClick={onChart}>Show in chart</button>
      </div>
    </section>
  );
}

function DropFacts({ folder, pick, several }: { folder: string; pick: Pick; several: boolean }) {
  const d = useQuery<{ totals: Json[] }>("drops", { folder, ...pick, limit: 1 }, [folder, pick.model, pick.channel]);
  const dropped = (d.data?.totals ?? []).filter((t) => Number(t.dropped) > 0);
  return <>
    <h3>Dropped frames</h3>
    <Loading error={d.error} loading={d.loading && !d.data} />
    {d.data && (dropped.length ? <ul className="review-groups" data-testid="review-frame-errors">{dropped.map((t, i) =>
      <li key={i}><b>{streamLabel(t, several)}</b> · {String(t.signal)}: {cell(t.dropped)} frame(s) dropped in {cell(t.gaps)} jump(s)</li>)}</ul>
      : <p className="muted small">No dropped frames</p>)}
  </>;
}

function LoggerErrors({ folder }: { folder: string }) {
  const q = useQuery<Table>("errors", { folder, limit: 2000 }, [folder]);
  return <>
    <h3>Messages of the backend's logger</h3>
    <Loading error={q.error} loading={q.loading} />
    {q.data && (q.data.rows.length ? <DataTable table={q.data} testid="review-log-errors" /> : <p className="muted small">The log has no error messages</p>)}
  </>;
}
