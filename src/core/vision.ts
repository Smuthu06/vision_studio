import type { Json } from "./schema";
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
  getVoltage: "vision.channel.getVoltage", // lower-case "v", as specified
  getCurrent: "vision.channel.getCurrent",
  sendI2cFile: "vision.channel.sendI2CFile",
  sendI2c: "vision.channel.sendI2C",
  powerEnable: "vision.channel.powerEnable",
  powerDisable: "vision.channel.powerDisable",
  // I2C worker › log tabs (see measurements.ts)
  queryMeasurements: "vision.measurements.query_measurements",
  // virtual channel › Image Display / Embedded Line Info
  frameGrab: "vision.channel.frameGrab",
  imageRefresh: "vision.image.refresh", showImage: "vision.show.imageDisplay",
  getElInfo: "vision.image.getELInfo",
  saveEl: "vision.image.saveEL",
  // application: health (every 5 min), Stop, closing Vision Studio
  healthCheck: "vision.healthCheck",
  stop: "vision.stop",
  close: "vision.close",
  // Camera Flashing window (Initialize SERDES = connect, boot loader / erase = sendI2CFile)
  flashFw: "vision.channel.flashFW",
  // Frame Analysis Worker (camera model tab and node): frame errors per channel
  frameErrors: "vision.errorInfo.frameErrorMonitoring",
  // Reaction FuSa node: check one reaction analysis rule on one channel
  fusaCheck: "vision.channel.fusaCheck",
  // Fault Injection (PassthroughMode): enable / disable embedded line and I2C faults
  setElFault: "vision.faultInjection.setEmbeddedLineFault",
  setI2cFault: "vision.faultInjection.setI2CFault",
  // Open bench: the channels chosen for the camera wall (one request per camera model)
  channelSelection: "vision.channel.selection",
} as const;

/** Subjects Vision Studio may send requests to. */
export const REQUEST_SUBJECTS: readonly string[] = Object.values(TOPIC);

/**
 * The subject as sent: the editor names subjects "vision.…", the program replaces that first token
 * with the INI's [Topic Name] topic (shown in the Backend log as it goes on the wire).
 */
export const wireSubject = (subject: string, topic?: string): string =>
  topic && topic !== "vision" && subject.startsWith("vision.") ? `${topic}.${subject.slice(7)}` : subject;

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
/** vision.channel.selection: the channels of one camera model shown on the camera wall ([] = none any more). */
export const selectionPayload = (cameraModel: string, channels: string[]) => ({ cameraModel, channels });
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
    || j.ok === false || j.success === false || valid === false
    || j.completed === false || data.completed === false || j["completed?"] === false;
  const said = [j.message, j.error, data.message, data.response, data.status, j.status]
    .find((v) => typeof v === "string" && v) as string | undefined;
  // sendI2CFile: {"completed":true,"Response":[44]}
  const completed = typeof j.completed === "boolean" ? j.completed : typeof data.completed === "boolean" ? data.completed : undefined;
  const resp = j.Response ?? data.Response;
  const done = completed === undefined ? undefined
    : `${completed ? "completed" : "not completed"}${Array.isArray(resp) ? ` · Response ${resp.length ? resp.map(hexDec).join(", ") : "(none)"}` : ""}`;
  const message = valid !== undefined ? (valid === true ? "valid configuration" : "invalid configuration")
    : said ?? done ?? (codes.length ? `status ${codes[0]}` : bad ? "refused" : "done");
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
/** A byte as hex and decimal: 44 → "0x2C (44)"; anything else as it is. */
export function hexDec(v: unknown): string {
  const n = typeof v === "string" && /^0x/i.test(v) ? parseInt(v, 16) : typeof v === "string" && v.trim() === "" ? NaN : Number(v);
  return Number.isInteger(n) && n >= 0 ? `0x${n.toString(16).toUpperCase().padStart(2, "0")} (${n})` : String(v);
}
const hex = hexDec;

