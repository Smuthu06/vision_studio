/**
 * Sequences (phase 4): a declarative test sequence, `*.sequence.json`, that Vision Studio runs
 * step by step on the running tester. Each step names a feature of the catalog below; the feature
 * says which NATS requests the step sends and which results it can check.
 *
 * Format (schemaVersion 1):
 * {
 *   "schemaVersion": 1,
 *   "sequenceId": "SVC_SMOKE", "title": "SVC smoke test", "version": "1.0.0",
 *   "tester": "sample",                      // optional: warns when another tester runs
 *   "onStepFail": "continue" | "stop",       // default "stop"
 *   "variables": { "cam": "MSIL_SVC", "ch": "CH4" },   // "${cam}" in any text parameter
 *   "steps":   [ Step… ],
 *   "cleanup": [ Step… ]                     // always runs, also after a failure or Abort
 * }
 * Step: { "id", "title", "feature", "intent"?, "requirementId"?, "params", "expected"?,
 *         "uiView"?: { "prompt"?: "…", "timeoutMs"?: n }, "timeoutMs"?, "retries"?, "onFail"?, "disabled"? }
 * Expected values are limits: { "min"?, "max"?, "equals"? }.
 */

export const SEQUENCE_SCHEMA_VERSION = 1;
/** "kind" of a saved run result (a sequence has none) */
export const RESULT_KIND = "vision-studio.sequence-result";

export type Feature =
  | "HardwareControl" | "FrameAnalysis" | "I2CTransaction" | "I2CMonitoring" | "Logging" | "EmbeddedLine" | "FaultInjection" | "FusaCheck" | "CameraFlashing" | "SnapImage"
  | "ImageVisualization" | "OperatorPrompt" | "Wait";

export interface Limit { min?: number; max?: number; equals?: number | string }

export interface SeqStep {
  id: string;
  title: string;
  feature: Feature;
  intent?: string;
  requirementId?: string;
  params: Record<string, unknown>;
  expected: Record<string, Limit>;
  uiView?: { prompt?: string; timeoutMs?: number };
  timeoutMs?: number;
  retries: number;
  onFail?: "continue" | "stop";
  disabled?: boolean;
}

export interface Sequence {
  schemaVersion: number;
  sequenceId: string;
  title: string;
  version: string;
  tester?: string;
  onStepFail: "continue" | "stop";
  variables: Record<string, string>;
  steps: SeqStep[];
  cleanup: SeqStep[];
}

export interface Problem { path: string; message: string; level: "error" | "warning" }

/**
 * What a tester offers: camera models, their channels and each channel's virtual channels, and the
 * project's faults and FuSa rules by name (missing while the project file is not available).
 */
export interface TesterCameraShape {
  name: string;
  channels: Array<{ name: string; vcs: string[] }>;
  elFaults?: string[];
  i2cFaults?: string[];
  fusaRules?: string[];
}
export interface TesterShape { name: string; cameras: TesterCameraShape[] }

// ------------------------------------------------------------------------------ feature catalog
type Params = Record<string, unknown>;

/** One parameter of a feature. The sequence editor builds its forms from these. */
export interface ParamSpec {
  label: string;
  required?: boolean;
  type: "string" | "number";
  oneOf?: string[];
  /** texts of the oneOf values in the editor */
  labels?: Record<string, string>;
  /** the tester offers the values */
  source?: "camera" | "channel" | "vc" | "fault" | "fusaRule";
  /** used when the parameter is missing (shown in the editor) */
  default?: string | number;
  unit?: string;
  hint?: string;
  /** how the editor names "no value" of a list from the tester */
  none?: string;
  /** a number may not be below this */
  min?: number;
  /** a file on the backend PC with this extension (the editor offers Browse in the desktop program) */
  file?: "txt" | "bin";
  /** only for these other parameters, e.g. count for operation Read */
  when?: (p: Params) => boolean;
}

export interface FeatureSpec {
  label: string;
  /** what it does, for the runner, the editor and the docs */
  summary: string;
  /** NATS requests it sends (without the topic prefix) */
  subjects: string[];
  params: Record<string, ParamSpec>;
  /** results it can check (keys of "expected"): unit and text */
  checks: Record<string, { label: string; unit: string }>;
  /** the results these parameters give; default: all of `checks` */
  checksFor?: (p: Params) => string[];
  /** needs a camera model + channel of the tester */
  channel: boolean;
}

const CAMERA: ParamSpec = { label: "Camera Model", required: true, type: "string", source: "camera" };
const CHANNEL: ParamSpec = { label: "Channel", required: true, type: "string", source: "channel" };
const isStart = (p: Params) => p.action === "start";
/** What becomes of logging or monitoring that a step started, when the sequence has ended. */
const AT_END: ParamSpec = { label: "When the sequence ends", type: "string", oneOf: ["stop", "keep"], default: "stop", when: isStart,
  labels: { stop: "Stop it, if still on", keep: "Leave it on" }, hint: "Stopped also after a failure or Abort, after the cleanup steps. Left on if it was on before the sequence" };
