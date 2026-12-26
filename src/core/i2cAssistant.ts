/**
 * I2C Assistant (F2, second tab): answers questions about chip registers from the register database
 * ([app] register_db, filled from datasheet PDFs by tools/i2c_db). No AI: a question is taken apart into
 * chip, address, value and words, and everything shown comes from the database, with its datasheet page.
 */
export type ChipRole = "serializer" | "deserializer" | "imager";
export const CHIP_ROLES: ChipRole[] = ["serializer", "deserializer", "imager"];
export const ROLE_LABEL: Record<ChipRole, string> = { serializer: "Serializer", deserializer: "Deserializer", imager: "Imager" };

export interface ChipInfo {
  device: string; vendor: string; role: string; document: string; status: string;
  regAddrBits: number; i2cWrite: string[]; i2c7bit: string[]; selectedBy: string; registers: number;
}
export interface RegField { msb: number; lsb: number; name: string; type: string | null; def: number | null; description: string; decode: string; reserved: boolean; review: string }
export interface Reg {
  space: string; addr: number; hex: string; name: string; reset: string | null; page: number | null; reserved: boolean;
  block: string; portPaged: boolean; description: string; review: string; fields: RegField[];
}
export interface RecipeStep { addr: string; value: string; mask: string; note: string }
export interface Recipe { name: string; when: string; conditions: string; page: number | null; status: string; steps: RecipeStep[] }
export interface Rule { text: string; page: number | null }
export interface ChipData { device: string; registers: Reg[]; recipes: Recipe[]; rules: Rule[] }

/** GET api/i2c-db: the chips; with ?device= one chip's registers. */
export interface RegisterDbFile { path: string | null; devices: ChipInfo[]; error: string | null; missing: boolean }

// ---------------------------------------------------------------------------- which chip
const plain = (s: string) => s.toUpperCase().replace(/-?Q1$/, "").replace(/[^A-Z0-9]/g, "");
/** The part's number: "DS90UB933-Q1" and "TI933" → "933", "MAX96717F" → "96717". */
const partDigits = (s: string) => (plain(s).match(/\d+/g) ?? []).reduce((a, b) => (b.length > a.length || (b.length === a.length && b.length > 2) ? b : a), "");

/**
 * The database chip for a name from a tester or project. exact = false: another spelling or variant
 * (MAX96717 → MAX96717F), which the user is told about.
 */
export function matchChip(name: string, role: ChipRole, chips: ChipInfo[]): { chip: ChipInfo; exact: boolean } | null {
  if (!name.trim()) return null;
  const mine = chips.filter((c) => c.role === role);
  const same = mine.find((c) => plain(c.device) === plain(name));
  if (same) return { chip: same, exact: true };
  const d = partDigits(name);
  const near = d.length >= 3 ? mine.filter((c) => partDigits(c.device) === d) : [];
  return near.length === 1 ? { chip: near[0], exact: false } : null;
}

export const linkOf = (c: ChipInfo): "GMSL" | "FPD-Link" | null => (/^MAX9\d{3,}/.test(c.device) ? "GMSL" : /^DS90U[BH]/.test(c.device) ? "FPD-Link" : null);
/** Why these two can't be on one link, or null. */
export function linkProblem(ser: ChipInfo | undefined, des: ChipInfo | undefined): string | null {
  const a = ser && linkOf(ser), b = des && linkOf(des);
  return a && b && a !== b ? `${ser!.device} uses ${a} and ${des!.device} uses ${b}. They can't be linked to each other.` : null;
}

// ---------------------------------------------------------------------------- the question
export interface Asked { roles: ChipRole[]; addr: number | null; value: number | null; words: string[]; sequence: boolean }

const STOP = new Set(("a an the is are was be of in on at to for from by with and or what which where when how why do does did can could i we you it its this that there " +
  "register registers reg regs address addr bit bits field fields value values default reset show me tell find give explain about mean means meaning please need want " +
  "serializer deserializer serialiser deserialiser ser des serdes imager sensor chip device datasheet use used using set get my our has have").split(" "));

