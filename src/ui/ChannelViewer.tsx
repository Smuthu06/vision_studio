/**
 * Open bench › image viewer: one channel's live image, large, with zoom / pan / pixel probe
 * (ImageViewer), overlays (thirds grid, clipping, focus peaking), a histogram, live quality
 * numbers (exposure, contrast, clipped and crushed pixels, sharpness, frozen-frame check) and
 * Save Image / Save RAW. Opened from a tile of the camera wall (double-click or Open viewer).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  HIST_BINS, NO_OVERLAYS, frameSignature, imageStats, withOverlays, type ImageStats, type Overlays,
} from "../core/imageStats";
import { STATE_LABEL, channelState } from "../core/streamTiles";
import type { LiveFrame } from "../core/vision";
import { storage } from "../platform";
import type { WallChannel } from "./Cockpit";
import { Icon } from "./icons";
import { ImageViewer, useLiveImage } from "./VcPanels";

const OVERLAY_KEY = "vision-studio.viewerOverlays";
const FROZEN_AFTER_MS = 2000;

function loadOverlays(): Overlays {
  try { return { ...NO_OVERLAYS, ...JSON.parse(storage.get(OVERLAY_KEY) ?? "{}") }; } catch { return NO_OVERLAYS; }
}

export function ChannelViewer({ ch, now, onBack, onSave, saving, message }: {
  ch: WallChannel;
  now: number;
  onBack: () => void;
  onSave: (kind: "saveImage" | "saveRaw") => void;
  saving: boolean;
  /** result of the last save (or why the image is missing) */
  message: string;
}) {
  const sizes = ch.sizes.length ? ch.sizes : null;
  const live = useLiveImage(sizes !== null, sizes, undefined, 33);
  const [overlays, setOverlays] = useState<Overlays>(loadOverlays);
  useEffect(() => { storage.set(OVERLAY_KEY, JSON.stringify(overlays)); }, [overlays]);
  const frame = live.frame;

  const shown: LiveFrame | null = useMemo(() => frame
    ? { width: frame.width, height: frame.height, data: withOverlays(frame.data, frame.width, frame.height, overlays) as LiveFrame["data"] }
    : null, [frame, overlays]);
  const stats = useMemo(() => (frame ? imageStats(frame.data, frame.width, frame.height) : null), [frame]);

  // frozen-frame check: the picture has not changed for FROZEN_AFTER_MS while frames keep coming
  const sig = useRef<{ value: number; since: number } | null>(null);
  const [frozenFor, setFrozenFor] = useState(0);
  useEffect(() => {
    if (!frame) { sig.current = null; setFrozenFor(0); return; }
    const v = frameSignature(frame.data, frame.width, frame.height), t = Date.now();
    if (!sig.current || sig.current.value !== v) sig.current = { value: v, since: t };
    setFrozenFor(t - sig.current.since);
  }, [frame]);

  const state = channelState(ch.live, now);
  const f = ch.live?.frames[0];
  const toggle = (k: keyof Overlays) => setOverlays((o) => ({ ...o, [k]: !o[k] }));
  const chips: Array<[keyof Overlays, string, string]> = [
    ["grid", "Thirds grid", "Rule-of-thirds lines"],
    ["clipping", "Clipping", "Clipped pixels red (a channel ≥ 250), crushed pixels blue (all ≤ 5)"],
    ["peaking", "Focus peaking", "Strong edges – the parts in focus – cyan"],
  ];

  return (
    <div className="channel-viewer" data-testid="channel-viewer">
      <div className="cv-bar">
        <button type="button" className="btn btn-sm" onClick={onBack} data-testid="viewer-back"><Icon name="chevronLeft" size={14} />Camera wall</button>
        <div className="cv-title">
          <b>{ch.cameraModel} · {ch.channel}</b>
          <span className="muted small">{ch.label}{f ? ` · VC${String(f.vc)}` : ""}</span>
        </div>
        <span className={`tile-state st-${state}`}><span className="dot" />{STATE_LABEL[state]}</span>
        {f?.fps !== null && f?.fps !== undefined && <span className="mono muted">{f.fps.toFixed(2)} fps</span>}
        <span className="spacer" />
        <div className="cv-chips" role="group" aria-label="Overlays">
          {chips.map(([k, label, title]) => (
            <button key={k} type="button" className={`chip ${overlays[k] ? "on" : ""}`} aria-pressed={overlays[k]} title={title}
              onClick={() => toggle(k)} data-testid={`overlay-${k}`}>{label}</button>
          ))}
        </div>
      </div>

      <div className="cv-body">
        <div className="cv-image">
          <ImageViewer url={null} frame={shown} fitOnResize
            empty={sizes === null ? "No image size for this channel in the tester" : live.error ?? "Waiting for the live image…"} />
        </div>

        <aside className="cv-side" aria-label="Image analysis" data-testid="viewer-analysis">
          <section className="insp-card">
            <div className="insp-card-head"><b>Histogram</b><span className="spacer" /><span className="muted small">RGB</span></div>
            <Histogram stats={stats} />
            <div className="cv-row muted small"><span>Clipped {pct(stats?.clipped)}</span><span>Mean {num(stats?.mean, 0)}</span></div>
          </section>

          <section className="insp-card" data-testid="viewer-metrics">
            <b>Live quality</b>
            <Metric label="Exposure (mean luma)" value={`${num(stats?.mean, 0)} / 255`} level={stats ? (stats.mean < 40 || stats.mean > 215 ? "warn" : "ok") : "none"} bar={stats ? stats.mean / 255 : 0} />
            <Metric label="Contrast (luma std. dev.)" value={num(stats?.contrast, 1)} level={stats ? (stats.contrast < 8 ? "warn" : "ok") : "none"} bar={stats ? Math.min(1, stats.contrast / 80) : 0} />
            <Metric label="Clipped pixels" value={pct(stats?.clipped)} level={stats ? (stats.clipped > 0.02 ? "warn" : "ok") : "none"} bar={stats ? Math.min(1, stats.clipped * 10) : 0} />
            <Metric label="Crushed blacks" value={pct(stats?.dark)} level={stats ? (stats.dark > 0.05 ? "warn" : "ok") : "none"} bar={stats ? Math.min(1, stats.dark * 5) : 0} />
            <Metric label="Sharpness (Laplacian var.)" value={num(stats?.sharpness, 0)} level={stats ? "ok" : "none"} bar={stats ? Math.min(1, Math.log10(1 + stats.sharpness) / 4) : 0}
              title="Higher is sharper. Compare the same scene before and after focusing." />
            <Metric label="Frozen-frame check" testId="metric-frozen"
              value={!frame ? "—" : frozenFor >= FROZEN_AFTER_MS ? `Frozen ${(frozenFor / 1000).toFixed(0)} s` : "Changing"}
              level={!frame ? "none" : frozenFor >= FROZEN_AFTER_MS ? "bad" : "ok"} bar={frame ? 1 : 0} />
            <div className="muted small">Measured on the 8-bit image shown, about {stats ? Math.round(stats.samples / 1000) : 0} k pixels sampled.</div>
          </section>

          <section className="insp-card">
            <b>Save</b>
            <div className="i2c-row">
              <button type="button" className="btn btn-sm btn-primary" disabled={saving || !ch.vc} onClick={() => onSave("saveImage")} data-testid="viewer-save-image">
                <Icon name={saving ? "spinner" : "download"} size={14} className={saving ? "spin" : undefined} />Save Image</button>
              <button type="button" className="btn btn-sm" disabled={saving || !ch.vc} onClick={() => onSave("saveRaw")} data-testid="viewer-save-raw">
                <Icon name="download" size={14} />Save RAW</button>
            </div>
            {message && <div className="muted small" data-testid="viewer-message">{message}</div>}
            <div className="muted small">Saved by the backend to the folder set on the channel's Image Display page (default C:\log).</div>
          </section>
        </aside>
      </div>
    </div>
  );
}