const isCheck = (p: Params) => (p.action ?? "check") === "check";
/** does a flashing step write this part? */
const flashes = (part: string) => (p: Params) => (p.action ?? "all") === "all" || p.action === part;
const isSave = (p: Params) => p.action === "save";

export const FEATURES: Record<Feature, FeatureSpec> = {
  HardwareControl: {
    label: "Hardware control",
    summary: "Camera power, connect, voltage and current, first valid frame",
    subjects: ["vision.channel.powerEnable", "vision.channel.powerDisable", "vision.channel.connect",
      "vision.channel.getVoltage", "vision.channel.getCurrent", "vision.channel.getFirstFrame"],
    params: {
      cameraModel: CAMERA, channel: CHANNEL,
      action: { label: "Action", required: true, type: "string", oneOf: ["powerOn", "powerOff", "connect", "measurePower", "firstFrame"],
        labels: { powerOn: "Camera power on", powerOff: "Camera power off", connect: "Connect", measurePower: "Measure voltage and current", firstFrame: "Measure first valid frame" } },
    },
    checks: { voltage: { label: "Voltage", unit: "V" }, current: { label: "Current", unit: "A" }, firstFrameMs: { label: "First valid frame", unit: "ms" } },
    checksFor: (p) => ({ measurePower: ["voltage", "current"], firstFrame: ["firstFrameMs"], connect: ["firstFrameMs"] } as Record<string, string[]>)[String(p.action)] ?? [],
    channel: true,
  },
  FrameAnalysis: {
    label: "Frame analysis",
    summary: "Watches the live frame information for a while and checks fps, size, bit rate and dropped frames",
    subjects: ["vision.frameInfo.<cameraModel>.<channel> (listens)"],
    params: {
      cameraModel: CAMERA, channel: CHANNEL,
      vc: { label: "Virtual channel number", type: "number", min: 0, hint: "Empty: the first one" },
      durationMs: { label: "Duration", type: "number", default: 5000, unit: "ms", min: 1 },
    },
    checks: {
      fps: { label: "Frame rate (average)", unit: "fps" }, fpsMin: { label: "Frame rate (lowest)", unit: "fps" },
      width: { label: "Width", unit: "px" }, height: { label: "Height", unit: "px" },
      bitRate: { label: "Bit rate", unit: "Gb/s" }, drops: { label: "Dropped frames during the step", unit: "frames" },
    },
    channel: true,
  },
  I2CTransaction: {
    label: "I2C transaction",
    summary: "One I2C read or write; a read can check the bytes returned",
    subjects: ["vision.channel.sendI2C"],
    params: {
      cameraModel: CAMERA, channel: CHANNEL,
      operation: { label: "Operation", required: true, type: "string", oneOf: ["Read", "Write"] },
      slave: { label: "Slave address (hex)", required: true, type: "string", hint: "e.g. 5E" },
      mode: { label: "Register address", type: "string", oneOf: ["8 Bit", "16 Bit"], default: "16 Bit" },
      data: { label: "Register, and data to write (hex)", required: true, type: "string", hint: "e.g. AC03, or 0xAC 0x03" },
      count: { label: "Bytes to read", type: "number", default: 1, min: 1, when: (p) => p.operation !== "Write" },
    },
    checks: { response: { label: "Bytes read", unit: "hex" } },
    checksFor: (p) => (p.operation === "Write" ? [] : ["response"]),
    channel: true,
  },
  I2CMonitoring: {
    label: "Continuous monitoring",
    summary: "Starts or stops the continuous I2C monitoring (registers, error counters, temperature) of one or all channels, or checks what it logged",
    subjects: ["vision.channel.i2cCheck", "vision.measurements.query_measurements"],
    params: {
      cameraModel: CAMERA, channel: { ...CHANNEL, required: false, none: "All channels", hint: "All channels: only to start and stop" },
      action: { label: "Action", required: true, type: "string", oneOf: ["start", "stop", "check"],
        labels: { start: "Start continuous monitoring", stop: "Stop continuous monitoring", check: "Check the log" } },
      log: { label: "Log", type: "string", oneOf: ["registers", "errorCount", "temperature"], default: "registers", when: isCheck,
        labels: { registers: "Register monitoring", errorCount: "Error count", temperature: "Temperature" } },
      signal: { label: "Signal", type: "string", hint: "Empty: all. Otherwise a register, counter or sensor name as in the log", when: isCheck },
      window: { label: "Look at", type: "string", oneOf: ["step", "start"], default: "step", when: isCheck,
        labels: { step: "What is logged from now on (waits)", start: "Everything since monitoring was started" }, hint: "Since the start: monitoring runs in the background of the steps before" },
      durationMs: { label: "Duration", type: "number", default: 10000, unit: "ms", min: 1, when: (p) => isCheck(p) && p.window !== "start", hint: "Only rows logged in this time count" },
      atEnd: AT_END,
    },
    checks: {
      failed: { label: "Failed rows", unit: "rows" }, rows: { label: "Rows logged", unit: "rows" },
      min: { label: "Lowest value", unit: "" }, max: { label: "Highest value", unit: "" },
      increase: { label: "Largest rise of a counter", unit: "" },
    },
    checksFor: (p) => (!isCheck(p) ? [] : p.log === "errorCount" ? ["failed", "rows", "min", "max", "increase"] : ["failed", "rows", "min", "max"]),
    channel: true,
  },
  Logging: {
    label: "Logging",
    summary: "Starts, stops, pauses or resumes the logging of a camera model (all its channels), like the Status page in Classic",
    subjects: ["vision.logging.startStop", "vision.logging.pauseResume"],
    params: {
      cameraModel: CAMERA,
      action: { label: "Action", required: true, type: "string", oneOf: ["start", "stop", "pause", "resume"],
        labels: { start: "Start logging", stop: "Stop logging", pause: "Pause logging", resume: "Resume logging" } },
      atEnd: AT_END,
    },
    checks: {},
    channel: false,
  },
  EmbeddedLine: {
    label: "Embedded line",
    summary: "Reads the embedded line information and checks one item and the bitwise errors, or saves lines",
    subjects: ["vision.image.getELInfo", "vision.image.saveEL"],
    params: {
      cameraModel: CAMERA, channel: CHANNEL,
      action: { label: "Action", type: "string", oneOf: ["read", "save"], default: "read", labels: { read: "Read the embedded line", save: "Save lines" } },
      item: { label: "Item", type: "string", hint: "Name as in Embedded Line Info, e.g. Frame Counter", when: (p) => !isSave(p) },
      position: { label: "Line position", type: "number", default: 0, min: 0, when: isSave },
      lines: { label: "Number of frames", type: "number", default: 1, min: 1, when: isSave },
    },
    checks: {
      data: { label: "Item: data", unit: "hex" }, value: { label: "Item: calculated value", unit: "" },
      items: { label: "Items read", unit: "" }, bitErrors: { label: "Bitwise items with errors", unit: "" },
    },
    checksFor: (p) => (isSave(p) ? [] : p.item ? ["data", "value", "items", "bitErrors"] : ["items", "bitErrors"]),
    channel: true,
  },
  FaultInjection: {
    label: "Fault injection",
    summary: "Switches a fault of the project on or off. A fault still on when the sequence ends is switched off",
    subjects: ["vision.faultInjection.setEmbeddedLineFault", "vision.faultInjection.setI2CFault"],
    params: {
      cameraModel: CAMERA,
      type: { label: "Type", required: true, type: "string", oneOf: ["embeddedLine", "i2c"], labels: { embeddedLine: "Embedded line fault", i2c: "I2C fault" } },
      fault: { label: "Fault", required: true, type: "string", source: "fault", hint: "Fault name in the project’s Passthrough Faults" },
      action: { label: "Action", required: true, type: "string", oneOf: ["enable", "disable"], labels: { enable: "Switch on", disable: "Switch off" } },
    },
    checks: {},
    channel: false,
  },
  FusaCheck: {
    label: "FuSa check",
    summary: "Checks one reaction analysis rule of the project; passes when the backend reports it passed",
    subjects: ["vision.channel.fusaCheck"],
    params: {
      cameraModel: CAMERA, channel: CHANNEL,
      rule: { label: "Rule", required: true, type: "string", source: "fusaRule", hint: "Fault name of the reaction analysis rule" },
    },
    checks: { timeMs: { label: "Reaction time", unit: "ms" }, data: { label: "Data", unit: "hex" } },
    channel: true,
  },
  CameraFlashing: {
    label: "Camera flashing",
    summary: "Flashes the camera like the Camera Flashing window: initialize the SerDes, boot loader, erase, firmware. The firmware is always written to its end: Abort and Timeout wait for it",
    subjects: ["vision.channel.connect", "vision.channel.sendI2CFile", "vision.channel.flashFW", "vision.cameraflash.* (listens)"],
    params: {
      cameraModel: CAMERA, channel: CHANNEL,
      action: { label: "Action", type: "string", oneOf: ["all", "serdes", "bootLoader", "erase", "firmware"], default: "all",
        labels: { all: "Everything, in this order", serdes: "Only initialize the SerDes", bootLoader: "Only flash the boot loader", erase: "Only erase the flash memory", firmware: "Only flash the firmware" } },
      bootLoader: { label: "Boot loader script (.txt)", required: true, type: "string", file: "txt", hint: "Full path on the backend PC", when: flashes("bootLoader") },
      erase: { label: "Erase script (.txt)", required: true, type: "string", file: "txt", hint: "Full path on the backend PC", when: flashes("erase") },
      firmware: { label: "Firmware (.bin)", required: true, type: "string", file: "bin", hint: "Full path on the backend PC", when: flashes("firmware") },
    },
    checks: { bytes: { label: "Firmware bytes written", unit: "bytes" }, seconds: { label: "Time to write the firmware", unit: "s" } },
    checksFor: (p) => (flashes("firmware")(p) ? ["bytes", "seconds"] : []),
    channel: true,
  },
  SnapImage: {
    label: "Snap image",
    summary: "Saves the current frame as BMP and/or RAW on the backend PC",
    subjects: ["vision.channel.frameGrab"],
    params: {
      cameraModel: CAMERA, channel: CHANNEL,
      format: { label: "Format", type: "string", oneOf: ["BMP", "RAW", "BMP+RAW"], default: "BMP+RAW" },
      path: { label: "Folder on the backend PC", type: "string", hint: "Empty: the backend’s own folder" },
    },
    checks: {},
    channel: true,
  },
  ImageVisualization: {
    label: "Show image",
    summary: "Shows a virtual channel live; with a question the operator judges the image (Pass / Fail)",
    subjects: ["vision.show.imageDisplay"],
    params: { cameraModel: CAMERA, channel: CHANNEL, vc: { label: "Virtual channel", type: "string", source: "vc", hint: "Empty: the first one" } },
    checks: {},
    channel: true,
  },
  OperatorPrompt: {
    label: "Operator check",
    summary: "Asks the operator; Pass or Fail, no answer in time = skipped",
    subjects: ["vision.show.imageDisplay (with a channel)"],
    params: {
      message: { label: "Question", required: true, type: "string" },
      cameraModel: { ...CAMERA, required: false, hint: "Optional: shows this channel’s live image with the question" },
      channel: { ...CHANNEL, required: false, when: (p) => !!p.cameraModel },
    },
    checks: {},
    channel: false,
  },
  Wait: {
    label: "Wait",
    summary: "Waits a number of milliseconds",
    subjects: [],
    params: { ms: { label: "Time", required: true, type: "number", unit: "ms", min: 0 } },
    checks: {},
    channel: false,
  },
};

