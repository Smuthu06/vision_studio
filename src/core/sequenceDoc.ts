/**
 * The sequence editor's document: the sequence file's JSON as it is, also while it has mistakes
 * (parseSequence only gives a Sequence when there are none). Keys the editor does not know stay.
 * Every change returns a new document, so undo keeps the old ones.
 */
import {
  FEATURES, SEQUENCE_SCHEMA_VERSION, exampleSequence, substitute, type Feature, type Problem, type TesterShape,
} from "./sequence";

export type Section = "steps" | "cleanup";
export interface DocStep {
  id?: string; title?: string; feature?: string; intent?: string; requirementId?: string;
  params?: Record<string, unknown>; expected?: Record<string, unknown>;
  uiView?: { prompt?: string; timeoutMs?: number; [k: string]: unknown };
  timeoutMs?: number; retries?: number; onFail?: "continue" | "stop"; disabled?: boolean;
  [k: string]: unknown;
}
export interface SeqDoc {
  schemaVersion: number; sequenceId: string; title: string; version: string; tester?: string;
  onStepFail?: "continue" | "stop"; variables: Record<string, string>; steps: DocStep[]; cleanup: DocStep[];
  [k: string]: unknown;
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

export function newSequence(tester: TesterShape | undefined, template: "smoke" | "empty"): SeqDoc {
  const smoke = docFromText(exampleSequence(tester));
  return template === "smoke" ? smoke : { ...smoke, sequenceId: "NEW_SEQUENCE", title: "New sequence", steps: [], cleanup: [] };
}

/** Reads a file for the editor. Throws when it cannot be shown as a sequence at all. */
export function docFromText(text: string): SeqDoc {
  let j: unknown;
  try { j = JSON.parse(text); } catch (e) { throw new Error(`Not valid JSON: ${(e as Error).message}`); }
  if (!isSequenceJson(j)) throw new Error("This is not a test sequence (no \"sequenceId\" and \"steps\")");
  const list = (v: unknown) => (Array.isArray(v) ? v.filter(isObj) as DocStep[] : []);
  const vars = isObj(j.variables) ? Object.fromEntries(Object.entries(j.variables).map(([k, v]) => [k, String(v)])) : {};
  return { ...j, schemaVersion: typeof j.schemaVersion === "number" ? j.schemaVersion : SEQUENCE_SCHEMA_VERSION,
    sequenceId: String(j.sequenceId ?? ""), title: String(j.title ?? ""), version: String(j.version ?? ""), variables: vars,
    steps: list(j.steps), cleanup: list(j.cleanup) };
}
/** Is this parsed JSON a sequence (and not a saved run result)? */
export const isSequenceJson = (j: unknown): j is Record<string, unknown> => isObj(j) && "sequenceId" in j && Array.isArray(j.steps) && !("kind" in j);
export function isSequenceText(text: string): boolean {
  try { return isSequenceJson(JSON.parse(text)); } catch { return false; }
}

const KEYS = ["schemaVersion", "sequenceId", "title", "description", "version", "project", "tester", "onStepFail", "variables", "steps", "cleanup"];
const STEP_KEYS = ["id", "title", "feature", "intent", "requirementId", "disabled", "params", "expected", "uiView", "timeoutMs", "retries", "onFail"];
const ordered = (o: Record<string, unknown>, keys: string[]) => {
  const out: Record<string, unknown> = {};
  for (const k of [...keys, ...Object.keys(o).filter((x) => !keys.includes(x))]) {
    const v = o[k];
    if (v === undefined || v === "" || (["expected", "uiView"].includes(k) && isObj(v) && !Object.keys(v).length)) continue;
    out[k] = v;
  }
  return out;
};
/** The step as it is written to the file. */
export const stepJson = (s: DocStep) => ordered(s, STEP_KEYS);
export function docToText(d: SeqDoc): string {
  const steps = (l: DocStep[]) => l.map(stepJson);
  // sequenceId stays even when empty: the check then says that it is missing
  return `${JSON.stringify({ ...ordered(d, KEYS), sequenceId: d.sequenceId, steps: steps(d.steps), cleanup: steps(d.cleanup) }, null, 2)}\n`;
}

/** `<sequence ID>_v<version>.sequence.json` */
export function sequenceFileName(d: Pick<SeqDoc, "sequenceId" | "version">): string {
  const clean = (s: string) => s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/\s+/g, " ").trim().replace(/^[. ]+|[. ]+$/g, "");
  const version = clean(d.version.replace(/^v\.?\s*/i, ""));
  return `${clean(d.sequenceId) || "Untitled"}${version ? `_v${version}` : ""}.sequence.json`;
}

// ------------------------------------------------------------------------------ steps
export interface StepRef { section: Section; index: number }
export const sameRef = (a: StepRef | null, b: StepRef | null) => !!a && !!b && a.section === b.section && a.index === b.index;

export function freshId(d: SeqDoc, wish: string): string {
  const used = new Set([...d.steps, ...d.cleanup].map((s) => String(s.id ?? "")));
  if (wish && !used.has(wish)) return wish;
  const base = wish.replace(/\d+$/, "") || "step";
  for (let i = 2; ; i++) if (!used.has(`${base}${i}`)) return `${base}${i}`;
}

const ID_OF: Record<Feature, string> = {
  HardwareControl: "hardware", FrameAnalysis: "stream", I2CTransaction: "i2c", I2CMonitoring: "monitor", Logging: "logging", EmbeddedLine: "el",
  FaultInjection: "fault", FusaCheck: "fusa", CameraFlashing: "flash", SnapImage: "snap", ImageVisualization: "look", OperatorPrompt: "ask", Wait: "wait",
};

