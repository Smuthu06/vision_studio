/**
 * Run mode › virtual channel: Image Display, Embedded Line Info and Frame Analysis.
 *
 *   Image Display        Save Image / Save Raw (vision.channel.frameGrab), Refresh Image
 *                        (vision.image.refresh), Save Multiple; the image with zoom, pointer,
 *                        pan and crosshair tools and a pixel read-out
 *   Embedded Line Info   Get EL Info (vision.image.getELInfo), Save to CSV, Save Lines
 *                        (vision.image.saveEL); EL Information and Bitwise Monitoring tables
 *   Frame Analysis       FPS, Frame Counter, Width and Height over time from the measurement
 *                        log (500 points each, every 30 s), one chart per signal on a shared
 *                        time axis with a synced cursor
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FRAME_SIGNALS, frameSeries, type FrameSignal, type LogRow, type SeriesPoint } from "../core/measurements";
import { frameSignature, refreshAllowed, type ElInfo, type LiveFrame } from "../core/vision";
import { readLiveFrame } from "../platform";
import { Icon, type UiIconName } from "./icons";
import type { RunCommand } from "./RunPanels";

// ------------------------------------------------------------------------------------ state
export type GrabFormat = "BMP" | "RAW" | "BMP + RAW";
export interface VcRun {
  // Image Display
  imageUrl: string | null;       // object URL / data URL of the shown image
  live: boolean;                 // Run mode: show the live image (shared memory) instead of the saved one
  imagePath: string;             // where it came from
  imageMessage: string;
  folder: string;                // backend folder the grabs are saved in
  format: GrabFormat;
  count: number;                 // # of Images for Save Multiple
  saved: string[];               // files saved in this run, newest first
  // Embedded Line Info
  elResponse: string;
  el: ElInfo | null;
  elTab: "el" | "bitwise";
  position: number;
  lines: number;
  // Frame Analysis
  frameRows: LogRow[] | null;
  frameAt: number | null;
  frameElapsed: number | null;
  frameError: string | null;
  frameBusy: boolean;
  frameAuto: boolean;
  show: Record<FrameSignal, boolean>;
}
export const DEFAULT_FOLDER = "C:\\log";
export const newVcRun = (folder = DEFAULT_FOLDER): VcRun => ({
  imageUrl: null, live: true, imagePath: "", imageMessage: "", folder, format: "BMP", count: 1, saved: [],
  elResponse: "", el: null, elTab: "el", position: 1, lines: 1,
  frameRows: null, frameAt: null, frameElapsed: null, frameError: null, frameBusy: false, frameAuto: true,
  show: { FPS: true, "Frame Counter": true, Width: true, Height: true },
});
export const FRAME_EVERY_S = 30;
/** Image Display redraws the shared-memory image this often while it is shown. */
export const LIVE_EVERY_MS = 33;

interface Cmd { onCommand: (c: RunCommand) => void; busy: (c: RunCommand) => boolean }

function CmdButton({ cmd, c, icon, label, primary, disabled, title, testId }: {
  cmd: Cmd; c: RunCommand; icon: UiIconName; label: string; primary?: boolean; disabled?: boolean; title?: string; testId?: string;
}) {
  const busy = cmd.busy(c);
  return (
    <button className={`btn ${primary ? "btn-primary" : ""}`} disabled={disabled || busy} aria-busy={busy} title={title}
      data-testid={testId} onClick={() => cmd.onCommand(c)}>
      <Icon name={busy ? "spinner" : icon} size={15} className={busy ? "spin" : undefined} />{label}
    </button>
  );
}

function Field({ label, children, grow }: { label: string; children: ReactNode; grow?: boolean }) {
  return <label className={`run-field ${grow ? "grow" : ""}`}><span className="run-field-label">{label}</span>{children}</label>;
}

