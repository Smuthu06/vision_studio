/**
 * Run mode ↔ vision backend: the NATS topics, the payloads Vision Studio sends and how it reads
 * the replies. Names on the wire: `cameraModel` is the tester camera model's Camera Model Name,
 * `channel` / `channelName` the channel's Channel Name.
 *
 * Keep the subjects in step with ALLOWED_SUBJECTS in src-tauri/src/nats.rs (unit-tested).
 */

export const TOPIC = {
  loadTester: "vision.loadTesterConfig",
  connect: "vision.channel.connect",
  loggingStartStop: "vision.logging.startStop",
  loggingPauseResume: "vision.logging.pauseResume",
  i2cCheck: "vision.channel.i2cCheck",
  pulseStart: "vision.start.pulse",
  pulseStop: "vision.stop.pulse",
  pulseConfig: "vision.set.pulse.configuration",
  // channel › Status and I2C Transaction
  getFirstFrame: "vision.channel.getFirstFrame",
  getVoltage: "vision.channel.getvoltage", // lower-case "v", as specified
  getCurrent: "vision.channel.getCurrent",
  sendI2cFile: "vision.channel.sendI2CFile",
  sendI2c: "vision.channel.sendI2C",
  powerEnable: "vision.channel.powerEnable",
  powerDisable: "vision.channel.powerDisable",
  // I2C worker › log tabs (see measurements.ts)
  queryMeasurements: "vision.measurements.query_measurements",
} as const;

/** Subjects Vision Studio may send requests to. */
export const REQUEST_SUBJECTS: readonly string[] = Object.values(TOPIC);

/** Frame information is published on vision.frameInfo.<cameraModel>.<channel>. */
export const FRAME_INFO_PREFIX = "vision.frameInfo.";
export const frameInfoSubject = (cameraModel: string, channel = "*") => `${FRAME_INFO_PREFIX}${cameraModel}.${channel}`;

/** A name that can be one token of a NATS subject (no spaces, dots or wildcards). */
export const subjectToken = (s: string) => /^[^\s.*>]+$/.test(s);

// ------------------------------------------------------------------------------- payloads
export const connectPayload = (cameraModel: string, channelNames: string[]) => ({ cameraModels: cameraModel, channelNames });
export const loggingPayload = (cameraModel: string, action: "start" | "stop" | "pause" | "resume") => ({ cameraModel, Action: action });
export const i2cCheckPayload = (cameraModel: string, channel: string, state: boolean) => ({ cameraModel, channel, state });
export const pulsePayload = (cameraModel: string, channelName: string) => ({ cameraModel, channelName });
/** Get first frame / voltage / current of a channel. */
export const channelPayload = (cameraModel: string, channelName: string) => ({ cameraModel, channelName });
export const sendI2cFilePayload = (cameraModel: string, channelName: string, filepath: string) => ({ cameraModel, channelName, filepath });

/** One I2C transaction of the I2C Transaction page. */
export interface I2cRequest {
  operation: "Read" | "Write";
  /** Slave address, hex without 0x (e.g. "5E"). */
  slave: string;
  mode: "8 Bit" | "16 Bit";
  /** Register address (and data to write) as hex bytes, in any of "AC03", "0xAC 0x03", "AC,03". */
  data: string;
  /** Number of Bytes to Read (sent as number_of_bits_to_read, the key of the specification). */
  count: number;
}

/** Hex bytes in any usual notation → one upper-case hex string ("0xAC 0x03" → "AC03"); null if not hex bytes. */
export function hexBytes(text: string): string | null {
  const parts = text.trim().split(/[\s,;]+/).filter(Boolean).map((p) => p.replace(/^0x/i, ""));
  const joined = parts.map((p) => (p.length % 2 ? `0${p}` : p)).join("");
  return parts.length && /^[0-9a-f]+$/i.test(joined) ? joined.toUpperCase() : null;
}

export const sendI2cPayload = (cameraModel: string, channelName: string, t: I2cRequest) => ({
  i2c: [{
    operation: t.operation,
    slave: `0x${t.slave.replace(/^0x/i, "").toUpperCase().padStart(2, "0")}`,
    bit: "",
    data: hexBytes(t.data) ?? "",
    number_of_bits_to_read: t.operation === "Read" ? t.count : 0,
    mode: t.mode,
    mask: "",
    expectation: "",
    name: "",
  }],
  cameraModel,
  channelName,
});