export function parseQuestion(q: string): Asked {
  const t = q.toLowerCase();
  const roles: ChipRole[] = [];
  if (/(^|[^a-z])(serial[iz]\w*|ser)\b/.test(t)) roles.push("serializer");
  if (/\b(de-?serial[iz]\w*|des)\b/.test(t)) roles.push("deserializer");
  if (/\b(imager|image sensor|sensor)\b/.test(t.replace(/\btemp\w* sensor/g, ""))) roles.push("imager");
  const hex = [...t.matchAll(/\b0x([0-9a-f]{1,4})\b/g)].map((m) => parseInt(m[1], 16));
  let rest = t.replace(/\b0x[0-9a-f]{1,4}\b/g, " ");
  if (!hex.length) {     // "register 30", "30h": hexadecimal, as everywhere in Vision Studio
    const m = /\b(?:registers?|reg|addr(?:ess)?)\s+(?:no\.?\s*)?([0-9a-f]{0,3}\d[0-9a-f]{0,3})\b/.exec(t) ?? /\b([0-9a-f]{0,3}\d[0-9a-f]{0,3})h\b/.exec(t) ?? /^\s*([0-9a-f]{0,3}\d[0-9a-f]{0,3})\s*(?:in\b.*)?$/.exec(t);
    if (m && m[1].length <= 4) { hex.push(parseInt(m[1], 16)); rest = rest.replace(m[1], " "); }
  }
  return {
    roles, addr: hex[0] ?? null, value: hex.length > 1 && hex[1] <= 0xff ? hex[1] : null,
    words: rest.split(/[^a-z0-9_]+/).filter((w) => w.length > 1 && !STOP.has(w)),
    sequence: /\b(sequences?|init\w*|start-?up|power-?up|script|configure|enable|set|change|switch)\b/.test(t),
  };
}

// ---------------------------------------------------------------------------- word search
const stem = (w: string) => (w.length > 4 ? w.replace(/(ings?|ed|es|s)$/, "") : w);
const SAME: Record<string, string[]> = {
  lock: ["locked", "lock"], error: ["err", "errb"], err: ["error"], temperature: ["temp"], temp: ["temperature"], polarity: ["pol"], enable: ["en"], frequency: ["freq"],
  version: ["rev", "revision"], revision: ["rev"], id: ["dev_id", "device_id"], speed: ["rate"], rate: ["speed"], virtual: ["vc"], reset: ["rst"], exposure: ["expo", "integration"],
};
const parts = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

interface Doc { name: Set<string>; text: Set<string> }
const docs = new WeakMap<Reg[], Map<Reg, Doc>>();
function docsOf(regs: Reg[]): Map<Reg, Doc> {
  let m = docs.get(regs);
  if (!m) {
    m = new Map();
    for (const r of regs) {
      if (r.reserved) continue;
      const live = r.fields.filter((f) => !f.reserved);
      m.set(r, {
        name: new Set([r.name, ...live.map((f) => f.name)].flatMap((n) => [...parts(n).map(stem), n.toLowerCase()])),
        text: new Set([r.description, r.block, ...live.map((f) => `${f.description} ${f.decode}`)].flatMap(parts).map(stem)),
      });
    }
    docs.set(regs, m);
  }
  return m;
}

/** Registers for the words, best first. */
export function searchRegisters(data: ChipData, words: string[], limit = 6): Reg[] {
  if (!words.length) return [];
  const all = docsOf(data.registers);
  const terms = words.map((w) => [w, stem(w), ...(SAME[w] ?? SAME[stem(w)] ?? [])]);
  const hit = (d: Doc, t: string[]) => (t.some((x) => d.name.has(x)) ? 4 : t.some((x) => x.length > 3 && [...d.name].some((n) => n.startsWith(x))) ? 2.5 : t.some((x) => d.text.has(x)) ? 1 : 0);
  const weight = terms.map((t) => { let n = 0; for (const d of all.values()) if (hit(d, t)) n++; return Math.log(1 + all.size / (1 + n)); });
  const max = weight.reduce((a, b) => a + b, 0) || 1;
  const out: { r: Reg; s: number }[] = [];
  for (const [r, d] of all) {
    let s = 0, found = 0;
    terms.forEach((t, i) => { const h = hit(d, t); if (h) { s += h * weight[i]; found += weight[i]; } });
    if (!found) continue;
    s *= (found / max) ** 2;
    if (words.some((w) => r.name.toLowerCase() === w)) s += 100;
    else if (words.some((w) => w.includes("_") && r.fields.some((f) => f.name.toLowerCase() === w))) s += 50;
    if (r.space !== "main") s *= 0.9;
    out.push({ r, s });
  }
  out.sort((a, b) => b.s - a.s || a.r.addr - b.r.addr);
  const top = out[0]?.s ?? 0;
  return out.filter((x) => x.s >= top * 0.3).slice(0, limit).map((x) => x.r);
}

