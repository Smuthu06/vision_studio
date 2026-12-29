/**
 * Run mode › I2C Worker: the backend's measurement log (one DuckDB file per run, table
 * measurement_data) queried over NATS, and the four views of the I2C records.
 *
 *   request  vision.measurements.query_measurements  {"query":"SELECT …","return_data":true}
 *   reply    [ {uuid, timestamp, measurement_type, measurement_value, status, units|unit, socket_id,
 *              dut_id, device, serial_number, attachments, metadata, record, measurement_template,
 *              row_counter}, … ]
 *
 * measurement_type is <Camera Model Name>_<Channel Name>_<measurement> (SVC1_Front_Height); device and
 * dut_id hold the channel only. One log can hold several camera models, so a channel is found by both.
 *
 * `metadata` is JSON text – an object, or a JSON string that itself holds JSON (double-encoded).
 */

export const QUERY_TOPIC = "vision.measurements.query_measurements";

export type LogKind = "transactions" | "registers" | "errorCount" | "temperature";
export const RECORD: Record<LogKind, string> = {
  transactions: "I2C_Transaction",
  registers: "I2C_RegisterMonitor",
  errorCount: "I2C_Error_Count",
  temperature: "I2C_Temperature",
};
export const LOG_TITLE: Record<LogKind, string> = {
  transactions: "I2C Transactions",
  registers: "Register Monitoring",
  errorCount: "Error Count Monitor",
  temperature: "Temperature Monitoring",
};

export const FETCH_OPTIONS = [
  { label: "Latest 500", limit: 500 },
  { label: "Latest 5000", limit: 5000 },
  { label: "Latest 10000", limit: 10000 },
  { label: "All", limit: null },
] as const;
export type FetchLimit = number | null;

/** A SQL string literal ('O''Brien'). */
export const sqlString = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * The camera model a channel's queries must name: only when another camera model of the tester has a channel of
 * the same name. A channel name that occurs once finds its rows by itself, whatever the backend calls the model.
 */
export function logModel(cameras: Array<{ name: string; channels: Array<{ name: string }> }>, cameraModel: string, channel: string): string | undefined {
  return cameras.some((c) => c.name !== cameraModel && c.channels.some((x) => x.name === channel)) ? cameraModel : undefined;
}
/** The rows of one channel; with `model` only that camera model's (…_ in LIKE would match any character). */
const channelRows = (device: string, model?: string) =>
  `device = ${sqlString(device)}${model ? ` AND starts_with(measurement_type, ${sqlString(`${model}_${device}_`)})` : ""}`;

/** The query of one view: the rows of this channel and record, newest first. */
export function buildQuery(device: string, kind: LogKind, limit: FetchLimit, model?: string): string {
  return `SELECT * FROM measurement_data WHERE ${channelRows(device, model)} AND record = ${sqlString(RECORD[kind])} `
    + `ORDER BY timestamp DESC${limit ? ` LIMIT ${Math.max(1, Math.floor(limit))}` : ""};`;
}
export const queryPayload = (query: string) => ({ query, return_data: true });