export const PULSE_MODES = ["Forward_PXI_Trig", "Continuous"] as const;
export const SERDES_IDS = ["None", "Serializer", "Deserializer"] as const;
export const OUTPUT_ENABLE_COUNT = 12;

export interface PulseConfig {
  mode: string;
  /** T High and T Low in units of 0.1 µs (key T_High_0.1us / T_Low_0.1us). */
  tHigh: number;
  tLow: number;
  serdesId: string;
  gpio: number;
  outputEnable: boolean[];
}
export const defaultPulseConfig = (): PulseConfig => ({
  mode: "Forward_PXI_Trig", tHigh: 10000, tLow: 32330, serdesId: "None", gpio: 0,
  outputEnable: Array(OUTPUT_ENABLE_COUNT).fill(false),
});

export const pulseConfigPayload = (cameraModel: string, channelName: string, c: PulseConfig) => ({
  "Pulse Configuration Cluster": {
    "T_High_0.1us": c.tHigh,
    "T_Low_0.1us": c.tLow,
    GPIO_Settings: { SERDES_ID: c.serdesId, GPIO: c.gpio, Output_Enable: c.outputEnable.slice(0, OUTPUT_ENABLE_COUNT) },
    Pulse_Mode: c.mode,
  },
  Cluster: { cameraModel, channelName },
});

/** Problems of a pulse configuration (empty when it can be sent). */
export function pulseConfigProblems(c: PulseConfig): string[] {
  const out: string[] = [];
  const int = (v: number, name: string, min: number) => {
    if (!Number.isInteger(v) || v < min) out.push(`${name} must be a whole number ≥ ${min}`);
  };
  int(c.tHigh, "T High", 1);
  int(c.tLow, "T Low", 1);
  int(c.gpio, "GPIO", 0);
  if (!c.mode) out.push("choose a pulse mode");
  return out;
}

// ------------------------------------------------------------------------------- replies
/**
 * JSON.parse that also reads the slightly malformed replies of the specification:
 * `{"code":200,{"data":{…}}}` (an object without a key) and `"status": 200, "data": {…} }`
 * (opening brace missing). Returns undefined when it isn't JSON at all.
 */
export function parseLoose(text: string): unknown {
  const tryParse = (t: string) => { try { return JSON.parse(t) as unknown; } catch { return undefined; } };
  const t = text.trim();
  if (!t) return undefined;
  let v = tryParse(t);
  if (v !== undefined) return v;
  // ,{"data": … }}  →  ,"data": … }
  const keyless = t.replace(/,\s*\{\s*("data"\s*:)/, ",$1").replace(/\}\s*\}\s*\}\s*$/, "}}");
  v = tryParse(keyless);
  if (v !== undefined) return v;
  if (t.startsWith("\"")) {
    v = tryParse(`{${t}`);
    if (v !== undefined) return v;
  }
  return undefined;
}

