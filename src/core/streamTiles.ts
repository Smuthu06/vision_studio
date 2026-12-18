/**
 * Streaming status tiles: the state of a channel from its live frame information, a short history
 * per virtual channel (fps and dropped-frame counter) and the points of its one-minute trend line.
 * Pure functions, unit-tested; the UI is ui/StreamingTiles.tsx.
 */
import type { FrameRow } from "./vision";

/** Silent this long → "No data" (the rule the tree used too). */
export const STALE_MS = 2000;
/** The dropped-frame counter went up within this window → "Dropping frames". */
export const DROP_WINDOW_MS = 10_000;
/** History kept for the trend line. */
export const HISTORY_MS = 60_000;
/** At most one sample per virtual channel this often (the backend publishes every frame). */
export const SAMPLE_EVERY_MS = 500;

export interface Sample { at: number; fps: number | null; drops: number | null }

/** Live data of one channel: the latest frames and, per virtual channel, the recent samples. */
export interface ChannelLive {
  at: number;
  frames: FrameRow[];
  history?: Record<string, Sample[]>;
}

export type TileState = "streaming" | "dropping" | "nodata" | "off";

export const STATE_LABEL: Record<TileState, string> = {
  streaming: "Streaming", dropping: "Dropping frames", nodata: "No data", off: "Not connected",
};

/** The channel entry after a new message: the frames, and the history with one more sample per VC. */
export function addFrames(prev: ChannelLive | undefined, frames: FrameRow[], at: number): ChannelLive {
  const history: Record<string, Sample[]> = {};
  const old = prev?.history ?? {};
  for (const f of frames) {
    const key = String(f.vc);
    const list = (old[key] ?? []).filter((s) => at - s.at <= HISTORY_MS);
    const last = list[list.length - 1];
    if (!last || at - last.at >= SAMPLE_EVERY_MS) list.push({ at, fps: f.fps, drops: f.frameDrops });
    else list[list.length - 1] = { ...last, fps: f.fps, drops: f.frameDrops };   // newest values, same slot
    history[key] = list;
  }
  return { at, frames, history };
}

/** Frames dropped within the last DROP_WINDOW_MS for one VC (0 when the counter didn't go up). */
export function recentDrops(samples: Sample[] | undefined, now: number): number {
  if (!samples?.length) return 0;
  const latest = samples[samples.length - 1].drops;
  if (latest === null) return 0;
  // the counter just before the window, else the first sample in it
  const before = [...samples].reverse().find((s) => now - s.at > DROP_WINDOW_MS && s.drops !== null);
  const base = before?.drops ?? samples.find((s) => s.drops !== null)?.drops ?? latest;
  // a counter that restarted (backend reset) counts from zero
  return latest >= base ? latest - base : latest;
}

/** The state of a channel. */
export function channelState(ch: ChannelLive | undefined, now: number): TileState {
  if (!ch) return "off";
  if (now - ch.at > STALE_MS) return "nodata";
  return ch.frames.some((f) => recentDrops(ch.history?.[String(f.vc)], now) > 0) ? "dropping" : "streaming";
}

/** Channels by state, in tile order. */
export function countStates(states: TileState[]): Record<TileState, number> {
  const c: Record<TileState, number> = { streaming: 0, dropping: 0, nodata: 0, off: 0 };
  for (const s of states) c[s]++;
  return c;
}

/**
 * The trend line of the last HISTORY_MS as SVG polyline points in a w × h box. Time runs left to
 * right ending at `now`, over the time recorded so far (at least 5 s, at most HISTORY_MS), so a
 * channel connected a moment ago still gets a full-width line. The fps range is padded so a steady
 * rate is a flat line in the middle. Empty when there are fewer than two samples with a frame rate.
 */
export function sparkPoints(samples: Sample[] | undefined, now: number, w: number, h: number): string {
  const pts = (samples ?? []).filter((s) => s.fps !== null && now - s.at <= HISTORY_MS) as Array<Sample & { fps: number }>;
  if (pts.length < 2) return "";
  let lo = Math.min(...pts.map((p) => p.fps));
  let hi = Math.max(...pts.map((p) => p.fps));
  const pad = Math.max((hi - lo) * 0.15, Math.abs(hi) * 0.02, 0.5);
  lo -= pad; hi += pad;
  // the page's clock ticks once a second; samples are stamped on arrival and can be newer
  const end = Math.max(now, pts[pts.length - 1].at);
  const span = Math.min(HISTORY_MS, Math.max(5000, end - pts[0].at));
  const x = (at: number) => Math.max(0, w - ((end - at) / span) * w);
  const y = (v: number) => h - ((v - lo) / (hi - lo)) * h;
  return pts.map((p) => `${round(x(p.at))},${round(y(p.fps))}`).join(" ");
}

const round = (v: number) => Math.round(v * 10) / 10;

/** 171204 → "171 204" (thin groups, as on the bench screen). */
export function groupDigits(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return "–";
  const neg = v < 0;
  const s = String(Math.round(Math.abs(v))).replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f");
  return neg ? `−${s}` : s;
}

/** Seconds since `at`, for "No data · 6 s". */
export const ageSeconds = (at: number, now: number) => Math.max(0, Math.round((now - at) / 1000));
