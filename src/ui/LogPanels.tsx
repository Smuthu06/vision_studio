/**
 * Run mode › I2C Worker: the measurement-log tabs (I2C Transactions, Register Monitoring,
 * Error Count Monitor, Temperature Monitoring). Each tab has the bench PC's fetch bar – Fetch
 * Options (Latest 500 / Latest 5000 / Latest 10000 / All), Enable Auto Fetch?, Interval (Sec), Fetch – and a
 * table; Temperature Monitoring also has a chart of the temperatures over time.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  FETCH_OPTIONS, LOG_TITLE, errorCountView, failed, registerView, temperatureView, transactionView,
  type FetchLimit, type LogKind, type LogRow, type SensorLimits, type TemperatureView,
} from "../core/measurements";
import { localTimestamp, type FrameErrorRow } from "../core/frameErrors";
import { FrameErrorTiles, type ErrorTileChannel } from "./FrameErrorTiles";
import { Icon } from "./icons";

export interface LogTabState {
  limit: FetchLimit;
  auto: boolean;
  interval: number;          // seconds
  rows: LogRow[] | null;     // null: not fetched yet
  at: number | null;         // when the rows arrived (ms since epoch)
  elapsedMs: number | null;
  error: string | null;
  busy: boolean;
}
export const newLogTab = (): LogTabState => ({ limit: 500, auto: false, interval: 1, rows: null, at: null, elapsedMs: null, error: null, busy: false });

interface Column<V> { key: string; label: string; width: string; get: (v: V, i: number) => ReactNode; num?: boolean; mono?: boolean }

const sn = <V,>(): Column<V> => ({ key: "sn", label: "S/N", width: "52px", get: (_v, i) => i, num: true });
const COLUMNS = {
  transactions: [sn(),
    { key: "ts", label: "Timestamp", width: "minmax(206px, 1fr)", get: (v) => v.timestamp, mono: true },
    { key: "cmd", label: "Command", width: "minmax(160px, 1.2fr)", get: (v) => v.command, mono: true },
    { key: "op", label: "Operation", width: "minmax(90px, .6fr)", get: (v) => v.operation },
    { key: "out", label: "Slave Output", width: "minmax(110px, .7fr)", get: (v) => v.output, mono: true },
  ] as Column<ReturnType<typeof transactionView>>[],
  registers: [sn(),
    { key: "ts", label: "Timestamp", width: "minmax(206px, 1fr)", get: (v) => v.timestamp, mono: true },
    { key: "cmd", label: "Command", width: "minmax(110px, .8fr)", get: (v) => v.command, mono: true },
    { key: "out", label: "Slave Output", width: "minmax(86px, .5fr)", get: (v) => v.output, mono: true },
    { key: "err", label: "Error(s)", width: "minmax(130px, 2fr)", get: (v) => v.error },
    { key: "st", label: "Status", width: "minmax(96px, .6fr)", get: (v) => <StatusCell status={v.status} /> },
  ] as Column<ReturnType<typeof registerView>>[],
  errorCount: [sn(),
    { key: "ts", label: "Timestamp", width: "minmax(206px, 1fr)", get: (v) => v.timestamp, mono: true },
    { key: "cmd", label: "Command", width: "minmax(110px, .8fr)", get: (v) => v.command, mono: true },
    { key: "out", label: "Slave Output", width: "minmax(86px, .5fr)", get: (v) => v.output, mono: true },
    { key: "err", label: "Error", width: "minmax(130px, 2fr)", get: (v) => v.error },
    { key: "cnt", label: "Count", width: "minmax(64px, .4fr)", get: (v) => (v.count === null ? "—" : v.count), num: true },
    { key: "st", label: "Status", width: "minmax(96px, .6fr)", get: (v) => <StatusCell status={v.status} /> },
  ] as Column<ReturnType<typeof errorCountView>>[],
  temperature: [sn(),
    { key: "ts", label: "Timestamp", width: "minmax(206px, 1fr)", get: (v) => v.timestamp, mono: true },
    { key: "cmd", label: "Command", width: "minmax(130px, .9fr)", get: (v) => v.command, mono: true },
    { key: "out", label: "Slave Output", width: "minmax(86px, .5fr)", get: (v) => v.output, mono: true },
    { key: "act", label: "Actual Temp", width: "minmax(100px, .6fr)", get: (v) => tempText(v.actual), num: true },
    { key: "min", label: "Min Temp", width: "minmax(84px, .5fr)", get: (v) => tempText(v.min), num: true },
    { key: "max", label: "Max Temp", width: "minmax(84px, .5fr)", get: (v) => tempText(v.max), num: true },
    { key: "err", label: "Error", width: "minmax(160px, 1.3fr)", get: (v) => v.error },
    { key: "st", label: "Status", width: "minmax(96px, .6fr)", get: (v) => <StatusCell status={v.status} /> },
  ] as Column<TemperatureView>[],
};

const tempText = (v: number | null) => (v === null ? "—" : `${Number.isInteger(v) ? v : v.toFixed(2)}`);

function StatusCell({ status }: { status: string }) {
  if (!status) return <span className="muted">—</span>;
  const bad = failed(status);
  const ok = !bad && /pass/i.test(status);
  return (
    <span className={`log-status ${bad ? "bad" : ok ? "ok" : ""}`}>
      <Icon name={bad ? "warning" : ok ? "check" : "info"} size={13} />{status}
    </span>
  );
}

/** One log tab: fetch bar + (chart) + table. */
export function I2cLogPage({ kind, state, sensors, onState, onFetch }: {
  kind: LogKind; state: LogTabState; sensors: SensorLimits[];
  onState: (patch: Partial<LogTabState>) => void; onFetch: (manual?: boolean) => Promise<void>;
}) {
  // Auto fetch while this tab is shown; never two requests at once.
  const fetchRef = useRef(onFetch);
  fetchRef.current = onFetch;
  const busyRef = useRef(false);
  busyRef.current = state.busy;
  useEffect(() => {
    if (!state.auto) return;
    const secs = Math.max(1, Number.isFinite(state.interval) ? state.interval : 1);
    const tick = () => { if (!busyRef.current) void fetchRef.current(); };
    tick();
    const t = setInterval(tick, secs * 1000);
    return () => clearInterval(t);
  }, [state.auto, state.interval]);

  const views = useMemo(() => {
    const rows = state.rows ?? [];
    switch (kind) {
      case "transactions": return rows.map(transactionView);
      case "registers": return rows.map(registerView);
      case "errorCount": return rows.map(errorCountView);
      case "temperature": return rows.map((r) => temperatureView(r, sensors));
    }
  }, [kind, state.rows, sensors]);

  const limitValue = state.limit === null ? "all" : String(state.limit);
  const failedCount = useMemo(() => (views as Array<{ status: string }>).filter((v) => failed(v.status)).length, [views]);
  return (
    <div className="run-status log-page" data-testid={`log-${kind}`}>
      <section className="card run-card log-fetch">
        <div className="log-fetch-bar">
          <label className="run-field">
            <span className="run-field-label">Fetch Options</span>
            <select className="run-input" aria-label="Fetch options" value={limitValue}
              onChange={(e) => onState({ limit: e.target.value === "all" ? null : Number(e.target.value) })}>
              {FETCH_OPTIONS.map((o) => <option key={o.label} value={o.limit === null ? "all" : String(o.limit)}>{o.label}</option>)}
            </select>
          </label>
          <label className="log-auto">
            <input type="checkbox" checked={state.auto} onChange={(e) => onState({ auto: e.target.checked })} aria-label="Enable auto fetch" />
            Enable Auto Fetch?
          </label>
          <label className="run-field">
            <span className="run-field-label">Interval (Sec)</span>
            <input type="number" className="run-input num log-interval" aria-label="Auto fetch interval in seconds" min={1} max={3600} step={1}
              value={Number.isFinite(state.interval) ? state.interval : ""}
              onChange={(e) => onState({ interval: e.target.value === "" ? NaN : Math.max(1, Math.round(Number(e.target.value))) })} />
          </label>
          <button className="btn btn-primary run-exec" disabled={state.busy} aria-busy={state.busy} onClick={() => void onFetch(true)} data-testid="log-fetch">
            <Icon name={state.busy ? "spinner" : "download"} size={15} className={state.busy ? "spin" : undefined} />Fetch
          </button>
        </div>
        <div className={`log-meta ${state.error ? "bad" : ""}`} data-testid="log-meta" role={state.error ? "alert" : undefined}>
          {state.error ? <><Icon name="warning" size={14} />{state.error}</>
            : state.rows === null ? "Not fetched yet – press Fetch or enable Auto Fetch."
            : <>{state.rows.length.toLocaleString()} row{state.rows.length === 1 ? "" : "s"}
                {failedCount > 0 && <span className="log-failed"> · {failedCount} failed</span>}
                {state.at !== null && <> · fetched {new Date(state.at).toLocaleTimeString()}</>}
                {state.elapsedMs !== null && <> · {state.elapsedMs} ms</>}
                {state.auto && <> · auto every {state.interval} s</>}</>}
        </div>
      </section>
      {kind === "temperature" && <section className="card run-card"><div className="run-card-head"><h3 className="card-title">Temperature over time</h3></div>
        <TemperatureChart views={views as TemperatureView[]} /></section>}
      <section className="card card-flush log-table-card">
        <div className="log-title">{LOG_TITLE[kind]}</div>
        <VirtualTable columns={COLUMNS[kind] as Column<unknown>[]} rows={views as unknown[]}
          rowClass={(v) => (failed((v as { status: string }).status) ? "bad" : "")}
          empty={state.rows === null ? "Press Fetch to load the log." : "No rows for this channel yet."} />
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ Frame Analysis Worker: frame errors
export interface FrameErrorState {
  auto: boolean;
  interval: number;              // seconds
  rows: FrameErrorRow[] | null;  // null: not fetched yet (or cleared)
  at: number | null;
  /** channels asked / channels that failed (message per channel) */
  channels: string[];
  failures: string[];
  busy: boolean;
}
const ERR_VIEW_KEY = "vision-studio.frame-errors-view";

export const newFrameErrors = (): FrameErrorState => ({ auto: false, interval: 20, rows: null, at: null, channels: [], failures: [], busy: false });

const FRAME_ERROR_COLUMNS: Column<FrameErrorRow>[] = [
  { key: "ts", label: "Timestamp", width: "minmax(206px, 1fr)", get: (v) => localTimestamp(v), mono: true },
  { key: "err", label: "Error", width: "minmax(240px, 2.6fr)", get: (v) => v.error },
  { key: "ch", label: "Channel", width: "minmax(100px, .6fr)", get: (v) => v.channel },
];

/**
 * Frame errors of the backend's frame analysis worker: a camera model's tab (all its channels) and
 * the Frame Analysis Worker node (its channel). Enable Auto Fetch? · Interval (Sec) · Clear · Fetch.
 */
export function FrameErrorsPage({ scope, state, onState, onFetch, channels }: {
  /** "all channels of Capture_Camera" / "channel Front" */
  scope: string;
  /** the channels shown as tiles ("SI0 – Front"); without it, the channels asked */
  channels?: ErrorTileChannel[];
  state: FrameErrorState;
  onState: (patch: Partial<FrameErrorState>) => void;
  onFetch: (manual?: boolean) => Promise<void>;
}) {
  const fetchRef = useRef(onFetch);
  fetchRef.current = onFetch;
  const busyRef = useRef(false);
  busyRef.current = state.busy;
  useEffect(() => {
    if (!state.auto) return;
    const secs = Math.max(1, Number.isFinite(state.interval) ? state.interval : 20);
    const tick = () => { if (!busyRef.current) void fetchRef.current(); };
    tick();
    const t = setInterval(tick, secs * 1000);
    return () => clearInterval(t);
  }, [state.auto, state.interval]);

  const [view, setView] = useState<"tiles" | "table">(() => {
    try { return localStorage.getItem(ERR_VIEW_KEY) === "table" ? "table" : "tiles"; } catch { return "tiles"; }
  });
  const pick = (v: "tiles" | "table") => { setView(v); try { localStorage.setItem(ERR_VIEW_KEY, v); } catch { /* not remembered */ } };
  const tileChannels = channels ?? state.channels.map((c) => ({ name: c, label: c }));

  return (
    <div className="run-status log-page" data-testid="frame-errors" data-view={view}>
      <section className="card run-card log-fetch">
        <div className="log-fetch-bar">
          <label className="log-auto">
            <input type="checkbox" checked={state.auto} onChange={(e) => onState({ auto: e.target.checked })} aria-label="Enable auto fetch" />
            Enable Auto Fetch?
          </label>
          <label className="run-field">
            <span className="run-field-label">Interval (Sec)</span>
            <input type="number" className="run-input num log-interval" aria-label="Auto fetch interval in seconds" min={1} max={3600} step={1}
              value={Number.isFinite(state.interval) ? state.interval : ""}
              onChange={(e) => onState({ interval: e.target.value === "" ? NaN : Math.max(1, Math.round(Number(e.target.value))) })} />
          </label>
          <span className="spacer" />
          <button className="btn danger-text" onClick={() => onState({ rows: null, at: null, failures: [] })} disabled={state.rows === null && !state.failures.length}
            data-testid="frame-errors-clear">
            <Icon name="trash" size={15} />Clear
          </button>
          <button className="btn btn-primary run-exec" disabled={state.busy} aria-busy={state.busy} onClick={() => void onFetch(true)} data-testid="frame-errors-fetch"
            title={`Ask the backend for the frame errors of ${scope}`}>
            <Icon name={state.busy ? "spinner" : "download"} size={15} className={state.busy ? "spin" : undefined} />Fetch
          </button>
        </div>
        <div className={`log-meta ${state.failures.length ? "bad" : ""}`} data-testid="frame-errors-meta" role={state.failures.length ? "alert" : undefined}>
          {state.rows === null && !state.failures.length ? `Not fetched yet – press Fetch or enable Auto Fetch (${scope}).`
            : <>{(state.rows ?? []).length.toLocaleString()} error{(state.rows ?? []).length === 1 ? "" : "s"}
                {state.channels.length > 0 && <> · {state.channels.length} channel{state.channels.length === 1 ? "" : "s"}</>}
                {state.at !== null && <> · fetched {new Date(state.at).toLocaleTimeString()}</>}
                {state.auto && <> · auto every {state.interval} s</>}
                {state.failures.map((f, i) => <div key={i}><Icon name="warning" size={14} />{f}</div>)}</>}
        </div>
      </section>
      <div className="ftiles-bar">
        <span className="log-title">Frame Analysis Worker</span>
        <span className="spacer" />
        <div className="seg" role="group" aria-label="Frame errors view">
          <button className={view === "tiles" ? "on" : ""} aria-pressed={view === "tiles"} onClick={() => pick("tiles")}>Tiles</button>
          <button className={view === "table" ? "on" : ""} aria-pressed={view === "table"} onClick={() => pick("table")}>Table</button>
        </div>
      </div>
      {view === "tiles" ? (
        <FrameErrorTiles channels={tileChannels} rows={state.rows} failures={state.failures} fetched={state.rows !== null} />
      ) : (
        <section className="card card-flush log-table-card">
          <VirtualTable columns={FRAME_ERROR_COLUMNS} rows={state.rows ?? []} rowClass={() => ""}
            empty={state.rows === null ? "Press Fetch to load the frame errors." : "No frame errors."} />
        </section>
      )}
    </div>
  );
}

const ROW_H = 28;
/** A table that renders only the rows in view (thousands of rows stay fast). */
function VirtualTable<V>({ columns, rows, rowClass, empty }: {
  columns: Column<V>[]; rows: V[]; rowClass: (v: V) => string; empty: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(480);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const template = columns.map((c) => c.width).join(" ");
  // header and rows share one width: at least the sum of the columns' minimum widths
  const minWidth = columns.reduce((a, c) => a + (Number(/(\d+)px/.exec(c.width)?.[1]) || 80), 0);
  const first = Math.max(0, Math.floor(top / ROW_H) - 10);
  const last = Math.min(rows.length, Math.ceil((top + height) / ROW_H) + 10);
  return (
    <div className="log-table" ref={ref} onScroll={(e) => setTop(e.currentTarget.scrollTop)} role="table" aria-rowcount={rows.length}>
      <div className="log-row log-head" style={{ gridTemplateColumns: template, minWidth }} role="row">
        {columns.map((c) => <div key={c.key} className={`log-cell ${c.num ? "num" : ""}`} role="columnheader">{c.label}</div>)}
      </div>
      {rows.length === 0 ? <div className="log-empty muted">{empty}</div> : (
        <div style={{ height: rows.length * ROW_H, position: "relative", minWidth }}>
          {rows.slice(first, last).map((v, k) => {
            const i = first + k;
            return (
              <div key={i} className={`log-row ${i % 2 ? "odd" : ""} ${rowClass(v)}`} role="row" data-row={i}
                style={{ gridTemplateColumns: template, position: "absolute", top: i * ROW_H, left: 0, right: 0 }}>
                {columns.map((c) => {
                  const content = c.get(v, i);
                  return <div key={c.key} className={`log-cell ${c.num ? "num" : ""} ${c.mono ? "mono" : ""}`} role="cell"
                    title={typeof content === "string" && content.length > 14 ? content : undefined}>{content}</div>;
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------- the chart
const SERIES = 8; // categorical slots (fixed order; more sensors fold into the table only)

/**
 * Temperatures over time, one line per sensor (colour follows the sensor name, never its rank),
 * the sensor limits as dashed reference lines, a crosshair with a tooltip of every sensor's
 * reading at the hovered time.
 */
export function TemperatureChart({ views }: { views: TemperatureView[] }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [hover, setHover] = useState<number | null>(null); // ms
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(320, el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const series = useMemo(() => {
    const by = new Map<string, TemperatureView[]>();
    for (const v of views) if (v.actual !== null && Number.isFinite(v.ms)) (by.get(v.sensor) ?? by.set(v.sensor, []).get(v.sensor)!).push(v);
    return [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(0, SERIES)
      .map(([name, pts], i) => ({ name, slot: i + 1, pts: pts.sort((a, b) => a.ms - b.ms) }));
  }, [views]);

  if (!series.length)
    return <div className="chart-empty muted" data-testid="temp-chart">No temperature readings to chart yet.</div>;

  const H = 260, M = { l: 48, r: series.length <= 4 ? 110 : 16, t: 12, b: 28 };
  const all = series.flatMap((s) => s.pts);
  // limit lines: one per value; named after its sensors unless every sensor shares it
  const limitMap = new Map<string, { v: number; kind: string; sensors: Set<string> }>();
  for (const v of all) for (const [kind, val] of [["Min", v.min], ["Max", v.max]] as const) {
    if (val === null) continue;
    const k = `${kind}:${val}`;
    (limitMap.get(k) ?? limitMap.set(k, { v: val, kind, sensors: new Set() }).get(k)!).sensors.add(v.sensor);
  }
  const limits = [...limitMap.values()].map((l) => ({ v: l.v,
    label: l.sensors.size === series.length ? `${l.kind} ${l.v}` : `${[...l.sensors].join(", ")} ${l.kind.toLowerCase()} ${l.v}` }));
  const x0 = Math.min(...all.map((v) => v.ms)), x1 = Math.max(...all.map((v) => v.ms));
  const ys = [...all.map((v) => v.actual!), ...limits.map((l) => l.v)];
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (y1 - y0 < 1) { y0 -= 1; y1 += 1; }
  const pad = (y1 - y0) * 0.08; y0 -= pad; y1 += pad;
  const W = width;
  const sx = (ms: number) => M.l + (x1 === x0 ? (W - M.l - M.r) / 2 : ((ms - x0) / (x1 - x0)) * (W - M.l - M.r));
  const sy = (t: number) => M.t + (1 - (t - y0) / (y1 - y0)) * (H - M.t - M.b);
  const yTicks = niceTicks(y0, y1, 5);
  const xTicks = x1 === x0 ? [x0] : [0, 0.25, 0.5, 0.75, 1].map((f) => x0 + f * (x1 - x0));
  const time = (ms: number) => new Date(ms).toISOString().slice(11, 19);
  const units = all[0]?.units === "C" ? "°C" : all[0]?.units ?? "°C";

  const near = (pts: TemperatureView[], ms: number) => pts.reduce((b, p) => (Math.abs(p.ms - ms) < Math.abs(b.ms - ms) ? p : b), pts[0]);
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    if (px < M.l || px > W - M.r) return setHover(null);
    setHover(x1 === x0 ? x0 : x0 + ((px - M.l) / (W - M.l - M.r)) * (x1 - x0));
  };
  const hoverPts = hover === null ? [] : series.map((s) => ({ s, p: near(s.pts, hover) }));
  const hx = hover === null ? 0 : sx(hoverPts[0]?.p.ms ?? hover);

  return (
    <div className="viz-root temp-chart" ref={wrap} data-testid="temp-chart">
      {series.length >= 2 && (
        <div className="chart-legend" role="list">
          {series.map((s) => <span key={s.name} role="listitem"><i style={{ background: `var(--series-${s.slot})` }} />{s.name}</span>)}
        </div>
      )}
      <div style={{ position: "relative" }}>
        <svg width={W} height={H} role="img" aria-label={`Temperature of ${series.map((s) => s.name).join(", ")} over time`}
          onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          {yTicks.map((t) => (
            <g key={t}>
              <line x1={M.l} x2={W - M.r} y1={sy(t)} y2={sy(t)} className="grid" />
              <text x={M.l - 8} y={sy(t)} className="tick" textAnchor="end" dominantBaseline="middle">{t}</text>
            </g>
          ))}
          <text x={12} y={M.t + 4} className="tick" dominantBaseline="hanging">{units}</text>
          {xTicks.map((t, i) => <text key={i} x={sx(t)} y={H - 8} className="tick" textAnchor={i === 0 ? "start" : i === xTicks.length - 1 ? "end" : "middle"}>{time(t)}</text>)}
          {limits.map((l) => (
            <g key={l.label} className="limit">
              <line x1={M.l} x2={W - M.r} y1={sy(l.v)} y2={sy(l.v)} />
              <text x={W - M.r - 4} y={sy(l.v) - 4 < M.t + 10 ? sy(l.v) + 13 : sy(l.v) - 4} textAnchor="end" className="tick">{l.label} {units}</text>
            </g>
          ))}
          {series.map((s) => (
            <g key={s.name} data-series={s.name}>
              {s.pts.length === 1
                ? <circle cx={sx(s.pts[0].ms)} cy={sy(s.pts[0].actual!)} r={4} fill={`var(--series-${s.slot})`} className="ring" />
                : <path d={s.pts.map((p, i) => `${i ? "L" : "M"}${sx(p.ms).toFixed(1)},${sy(p.actual!).toFixed(1)}`).join("")}
                    fill="none" stroke={`var(--series-${s.slot})`} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
              {series.length <= 4 && (
                <text x={W - M.r + 8} y={sy(s.pts[s.pts.length - 1].actual!)} className="direct" dominantBaseline="middle">{s.name}</text>
              )}
            </g>
          ))}
          {hover !== null && (
            <g className="crosshair">
              <line x1={hx} x2={hx} y1={M.t} y2={H - M.b} />
              {hoverPts.map(({ s, p }) => <circle key={s.name} cx={sx(p.ms)} cy={sy(p.actual!)} r={4} fill={`var(--series-${s.slot})`} className="ring" />)}
            </g>
          )}
        </svg>
        {hover !== null && hoverPts.length > 0 && (
          <div className="chart-tip" style={{ left: Math.min(hx + 12, W - 200), top: 8 }} role="status">
            <div className="tip-time">{hoverPts[0].p.timestamp}</div>
            {hoverPts.map(({ s, p }) => (
              <div key={s.name} className="tip-row"><i style={{ background: `var(--series-${s.slot})` }} />
                <span>{s.name}</span><b>{tempText(p.actual)} {units}</b></div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function niceTicks(lo: number, hi: number, n: number): number[] {
  const span = hi - lo;
  const step0 = span / Math.max(1, n);
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) ?? step0;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Number(v.toFixed(6)));
  return out;
}