const intIn = (v: number, set: (n: number) => void, label: string, min: number, max: number) => (
  <input type="number" className="run-input num vc-num" aria-label={label} min={min} max={max} step={1} value={Number.isFinite(v) ? v : ""}
    onChange={(e) => set(e.target.value === "" ? NaN : Math.round(Number(e.target.value)))} />
);

// --------------------------------------------------------------------------- Image Display
/**
 * Live image: while the page is shown and `liveSizes` is set (Run mode), the backend's shared memory
 * is read every LIVE_EVERY_MS. Kept in this page, so only the page redraws 30 times a second.
 */
export function useLiveImage(on: boolean, sizes: Array<[number, number]> | null,
  /** camera wall: read this channel's own shared memory (<shared_memory>_<cameraModel>_<channel>) */
  target?: { cameraModel: string; channel: string }, every = LIVE_EVERY_MS) {
  const [frame, setFrame] = useState<LiveFrame | null>(null);
  const [error, setError] = useState("");
  /** when the picture in the shared memory last changed (a new frame was written) */
  const [changedAt, setChangedAt] = useState<Date | null>(null);
  const key = (sizes ? sizes.map((s) => s.join("x")).join(",") : "") + (target ? `@${target.cameraModel}/${target.channel}` : "");
  useEffect(() => {
    if (!on || !sizes) return;
    let stop = false;
    let timer: number | undefined;
    let sig: number | null = null;
    setChangedAt(null);
    const tick = async () => {
      const t0 = performance.now();
      let wait = every;
      try {
        const f = await readLiveFrame(sizes, target);
        if (stop) return;
        setFrame(f);
        setError("");
        const sg = frameSignature(f);
        if (sg !== sig) { sig = sg; setChangedAt(new Date()); }
      } catch (e) {
        if (stop) return;
        setError(e instanceof Error ? e.message : String(e));
        wait = 1000; // the backend may not have written an image yet: try again in a second
      }
      timer = window.setTimeout(() => void tick(), Math.max(0, wait - (performance.now() - t0)));
    };
    void tick();
    return () => { stop = true; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, key]);
  return { frame: on && sizes ? frame : null, error: on && sizes ? error : "",
    changedAt: on && sizes ? changedAt : null };
}

export function ImageDisplayPage({ state, onState, cmd, liveSizes, streamingMode, multipleDisplay = false }: {
  state: VcRun; onState: (p: Partial<VcRun>) => void; cmd: Cmd;
  /** CaptureMode with Multiple Display: the backend shows the images in its own windows (no shared memory) */
  multipleDisplay?: boolean;
  /** the channel's Streaming Mode: Refresh Image only in Single */
  streamingMode: string;
  /** Run mode: image sizes of this virtual channel (tester configuration) for the live image; null = no live image */
  liveSizes: Array<[number, number]> | null;
}) {
  const liveOn = state.live && liveSizes !== null;
  const live = useLiveImage(liveOn, liveSizes);
  const countOk = Number.isInteger(state.count) && state.count >= 1 && state.count <= 1000;
  const folderOk = state.folder.trim() !== "";
  return (
    <div className="run-status vc-page" data-testid="vc-image">
      <section className="card run-card">
        <div className="run-card-head"><h3 className="card-title">Image</h3>
          {liveSizes !== null && (
            <label className="log-auto live-toggle" title={`Show the backend's live image (shared memory), redrawn every ${LIVE_EVERY_MS} ms`}>
              <input type="checkbox" checked={state.live} onChange={(e) => onState({ live: e.target.checked })} aria-label="Show the live image" /> Live
            </label>
          )}
          {liveOn
            ? <span className={`live-state ${live.error ? "bad" : live.frame ? "ok" : ""}`} data-testid="live-state" title={live.error || undefined}>
                {live.error ? "No live image" : live.frame ? "Live" : "Waiting for the live image…"}
              </span>
            : null}
          {liveOn && !live.error && live.changedAt
            ? <span className="muted" data-testid="live-changed"
                title="Last time the picture in the shared memory changed. In Single streaming mode it changes only when the backend writes a frame (Refresh Image); in Continuous mode about 30 times a second.">
                image changed {live.changedAt.toLocaleTimeString()}
              </span>
            : null}
          {!liveOn && state.imagePath && <code className="muted vc-path" title={state.imagePath}>{state.imagePath}</code>}
        </div>
        {liveOn && live.error && <div className="log-meta bad" data-testid="live-error">{live.error}</div>}
        {liveOn
          ? <ImageViewer frame={live.frame} url={null} empty={live.error ? "No live image" : "Waiting for the live image…"} />
          : <ImageViewer url={state.imageUrl} frame={null} />}
      </section>
      <section className="card run-card">
        <div className="vc-bar">
          <div className="vc-group">
            <CmdButton cmd={cmd} c="saveImage" icon="image" label="Save Image" disabled={!folderOk} testId="save-image" />
            <CmdButton cmd={cmd} c="saveRaw" icon="file" label="Save Raw" disabled={!folderOk} testId="save-raw" />
            <CmdButton cmd={cmd} c="refreshImage" icon="refresh" label="Refresh Image" testId="refresh-image" disabled={!refreshAllowed(streamingMode)}
              title={refreshAllowed(streamingMode) ? "Take a new frame (Single streaming mode)"
                : `Refresh Image is available only when the channel's Streaming Mode is Single (this channel: ${streamingMode || "not set"})`} />
            <CmdButton cmd={cmd} c="showImage" icon="image" label="Show Image" testId="show-image" disabled={multipleDisplay}
              title={multipleDisplay ? "Multiple Display is on for this mode: the backend shows the images in its own windows" : undefined} />
          </div>
          <div className="vc-group">
            <Field label="Format">
              <select className="run-input" aria-label="Format of Save Multiple" value={state.format} onChange={(e) => onState({ format: e.target.value as GrabFormat })}>
                <option>BMP</option><option>RAW</option><option>BMP + RAW</option>
              </select>
            </Field>
            <Field label="# of Images">{intIn(state.count, (n) => onState({ count: n }), "Number of images", 1, 1000)}</Field>
            <CmdButton cmd={cmd} c="saveMultiple" icon="download" label="Save Multiple" disabled={!countOk || !folderOk} testId="save-multiple"
              title={`Save ${countOk ? state.count : "?"} × ${state.format}`} />
          </div>
        </div>
        <Field label="Save to (folder on the backend PC)" grow>
          <input className="run-input vc-folder" aria-label="Folder the backend saves the images in" value={state.folder} spellCheck={false}
            onChange={(e) => onState({ folder: e.target.value })} aria-invalid={!folderOk} />
        </Field>
        {state.imageMessage && <div className="log-meta" data-testid="image-message">{state.imageMessage}</div>}
        {multipleDisplay && (
          <div className="log-meta vc-multi" data-testid="multiple-display" role="note">
            <Icon name="info" size={14} /> Multiple Display is on for this CaptureMode: the backend shows the images in its own pop-up
            windows. Selecting a virtual channel sends no Show Image / Refresh Image, and there is no live image here.
          </div>
        )}
      </section>
      {state.saved.length > 0 && (
        <section className="card run-card">
          <div className="run-card-head"><h3 className="card-title">Saved in this run</h3><span className="muted">{state.saved.length} file(s)</span></div>
          <ul className="vc-saved" data-testid="saved-files">{state.saved.slice(0, 50).map((p, i) => <li key={i}><code>{p}</code></li>)}</ul>
        </section>
      )}
    </div>
  );
}

type Tool = "zoom" | "pointer" | "pan" | "crosshair";
const TOOLS: Array<{ id: Tool; icon: UiIconName; title: string }> = [
  { id: "zoom", icon: "zoomIn", title: "Zoom: click to zoom in, Shift+click to zoom out (or use the mouse wheel)" },
  { id: "pointer", icon: "pointer", title: "Pointer: pixel position and value" },
  { id: "pan", icon: "hand", title: "Pan: drag the image" },
  { id: "crosshair", icon: "crosshair", title: "Crosshair: lines through the pointed pixel" },
];

/** The image with zoom / pointer / pan / crosshair tools and a status line (size, zoom, pixel). */
export function ImageViewer({ url, frame = null, empty, fitOnResize = false }: {
  url: string | null;
  /** fit the image again when the viewer is resized (pop-out window) */
  fitOnResize?: boolean;
  /** live frame (RGBA), drawn on a canvas instead of the image at url */
  frame?: LiveFrame | null;
  empty?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pixels = useRef<CanvasRenderingContext2D | null>(null);
  const [tool, setTool] = useState<Tool>("pointer");
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [view, setView] = useState({ s: 1, x: 0, y: 0 });
  const [at, setAt] = useState<{ x: number; y: number; px: number; py: number; rgb: number[] } | null>(null);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);

  const fit = (w = size?.w, h = size?.h) => {
    const el = box.current;
    if (!el || !w || !h) return;
    const s = Math.min(el.clientWidth / w, el.clientHeight / h, 1) || 1;
    setView({ s, x: (el.clientWidth - w * s) / 2, y: (el.clientHeight - h * s) / 2 });
  };
  useEffect(() => { if (!frame) { setSize(null); setAt(null); } }, [url, frame === null]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = box.current;
    if (!fitOnResize || !el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => fit());
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitOnResize, size?.w, size?.h]); // eslint-disable-line react-hooks/exhaustive-deps

  // live frame: draw it, and fit the view when its size changes
  useEffect(() => {
    const c = canvas.current;
    if (!frame || !c) return;
    if (c.width !== frame.width || c.height !== frame.height) { c.width = frame.width; c.height = frame.height; }
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.putImageData(new ImageData(frame.data, frame.width, frame.height), 0, 0);
    pixels.current = ctx;
    if (!size || size.w !== frame.width || size.h !== frame.height) { setSize({ w: frame.width, h: frame.height }); fit(frame.width, frame.height); }
  }, [frame]); // eslint-disable-line react-hooks/exhaustive-deps

  const onLoad = (img: HTMLImageElement) => {
    const w = img.naturalWidth, h = img.naturalHeight;
    setSize({ w, h });
    fit(w, h);
    try {
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx?.drawImage(img, 0, 0);
      pixels.current = ctx;
    } catch { pixels.current = null; }
  };
  const zoomAt = (factor: number, cx: number, cy: number) => setView((v) => {
    const s = Math.min(32, Math.max(0.05, v.s * factor));
    const k = s / v.s;
    return { s, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
  });
  const local = (e: React.MouseEvent) => { const r = box.current!.getBoundingClientRect(); return { cx: e.clientX - r.left, cy: e.clientY - r.top }; };
  const onMove = (e: React.MouseEvent) => {
    const { cx, cy } = local(e);
    if (drag.current) { setView((v) => ({ ...v, x: drag.current!.vx + (e.clientX - drag.current!.x), y: drag.current!.vy + (e.clientY - drag.current!.y) })); return; }
    if (!size) return;
    const px = Math.floor((cx - view.x) / view.s), py = Math.floor((cy - view.y) / view.s);
    if (px < 0 || py < 0 || px >= size.w || py >= size.h) { setAt(null); return; }
    let rgb: number[] = [];
    if (!frame) try { rgb = Array.from(pixels.current?.getImageData(px, py, 1, 1).data.slice(0, 3) ?? []); } catch { rgb = []; }
    setAt({ x: cx, y: cy, px, py, rgb });
  };
  const onDown = (e: React.MouseEvent) => {
    if (!size) return;
    const { cx, cy } = local(e);
    if (tool === "zoom") zoomAt(e.shiftKey || e.altKey ? 1 / 1.5 : 1.5, cx, cy);
    else if (tool === "pan" || e.button === 1) drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
  };
  const onWheel = (e: React.WheelEvent) => { if (!size) return; const { cx, cy } = local(e); zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, cx, cy); };

  // live: the value under a still pointer follows the frames
  const rgbAt = (a: NonNullable<typeof at>): number[] => {
    if (!frame) return a.rgb;
    const i = (a.py * frame.width + a.px) * 4;
    return a.px < frame.width && a.py < frame.height ? [frame.data[i], frame.data[i + 1], frame.data[i + 2]] : [];
  };
  const shown = frame !== null || url !== null;
  const status = !shown ? (empty ?? "No image yet – press Refresh Image or Save Image.")
    : !size ? "Loading the image…"
    : `${size.w} × ${size.h} px · ${Math.round(view.s * 100)} %` + (at ? ` · x ${at.px}, y ${at.py}` + (rgbAt(at).length ? ` · RGB (${rgbAt(at).join(", ")})` : "") : "");
  return (
    <div className="viewer" data-testid="image-viewer">
      <div className="viewer-tools" role="toolbar" aria-label="Image tools">
        {TOOLS.map((t) => (
          <button key={t.id} className={`btn btn-icon ${tool === t.id ? "on" : ""}`} aria-pressed={tool === t.id} title={t.title} aria-label={t.title.split(":")[0]}
            onClick={() => setTool(t.id)}><Icon name={t.icon} size={16} /></button>
        ))}
        <span className="viewer-sep" />
        <button className="btn btn-icon" title="Fit to window" aria-label="Fit" onClick={() => fit()} disabled={!size}><Icon name="fit" size={16} /></button>
        <button className="btn btn-icon btn-text" title="Actual size (100 %)" aria-label="Actual size" disabled={!size}
          onClick={() => { const el = box.current; if (el && size) setView({ s: 1, x: (el.clientWidth - size.w) / 2, y: (el.clientHeight - size.h) / 2 }); }}>1:1</button>
      </div>
      <div className={`viewer-box tool-${tool}`} ref={box} onMouseMove={onMove} onMouseDown={onDown} onWheel={onWheel}
        onMouseUp={() => { drag.current = null; }} onMouseLeave={() => { drag.current = null; setAt(null); }}>
        {frame ? (
          <canvas ref={canvas} aria-label="Live image of this virtual channel" role="img"
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`, imageRendering: view.s >= 4 ? "pixelated" : "auto" }} />
        ) : url ? (
          <img src={url} alt="Frame of this virtual channel" draggable={false} onLoad={(e) => onLoad(e.currentTarget)}
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`, imageRendering: view.s >= 4 ? "pixelated" : "auto" }} />
        ) : <div className="viewer-empty muted"><Icon name="image" size={28} />{empty ?? "No image"}</div>}
        {tool === "crosshair" && at && <>
          <div className="viewer-cross h" style={{ top: at.y }} /><div className="viewer-cross v" style={{ left: at.x }} />
        </>}
      </div>
      <div className="viewer-status" data-testid="viewer-status">{status}</div>
    </div>
  );
}

