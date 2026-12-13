/**
 * Help Assistant: answers "how do I …" questions from a local knowledge base – no AI, no network.
 *
 * The knowledge base is a list of entries (built in: assistantKb.json; the bench's own file, INI
 * `[app] assistant_kb`, adds entries or replaces built-in ones with the same id). A question is
 * matched with weighted fields (title, questions, keywords, steps), synonyms ("1st" → "first",
 * "reg" → "register"), simple stemming and typo tolerance, plus a small boost for entries that fit
 * what the user is doing (editing or running, the selected node).
 */
import type { NodeType } from "./model";

/** Run-mode pages a step can open (RunPanels.tsx RunPage). */
export const ASSIST_PAGES = ["config", "status", "pulse", "i2c", "transactions", "registers", "errorCount", "temperature",
  "image", "el", "frames", "frameErrors", "fusa", "elFault", "i2cFault"] as const;
export type AssistPage = (typeof ASSIST_PAGES)[number];

/** Windows and panels a step can open. */
export const ASSIST_OPEN = ["flash", "settings", "configManager", "sheetImport", "manual", "video", "shortcuts", "problems",
  "backend", "json", "fileMenu", "sample", "details"] as const;
export type AssistOpen = (typeof ASSIST_OPEN)[number];

export interface AssistGo {
  /** select the node of this type (the selected one, one near it, or the first in the tree) */
  node?: NodeType;
  /** then open this Run-mode page of it */
  page?: AssistPage;
  /** or open a window / panel */
  open?: AssistOpen;
  /** briefly highlight the control with this label (button text, field label or aria-label) */
  highlight?: string;
}

export interface AssistStep { text: string; go?: AssistGo }

export interface AssistEntry {
  id: string;
  title: string;
  category: string;
  /** what it is for, one or two sentences */
  summary: string;
  steps: AssistStep[];
  /** other ways users ask it */
  questions?: string[];
  keywords?: string[];
  tips?: string[];
  related?: string[];
  /** when it applies: editing a configuration, Run mode (after Start), or any time */
  when?: "edit" | "run" | "any";
  /** the configuration it applies to */
  doc?: "project" | "tester" | "any";
  /** node types it is about (boosted while one of them is selected) */
  nodes?: NodeType[];
  /** NATS subjects involved, written %s.<name> */
  subjects?: string[];
  /** where it came from (set when loading) */
  source?: "builtin" | "custom";
}

export interface KbFile { version?: number; entries: AssistEntry[]; synonyms?: string[][] }

export interface Kb {
  entries: AssistEntry[];
  /** word → its group (all words of the group are equivalent) */
  synonyms: Map<string, string[]>;
  warnings: string[];
}

// ------------------------------------------------------------------------------------ text
const STOP = new Set(("a an the to of in on for and or is are be do does did i me my we our you your it its this that these those " +
  "how what where which who when why can could should would will with from at by as into about please there their them " +
  "get set use using want need show tell find see make give know way any some").split(" "));

/** Built-in synonym groups; the knowledge base file can add groups ("synonyms": [["fw", "firmware"], …]). */
const BASE_SYNONYMS: string[][] = [
  ["1st", "first"], ["2nd", "second"], ["reg", "regs", "register", "registers", "address"],
  ["fps", "framerate", "rate"], ["temp", "temperature", "thermal", "celsius"], ["volt", "volts", "voltage", "supply"],
  ["amp", "amps", "ampere", "current"], ["power", "pwr", "poweron", "poweroff"], ["fw", "firmware", "bin"],
  ["flash", "flashing", "program", "upgrade", "burn"], ["bootloader", "boot", "loader"],
  ["erase", "wipe", "clear"], ["img", "image", "picture", "snapshot", "screenshot", "grab", "bmp"],
  ["vc", "virtual", "virtualchannel"], ["ch", "channel", "channels", "si", "so"],
  ["cam", "camera", "cameramodel", "dut", "board"], ["el", "embedded", "embeddedline"],
  ["connect", "connection", "link", "lock", "serdes", "deserializer", "serializer"], ["start", "run", "begin", "launch"],
  ["stop", "halt", "end", "finish"], ["save", "store", "export"], ["open", "load", "import"],
  ["create", "new", "add", "make"], ["delete", "remove", "del"], ["error", "errors", "fail", "failure", "failed", "problem", "issue", "wrong", "broken"],
  ["log", "logging", "record", "recording", "datalog", "datalogger"], ["monitor", "monitoring", "watch", "check", "checking"],
  ["i2c", "iic", "twi", "smbus"], ["send", "execute", "transmit"], ["read", "readback"],
  ["file", "script", "txt"], ["tester", "bench", "testbench"], ["project", "projects"], ["topic", "prefix", "subject", "nats", "endpoint"],
  ["backend", "server", "labview"], ["health", "healthy", "alive"], ["fusa", "safety", "reaction"],
  ["fault", "faults", "inject", "injection", "corrupt", "corruption"], ["pulse", "trigger", "pwm", "gpio"],
  ["setting", "settings", "dropdown", "list", "lists", "options"], ["sheet", "excel", "xlsx", "spreadsheet", "google"],
  ["manual", "help", "documentation", "docs", "guide"], ["video", "tutorial", "gettingstarted"],
  ["drop", "dropped", "drops", "lost", "missing"], ["counter", "count", "counts"], ["slow", "stuck", "freeze", "frozen", "hang"],
  ["blank", "black", "empty", "nothing", "noimage"], ["shortcut", "shortcuts", "keyboard", "hotkey", "key"],
  ["branding", "logo", "icon", "rename"], ["validate", "validation", "verify"], ["json", "preview"],
  ["time", "timing", "latency", "delay", "duration", "ms"], ["width", "height", "resolution", "size"],
  ["bitfile", "lvbitx", "fpga"], ["debayer", "bayer", "color", "colour"], ["undo", "redo", "revert"],
];