function searchTexts<T>(items: T[], text: (t: T) => string, words: string[], need: number): T[] {
  if (!words.length) return [];
  return items.map((t) => {
    const have = new Set(parts(text(t)).map(stem));
    return { t, s: words.filter((w) => [w, stem(w), ...(SAME[w] ?? [])].some((x) => have.has(x))).length / words.length };
  }).filter((x) => x.s >= need).sort((a, b) => b.s - a.s).map((x) => x.t);
}

// ---------------------------------------------------------------------------- the answer
export type Answer = { role: ChipRole; chip: string } & (
  | { kind: "choose" }                                                  // no chip chosen for this role
  | { kind: "noData" }                                                  // the chip isn't in the database
  | { kind: "register"; reg: Reg; value: number | null; others: Reg[]; sameAddress: Reg[]; rules: Rule[]; recipes: Recipe[] }
  | { kind: "reserved"; reg: Reg; sameAddress: Reg[] }
  | { kind: "missing"; hex: string; near: Reg[]; ownAddress: boolean }  // the datasheet doesn't describe it
  | { kind: "recipes"; recipes: Recipe[]; rules: Rule[]; all: boolean }
  | { kind: "noSequence" }
  | { kind: "nothing" });

export interface Chosen { role: ChipRole; name: string; info?: ChipInfo; data?: ChipData }

export function regHex(addr: number, bits: number): string {
  return `0x${addr.toString(16).toUpperCase().padStart(bits > 8 ? 4 : 2, "0")}`;
}

export function answer(question: string, chosen: Chosen[]): Answer[] {
  const q = parseQuestion(question);
  let roles = q.roles;
  // a chip named in the question
  if (!roles.length) roles = chosen.filter((c) => c.name && partDigits(c.name).length > 2 && new RegExp(`(^|\\D)${partDigits(c.name)}(\\D|$)`).test(question)).map((c) => c.role);
  const named = roles.length > 0;
  if (!roles.length) roles = chosen.filter((c) => c.info).map((c) => c.role);
  if (!roles.length) roles = ["serializer"];
  const words = q.words.filter((w) => !chosen.some((c) => c.name && partDigits(c.name).length > 2 && w.includes(partDigits(c.name))));
  const out = roles.map((role): Answer => {
    const c = chosen.find((x) => x.role === role);
    const base = { role, chip: c?.info?.device ?? c?.name ?? "" };
    if (!c?.name) return { ...base, kind: "choose" };
    if (!c.info || !c.data) return { ...base, kind: "noData" };
    const { registers, recipes, rules } = c.data;
    if (q.addr !== null) {
      const at = registers.filter((r) => r.addr === q.addr);
      const reg = at.find((r) => r.space === "main") ?? at[0];
      if (reg) {
        const sameAddress = at.filter((r) => r !== reg && !r.reserved);
        if (reg.reserved) return { ...base, kind: "reserved", reg, sameAddress };
        const rx = new RegExp(`\\b0x0*${reg.addr.toString(16)}\\b`, "i");
        return { ...base, kind: "register", reg, value: q.value, others: [], sameAddress, rules: rules.filter((r) => rx.test(r.text)),
          recipes: recipes.filter((r) => r.steps.some((s) => parseInt(s.addr, 16) === reg.addr) && r.steps.length <= 12) };
      }
      const main = registers.filter((r) => r.space === "main" && !r.reserved);
      const near = [...main].sort((a, b) => Math.abs(a.addr - q.addr!) - Math.abs(b.addr - q.addr!)).slice(0, 3).sort((a, b) => a.addr - b.addr);
      return { ...base, kind: "missing", hex: regHex(q.addr, c.info.regAddrBits), near, ownAddress: c.info.i2cWrite.concat(c.info.i2c7bit).some((a) => parseInt(a, 16) === q.addr) };
    }
    const seqWords = words.filter((w) => !/^(sequences?|init\w*|script|configure|change|switch)$/.test(w));
    if (q.sequence && recipes.length) {
      const hits = seqWords.length ? searchTexts(recipes, (r) => `${r.name} ${r.when}`, seqWords, 0.6) : recipes;
      if (hits.length) return { ...base, kind: "recipes", recipes: hits, rules: searchTexts(rules, (r) => r.text, seqWords, 0.6).slice(0, 3), all: !seqWords.length };
    }
    if (q.sequence && !seqWords.length) return { ...base, kind: "noSequence" };
    const found = searchRegisters(c.data, words);
    if (!found.length) return { ...base, kind: "nothing" };
    return { ...base, kind: "register", reg: found[0], value: q.value, others: found.slice(1), sameAddress: [], rules: searchTexts(rules, (r) => r.text, words, 0.7).slice(0, 2), recipes: [] };
  });
  // not asked for one chip: chips without an answer only add noise when another has one
  return !named && out.some((a) => a.kind === "register" || a.kind === "recipes") ? out.filter((a) => a.kind !== "nothing" && a.kind !== "noData" && a.kind !== "noSequence") : out;
}