// ------------------------------------------------------------------------ Embedded Line Info
export function ElInfoPage({ state, onState, cmd, onCsv }: {
  state: VcRun; onState: (p: Partial<VcRun>) => void; cmd: Cmd; onCsv: () => void;
}) {
  const el = state.el;
  const okPos = Number.isInteger(state.position) && state.position >= 0;
  const okLines = Number.isInteger(state.lines) && state.lines >= 1;
  return (
    <div className="run-status vc-page" data-testid="vc-el">
      <section className="card run-card">
        <div className="vc-bar">
          <div className="vc-group grow">
            <Field label="Response" grow><output className="run-response" data-testid="el-response">{state.elResponse}</output></Field>
            <CmdButton cmd={cmd} c="getElInfo" icon="list" label="Get EL Info" primary testId="get-el" />
            <button className="btn" onClick={onCsv} disabled={!el} data-testid="el-csv" title="Save the table shown below as CSV"><Icon name="download" size={15} />Save to CSV</button>
          </div>
          <div className="vc-group">
            <Field label="Position">{intIn(state.position, (n) => onState({ position: n }), "Line position", 0, 100000)}</Field>
            <Field label="# of Lines">{intIn(state.lines, (n) => onState({ lines: n }), "Number of lines", 1, 100000)}</Field>
            <CmdButton cmd={cmd} c="saveLines" icon="save" label="Save Lines" disabled={!okPos || !okLines} testId="save-lines" />
          </div>
        </div>
      </section>
      <section className="card card-flush log-table-card">
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={state.elTab === "el"} className={`tab ${state.elTab === "el" ? "active" : ""}`} onClick={() => onState({ elTab: "el" })}>
            EL Information<span className="count">{el?.rows.length ?? 0}</span></button>
          <button role="tab" aria-selected={state.elTab === "bitwise"} className={`tab ${state.elTab === "bitwise" ? "active" : ""}`} onClick={() => onState({ elTab: "bitwise" })}>
            Bitwise Monitoring<span className="count">{el?.bitwise.length ?? 0}</span></button>
        </div>
        {state.elTab === "el"
          ? <SimpleTable testId="el-table" head={["Item Name", "Data (Hex)", "Calculated Values"]} widths="1fr 2fr 1.2fr"
              rows={(el?.rows ?? []).map((r) => [r.name, r.hex, r.calculated])} mono={[1]} empty={el ? "No embedded line items in the reply." : "Press Get EL Info."} />
          : <SimpleTable testId="bitwise-table" head={["Item Name", "Data (Hex)", "Data (Binary)", "Errors"]} widths="1fr 1fr 1.4fr 1.4fr"
              rows={(el?.bitwise ?? []).map((r) => [r.name, r.hex, r.binary, r.errors])} mono={[1, 2]} bad={(r) => r[3] !== ""}
              empty={el ? "No bitwise monitoring in the reply." : "Press Get EL Info."} />}
        {el && el.raw.length > 0 && (
          <details className="el-raw">
            <summary>EL Raw · {el.raw.length} value pairs</summary>
            <code>{el.raw.map((p) => p.map((v) => v.toString(16).toUpperCase().padStart(2, "0")).join(" ")).join("  ")}</code>
          </details>
        )}
      </section>
    </div>
  );
}