/** a frame grab took 2.5 s on a real bench */
const SNAP_MS = 5000;
const FLASH_MS = 60000;
/** The results a step with these parameters can check. */
export const checksFor = (feature: Feature, p: Params): string[] => FEATURES[feature].checksFor?.(p) ?? Object.keys(FEATURES[feature].checks);

export const FEATURE_NAMES = Object.keys(FEATURES) as Feature[];

// ------------------------------------------------------------------------------ variables
/** "${name}" in strings → the variable's value; unknown names stay as they are (and are reported). */
export function substitute<T>(value: T, vars: Record<string, string>, unknown?: Set<string>): T {
  if (typeof value === "string")
    return value.replace(/\$\{([A-Za-z_][\w]*)\}/g, (m, k: string) => {
      if (k in vars) return vars[k];
      unknown?.add(k);
      return m;
    }) as T;
  if (Array.isArray(value)) return value.map((v) => substitute(v, vars, unknown)) as T;
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, vars, unknown)])) as T;
  return value;
}

// ------------------------------------------------------------------------------ parsing
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * Reads and checks a sequence file. Errors stop it from running; warnings do not.
 * With `tester`, camera models, channels and virtual channels are checked against the running tester.
 */
export function parseSequence(text: string, tester?: TesterShape): { seq: Sequence | null; problems: Problem[] } {
  const problems: Problem[] = [];
  const err = (path: string, message: string) => problems.push({ path, message, level: "error" });
  const warn = (path: string, message: string) => problems.push({ path, message, level: "warning" });
  let j: unknown;
  try { j = JSON.parse(text); } catch (e) {
    err("", `Not valid JSON: ${(e as Error).message}`);
    return { seq: null, problems };
  }
  if (!isObj(j)) { err("", "A sequence is a JSON object"); return { seq: null, problems }; }
  if (j.kind === RESULT_KIND) { err("", "This is the saved result of a run, not a sequence"); return { seq: null, problems }; }

  const sv = j.schemaVersion ?? SEQUENCE_SCHEMA_VERSION;
  if (sv !== SEQUENCE_SCHEMA_VERSION) err("schemaVersion", `schemaVersion ${String(sv)} is not supported (this Vision Studio reads ${SEQUENCE_SCHEMA_VERSION})`);
  const str = (k: string, required = false): string => {
    const v = j[k];
    if (v === undefined || v === null || v === "") { if (required) err(k, `${k} is missing`); return ""; }
    if (typeof v !== "string" && typeof v !== "number") { err(k, `${k} must be text`); return ""; }
    return String(v);
  };
  const sequenceId = str("sequenceId", true);
  const title = str("title") || sequenceId;
  const version = str("version");
  const testerName = str("tester");
  const onStepFail = j.onStepFail === "continue" ? "continue" : "stop";
  if (j.onStepFail !== undefined && j.onStepFail !== "continue" && j.onStepFail !== "stop") err("onStepFail", "onStepFail is \"continue\" or \"stop\"");

  const variables: Record<string, string> = {};
  if (j.variables !== undefined) {
    if (!isObj(j.variables)) err("variables", "variables is an object of names and values");
    else for (const [k, v] of Object.entries(j.variables)) {
      if (!/^[A-Za-z_]\w*$/.test(k)) err(`variables.${k}`, `“${k}” is not a valid variable name (letters, digits, _)`);
      if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") err(`variables.${k}`, "a variable's value is text or a number");
      else variables[k] = String(v);
    }
  }
  if (tester && testerName && testerName !== tester.name)
    warn("tester", `Written for tester “${testerName}”; the running tester is “${tester.name}”`);

  const ids = new Set<string>();
  const readSteps = (key: "steps" | "cleanup"): SeqStep[] => {
    const raw = j[key];
    if (raw === undefined) { if (key === "steps") err("steps", "steps is missing"); return []; }
    if (!Array.isArray(raw)) { err(key, `${key} is a list of steps`); return []; }
    if (key === "steps" && raw.length === 0) err("steps", "The sequence has no steps");
    return raw.flatMap((s, i): SeqStep[] => {
      const at = `${key}[${i}]`;
      if (!isObj(s)) { err(at, "A step is an object"); return []; }
      const id = s.id === undefined ? `${key === "cleanup" ? "cleanup" : "step"}${i + 1}` : String(s.id);
      const where = `${at} (${id})`;
      if (ids.has(id)) err(where, `Step id “${id}” is used twice`);
      ids.add(id);
      const feature = String(s.feature ?? "");
      if (!Object.hasOwn(FEATURES, feature)) {
        err(where, feature ? `Unknown feature “${feature}” (one of ${FEATURE_NAMES.join(", ")})` : "feature is missing");
        return [];
      }
      const spec = FEATURES[feature as Feature];
      const unknownVars = new Set<string>();
      const params = isObj(s.params) ? substitute(s.params, variables, unknownVars) : {};
      if (typeof s.uiView === "object" && s.uiView) substitute((s.uiView as Record<string, unknown>).prompt, variables, unknownVars);
      if (s.params !== undefined && !isObj(s.params)) err(where, "params is an object");
      for (const v of unknownVars) err(where, `Variable \${${v}} is not defined in variables`);
      for (const [name, p] of Object.entries(spec.params)) {
        let v = params[name];
        // "${ms}" in a number parameter: the variable's value as a number
        const raw = isObj(s.params) ? s.params[name] : undefined;
        if (p.type === "number" && typeof raw === "string" && raw.includes("${") && typeof v === "string" && v.trim() && Number.isFinite(Number(v)))
          v = params[name] = Number(v);
        if (v === undefined || v === "") { if (p.required && (!p.when || p.when(params))) err(where, `${spec.label}: parameter ${name} is missing`); continue; }
        if (p.type === "number" && !isNum(v)) err(where, `${spec.label}: ${name} must be a number`);
        else if (p.min !== undefined && (v as number) < p.min) err(where, `${spec.label}: ${name} must be ${p.min} or more`);
        if (p.type === "string" && typeof v !== "string") err(where, `${spec.label}: ${name} must be text`);
        if (p.file && typeof v === "string" && !v.trim().toLowerCase().endsWith(`.${p.file}`)) err(where, `${spec.label}: ${name} must be a .${p.file} file`);
        if (p.oneOf && !p.oneOf.includes(String(v))) err(where, `${spec.label}: ${name} is one of ${p.oneOf.join(", ")}`);
      }
      for (const k of Object.keys(params)) if (!(k in spec.params)) warn(where, `${spec.label}: parameter ${k} is not used`);
      if (feature === "I2CTransaction") {
        if (typeof params.data === "string" && !/^(0x)?[0-9a-f]+([\s,;]+(0x)?[0-9a-f]+)*$/i.test(params.data.trim()))
          err(where, "I2C data must be hex bytes, e.g. \"AC03\" or \"0xAC 0x03\"");
        if (typeof params.slave === "string" && !/^(0x)?[0-9a-f]{1,2}$/i.test(params.slave.trim())) err(where, "I2C slave is a hex address, e.g. \"5E\"");
      }
      if (feature === "I2CMonitoring" && isCheck(params) && !params.channel) err(where, "Continuous monitoring: choose the channel whose log is checked");
      if (feature === "OperatorPrompt" && !!params.cameraModel !== !!params.channel) err(where, "Operator check: give channel together with cameraModel");

      const expected: Record<string, Limit> = {};
      if (s.expected !== undefined) {
        if (!isObj(s.expected)) err(where, "expected is an object of results and their limits");
        else for (const [k, raw] of Object.entries(s.expected)) {
          if (!(k in spec.checks)) {
            err(where, Object.keys(spec.checks).length ? `${spec.label} cannot check “${k}” (it checks ${Object.keys(spec.checks).join(", ")})`
              : `${spec.label} has no results to check`);
            continue;
          }
          // shorthand: "expected": { "drops": 0 } → equals; "response": "37"
          const lim: Limit = isObj(raw) ? {} : { equals: raw as number | string };
          if (isObj(raw)) {
            for (const [lk, lv] of Object.entries(raw)) {
              if (lk === "min" || lk === "max") { if (isNum(lv)) lim[lk] = lv; else err(where, `${k}.${lk} must be a number`); }
              else if (lk === "equals") { if (isNum(lv) || typeof lv === "string") lim.equals = lv; else err(where, `${k}.equals must be a number or text`); }
              else err(where, `${k}: limits are min, max and equals, not “${lk}”`);
            }
          }
          if (lim.min !== undefined && lim.max !== undefined && lim.min > lim.max) err(where, `${k}: min is larger than max`);
          if (lim.min === undefined && lim.max === undefined && lim.equals === undefined) err(where, `${k}: give min, max or equals`);
          expected[k] = lim;
        }
      }
      const measured = checksFor(feature as Feature, params);
      for (const k of Object.keys(expected)) if (!measured.includes(k))
        err(where, feature === "I2CTransaction" ? "A Write returns no data: remove expected.response"
          : feature === "EmbeddedLine" && !isSave(params) ? `${k} belongs to one item: give the parameter item`
          : `${spec.params.action?.labels?.[String(params.action)] ?? spec.label} does not measure ${k}`);

      const num = (k: "timeoutMs" | "retries"): number | undefined => {
        const v = s[k];
        if (v === undefined) return undefined;
        if (!isNum(v) || v < 0) { err(where, `${k} must be a number ≥ 0`); return undefined; }
        return v;
      };
      const ui = isObj(s.uiView) ? s.uiView : undefined;
      const uiView = ui ? {
        prompt: typeof ui.prompt === "string" && ui.prompt.trim() ? substitute(ui.prompt, variables) : undefined,
        timeoutMs: isNum(ui.timeoutMs) ? ui.timeoutMs : undefined,
      } : undefined;
      if (s.onFail !== undefined && s.onFail !== "continue" && s.onFail !== "stop") err(where, "onFail is \"continue\" or \"stop\"");

      const timeoutMs = num("timeoutMs");
      if (timeoutMs) {
        const lasts = feature === "Wait" ? params.ms : feature === "FrameAnalysis" ? params.durationMs ?? 5000
          : feature === "I2CMonitoring" && isCheck(params) && params.window !== "start" ? params.durationMs ?? 10000 : 0;
        if (isNum(lasts) && lasts >= timeoutMs) err(where, `timeoutMs (${timeoutMs}) must be longer than the step itself (${lasts} ms)`);
        if (feature === "CameraFlashing" && timeoutMs < FLASH_MS && flashes("firmware")(params))
          warn(where, `Flashing takes minutes: a Timeout of ${timeoutMs / 1000} s is probably too short (it covers the whole step)`);
        if (feature === "SnapImage" && timeoutMs < SNAP_MS) warn(where, `Saving an image takes the backend some seconds: a Timeout of ${timeoutMs / 1000} s is probably too short (${SNAP_MS / 1000} s or more, or none)`);
      }

      const step: SeqStep = {
        id, title: String(s.title ?? "") || `${spec.label} ${i + 1}`, feature: feature as Feature,
        intent: typeof s.intent === "string" ? s.intent : undefined,
        requirementId: s.requirementId === undefined ? undefined : String(s.requirementId),
        params, expected, uiView, timeoutMs, retries: num("retries") ?? 0,
        onFail: s.onFail === "continue" || s.onFail === "stop" ? s.onFail : undefined,
        disabled: s.disabled === true,
      };
      if (tester && params.cameraModel) checkTarget(step, tester, where, err, warn);
      return [step];
    });
  };
  const steps = readSteps("steps");
  const cleanup = readSteps("cleanup");
  // a check "since the start" needs the start before it
  steps.forEach((s, i) => {
    if (s.feature !== "I2CMonitoring" || s.disabled || !isCheck(s.params) || s.params.window !== "start") return;
    const started = steps.slice(0, i).some((x) => x.feature === "I2CMonitoring" && !x.disabled && isStart(x.params) && x.params.cameraModel === s.params.cameraModel
      && (!x.params.channel || x.params.channel === s.params.channel));
    // the place in the file: a list entry with an unknown feature is an error already, so the indexes agree
    if (!started) err(`steps[${i}] (${s.id})`, "It checks everything since monitoring was started, but no step before it starts monitoring for this channel");
  });
  for (const k of Object.keys(j))
    if (!["schemaVersion", "sequenceId", "title", "version", "tester", "onStepFail", "variables", "steps", "cleanup", "description", "project"].includes(k))
      warn(k, `“${k}” is not part of a sequence and is ignored`);
  const ok = !problems.some((p) => p.level === "error");
  return {
    seq: ok ? { schemaVersion: SEQUENCE_SCHEMA_VERSION, sequenceId, title, version, tester: testerName || undefined, onStepFail, variables, steps, cleanup } : null,
    problems,
  };
}