// ---------------------------------------------------------------------------- values
export const fieldValue = (f: RegField, byte: number) => (byte >> f.lsb) & ((1 << (f.msb - f.lsb + 1)) - 1);
export const fieldBits = (f: RegField) => (f.msb === f.lsb ? String(f.msb) : `${f.msb}:${f.lsb}`);
export const binary = (v: number, f: RegField) => v.toString(2).padStart(f.msb - f.lsb + 1, "0");

/** What the datasheet says about one value of a field ("0b01: 3Gbps" → "3Gbps"), or null. */
export function meaning(f: RegField, value: number): string | null {
  for (const line of `${f.decode}\n${f.description}`.split("\n")) {
    const m = /^\s*(?:\d+'b|0b)?(0x[0-9a-f]+|\d+)\s*[:=]\s*(.+)$/i.exec(line);
    if (!m) continue;
    const width = f.msb - f.lsb + 1;
    const v = /^0x/i.test(m[1]) ? parseInt(m[1], 16) : /^[01]+$/.test(m[1]) && (m[1].length === width || /'b|0b/i.test(line.slice(0, 5))) ? parseInt(m[1], 2) : width > 1 && m[1].length < width ? parseInt(m[1], 10) : NaN;
    if (v === value) return m[2].trim();
  }
  return null;
}
/** Reading this register changes it (clear on read). */
export const clearsOnRead = (r: Reg) => r.fields.some((f) => !f.reserved && (/RC|COR|LH|LL/i.test(f.type ?? "") || (/^R\b/.test(f.type ?? "") && /cleared (up)?on read|clear(s|ed)? (when|on|after) read/i.test(f.description))));

export function recipeText(chip: string, r: Recipe): string {
  const lines = [`# ${chip}: ${r.name} (DRAFT, datasheet page ${r.page ?? "?"})`, `# When: ${r.when}`, ...(r.conditions ? [`# ${r.conditions}`] : []), "# register value mask"];
  return [...lines, ...r.steps.map((s) => `${s.addr} ${s.value} ${s.mask}${s.note ? `   # ${s.note}` : ""}`)].join("\n");
}

/** Rows of the database → ChipData. A range of equal registers has its bits stored at the first address only. */
export function chipData(raw: ChipData): ChipData {
  let last: Reg | null = null;
  const registers = raw.registers.map((r) => {
    if (r.fields.length) { last = r; return r; }
    if (last && !r.reserved && last.space === r.space && last.name === r.name && last.page === r.page) return { ...r, fields: last.fields };
    return r;
  });
  return { ...raw, registers };
}