function SimpleTable({ head, rows, widths, mono = [], bad, empty, testId }: {
  head: string[]; rows: string[][]; widths: string; mono?: number[]; bad?: (r: string[]) => boolean; empty: string; testId?: string;
}) {
  return (
    <div className="log-table el-table" role="table" data-testid={testId}>
      <div className="log-row log-head" style={{ gridTemplateColumns: widths }} role="row">
        {head.map((h) => <div key={h} className="log-cell" role="columnheader">{h}</div>)}
      </div>
      {rows.length === 0 ? <div className="log-empty muted">{empty}</div> : rows.map((r, i) => (
        <div key={i} className={`log-row ${i % 2 ? "odd" : ""} ${bad?.(r) ? "bad" : ""}`} style={{ gridTemplateColumns: widths }} role="row">
          {r.map((c, j) => <div key={j} className={`log-cell ${mono.includes(j) ? "mono" : ""}`} role="cell" title={c.length > 16 ? c : undefined}>{c}</div>)}
        </div>
      ))}
    </div>
  );
}

// --------------------------------------------------------------------------- Frame Analysis
const SLOT: Record<FrameSignal, number> = { FPS: 1, "Frame Counter": 2, Width: 3, Height: 4 };

export function FrameAnalysisPage({ state, onState, device, vc, onFetch }: {
  state: VcRun; onState: (p: Partial<VcRun>) => void; device: string; vc: number | null; onFetch: (manual?: boolean) => Promise<void>;
}) {
  const fetchRef = useRef(onFetch);
  fetchRef.current = onFetch;
  const busyRef = useRef(false);
  busyRef.current = state.frameBusy;
  useEffect(() => {
    if (!state.frameAuto) return;
    const tick = () => { if (!busyRef.current) void fetchRef.current(); };
    tick();
    const t = setInterval(tick, FRAME_EVERY_S * 1000);
    return () => clearInterval(t);
  }, [state.frameAuto]);

  const series = useMemo(() => frameSeries(state.frameRows ?? [], device, vc), [state.frameRows, device, vc]);
  const shown = FRAME_SIGNALS.filter((s) => state.show[s.key]);
  const all = shown.flatMap((s) => series[s.key]);
  const x0 = all.length ? Math.min(...all.map((p) => p.ms)) : 0;
  const x1 = all.length ? Math.max(...all.map((p) => p.ms)) : 1;
  const [hover, setHover] = useState<number | null>(null);
  const count = FRAME_SIGNALS.reduce((a, s) => a + series[s.key].length, 0);

  return (
    <div className="run-status vc-page" data-testid="vc-frames">
      <section className="card run-card">
        <div className="vc-bar">
          <div className="vc-group frame-signals" role="group" aria-label="Signals">
            {FRAME_SIGNALS.map((s) => (
              <label key={s.key} className="log-auto">
                <input type="checkbox" checked={state.show[s.key]} aria-label={`Show ${s.label}`}
                  onChange={(e) => onState({ show: { ...state.show, [s.key]: e.target.checked } })} />
                <i className="swatch" style={{ background: `var(--series-${SLOT[s.key]})` }} />{s.label}
              </label>
            ))}
          </div>
          <div className="vc-group">
            <label className="log-auto">
              <input type="checkbox" checked={state.frameAuto} onChange={(e) => onState({ frameAuto: e.target.checked })} aria-label="Refresh every 30 seconds" />
              Every {FRAME_EVERY_S} s
            </label>
            <button className="btn btn-primary run-exec" disabled={state.frameBusy} aria-busy={state.frameBusy} onClick={() => void onFetch(true)} data-testid="frames-fetch">
              <Icon name={state.frameBusy ? "spinner" : "refresh"} size={15} className={state.frameBusy ? "spin" : undefined} />Refresh
            </button>
          </div>
        </div>
        <div className={`log-meta ${state.frameError ? "bad" : ""}`} data-testid="frames-meta" role={state.frameError ? "alert" : undefined}>
          {state.frameError ? <><Icon name="warning" size={14} />{state.frameError}</>
            : state.frameRows === null ? "Loading the latest frame measurements…"
            : <>{count.toLocaleString()} points of {device}{vc !== null ? ` VC${vc}` : ""}
                {state.frameAt !== null && <> · fetched {new Date(state.frameAt).toLocaleTimeString()}</>}
                {state.frameElapsed !== null && <> · {state.frameElapsed} ms</>}
                {state.frameAuto && <> · every {FRAME_EVERY_S} s</>}</>}
        </div>
      </section>
      <section className="card run-card viz-root">
        <div className="run-card-head"><h3 className="card-title">Frame Analysis</h3>
          {hover !== null && <span className="muted mono-sm">{new Date(hover).toISOString().replace("T", " ").slice(0, 23)}</span>}</div>
        {!shown.length ? <div className="chart-empty muted">Choose at least one signal.</div>
          : !all.length ? <div className="chart-empty muted" data-testid="frames-empty">{state.frameRows === null ? "Loading…" : "No frame measurements of this channel yet."}</div>
          : shown.map((s, i) => (
            <MiniChart key={s.key} title={s.label} units={s.units} slot={SLOT[s.key]} points={series[s.key]} x0={x0} x1={x1}
              hover={hover} onHover={setHover} showTime={i === shown.length - 1} />
          ))}
      </section>
    </div>
  );
}