/** "Registers," → "register"; keeps short words and numbers. */
export function stem(w: string): string {
  if (w.length <= 3 || /\d/.test(w)) return w;
  for (const [suf, rep] of [["ies", "y"], ["ing", ""], ["ers", "er"], ["ed", ""], ["es", ""], ["s", ""]] as const) {
    if (w.endsWith(suf) && w.length - suf.length >= 3) {
      const base = w.slice(0, -suf.length) + rep;
      return base.length >= 3 ? base.replace(/(.)\1$/, "$1") : w;
    }
  }
  return w;
}

/** Lower-case words without punctuation; "1st-frame" → ["1st", "frame"]; "0x5E" stays one word. */
export function words(text: string): string[] {
  return text.toLowerCase().replace(/[’']/g, "").split(/[^a-z0-9µ°]+/).filter(Boolean);
}

/** The searchable terms of a text: words without stop words, stemmed. */
export function terms(text: string): string[] {
  return words(text).filter((w) => !STOP.has(w)).map(stem);
}

/** Edit distance with transpositions, stopping early beyond `max`. */
export function distance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let best = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      best = Math.min(best, d[i][j]);
    }
    if (best > max) return max + 1;
  }
  return d[a.length][b.length];
}

// ------------------------------------------------------------------------------------ loading
const isStr = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isStr) : []);

/** Checks one entry; returns it cleaned, or the reason it is skipped. */
export function checkEntry(raw: unknown, nodeTypes: readonly string[]): AssistEntry | string {
  const e = raw as Record<string, unknown>;
  if (!e || typeof e !== "object") return "not an object";
  if (!isStr(e.id)) return "no id";
  if (!isStr(e.title)) return `${e.id}: no title`;
  if (!Array.isArray(e.steps) || !e.steps.length) return `${e.id}: no steps`;
  const steps: AssistStep[] = [];
  for (const s of e.steps as unknown[]) {
    const st = (typeof s === "string" ? { text: s } : s) as Record<string, unknown>;
    if (!st || !isStr(st.text)) return `${e.id}: a step has no text`;
    const go = st.go as Record<string, unknown> | undefined;
    if (go !== undefined) {
      if (typeof go !== "object" || go === null) return `${e.id}: "go" must be an object`;
      if (go.node !== undefined && !nodeTypes.includes(String(go.node))) return `${e.id}: unknown node type "${String(go.node)}"`;
      if (go.page !== undefined && !(ASSIST_PAGES as readonly string[]).includes(String(go.page))) return `${e.id}: unknown page "${String(go.page)}"`;
      if (go.open !== undefined && !(ASSIST_OPEN as readonly string[]).includes(String(go.open))) return `${e.id}: unknown window "${String(go.open)}"`;
    }
    steps.push({ text: String(st.text), ...(go ? { go: go as AssistGo } : {}) });
  }
  const when = e.when === "edit" || e.when === "run" ? e.when : "any";
  const doc = e.doc === "project" || e.doc === "tester" ? e.doc : "any";
  return {
    id: String(e.id), title: String(e.title), category: isStr(e.category) ? String(e.category) : "General",
    summary: isStr(e.summary) ? String(e.summary) : "", steps,
    questions: strList(e.questions), keywords: strList(e.keywords), tips: strList(e.tips), related: strList(e.related),
    when, doc, nodes: strList(e.nodes).filter((n) => nodeTypes.includes(n)) as NodeType[], subjects: strList(e.subjects),
  };
}