// ------------------------------------------------------------------------------------- rows
export interface LogRow {
  timestamp: string;
  type: string;            // measurement_type
  value: number | null;    // measurement_value
  status: string;
  units: string;
  device: string;
  record: string;
  metadata: Record<string, unknown>;
  rowCounter: number | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** metadata as an object: JSON object, JSON text, or JSON text holding JSON text. */
export function parseMetadata(v: unknown): Record<string, unknown> {
  let cur = v;
  for (let i = 0; i < 3 && typeof cur === "string"; i++) {
    const t = cur.trim();
    if (!t) return {};
    try { cur = JSON.parse(t); } catch { return {}; }
  }
  return isObj(cur) ? cur : {};
}

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const numOrNull = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

/**
 * The rows of a query reply. Accepts a bare array (as specified) or an object carrying it in
 * data / rows / result. Throws with the backend's message when the reply is something else.
 */
export function parseQueryReply(text: string): LogRow[] {
  let j: unknown;
  if (!text.trim()) return [];          // an empty reply: nothing logged yet
  try { j = JSON.parse(text); } catch { throw new Error(`not JSON: ${text.trim().slice(0, 120)}`); }
  if (typeof j === "string") { try { j = JSON.parse(j); } catch { /* keep */ } }
  const list = Array.isArray(j) ? j
    : isObj(j) ? [j.data, j.rows, j.result, isObj(j.data) ? (j.data as Record<string, unknown>).rows : undefined].find(Array.isArray) : undefined;
  if (!Array.isArray(list)) {
    const o = isObj(j) ? j : {};
    const msg = [o.message, o.error, isObj(o.data) ? (o.data as Record<string, unknown>).message : undefined, o.status].find((v) => typeof v === "string" && v);
    throw new Error(typeof msg === "string" ? msg : "the reply has no rows");
  }
  return list.filter(isObj).map((r): LogRow => ({
    timestamp: str(r.timestamp),
    type: str(r.measurement_type),
    value: numOrNull(r.measurement_value),
    status: str(r.status),
    units: str(r.units ?? r.unit),
    device: str(r.device || r.dut_id),
    record: str(r.record),
    metadata: parseMetadata(r.metadata),
    rowCounter: numOrNull(r.row_counter),
  }));
}

/** "2026-10-29 10:09:14.592499" → "2026-10-29T10:09:14.592499" (as the bench PC shows it). */
export const showTime = (t: string) => t.trim().replace(" ", "T");
/** Milliseconds since epoch of a log timestamp (no time zone: read as UTC); NaN if unreadable. */
export function timeMs(t: string): number {
  const s = showTime(t);
  return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
}

/** 0x-hex as the bench PC writes it: 5 → "0x5", 218 → "0xDA". Strings are kept. */
export function hex(v: unknown): string {
  if (typeof v === "number" && Number.isInteger(v) && v >= 0) return `0x${v.toString(16).toUpperCase()}`;
  if (Array.isArray(v)) return v.map(hex).join(" ");
  return str(v);
}

/**
 * Sensor / signal name: measurement_type without camera model and channel (SVC1_Front_PMIC_TEMP → PMIC_TEMP).
 * Names may contain "_", so the channel (device) marks the place. Older logs have no camera model in front.
 */
export function signalName(type: string, device: string): string {
  const t = type.replace(/^_+/, "");
  if (!device) return t;
  const at = t.indexOf(`_${device}_`);
  if (at > 0) return t.slice(at + device.length + 2);
  return t.startsWith(`${device}_`) ? t.slice(device.length + 1) : t;
}

const get = (o: Record<string, unknown>, ...keys: string[]) => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== "") return o[k];
  return undefined;
};

// ------------------------------------------------------------------------------------ views
export interface TransactionView { timestamp: string; command: string; operation: string; output: string; status: string }
export interface RegisterView { timestamp: string; command: string; output: string; error: string; status: string }
export interface ErrorCountView extends RegisterView { count: number | null }
export interface TemperatureView {
  timestamp: string; ms: number; sensor: string; command: string; output: string;
  actual: number | null; min: number | null; max: number | null; error: string; status: string; units: string;
}

/** I2C_Transaction: slave address + registers as the command, the read data as output. */
export function transactionView(r: LogRow): TransactionView {
  const m = r.metadata;
  const slave = get(m, "slave address", "Slave Address", "slave");
  const regs = get(m, "registers", "Register(s)", "register");
  const command = slave === undefined && regs === undefined ? str(get(m, "command"))
    : [hex(slave), hex(regs)].filter(Boolean).join(" ");
  return {
    timestamp: showTime(str(get(m, "timestamp")) || r.timestamp),
    command,
    operation: str(get(m, "mode", "Mode", "operation")),
    output: hex(get(m, "read data", "response", "Read Data")),
    status: r.status,
  };
}

/** I2C_RegisterMonitor / I2C_Error_Count: command, response and the monitor's error string. */
export function registerView(r: LogRow): RegisterView {
  const m = r.metadata;
  const config = isObj(m.config) ? m.config : {};
  return {
    timestamp: showTime(r.timestamp),
    command: str(get(m, "command")),
    output: hex(get(m, "response")),
    error: str(get(config, "Error String", "Error Description", "Description")) || signalName(r.type, r.device),
    status: r.status,
  };
}
export const errorCountView = (r: LogRow): ErrorCountView => ({ ...registerView(r), count: r.value });

/** Limits of a configured temperature sensor (the tester's Temperature Monitor rows). */
export interface SensorLimits { name: string; min: number | null; max: number | null }

/**
 * I2C_Temperature: actual = measurement_value. Min / Max / Error come from the row's
 * metadata (its config, like the register monitor) and else from the configured sensor
 * whose Description matches the sensor name.
 */