export function i2cResponseText(reply: CommandReply): string | null {
  const list = reply.json?.response;
  if (!Array.isArray(list)) return null;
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

// ------------------------------------------------------------- virtual channel: images, EL
/** Save Image / Save Raw: the backend grabs a frame into `path` (a folder on the backend PC). */
export type GrabType = "Image" | "Raw_BigEndian";
export const frameGrabPayload = (cameraModel: string, channelName: string, type: GrabType, path: string) =>
  ({ cameraModels: cameraModel, channelName, type, path });
/** Refresh Image and Get EL Info (keys as specified: cameraModels). */
export const imagePayload = (cameraModel: string, channelName: string) => ({ cameraModels: cameraModel, channelName });
/** Refresh Image, as the CTP's own UI sends it: key cameraModel. */
export const refreshPayload = (cameraModel: string, channelName: string) => ({ cameraModel, channelName });
/**
 * Show Image, as the CTP's own UI sends it: switch the backend's image display (shared memory)
 * to this virtual channel, named by the VC's name (e.g. "Image").
 */
export const showImagePayload = (cameraModel: string, channelName: string, vcName: string) =>
  ({ cameraModel, channelName, virtualChannel: vcName });
/** Save Lines (keys as specified, including "number_of _frame"). */
export const saveElPayload = (cameraModel: string, channelName: string, linePosition: number, frames: number) =>
  ({ cameraModel, channelName, line_position: linePosition, "number_of _frame": frames });

const FILE_RE = /\.(bmp|png|jpe?g|gif|webp|bin|raw|tiff?)$/i;
export const IMAGE_RE = /\.(bmp|png|jpe?g|gif|webp)$/i;

/** Every file path in a reply (e.g. data.data[].""), in order. */
export function replyPaths(reply: CommandReply): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") { if (FILE_RE.test(v.trim()) && /[\\/]/.test(v)) out.push(v.trim()); }
    else if (Array.isArray(v)) v.forEach(walk);
    else if (isObj(v)) Object.values(v).forEach(walk);
  };
  walk(reply.json);
  return out;
}

