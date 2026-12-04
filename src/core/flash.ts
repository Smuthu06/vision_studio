/**
 * Backend health (vision.healthCheck) and the Camera Flashing window: payloads and how the
 * replies / progress messages are read. Subjects: TOPIC in vision.ts.
 */
import { parseLoose } from "./vision";

// ------------------------------------------------------------------------------- health check
/** Every 5 minutes (and at start-up, and when the status bar item is clicked). */
export const HEALTH_EVERY_MS = 5 * 60 * 1000;
/** Once more 20 s after Start is sent (the backend initializes its workers / the FPGA board). */
export const HEALTH_AFTER_START_MS = 20 * 1000;

/**
 * unreachable: no reply (NATS server or backend not answering) · stopped: application_active false ·
 * workers: backend running, workers not active (FPGA board not initialized) · healthy: both true.
 */
export type HealthLevel = "unknown" | "checking" | "unreachable" | "stopped" | "workers" | "healthy";
export interface Health {
  level: HealthLevel;
  /** application_active: the backend runs */
  active: boolean | null;
  /** healthy: the backend's workers are active (FPGA board initialized) */
  healthy: boolean | null;
  /** the backend's own timestamp */
  timestamp: string | null;
  /** when Vision Studio asked (ms) */
  checkedAt: number | null;
  message: string;
}
export const noHealth = (): Health => ({ level: "unknown", active: null, healthy: null, timestamp: null, checkedAt: null, message: "Not checked yet" });

const bool = (v: unknown): boolean | null =>
  typeof v === "boolean" ? v : v === "true" || v === 1 ? true : v === "false" || v === 0 ? false : null;

/** {"application_active":false,"timestamp":"04-12-2026 06:14:30","healthy":false} */
export function parseHealth(text: string, checkedAt: number): Health {
  const j = parseLoose(text);
  const o = j && typeof j === "object" && !Array.isArray(j)
    ? ((j as Record<string, unknown>).data && typeof (j as Record<string, unknown>).data === "object" ? (j as Record<string, Record<string, unknown>>).data : j as Record<string, unknown>)
    : null;
  if (!o) return { ...noHealth(), level: "unreachable", checkedAt, message: `Unexpected reply: ${text.slice(0, 80) || "(empty)"}` };
  const active = bool(o.application_active), healthy = bool(o.healthy);
  const timestamp = typeof o.timestamp === "string" ? o.timestamp : null;
  const level: HealthLevel = active === false ? "stopped" : healthy === true ? "healthy" : "workers";
  return { level, active, healthy, timestamp, checkedAt, message: HEALTH_TEXT[level] };
}

export const HEALTH_TEXT: Record<HealthLevel, string> = {
  unknown: "Backend: not checked yet",
  checking: "Backend: checking…",
  unreachable: "Backend: no reply",
  stopped: "Backend: not running",
  workers: "Backend running · workers not active",
  healthy: "Backend healthy",
};

// ------------------------------------------------------------------------------- camera flashing
/** Firmware: {"cameraModel","channelName","filepath"} (as sendI2CFile). */
export const flashFwPayload = (cameraModel: string, channelName: string, filepath: string) => ({ cameraModel, channelName, filepath });

/** vision.cameraflash.progress / vision.cameraflash.complete */
export const FLASH_SUBJECT = "vision.cameraflash.*";

export interface FlashProgress {
  written: number;
  total: number;
  /** error_status.status true: the backend reports a failure */
  error: string | null;
  readResponse: number[];
}
export interface FlashComplete { completed: boolean; written: number | null }

const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
/** A key as specified or written without the stray space / question mark ("number_of_bytes _written"). */
const pick = (o: Record<string, unknown>, ...keys: string[]) => {
  for (const k of keys) if (k in o) return o[k];
  const norm = (k: string) => k.toLowerCase().replace(/[\s?_]/g, "");
  const want = new Set(keys.map(norm));
  const hit = Object.keys(o).find((k) => want.has(norm(k)));
  return hit === undefined ? undefined : o[hit];
};

/** {"number_of_bytes _written":23,"error_status":{"status":false,"code":0,"source":""},"total_byte":230,"read_response":[45,78]} */
export function parseFlashProgress(text: string): FlashProgress | null {
  const j = parseLoose(text);
  if (!j || typeof j !== "object" || Array.isArray(j)) return null;
  const o = j as Record<string, unknown>;
  const written = num(pick(o, "number_of_bytes _written", "number_of_bytes_written", "bytes_written"));
  const total = num(pick(o, "total_byte", "total_bytes"));
  if (written === null && total === null) return null;
  const es = pick(o, "error_status");
  let error: string | null = null;
  if (es && typeof es === "object") {
    const e = es as Record<string, unknown>;
    if (bool(e.status) === true) error = `error ${String(e.code ?? "")}${e.source ? ` (${String(e.source)})` : ""}`.trim();
  }
  const rr = pick(o, "read_response");
  return { written: written ?? 0, total: total ?? 0, error, readResponse: Array.isArray(rr) ? rr.map(Number) : [] };
}

/** {"completed?":true,"bytes_written":230} */
export function parseFlashComplete(text: string): FlashComplete | null {
  const j = parseLoose(text);
  if (!j || typeof j !== "object" || Array.isArray(j)) return null;
  const o = j as Record<string, unknown>;
  const c = bool(pick(o, "completed?", "completed"));
  if (c === null) return null;
  return { completed: c, written: num(pick(o, "bytes_written", "number_of_bytes _written")) };
}

/** 0–100, or null while the total is unknown. */
export const flashPercent = (p: FlashProgress | null): number | null =>
  p && p.total > 0 ? Math.max(0, Math.min(100, (p.written / p.total) * 100)) : null;