export function temperatureView(r: LogRow, sensors: SensorLimits[] = []): TemperatureView {
  const m = r.metadata;
  const config = isObj(m.config) ? m.config : {};
  const sensor = signalName(r.type, r.device);
  const conf = sensors.find((s) => s.name && s.name.toLowerCase() === sensor.toLowerCase());
  const min = numOrNull(get(config, "Min Limit", "Min Temp", "Min") ?? get(m, "Min Limit", "Min Temp", "min")) ?? conf?.min ?? null;
  const max = numOrNull(get(config, "Max Limit", "Max Temp", "Max") ?? get(m, "Max Limit", "Max Temp", "max")) ?? conf?.max ?? null;
  return {
    timestamp: showTime(r.timestamp),
    ms: timeMs(r.timestamp),
    sensor,
    command: str(get(m, "command")),
    output: hex(get(m, "response")),
    actual: r.value,
    min, max,
    error: str(get(config, "Error String", "Description") ?? get(m, "error", "Error")) || sensor,
    status: r.status,
    units: r.units || "°C",
  };
}

/** Temperature sensors of an I2C checking config ({temperature_monitor: [...]}). */
export function sensorLimits(config: unknown): SensorLimits[] {
  const rows = isObj(config) && Array.isArray(config.temperature_monitor) ? config.temperature_monitor : [];
  return rows.filter(isObj).map((r) => ({
    name: str(r.Description), min: numOrNull(r["Min Limit"]), max: numOrNull(r["Max Limit"]),
  }));
}

/**
 * A status that counts as failed: every one except Passed, Skipped and OK (a list like "Passed;Failed" fails with
 * one that failed). The same rule as in Review (FAILED in src-tauri/src/runs.rs).
 */
export const failed = (status: string) => status.split(/[;,]/).some((s) => s.trim() !== "" && !/^(passed|pass|skipped|ok)$/i.test(s.trim()));

// ------------------------------------------------------------- virtual channel: Frame Analysis
/** The four signals of Frame Analysis: measurement_type suffix → label. */
/** The four signals; `record` is the measurement log's `units` value that names the signal. */
export const FRAME_SIGNALS = [
  { key: "FPS", label: "FPS", units: "fps", record: "FrameRate" },
  { key: "Frame Counter", label: "Frame Counter", units: "", record: "FPGACounter" },
  { key: "Width", label: "Width", units: "px", record: "Width" },
  { key: "Height", label: "Height", units: "px", record: "Height" },
] as const;
export type FrameSignal = (typeof FRAME_SIGNALS)[number]["key"];
export const FRAME_POINTS = 500;

/**
 * The latest points of one frame signal of a channel, newest first – one query per signal:
 * device = Channel Name, record Frame_Measurement, units = the signal (FrameRate, FPGACounter,
 * Width, Height).
 */
export function frameQuery(device: string, signal: FrameSignal, model?: string, points = FRAME_POINTS): string {
  const units = FRAME_SIGNALS.find((s) => s.key === signal)!.record;
  return `SELECT * FROM measurement_data WHERE ${channelRows(device, model)} AND record = 'Frame_Measurement' `
    + `AND units = ${sqlString(units)} ORDER BY timestamp DESC LIMIT ${points};`;
}

export interface SeriesPoint { ms: number; value: number; timestamp: string }
/**
 * The rows of frameQuery as one time series per signal (oldest first). With `vc`, rows whose
 * metadata names another VC are left out (rows without a VC are kept).
 */
export function frameSeries(rows: LogRow[], device: string, vc?: number | null): Record<FrameSignal, SeriesPoint[]> {
  const out = Object.fromEntries(FRAME_SIGNALS.map((s) => [s.key, [] as SeriesPoint[]])) as Record<FrameSignal, SeriesPoint[]>;
  for (const r of rows) {
    if (r.value === null) continue;
    // the signal: by units (FrameRate …), else by measurement_type (<device>_FPS …)
    const sig = (FRAME_SIGNALS.find((s) => s.record.toLowerCase() === r.units.toLowerCase())?.key ?? signalName(r.type, device)) as FrameSignal;
    if (!(sig in out)) continue;
    const rv = numOrNull(r.metadata.VC ?? r.metadata.vc);
    if (vc !== undefined && vc !== null && rv !== null && rv !== vc) continue;
    const ms = timeMs(r.timestamp);
    if (Number.isFinite(ms)) out[sig].push({ ms, value: r.value, timestamp: showTime(r.timestamp) });
  }
  for (const k of Object.keys(out) as FrameSignal[]) out[k].sort((a, b) => a.ms - b.ms);
  return out;
}
