/**
 * Minimal .xlsx reader: the cell values of every sheet, as text, by sheet name.
 * Enough for the Camera Config Sheet (shared strings, inline strings, numbers, booleans,
 * formulas' cached values). No styles, no dates beyond the raw value.
 */
import { unzipSync, strFromU8 } from "fflate";

export type Grid = Map<string, string>; // "B3" → value
export interface Workbook { sheets: Map<string, Grid>; order: string[] }

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e]);
}

/** All <t>…</t> texts inside a fragment, joined (rich text runs; phonetic runs dropped). */
function texts(frag: string): string {
  const noPh = frag.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let out = "";
  for (const m of noPh.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)) out += m[1] ?? "";
  return unescapeXml(out);
}

const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

/** Column letters → 0-based index: A → 0, L → 11, AA → 26. */
export const colIndex = (letters: string) => [...letters.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
export const colName = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : colName(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));

export function readXlsx(data: Uint8Array): Workbook {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data);
  } catch {
    throw new Error("This is not an .xlsx file (it could not be opened as one). In Google Sheets use File › Download › Microsoft Excel (.xlsx).");
  }
  const text = (p: string) => (files[p] ? strFromU8(files[p]) : null);
  const wb = text("xl/workbook.xml");
  if (!wb) throw new Error("This .xlsx has no workbook (xl/workbook.xml missing)");
  const rels = text("xl/_rels/workbook.xml.rels") ?? "";
  const target = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], "Id"), t = attr(m[0], "Target");
    if (id && t) target.set(id, t.startsWith("/") ? t.slice(1) : `xl/${t.replace(/^\.\//, "")}`);
  }
  const shared: string[] = [];
  const sst = text("xl/sharedStrings.xml");
  if (sst) for (const m of sst.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g)) shared.push(m[1] ? texts(m[1]) : "");

  const sheets = new Map<string, Grid>();
  const order: string[] = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = unescapeXml(attr(m[0], "name") ?? "");
    const rid = attr(m[0], "r:id") ?? m[0].match(/\s[\w]+:id="([^"]*)"/)?.[1];
    const path = rid ? target.get(rid) : undefined;
    const xml = path ? text(path) : null;
    const grid: Grid = new Map();
    if (xml) {
      for (const c of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = attr(c[1], "r");
        if (!ref || !c[2]) continue;
        const t = attr(c[1], "t");
        const v = c[2].match(/<v>([\s\S]*?)<\/v>/)?.[1];
        let value: string;
        if (t === "s") value = shared[Number(v)] ?? "";
        else if (t === "inlineStr") value = texts(c[2].match(/<is>([\s\S]*?)<\/is>/)?.[1] ?? "");
        else if (t === "b") value = v === "1" ? "true" : "false";
        else value = unescapeXml(v ?? "");
        if (value !== "") grid.set(ref.replace(/\$/g, "").toUpperCase(), value);
      }
    }
    sheets.set(name, grid);
    order.push(name);
  }
  return { sheets, order };
}