// ------------------------------------------------------------------------- the first step of a sequence
const isLogStart = (s: SeqStep) => s.feature === "Logging" && !s.disabled && String(s.params.action ?? "") === "start";

/**
 * Logging has to start a sequence, so the whole run is in one run folder: warnings when no step
 * starts logging first, or when a camera model's logging is started again later. Several camera
 * models start their logging in the first steps, one after another.
 */
/** parseSequence plus the checks of how a run is logged (loggingProblems): what the editor and the Sequence view show. */
export function checkSequence(text: string, tester?: TesterShape): { seq: Sequence | null; problems: Problem[] } {
  const r = parseSequence(text, tester);
  if (r.seq) return { seq: r.seq, problems: [...r.problems, ...loggingProblems(r.seq)] };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return r; }
  const list = isObj(raw) && Array.isArray(raw.steps) ? raw.steps : [];
  const steps = list.map((x, i) => {
    const o = isObj(x) ? x : {};
    return { id: o.id === undefined ? `step${i + 1}` : String(o.id), title: "", feature: String(o.feature ?? "") as Feature, disabled: o.disabled === true,
      params: isObj(o.params) ? o.params : {}, expected: {}, retries: 0 } satisfies SeqStep;
  });
  return { seq: null, problems: [...r.problems, ...loggingProblems({ steps })] };
}