/**
 * The knowledge base: the built-in entries, then the bench's own file. An entry of the bench's file
 * replaces the built-in one with the same id; `{"id": "…", "hidden": true}` removes one.
 */
export function buildKb(builtin: KbFile, custom: unknown, nodeTypes: readonly string[]): Kb {
  const warnings: string[] = [];
  const byId = new Map<string, AssistEntry>();
  const synGroups = [...BASE_SYNONYMS, ...(builtin.synonyms ?? [])];
  for (const raw of builtin.entries) {
    const e = checkEntry(raw, nodeTypes);
    if (typeof e === "string") warnings.push(`built-in: ${e}`);
    else byId.set(e.id, { ...e, source: "builtin" });
  }
  if (custom !== undefined && custom !== null) {
    const file = custom as Partial<KbFile>;
    if (!Array.isArray(file.entries)) warnings.push('custom knowledge base: no "entries" list');
    for (const raw of file.entries ?? []) {
      const r = raw as { id?: unknown; hidden?: unknown };
      if (isStr(r?.id) && r.hidden === true) { byId.delete(String(r.id)); continue; }
      const e = checkEntry(raw, nodeTypes);
      if (typeof e === "string") warnings.push(e);
      else byId.set(e.id, { ...e, source: "custom" });
    }
    for (const g of Array.isArray(file.synonyms) ? file.synonyms : []) if (Array.isArray(g)) synGroups.push(strList(g));
  }
  const entries = [...byId.values()];
  for (const e of entries) {
    const missing = (e.related ?? []).filter((r) => !byId.has(r));
    if (missing.length) { e.related = (e.related ?? []).filter((r) => byId.has(r)); warnings.push(`${e.id}: related entries not found: ${missing.join(", ")}`); }
  }
  // synonym groups that share a word are merged
  const synonyms = new Map<string, string[]>();
  for (const g of synGroups) {
    const ws = [...new Set(g.flatMap((w) => words(w)).map(stem))];
    const merged = new Set(ws);
    for (const w of ws) for (const x of synonyms.get(w) ?? []) merged.add(x);
    const list = [...merged];
    for (const w of list) synonyms.set(w, list);
  }
  return { entries, synonyms, warnings };
}

// ------------------------------------------------------------------------------------ search
export interface AssistContext {
  /** running (after Start) */
  running: boolean;
  /** the open configuration */
  doc: "project" | "tester" | null;
  /** the selected node */
  node?: NodeType;
}

export interface AssistHit { entry: AssistEntry; score: number; matched: string[] }

interface Indexed { entry: AssistEntry; fields: Array<{ weight: number; terms: Set<string> }>; phrases: string[]; exact: Set<string> }

const cache = new WeakMap<Kb, Indexed[]>();

function indexOf(kb: Kb): Indexed[] {
  let ix = cache.get(kb);
  if (!ix) {
    ix = kb.entries.map((e) => ({
      entry: e,
      fields: [
        { weight: 5, terms: new Set(terms(e.title)) },
        { weight: 4, terms: new Set((e.questions ?? []).flatMap(terms)) },
        { weight: 4, terms: new Set((e.keywords ?? []).flatMap(terms)) },
        { weight: 2, terms: new Set([...terms(e.summary), ...terms(e.category)]) },
        { weight: 1, terms: new Set([...e.steps.flatMap((s) => terms(s.text)), ...(e.tips ?? []).flatMap(terms), ...(e.subjects ?? []).flatMap(terms)]) },
      ],
      phrases: [e.title, ...(e.questions ?? [])].map((p) => words(p).join(" ")),
      exact: new Set([...(e.questions ?? []), ...(e.keywords ?? [])].map((p) => words(p).join(" "))),
    }));
    cache.set(kb, ix);
  }
  return ix;
}