/** An image of a reply: a data URL / base64 image, or the path of an image file. */
export function replyImage(reply: CommandReply): { dataUrl?: string; path?: string } | null {
  let found: { dataUrl?: string; path?: string } | null = null;
  const walk = (v: unknown, key = "") => {
    if (found) return;
    if (typeof v === "string") {
      const t = v.trim();
      if (/^data:image\//.test(t)) found = { dataUrl: t };
      else if (/image|base64|bmp|png/i.test(key) && t.length > 200 && /^[A-Za-z0-9+/=\s]+$/.test(t))
        found = { dataUrl: `data:image/${t.startsWith("Qk") ? "bmp" : t.startsWith("/9j") ? "jpeg" : "png"};base64,${t.replace(/\s/g, "")}` };
      else if (IMAGE_RE.test(t) && /[\\/]/.test(t)) found = { path: t };
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (isObj(v)) Object.entries(v).forEach(([k, x]) => walk(x, k));
  };
  walk(reply.json);
  return found;
}

export interface ElRow { name: string; hex: string; calculated: string }
export interface BitRow { name: string; hex: string; binary: string; errors: string }
export interface ElInfo { rows: ElRow[]; bitwise: BitRow[]; raw: number[][] }

/** Get EL Info / Save Lines: {"code":200,"response":{EL_Response:[…], "EL Raw":[[…]], "Bitwise Monitoring":[…]}}. */
export function readElInfo(reply: CommandReply): ElInfo {
  const j = reply.json ?? {};
  const r = isObj(j.response) ? j.response : isObj(j.data) ? j.data : j;
  const s = (v: unknown) => (v === null || v === undefined ? "" : Array.isArray(v) ? v.map(String).join(", ") : String(v));
  const list = (k: string[]) => { for (const key of k) if (Array.isArray(r[key])) return (r[key] as unknown[]).filter(isObj); return []; };
  return {
    rows: list(["EL_Response", "EL Response", "elResponse"]).map((o) => ({
      name: s(o.Name ?? o.name), hex: s(o["EL Data"] ?? o.data ?? o["Data"]), calculated: s(o["Calculated Value"] ?? o["Calculated Values"] ?? o.value) })),
    bitwise: list(["Bitwise Monitoring", "Bitwise_Monitoring", "bitwise"]).map((o) => ({
      name: s(o.Name ?? o.name), hex: s(o["Hex Value"] ?? o.hex), binary: s(o["Binary Value"] ?? o.binary), errors: s(o.Errors ?? o.errors) })),
    raw: Array.isArray(r["EL Raw"]) ? (r["EL Raw"] as unknown[]).filter(Array.isArray).map((a) => (a as unknown[]).map(Number)) : [],
  };
}

/** A CSV table (RFC 4180 quoting, CRLF line ends, as Excel reads it). */
export function toCsv(header: string[], rows: string[][]): string {
  const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [header, ...rows].map((r) => r.map((v) => cell(v ?? "")).join(",")).join("\r\n") + "\r\n";
}

// ------------------------------------------------------------------ live image (shared memory)
/** Refresh Image takes a new single frame: only for channels in the Single streaming mode. */
export const refreshAllowed = (streamingMode: unknown): boolean => String(streamingMode ?? "").trim().toLowerCase() === "single";

/** A frame of the backend's shared memory, ready for a canvas (RGBA). */
export interface LiveFrame { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> }

/**
 * Image sizes of a virtual channel from its tester JSON, as [width, height] candidates: the debayer
 * output (debayerConfiguration.imageSize) first, then the "Image" frame output (xSize × ySize).
 * The reader takes the one that matches the shared memory's size.
 */
export function vcImageSizes(vc: Json): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const add = (w: unknown, h: unknown) => {
    const a = Number(w), b = Number(h);
    if (Number.isInteger(a) && Number.isInteger(b) && a > 0 && b > 0 && !out.some(([x, y]) => x === a && y === b)) out.push([a, b]);
  };
  const size = vc?.debayerConfiguration?.imageSize;
  if (size) add(size.width, size.height);
  const outs = vc?.frameInfo?.frameOutput;
  if (Array.isArray(outs)) {
    const img = outs.find((o: Json) => String(o?.name ?? "").toLowerCase() === "image") ?? outs[0];
    if (img) add(img.xSize, img.ySize);
  }
  return out;
}

/** The reader's answer: width, height (u32 little endian), then width × height × 4 RGBA bytes. */
/**
 * Cheap fingerprint of a frame (size + ~4096 sampled bytes, FNV-1a), to tell whether the shared
 * memory holds a new picture: in Single streaming mode it changes only when the backend writes a frame.
 */
export function frameSignature(f: LiveFrame): number {
  let h = (0x811c9dc5 ^ f.width ^ (f.height << 16)) >>> 0;
  const d = f.data, step = Math.max(1, Math.floor(d.length / 4096));
  for (let i = 0; i < d.length; i += step) h = Math.imul(h ^ d[i], 0x01000193) >>> 0;
  return h;
}

export function decodeLiveFrame(buf: ArrayBuffer): LiveFrame {
  if (buf.byteLength < 8) throw new Error("empty frame from the shared memory reader");
  const v = new DataView(buf);
  const width = v.getUint32(0, true), height = v.getUint32(4, true);
  if (width === 0 && height === 0)        // the reader's "no frame", with the reason
    throw new Error(new TextDecoder().decode(new Uint8Array(buf, 8)) || "no live image");
  if (buf.byteLength < 8 + width * height * 4) throw new Error(`short frame: ${width} × ${height} needs ${width * height * 4} bytes`);
  return { width, height, data: new Uint8ClampedArray(buf, 8, width * height * 4) };
}