export function loggingProblems(seq: Pick<Sequence, "steps">): Problem[] {
  const out: Problem[] = [];
  const steps = seq.steps.map((s, i) => ({ s, i })).filter(({ s }) => !s.disabled);
  const at = (i: number, s: SeqStep) => `steps[${i}] (${s.id})`;
  const label = "Start logging";
  if (!steps.length) return out;
  let lead = 0;
  while (lead < steps.length && isLogStart(steps[lead].s)) lead++;
  if (lead === 0) {
    const later = steps.find(({ s }) => isLogStart(s));
    out.push({ path: later ? at(later.i, later.s) : at(steps[0].i, steps[0].s), level: "warning",
      message: later ? `${label} is not the first step: the steps before it are not in the run's log folder, and Review shows the run without them`
        : `No step starts logging: the run gets no log folder, so Review cannot show it (add ${label} as the first step)` });
  }
  const seen = new Map<string, number>();
  steps.forEach(({ s, i }, k) => {
    if (!isLogStart(s)) return;
    const cm = String(s.params.cameraModel ?? "");
    if (seen.has(cm)) out.push({ path: at(i, s), level: "warning",
      message: `${label} for ${cm || "this camera model"} appears more than once: each Start logging makes a new run folder, so the sequence's results are split` });
    else if (lead > 0 && k >= lead) out.push({ path: at(i, s), level: "warning",
      message: `${label} for ${cm || "this camera model"} comes after other steps: put it with the first steps, so the whole run is in its log folder` });
    seen.set(cm, i);
  });
  return out;
}