const num = (v: number | undefined, d: number) => (v === undefined ? "—" : v.toFixed(d));
const pct = (v: number | undefined) => (v === undefined ? "—" : `${(v * 100).toFixed(v < 0.01 ? 2 : 1)} %`);

function Metric({ label, value, level, bar, title, testId }: {
  label: string; value: string; level: "ok" | "warn" | "bad" | "none"; bar: number; title?: string; testId?: string;
}) {
  return (
    <div className="cv-metric" title={title} data-testid={testId}>
      <div className="cv-row"><span>{label}</span><b className={`mono lvl-${level}`}>{value}</b></div>
      <div className="cv-bar-track"><div className={`cv-bar-fill lvl-${level}`} style={{ width: `${Math.round(Math.max(0, Math.min(1, bar)) * 100)}%` }} /></div>
    </div>
  );
}

function Histogram({ stats }: { stats: ImageStats | null }) {
  const W = 300, H = 96;
  if (!stats) return <div className="cv-hist empty muted small">No image</div>;
  const max = Math.max(1, ...stats.hist.r, ...stats.hist.g, ...stats.hist.b);
  const path = (bins: number[]) => {
    const pts = bins.map((c, i) => `${((i + 0.5) * W) / HIST_BINS},${H - (Math.sqrt(c / max) * (H - 4))}`);
    return `M0,${H} L${pts.join(" L")} L${W},${H} Z`;
  };
  return (
    <svg className="cv-hist" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
      aria-label={`Histogram: mean ${stats.mean.toFixed(0)}, ${(stats.clipped * 100).toFixed(1)} % clipped`}>
      <path d={path(stats.hist.r)} className="h-r" />
      <path d={path(stats.hist.g)} className="h-g" />
      <path d={path(stats.hist.b)} className="h-b" />
    </svg>
  );
}