export interface CommandReply {
  ok: boolean;
  /** Short text for the log and the notification. */
  message: string;
  /** The parsed reply (object), or null for plain text. */
  json: Record<string, unknown> | null;
  /** `data` of the reply when it has one, else the reply itself. */
  data: Record<string, unknown> | null;
  pretty: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const BAD = ["error", "failed", "fail", "nok", "rejected", "invalid", "disconnected", "not connected"];

/** Reads a backend reply: success, a short message and its data. */
export function readCommandReply(text: string): CommandReply {
  const j = parseLoose(text);
  if (!isObj(j)) {
    const t = text.trim();
    return { ok: !BAD.some((b) => t.toLowerCase().startsWith(b)), message: t ? (t.length > 120 ? `${t.slice(0, 117)}…` : t) : "(empty reply)",
      json: null, data: null, pretty: text };
  }
  const data = isObj(j.data) ? j.data : j;
  const codes = [j.code, j.status, j.statusCode].filter((c) => typeof c === "number") as number[];
  const words = [j.status, data.status, j.result].filter((c) => typeof c === "string").map((s) => (s as string).toLowerCase());
  const valid = j["Valid Config"] ?? data["Valid Config"];
  const bad = codes.some((c) => c < 200 || c >= 300) || words.some((w) => BAD.includes(w))
    || j.ok === false || j.success === false || valid === false;
  const said = [j.message, j.error, data.message, data.response, data.status, j.status]
    .find((v) => typeof v === "string" && v) as string | undefined;
  const message = valid !== undefined ? (valid === true ? "valid configuration" : "invalid configuration")
    : said ?? (codes.length ? `status ${codes[0]}` : bad ? "refused" : "done");
  return { ok: !bad, message, json: j, data, pretty: JSON.stringify(j, null, 2) };
}

/** The 1st frame times of a connect reply, by channel name (key "first frame"; ms). */
export function firstFrames(reply: CommandReply, requested: string[]): Record<string, number> {
  const d = reply.data ?? {};
  const names = Array.isArray(d.channelNames) ? (d.channelNames as unknown[]).map(String) : requested;
  const raw = d["first frame"] ?? d.firstFrame ?? d.first_frame;
  const times = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
  const out: Record<string, number> = {};
  names.forEach((n, i) => {
    const v = Number(times[i]);
    if (times[i] !== null && times[i] !== undefined && Number.isFinite(v)) out[n] = v;
  });
  return out;
}

/** A number from a reply's data (`data.<key>`, or the reply itself), e.g. "first frame", "voltage". */
export function replyNumber(reply: CommandReply, ...keys: string[]): number | null {
  for (const o of [reply.data, reply.json]) {
    if (!o) continue;
    for (const k of keys) {
      const v = Array.isArray(o[k]) ? (o[k] as unknown[])[0] : o[k];
      const n = typeof v === "string" && v.trim() ? Number(v) : v;
      if (typeof n === "number" && Number.isFinite(n)) return n;
    }
  }
  return null;
}

/**
 * The answer of an I2C transaction: {"response":[{"mode":"read",…,"response":[55],…}]}.
 * Values are shown as hex and decimal: "0x37 (55)". Null when the reply has no response list.
 */
export function i2cResponseText(reply: CommandReply): string | null {
  const list = reply.json?.response;
  if (!Array.isArray(list)) return null;
  const hex = (v: unknown) => {
    const n = typeof v === "string" && /^0x/i.test(v) ? parseInt(v, 16) : Number(v);
    return Number.isInteger(n) && n >= 0 ? `0x${n.toString(16).toUpperCase().padStart(2, "0")} (${n})` : String(v);
  };
  return list.map((t) => {
    const o: Record<string, unknown> = isObj(t) ? t : { response: t };
    const vals = Array.isArray(o.response) ? o.response : o.response === undefined ? [] : [o.response];
    const name = typeof o.name === "string" && o.name ? `${o.name}: ` : "";
    return `${name}${vals.length ? vals.map(hex).join(" ") : "(no data)"}`;
  }).join("\n");
}

// ------------------------------------------------------------------------------ frame info
export interface FrameRow {
  vc: number | string;
  fps: number | null;
  frameCounter: number | null;
  imageWidth: number | null;
  imageHeight: number | null;
  frameDrops: number | null;
  bitRate: number | null;
}
export interface FrameInfo { cameraModel: string; channel: string; frames: FrameRow[] }

const num = (o: Record<string, unknown>, ...keys: string[]): number | null => {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
};

/**
 * A frame-info message: {"cameraModel","channel","FrameInfo":[{vc,fps,frameCounter,imageWidth,
 * imageHeight,FrameDropCounter,BitRate}]}. The channel falls back to the subject's last token.
 */
export function parseFrameInfo(payload: string, subject = ""): FrameInfo | null {
  const j = parseLoose(payload);
  if (!isObj(j)) return null;
  const list = j.FrameInfo ?? j.frameInfo ?? j.frames;
  const rows = (Array.isArray(list) ? list : isObj(list) ? [list] : []).filter(isObj).map((f): FrameRow => ({
    vc: typeof f.vc === "number" || typeof f.vc === "string" ? f.vc : (f.VC as number) ?? "",
    fps: num(f, "fps", "FPS"),
    frameCounter: num(f, "frameCounter", "FrameCounter"),
    imageWidth: num(f, "imageWidth", "ImageWidth"),
    imageHeight: num(f, "imageHeight", "ImageHeight"),
    frameDrops: num(f, "FrameDropCounter", "frameDropCounter"),
    bitRate: num(f, "BitRate", "bitRate"),
  }));
  const parts = subject.split(".");
  return {
    cameraModel: String(j.cameraModel ?? parts[2] ?? ""),
    channel: String(j.channel ?? j.channelName ?? parts[3] ?? ""),
    frames: rows,
  };
}