function checkTarget(step: SeqStep, tester: TesterShape, where: string, err: (p: string, m: string) => void, warn: (p: string, m: string) => void) {
  const cm = String(step.params.cameraModel ?? "");
  const chn = String(step.params.channel ?? "");
  const cam = tester.cameras.find((c) => c.name === cm);
  if (!cam) { err(where, `Camera model “${cm}” is not in tester “${tester.name}” (${tester.cameras.map((c) => c.name).join(", ") || "none"})`); return; }
  if (step.feature === "FaultInjection") {
    const names = step.params.type === "i2c" ? cam.i2cFaults : cam.elFaults;
    const f = String(step.params.fault ?? "");
    if (!names) warn(where, `Fault “${f}” could not be checked: the tester’s project file is not available`);
    else if (f && !names.includes(f)) err(where, `Fault “${f}” is not among the ${step.params.type === "i2c" ? "I2C" : "embedded line"} faults of ${cm} (${names.join(", ") || "none"})`);
    return;
  }
  if (!chn) return;           // reported as missing already
  const ch = cam.channels.find((c) => c.name === chn);
  if (!ch) { err(where, `Channel “${chn}” is not in camera model ${cm} (${cam.channels.map((c) => c.name).join(", ") || "none"})`); return; }
  const vc = step.params.vc;
  if (step.feature === "ImageVisualization" && typeof vc === "string" && vc && !ch.vcs.includes(vc))
    err(where, `Virtual channel “${vc}” is not in ${cm} › ${chn} (${ch.vcs.join(", ") || "none"})`);
  if (step.feature === "FusaCheck") {
    const r = String(step.params.rule ?? "");
    if (!cam.fusaRules) warn(where, `Rule “${r}” could not be checked: the tester’s project file is not available`);
    else if (r && !cam.fusaRules.includes(r)) err(where, `Rule “${r}” is not among the reaction analysis rules of ${cm} (${cam.fusaRules.join(", ") || "none"})`);
  }
  if (step.feature === "ImageVisualization" && !ch.vcs.length) err(where, `${cm} › ${chn} has no virtual channel to show`);
}

