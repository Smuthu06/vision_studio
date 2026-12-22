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

export type Feature =
  | "HardwareControl" | "FrameAnalysis" | "I2CTransaction" | "SnapImage"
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

/** What the running tester offers: camera models, their channels and each channel's virtual channels. */
export interface TesterShape { name: string; cameras: Array<{ name: string; channels: Array<{ name: string; vcs: string[] }> }> }

// ------------------------------------------------------------------------------ feature catalog
interface FeatureSpec {
  label: string;
  /** what it does, for the runner and the docs */
  summary: string;
  /** NATS requests it sends (without the topic prefix) */
  subjects: string[];
  /** parameters: required ones first */
  params: Record<string, { required?: boolean; type: "string" | "number"; oneOf?: string[] }>;
  /** results it can check (keys of "expected") with their unit */
  checks: Record<string, string>;
  /** needs a camera model + channel of the tester */
  channel: boolean;
}

export const FEATURES: Record<Feature, FeatureSpec> = {
  HardwareControl: {
    label: "Hardware control",
    summary: "Camera power, connect, voltage and current, first valid frame",
    subjects: ["vision.channel.powerEnable", "vision.channel.powerDisable", "vision.channel.connect",
      "vision.channel.getVoltage", "vision.channel.getCurrent", "vision.channel.getFirstFrame"],
    params: {
      cameraModel: { required: true, type: "string" }, channel: { required: true, type: "string" },
      action: { required: true, type: "string", oneOf: ["powerOn", "powerOff", "connect", "measurePower", "firstFrame"] },
    },
    checks: { voltage: "V", current: "A", firstFrameMs: "ms" },
    channel: true,
  },
  FrameAnalysis: {
    label: "Frame analysis",
    summary: "Watches the live frame information for a while and checks fps, size, bit rate and dropped frames",
    subjects: ["vision.frameInfo.<cameraModel>.<channel> (listens)"],
    params: {
      cameraModel: { required: true, type: "string" }, channel: { required: true, type: "string" },
      vc: { type: "number" }, durationMs: { type: "number" },
    },
    checks: { fps: "fps", fpsMin: "fps", width: "px", height: "px", bitRate: "Gb/s", drops: "frames" },
    channel: true,
  },
  I2CTransaction: {
    label: "I2C transaction",
    summary: "One I2C read or write; a read can check the bytes returned",
    subjects: ["vision.channel.sendI2C"],
    params: {
      cameraModel: { required: true, type: "string" }, channel: { required: true, type: "string" },
      operation: { required: true, type: "string", oneOf: ["Read", "Write"] }, slave: { required: true, type: "string" },
      data: { required: true, type: "string" }, mode: { type: "string", oneOf: ["8 Bit", "16 Bit"] }, count: { type: "number" },
    },
    checks: { response: "hex" },
    channel: true,
  },
  SnapImage: {
    label: "Snap image",
    summary: "Saves the current frame as BMP and/or RAW on the backend PC",
    subjects: ["vision.channel.frameGrab"],
    params: {
      cameraModel: { required: true, type: "string" }, channel: { required: true, type: "string" },
      format: { type: "string", oneOf: ["BMP", "RAW", "BMP+RAW"] }, path: { type: "string" },
    },
    checks: {},
    channel: true,
  },
  ImageVisualization: {
    label: "Show image",
    summary: "Shows a virtual channel live; with a prompt the operator judges the image (Pass / Fail)",
    subjects: ["vision.show.imageDisplay"],
    params: { cameraModel: { required: true, type: "string" }, channel: { required: true, type: "string" }, vc: { type: "string" } },
    checks: {},
    channel: true,
  },
  OperatorPrompt: {
    label: "Operator check",
    summary: "Asks the operator; Pass or Fail, no answer in time = skipped",
    subjects: [],
    params: { message: { required: true, type: "string" }, cameraModel: { type: "string" }, channel: { type: "string" } },
    checks: {},
    channel: false,
  },
  Wait: {
    label: "Wait",
    summary: "Waits a number of milliseconds",
    subjects: [],
    params: { ms: { required: true, type: "number" } },
    checks: {},
    channel: false,
  },
};