/** One signal over time: 2px line, recessive grid, synced crosshair and value read-out. */
function MiniChart({ title, units, slot, points, x0, x1, hover, onHover, showTime }: {
  title: string; units: string; slot: number; points: SeriesPoint[]; x0: number; x1: number;
  hover: number | null; onHover: (ms: number | null) => void; showTime: boolean;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(720);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(320, el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = showTime ? 168 : 146, M = { l: 64, r: 92, t: 32, b: showTime ? 26 : 8 };
  const vals = points.map((p) => p.value);
  let y0 = vals.length ? Math.min(...vals) : 0, y1 = vals.length ? Math.max(...vals) : 1;
  if (y1 - y0 < 1e-9) { y0 -= 1; y1 += 1; }
  const pad = (y1 - y0) * 0.1; y0 -= pad; y1 += pad;
  const sx = (ms: number) => M.l + (x1 === x0 ? (W - M.l - M.r) / 2 : ((ms - x0) / (x1 - x0)) * (W - M.l - M.r));
  const sy = (v: number) => M.t + (1 - (v - y0) / (y1 - y0)) * (H - M.t - M.b);
  const ticks = niceTicks(y0, y1, 3);
  const near = hover === null || !points.length ? null : points.reduce((b, p) => (Math.abs(p.ms - hover) < Math.abs(b.ms - hover) ? p : b), points[0]);
  const last = points[points.length - 1];
  const fmt = (v: number) => (Number.isInteger(v) ? v.toLocaleString() : v.toFixed(2));
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    if (px < M.l || px > W - M.r) return onHover(null);
    onHover(x1 === x0 ? x0 : x0 + ((px - M.l) / (W - M.l - M.r)) * (x1 - x0));
  };
  const time = (ms: number) => new Date(ms).toISOString().slice(11, 19);
  return (
    <div className="mini-chart temp-chart" ref={wrap} data-signal={title}>
      <svg width={W} height={H} role="img" aria-label={`${title} over time`} onMouseMove={onMove} onMouseLeave={() => onHover(null)}>
        <text x={4} y={8} className="series-title" dominantBaseline="hanging">{title}{units && <tspan className="tick" dx={6}>({units})</tspan>}</text>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={M.l} x2={W - M.r} y1={sy(t)} y2={sy(t)} className="grid" />
            <text x={M.l - 6} y={sy(t)} className="tick" textAnchor="end" dominantBaseline="middle">{fmt(t)}</text>
          </g>
        ))}
        {showTime && [0, 0.5, 1].map((f, i) => (
          <text key={i} x={sx(x0 + f * (x1 - x0))} y={H - 6} className="tick" textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"}>{time(x0 + f * (x1 - x0))}</text>
        ))}
        {points.length > 1
          ? <path d={points.map((p, i) => `${i ? "L" : "M"}${sx(p.ms).toFixed(1)},${sy(p.value).toFixed(1)}`).join("")} fill="none"
              stroke={`var(--series-${slot})`} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          : points.length === 1 && <circle cx={sx(points[0].ms)} cy={sy(points[0].value)} r={4} fill={`var(--series-${slot})`} className="ring" />}
        {last && <text x={W - M.r + 8} y={sy(last.value)} className="direct" dominantBaseline="middle">{fmt(last.value)}</text>}
        {hover !== null && (
          <g className="crosshair">
            <line x1={sx(hover)} x2={sx(hover)} y1={M.t} y2={H - M.b} />
            {near && <circle cx={sx(near.ms)} cy={sy(near.value)} r={4} fill={`var(--series-${slot})`} className="ring" />}
          </g>
        )}
      </svg>
      {near && <div className="mini-value" data-testid={`cursor-${title}`}>{fmt(near.value)}{units ? ` ${units}` : ""}</div>}
      {!points.length && <div className="mini-none muted">no data</div>}
    </div>
  );
}

function niceTicks(lo: number, hi: number, n: number): number[] {
  const step0 = (hi - lo) / Math.max(1, n);
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) ?? step0;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Number(v.toFixed(6)));
  return out;
}