// ------------------------------------------------------------------------------ limits
/** Does a measured value meet a limit? Text values compare as hex bytes when both look like hex. */
export function meets(value: number | string | null, lim: Limit): boolean {
  if (value === null) return false;
  if (lim.equals !== undefined) {
    if (typeof value === "number" && typeof lim.equals === "number") return Math.abs(value - lim.equals) < 1e-9;
    return normHex(String(value)) === normHex(String(lim.equals));
  }
  if (typeof value !== "number") return false;
  return (lim.min === undefined || value >= lim.min) && (lim.max === undefined || value <= lim.max);
}

/** "0x37 0x02", "37,02", "3702", [55, 2] → "3702"; other text: trimmed, upper-case. */
export function normHex(s: string): string {
  const parts = s.trim().split(/[\s,;]+/).filter(Boolean);
  if (parts.length && parts.every((p) => /^(0x)?[0-9a-f]+$/i.test(p)))
    return parts.map((p) => { const h = p.replace(/^0x/i, ""); return h.length % 2 ? `0${h}` : h; }).join("").toUpperCase();
  return s.trim().toUpperCase();
}

export function limitText(lim: Limit, unit = ""): string {
  const u = unit && unit !== "hex" ? ` ${unit}` : "";
  if (lim.equals !== undefined) return `= ${lim.equals}${u}`;
  if (lim.min !== undefined && lim.max !== undefined) return `${lim.min} … ${lim.max}${u}`;
  if (lim.min !== undefined) return `≥ ${lim.min}${u}`;
  return `≤ ${lim.max}${u}`;
}