/** A new step with sensible values: the camera model and channel of the step before, else the variables or the tester's first. */
export function makeStep(d: SeqDoc, feature: Feature, tester: TesterShape | undefined, at: StepRef): DocStep {
  const spec = FEATURES[feature];
  const params: Record<string, unknown> = {};
  if (spec.params.cameraModel?.required) {
    const all = [...d.steps, ...d.cleanup];
    const near = [...d[at.section].slice(0, at.index).reverse(), ...all].find((s) => s.params?.cameraModel && s.params?.channel)?.params;
    const cam = tester?.cameras[0];
    params.cameraModel = near?.cameraModel ?? ("cam" in d.variables ? "${cam}" : cam?.name ?? "");
    if (spec.params.channel) params.channel = near?.channel ?? ("ch" in d.variables ? "${ch}" : cam?.channels[0]?.name ?? "");
  }
  for (const [k, p] of Object.entries(spec.params)) if (!(k in params) && p.required && p.oneOf) params[k] = p.oneOf[0];
  if (feature === "Wait") params.ms = 1000;
  if (feature === "FrameAnalysis") params.durationMs = 5000;
  const step: DocStep = { id: freshId(d, ID_OF[feature]), title: spec.label, feature, params };
  if (feature === "ImageVisualization") step.uiView = { prompt: "Does the image look right?", timeoutMs: 60000 };
  if (feature === "I2CMonitoring") delete params.channel;   // start: all channels, as in Classic
  if (feature === "CameraFlashing") { params.action = "all"; step.onFail = "stop"; }
  if (feature === "OperatorPrompt") step.uiView = { timeoutMs: 60000 };
  return step;
}

export const insertStep = (d: SeqDoc, at: StepRef, step: DocStep): SeqDoc =>
  ({ ...d, [at.section]: [...d[at.section].slice(0, at.index), step, ...d[at.section].slice(at.index)] });
export const removeStep = (d: SeqDoc, at: StepRef): SeqDoc => ({ ...d, [at.section]: d[at.section].filter((_, i) => i !== at.index) });
export const updateStep = (d: SeqDoc, at: StepRef, f: (s: DocStep) => DocStep): SeqDoc =>
  ({ ...d, [at.section]: d[at.section].map((s, i) => (i === at.index ? f(s) : s)) });
export const duplicateStep = (d: SeqDoc, at: StepRef): SeqDoc => {
  const s = structuredClone(d[at.section][at.index]);
  return insertStep(d, { ...at, index: at.index + 1 }, { ...s, id: freshId(d, String(s.id ?? "step")) });
};
/** Moves a step before the one now at `to`; returns where it ended up. */
export function moveStep(d: SeqDoc, from: StepRef, to: StepRef): { doc: SeqDoc; at: StepRef } {
  const step = d[from.section][from.index];
  if (!step) return { doc: d, at: from };
  const index = Math.max(0, Math.min(from.section === to.section && from.index < to.index ? to.index - 1 : to.index,
    d[to.section].length - (from.section === to.section ? 1 : 0)));
  if (from.section === to.section && index === from.index) return { doc: d, at: from };
  const at = { section: to.section, index };
  return { doc: insertStep(removeStep(d, from), at, step), at };
}

/** Another feature for a step: parameters both know stay, results it cannot check go. */
export function changeFeature(d: SeqDoc, at: StepRef, feature: Feature, tester?: TesterShape): SeqDoc {
  const old = d[at.section][at.index];
  const fresh = makeStep(d, feature, tester, at);
  const spec = FEATURES[feature];
  const oldLabel = old.feature && Object.hasOwn(FEATURES, old.feature) ? FEATURES[old.feature as Feature].label : "";
  const keep = Object.fromEntries(Object.entries(old.params ?? {}).filter(([k, v]) => {
    const p = spec.params[k];
    return p && (!p.oneOf || p.oneOf.includes(String(v)));
  }));
  return updateStep(d, at, () => ({ ...old, feature, params: { ...fresh.params, ...keep }, expected: undefined, uiView: fresh.uiView,
    title: !old.title || old.title === oldLabel ? spec.label : old.title }));
}

/** The parameter values with the sequence's variables filled in. */
export const resolved = (d: SeqDoc, s: DocStep): Record<string, unknown> => substitute(s.params ?? {}, d.variables);

/** Renames a variable, also where the steps use it. */
export function renameVariable(d: SeqDoc, from: string, to: string): SeqDoc {
  const swap = (v: unknown): unknown => (typeof v === "string" ? v.split(`\${${from}}`).join(`\${${to}}`)
    : Array.isArray(v) ? v.map(swap) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)])) : v);
  const steps = (l: DocStep[]) => l.map((s) => ({ ...s, params: swap(s.params) as DocStep["params"], uiView: swap(s.uiView) as DocStep["uiView"] }));
  return { ...d, variables: Object.fromEntries(Object.entries(d.variables).map(([k, v]) => [k === from ? to : k, v])),
    steps: steps(d.steps), cleanup: steps(d.cleanup) };
}
export const variableUses = (d: SeqDoc, name: string): number =>
  [...d.steps, ...d.cleanup].filter((s) => JSON.stringify([s.params, s.uiView]).includes(`\${${name}}`)).length;

/** The step a problem of parseSequence belongs to; null: the sequence itself. */
export function problemRef(p: Problem): StepRef | null {
  const m = p.path.match(/^(steps|cleanup)\[(\d+)\]/);
  return m ? { section: m[1] as Section, index: Number(m[2]) } : null;
}
