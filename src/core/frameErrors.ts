/**
 * Run mode › Frame Analysis Worker (camera model tab, and the Frame Analysis Worker node):
 * the frame errors of the backend's frame analysis worker, per channel.
 *   vision.errorInfo.frameErrorMonitoring {"cameraModel":"sample","channel":"front","option":"500"}
 *   → {"Reply Data":[{"timeStamp":"2026-07-30T11:34:33.465Z","Error":"CRC Error:","Message":"26 ocurrencies in the last second"}],
 *      "channel":"front","cameraModel":"sample"}
 */
import { parseLoose } from "./vision";

/** "option" as specified: the latest 500 entries. */
export const FRAME_ERROR_OPTION = "500";

export const frameErrorPayload = (cameraModel: string, channel: string) => ({ cameraModel, channel, option: FRAME_ERROR_OPTION });

export interface FrameErrorRow {
  /** as sent (ISO 8601) */
  timestamp: string;
  /** ms since epoch, NaN when the timestamp can't be read */
  time: number;
  /** "Error: Message", e.g. "CRC Error: 26 ocurrencies in the last second" */
  error: string;
  channel: string;
}

/** "CRC Error:" + "26 ocurrencies…" → "CRC Error: 26 ocurrencies…" (adds the colon when missing). */
export function errorText(error: unknown, message: unknown): string {
  const e = String(error ?? "").trim(), m = String(message ?? "").trim();
  if (!e) return m;
  if (!m) return e.replace(/:$/, "");
  return /:$/.test(e) ? `${e} ${m}` : `${e}: ${m}`;
}

/** Reads one reply; rows without a channel get `channel` (the one asked for). */
export function parseFrameErrors(text: string, channel: string): FrameErrorRow[] {
  const j = parseLoose(text);
  if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error(`Unexpected reply: ${text.slice(0, 120) || "(empty)"}`);
  const o = j as Record<string, unknown>;
  const data = (o["Reply Data"] ?? o.ReplyData ?? o.replyData ?? (o.data as Record<string, unknown> | undefined)?.["Reply Data"]) as unknown;
  if (data === undefined || data === null) return [];
  if (!Array.isArray(data)) throw new Error("'Reply Data' is not a list");
  const ch = typeof o.channel === "string" && o.channel ? o.channel : channel;
  return data.filter((r): r is Record<string, unknown> => !!r && typeof r === "object").map((r) => {
    const ts = String(r.timeStamp ?? r.timestamp ?? r.TimeStamp ?? "");
    return { timestamp: ts, time: Date.parse(ts), error: errorText(r.Error ?? r.error, r.Message ?? r.message), channel: typeof r.channel === "string" && r.channel ? r.channel : ch };
  });
}

/** All channels together, newest first (rows with an unreadable time last, in their order). */
export function mergeFrameErrors(lists: FrameErrorRow[][]): FrameErrorRow[] {
  const all = lists.flat();
  return all.map((r, i) => ({ r, i })).sort((a, b) => {
    const ta = Number.isNaN(a.r.time) ? -Infinity : a.r.time, tb = Number.isNaN(b.r.time) ? -Infinity : b.r.time;
    return tb - ta || a.i - b.i;
  }).map((x) => x.r);
}

/** 2026-07-30T11:34:33.465Z → 2026-07-30 13:34:33.465 (this PC's time); unreadable: as sent. */
export function localTimestamp(r: FrameErrorRow): string {
  if (Number.isNaN(r.time)) return r.timestamp;
  const d = new Date(r.time), p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

// ------------------------------------------------------------------ tiles: one channel's errors at a glance
/** "CRC Error: 26 ocurrencies…" → "CRC Error"; text without a colon is its own type. */
export function errorType(error: string): string {
  const i = error.indexOf(":");
  return (i > 0 ? error.slice(0, i) : error).trim() || "Error";
}

export interface ErrorTypeSummary { type: string; count: number; latest: FrameErrorRow }
export interface ChannelErrorSummary {
  count: number;
  /** newest first (the order of mergeFrameErrors) */
  rows: FrameErrorRow[];
  /** by type, most frequent first (then the most recent) */
  types: ErrorTypeSummary[];
}

/** The errors of one channel from the merged rows (newest first), grouped by type. */
export function summarizeChannel(rows: FrameErrorRow[], channel: string): ChannelErrorSummary {
  const mine = rows.filter((r) => r.channel === channel);
  const byType = new Map<string, ErrorTypeSummary>();
  for (const r of mine) {
    const t = errorType(r.error);
    const s = byType.get(t);
    if (s) s.count++;
    else byType.set(t, { type: t, count: 1, latest: r });   // rows are newest first: the first one is the latest
  }
  const time = (r: FrameErrorRow) => (Number.isNaN(r.time) ? -Infinity : r.time);
  const types = [...byType.values()].sort((a, b) => b.count - a.count || time(b.latest) - time(a.latest) || a.type.localeCompare(b.type));
  return { count: mine.length, rows: mine, types };
}

/** The failure message of one channel ("Front: timeout" → "timeout"), if its request failed. */
export function channelFailure(failures: string[], channel: string): string | null {
  const f = failures.find((x) => x.startsWith(`${channel}: `));
  return f ? f.slice(channel.length + 2) : null;
}

/** 2026-07-30T11:34:33.465Z → "13:34:33" (this PC's time); unreadable: as sent. */
export function localTime(r: FrameErrorRow): string {
  return Number.isNaN(r.time) ? r.timestamp : localTimestamp(r).slice(11, 19);
}