// ------------------------------------------------------------------------------ example
/** A sequence to start from: written for the running tester (first channel), else with placeholders. */
export function exampleSequence(tester?: TesterShape): string {
  const cam = tester?.cameras.find((c) => c.channels.length);
  const ch = cam?.channels[0];
  const seq = {
    schemaVersion: SEQUENCE_SCHEMA_VERSION,
    sequenceId: "SMOKE_01",
    title: "Smoke test",
    version: "1.0.0",
    tester: tester?.name ?? "sample",
    onStepFail: "continue",
    variables: { cam: cam?.name ?? "sample", ch: ch?.name ?? "front" },
    steps: [
      // first, so the whole run is in one log folder (Review)
      { id: "log", title: "Start logging", feature: "Logging", params: { cameraModel: "${cam}", action: "start" } },
      { id: "power", title: "Camera power on", feature: "HardwareControl", params: { cameraModel: "${cam}", channel: "${ch}", action: "powerOn" } },
      { id: "settle", title: "Let the camera start", feature: "Wait", params: { ms: 2000 } },
      { id: "vi", title: "Voltage and current", feature: "HardwareControl", requirementId: "REQ-PWR-01",
        params: { cameraModel: "${cam}", channel: "${ch}", action: "measurePower" },
        expected: { voltage: { min: 11.5, max: 12.5 }, current: { min: 0.05, max: 1.0 } } },
      { id: "connect", title: "Connect and first valid frame", feature: "HardwareControl",
        params: { cameraModel: "${cam}", channel: "${ch}", action: "connect" }, expected: { firstFrameMs: { max: 500 } }, retries: 1 },
      { id: "stream", title: "Stream 5 s", feature: "FrameAnalysis", params: { cameraModel: "${cam}", channel: "${ch}", durationMs: 5000 },
        expected: { fps: { min: 29, max: 31 }, drops: { max: 0 } } },
      { id: "i2c", title: "Read sensor ID", feature: "I2CTransaction",
        params: { cameraModel: "${cam}", channel: "${ch}", operation: "Read", slave: "5E", mode: "16 Bit", data: "AC03", count: 1 } },
      { id: "look", title: "Image looks right", feature: "ImageVisualization", params: { cameraModel: "${cam}", channel: "${ch}" },
        uiView: { prompt: "Is the image sharp, with correct colours and no artefacts?", timeoutMs: 60000 } },
      { id: "snap", title: "Snap image", feature: "SnapImage", params: { cameraModel: "${cam}", channel: "${ch}", format: "BMP+RAW" } },
    ],
    cleanup: [
      { id: "off", title: "Camera power off", feature: "HardwareControl", params: { cameraModel: "${cam}", channel: "${ch}", action: "powerOff" } },
    ],
  };
  return `${JSON.stringify(seq, null, 2)}\n`;
}