export const FEATURE_NAMES = Object.keys(FEATURES) as Feature[];
/** features of the proposal that come with the sequence editor */
const LATER = new Set(["I2CMonitoring", "EmbeddedLine", "FaultInjection", "FusaCheck"]);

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
      if (!(feature in FEATURES)) {
        err(where, LATER.has(feature) ? `Feature ${feature} comes with the sequence editor; not supported by this runner yet`
          : feature ? `Unknown feature “${feature}” (one of ${FEATURE_NAMES.join(", ")})` : "feature is missing");
        return [];
      }
      const spec = FEATURES[feature as Feature];
      const unknownVars = new Set<string>();
      const params = isObj(s.params) ? substitute(s.params, variables, unknownVars) : {};
      if (s.params !== undefined && !isObj(s.params)) err(where, "params is an object");
      for (const v of unknownVars) err(where, `Variable \${${v}} is not defined in variables`);
      for (const [name, p] of Object.entries(spec.params)) {
        const v = params[name];
        if (v === undefined || v === "") { if (p.required) err(where, `${spec.label}: parameter ${name} is missing`); continue; }
        if (p.type === "number" && !isNum(v)) err(where, `${spec.label}: ${name} must be a number`);
        if (p.type === "string" && typeof v !== "string") err(where, `${spec.label}: ${name} must be text`);
        if (p.oneOf && !p.oneOf.includes(String(v))) err(where, `${spec.label}: ${name} is one of ${p.oneOf.join(", ")}`);
      }
      for (const k of Object.keys(params)) if (!(k in spec.params)) warn(where, `${spec.label}: parameter ${k} is not used`);
      if (feature === "I2CTransaction") {
        if (typeof params.data === "string" && !/^(0x)?[0-9a-f]+([\s,;]+(0x)?[0-9a-f]+)*$/i.test(params.data.trim()))
          err(where, "I2C data must be hex bytes, e.g. \"AC03\" or \"0xAC 0x03\"");
        if (typeof params.slave === "string" && !/^(0x)?[0-9a-f]{1,2}$/i.test(params.slave.trim())) err(where, "I2C slave is a hex address, e.g. \"5E\"");
      }
      if (feature === "OperatorPrompt" && params.cameraModel && !params.channel) err(where, "Operator check: give channel together with cameraModel");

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
      if (feature === "I2CTransaction" && expected.response && params.operation === "Write") err(where, "A Write returns no data: remove expected.response");
      if (feature === "HardwareControl") {
        const allowed: Record<string, string[]> = { measurePower: ["voltage", "current"], firstFrame: ["firstFrameMs"], connect: ["firstFrameMs"] };
        for (const k of Object.keys(expected))
          if (!(allowed[String(params.action)] ?? []).includes(k)) err(where, `Action ${String(params.action)} does not measure ${k}`);
      }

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

      const step: SeqStep = {
        id, title: String(s.title ?? "") || `${spec.label} ${i + 1}`, feature: feature as Feature,
        intent: typeof s.intent === "string" ? s.intent : undefined,
        requirementId: s.requirementId === undefined ? undefined : String(s.requirementId),
        params, expected, uiView, timeoutMs: num("timeoutMs"), retries: num("retries") ?? 0,
        onFail: s.onFail === "continue" || s.onFail === "stop" ? s.onFail : undefined,
        disabled: s.disabled === true,
      };
      if (tester && spec.channel || (tester && feature === "OperatorPrompt" && params.cameraModel)) checkTarget(step, tester, where, err);
      return [step];
    });
  };
  const steps = readSteps("steps");
  const cleanup = readSteps("cleanup");
  for (const k of Object.keys(j))
    if (!["schemaVersion", "sequenceId", "title", "version", "tester", "onStepFail", "variables", "steps", "cleanup", "description", "project"].includes(k))
      warn(k, `“${k}” is not part of a sequence and is ignored`);
  const ok = !problems.some((p) => p.level === "error");
  return {
    seq: ok ? { schemaVersion: SEQUENCE_SCHEMA_VERSION, sequenceId, title, version, tester: testerName || undefined, onStepFail, variables, steps, cleanup } : null,
    problems,
  };
}

function checkTarget(step: SeqStep, tester: TesterShape, where: string, err: (p: string, m: string) => void) {
  const cm = String(step.params.cameraModel ?? "");
  const chn = String(step.params.channel ?? "");
  const cam = tester.cameras.find((c) => c.name === cm);
  if (!cam) { err(where, `Camera model “${cm}” is not in tester “${tester.name}” (${tester.cameras.map((c) => c.name).join(", ") || "none"})`); return; }
  const ch = cam.channels.find((c) => c.name === chn);
  if (!ch) { err(where, `Channel “${chn}” is not in camera model ${cm} (${cam.channels.map((c) => c.name).join(", ") || "none"})`); return; }
  const vc = step.params.vc;
  if (step.feature === "ImageVisualization" && typeof vc === "string" && vc && !ch.vcs.includes(vc))
    err(where, `Virtual channel “${vc}” is not in ${cm} › ${chn} (${ch.vcs.join(", ") || "none"})`);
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