/** The equivalent forms of a query term: itself, its synonyms, and close spellings of known terms. */
function variants(t: string, kb: Kb, vocab: Set<string>): Array<{ term: string; factor: number }> {
  const out = new Map<string, number>([[t, 1]]);
  for (const s of kb.synonyms.get(t) ?? []) if (!out.has(s)) out.set(s, 0.8);
  if (t.length >= 4 && !vocab.has(t) && !kb.synonyms.has(t)) {
    const max = t.length >= 8 ? 2 : 1;
    for (const v of vocab) {
      if (v.length < 4 || out.has(v)) continue;
      const d = distance(t, v, max);
      if (d <= max) {
        out.set(v, d === 1 ? 0.7 : 0.5);
        for (const s of kb.synonyms.get(v) ?? []) if (!out.has(s)) out.set(s, 0.5);
      }
    }
  }
  return [...out].map(([term, factor]) => ({ term, factor }));
}

const vocabCache = new WeakMap<Kb, Set<string>>();
function vocabulary(kb: Kb): Set<string> {
  let v = vocabCache.get(kb);
  if (!v) {
    v = new Set<string>();
    for (const ix of indexOf(kb)) for (const f of ix.fields) for (const t of f.terms) v.add(t);
    for (const w of kb.synonyms.keys()) v.add(w);
    vocabCache.set(kb, v);
  }
  return v;
}

/** Entries answering `query`, best first (at most `limit`). */
export function search(kb: Kb, query: string, ctx?: AssistContext, limit = 8): AssistHit[] {
  const q = terms(query);
  if (!q.length) return [];
  const vocab = vocabulary(kb);
  const qv = q.map((t) => variants(t, kb, vocab));
  const phrase = words(query).join(" ");
  const hits: AssistHit[] = [];
  for (const ix of indexOf(kb)) {
    let score = 0;
    let found = 0;
    const matched: string[] = [];
    qv.forEach((vs, i) => {
      let best = 0;
      for (const f of ix.fields) for (const v of vs) if (f.terms.has(v.term)) best = Math.max(best, f.weight * v.factor);
      if (best > 0) { score += best; found++; matched.push(q[i]); }
    });
    if (!found) continue;
    score *= 0.5 + 0.5 * (found / q.length);            // most of the question should match
    if (phrase.length >= 6 && ix.phrases.some((p) => p.includes(phrase) || (phrase.includes(p) && p.length >= 8))) score += 6;
    if (ix.exact.has(phrase)) score += 4;                 // the question is one of its keywords / questions word for word
    if (ctx) score += fit(ix.entry, ctx);
    hits.push({ entry: ix.entry, score, matched });
  }
  hits.sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title));
  const top = hits[0]?.score ?? 0;
  return hits.filter((h) => h.score >= Math.max(2, top * 0.25)).slice(0, limit);
}

/** How well an entry fits what the user is doing: a small boost, never enough to outrank a better match. */
export function fit(e: AssistEntry, ctx: AssistContext): number {
  let s = 0;
  if (e.when === "run" && ctx.running) s += 1;
  if (e.when === "edit" && !ctx.running && ctx.doc) s += 0.5;
  if (e.doc !== "any" && e.doc === ctx.doc) s += 0.5;
  if (ctx.node && e.nodes?.includes(ctx.node)) s += 1.5;
  return s;
}

/** Suggestions without a question: entries for the selected node and the current mode first. */
export function suggestions(kb: Kb, ctx: AssistContext, limit = 6): AssistEntry[] {
  return kb.entries
    .map((e) => ({ e, s: fit(e, ctx) + (e.source === "custom" ? 0.2 : 0) + (ctx.doc === null && e.when === "any" ? 0.5 : 0) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.e);
}

/** Known words close to the unmatched words of a question ("Did you mean"). */
export function didYouMean(kb: Kb, query: string, limit = 4): string[] {
  const vocab = [...vocabulary(kb)].filter((v) => v.length >= 4 && !/\d/.test(v));
  const out: string[] = [];
  for (const t of terms(query)) {
    if (vocab.includes(t)) continue;
    const best = vocab.map((v) => ({ v, d: distance(t, v, 3) })).filter((x) => x.d <= 3).sort((a, b) => a.d - b.d)[0];
    if (best && !out.includes(best.v)) out.push(best.v);
  }
  return out.slice(0, limit);
}

/** Entries by category, in the order categories first appear. */
export function byCategory(kb: Kb): Array<[string, AssistEntry[]]> {
  const m = new Map<string, AssistEntry[]>();
  for (const e of kb.entries) m.set(e.category, [...(m.get(e.category) ?? []), e]);
  return [...m];
}

/** %s.channel.connect → <topic>.channel.connect; {app} → the program's name. */
export function fill(text: string, topic: string, app: string): string {
  return text.replace(/%s(?=\.)/g, topic).replace(/\{app\}/g, app);
}
