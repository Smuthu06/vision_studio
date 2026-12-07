/**
 * Camera Config Sheet (.xlsx / Google Sheet) → project JSON (schema 1.0.0).
 *
 * Tabs: Instructions, Project, Camera, Frame Outputs, Embedded Lines, Temp Monitor, Register Monitor,
 * Error Count, Reaction Analysis, Lists. Data tabs: row 1 header, row 2 hint, data from row 3 to 300,
 * column A = Camera Model; read by column position.
 *
 * Differences from the sheet specification, so the result opens in this editor unchanged:
 *  - Reaction Analysis rules go to cameraModels[].faultInjection.reaction_analysis (where the editor
 *    and the Reaction FuSa page read them), not to a camera-level "reaction_analysis".
 *  - Source Worker "Frame Analysis Worker" is written as "FM Worker" (the saved name).
 *  - A PassthroughMode hardware entry is written under "passthroughMode" (the schema's key).
 */
import type { Json } from "./schema";
import { colIndex, colName, type Grid, type Workbook } from "./xlsx";

export interface Problem { tab: string; cell?: string; message: string }
export interface ConvertResult { json: Json | null; errors: Problem[]; warnings: Problem[]; summary: { cameras: string[]; rows: Record<string, number> } }

export const TABS = ["Project", "Camera", "Frame Outputs", "Embedded Lines", "Temp Monitor", "Register Monitor", "Error Count", "Reaction Analysis"] as const;
const FIRST_ROW = 3;
const LAST_ROW = 300;

const RA_WORKERS = ["I2C Worker", "Frame Analysis Worker", "GPIO Worker"];
const RA_SAVED_WORKER: Record<string, string> = { "Frame Analysis Worker": "FM Worker" };
const RA_OPERATORS = ["Equal to", "Less than", "Greater than"];
const RA_TRIGGER_PARAMS = ["I2C Write Payload", "GPIO trigger"];
const RA_EXPECT_PARAMS = ["I2C Read Payload", "GPIO Monitor"];
const I2C_MODES = ["Read", "Write", "Delay"];
const LINK_OPTIONS = ["Link A", "Link B", "None"];
const BIT_MODES = ["8-Bit", "16-Bit"];
const BYTE_ORDERS = ["Big Indian", "Little Indian"];
const HW_MODES = ["CaptureMode", "PassthroughMode"];

/** Number with float noise removed (30.100000000000001 → 30.1). */
const tidy = (n: number) => Number(n.toPrecision(12));

export function convertWorkbook(wb: Workbook): ConvertResult {
  const errors: Problem[] = [];
  const warnings: Problem[] = [];
  const rowsByTab: Record<string, number> = {};
  const missing = TABS.filter((t) => !wb.sheets.has(t));
  if (missing.length) {
    return { json: null, errors: [{ tab: missing.join(", "), message: `Tab${missing.length > 1 ? "s" : ""} missing: ${missing.join(", ")}. Is this the Camera Config Sheet? Tabs must not be renamed.` }], warnings, summary: { cameras: [], rows: {} } };
  }
  const grid = (tab: string) => wb.sheets.get(tab) as Grid;
  const cellText = (tab: string, ref: string) => (grid(tab).get(ref) ?? "").trim();

  // ---- value parsers: record the problem, return a default so the rest can still be checked
  const err = (tab: string, cell: string, message: string) => errors.push({ tab, cell, message });
  const warn = (tab: string, cell: string, message: string) => warnings.push({ tab, cell, message });
  const num = (tab: string, cell: string, v: string, label: string, dflt = 0): number => {
    if (v === "") return dflt;
    if (/^-?0x[0-9a-f]+$/i.test(v)) return parseInt(v.replace(/^(-?)0x/i, "$1"), 16);
    const n = Number(v);
    if (v.trim() === "" || !Number.isFinite(n)) { err(tab, cell, `${label}: "${v}" is not a number`); return dflt; }
    return tidy(n);
  };
  const hex = (tab: string, cell: string, v: string, label: string, max?: number, dflt = 0): number => {
    if (v === "") return dflt;
    if (!/^0x[0-9a-f]{2,}$/i.test(v)) {
      // a plain decimal still parses, but the sheet asks for 0x..
      if (/^\d+$/.test(v)) { warn(tab, cell, `${label}: "${v}" has no 0x prefix – read as decimal ${v}`); return Number(v); }
      err(tab, cell, `${label}: "${v}" is not a hex value like 0x1E`); return dflt;
    }
    const n = parseInt(v.slice(2), 16);
    if (max !== undefined && n > max) err(tab, cell, `${label}: ${v} is larger than 0x${max.toString(16).toUpperCase()}`);
    return n;
  };
  const hexList = (tab: string, cell: string, v: string, label: string): number[] =>
    v === "" ? [] : v.split(",").map((x) => x.trim()).filter(Boolean).map((x) => hex(tab, cell, x, label));
  const regs = (tab: string, row: number, cols: string[], label: string): number[] => {
    const vals = cols.map((c) => cellText(tab, `${c}${row}`));
    const out: number[] = [];
    // Register 1 alone → one element; both → two; only Register 2 → [0, r2]
    if (vals.every((v) => v === "")) return out;
    const last = vals.reduce((k, v, i) => (v !== "" ? i : k), 0);
    for (let i = 0; i <= last; i++) out.push(hex(tab, `${cols[i]}${row}`, vals[i], `${label} ${i + 1}`, 0xff));
    return out;
  };
  const oneOf = (tab: string, cell: string, v: string, list: string[], label: string, strict = true, dflt = ""): string => {
    if (v === "") return dflt;
    const hit = list.find((x) => x.toLowerCase() === v.toLowerCase());
    if (hit) return hit;
    if (strict) err(tab, cell, `${label}: "${v}" is not one of ${list.join(", ")}`);
    else warn(tab, cell, `${label}: "${v}" is not in the list (${list.join(", ")}) – kept as written`);
    return v;
  };
  const bool = (tab: string, cell: string, v: string, label: string): boolean => {
    if (v === "") return false;
    if (/^(true|false)$/i.test(v)) return v.toLowerCase() === "true";
    err(tab, cell, `${label}: "${v}" must be true or false`); return false;
  };

  /** Data rows of a tab: row number → cells A.. (text), fully empty rows skipped. */
  const dataRows = (tab: string, lastCol: string): { row: number; c: (col: string) => string }[] => {
    const out: { row: number; c: (col: string) => string }[] = [];
    const width = colIndex(lastCol) + 1;
    for (let r = FIRST_ROW; r <= LAST_ROW; r++) {
      const vals = Array.from({ length: width }, (_, i) => cellText(tab, `${colName(i)}${r}`));
      if (vals.every((v) => v === "")) continue;
      out.push({ row: r, c: (col: string) => vals[colIndex(col)] ?? "" });
    }
    rowsByTab[tab] = out.length;
    return out;
  };

  {
    // ---------------------------------------------------------------- Project (fixed cells)
    const P = "Project";
    const project: Json = {
      author: cellText(P, "B3"), emailAddress: cellText(P, "B4"), version: cellText(P, "B5"),
      date: projectDate(cellText(P, "B6")), project: cellText(P, "B7"),
    };
    if (!project.project) warn(P, "B7", "Project name is empty");
    const modes: Json[] = [];
    for (let r = 12; r <= 19; r++) {
      const m = cellText(P, `A${r}`);
      if (!m) continue;
      const mode = oneOf(P, `A${r}`, m, HW_MODES, "Mode");
      const features = ["B", "C", "D"].map((c) => cellText(P, `${c}${r}`)).filter(Boolean)
        .map((f, i) => oneOf(P, `${["B", "C", "D"][i]}${r}`, f, ["DataLogger", "FaultInjection", "EMCFeatures"], "Feature"));
      if (modes.some((x) => x.mode === mode)) err(P, `A${r}`, `Mode ${mode} is listed twice`);
      modes.push({ mode, features });
    }
    if (!modes.length) err(P, "A12", "No project mode: fill in at least one Mode in A12:A19");
    project.projectModes = modes;
    const schemaVersion = cellText(P, "B8") || "1.0.0";

    // ---------------------------------------------------------------- Camera
    const C = "Camera";
    const cams = new Map<string, Json>();
    for (const { row, c } of dataRows(C, "L")) {
      const model = c("A");
      if (!model) { err(C, `A${row}`, "Camera Model is empty"); continue; }
      if (cams.has(model)) { err(C, `A${row}`, `Camera model "${model}" is defined twice`); continue; }
      const hwMode = oneOf(C, `K${row}`, c("K"), HW_MODES, "HW Mode", true, "CaptureMode");
      const hwParts = c("L").split("|").map((x) => x.trim());
      if (c("L") && hwParts.length !== 3) err(C, `L${row}`, `Capture Hardware "${c("L")}" must be "Manufacturer | Model | Deserializer"`);
      const hwKey = hwMode === "PassthroughMode" ? "passthroughMode" : "CaptureMode";
      cams.set(model, {
        model, packetFormat: c("B"), imager: c("C"),
        operatingVoltage: num(C, `D${row}`, c("D"), "Operating Voltage"),
        serializer: c("E"),
        eeprom: { Lenght: num(C, `F${row}`, c("F"), "EEPROM Length"), Address: hexList(C, `G${row}`, c("G"), "EEPROM Address") },
        imagerAddress: hex(C, `H${row}`, c("H"), "Imager Address"),
        eepromHashRegAddress: hex(C, `I${row}`, c("I"), "EEPROM Hash Reg Address"),
        lenghtHash: num(C, `J${row}`, c("J"), "Hash Length"),
        hw: c("L") ? [{ [hwKey]: { manufacture: hwParts[0] ?? "", model: hwParts[1] ?? "", deserializer: hwParts[2] ?? "" } }] : [],
        frameInformation: [],
        faultInjection: {},
        i2c_monitoring: { register_monitor: [], temperature_monitor: [], error_count: [] },
      });
      if (!c("L")) warn(C, `L${row}`, `${model}: no Capture Hardware – add it in the editor`);
    }
    if (!cams.size) err(C, "A3", "No camera models: fill in at least one row from row 3");
    const camOf = (tab: string, row: number, model: string): Json | null => {
      if (!model) { err(tab, `A${row}`, "Camera Model is empty"); return null; }
      const cam = cams.get(model);
      if (!cam) err(tab, `A${row}`, `camera model "${model}" is used in a tab but not defined in the Camera tab`);
      return cam ?? null;
    };

    // ---------------------------------------------------------------- Frame Outputs
    const F = "Frame Outputs";
    const outputs = new Map<string, Json>(); // model|vc|name → frameOutput
    for (const { row, c } of dataRows(F, "J")) {
      const cam = camOf(F, row, c("A"));
      if (!cam) continue;
      const vcn = num(F, `B${row}`, c("B"), "VC Number");
      let vc = (cam.frameInformation as Json[]).find((v) => v.virtualChannelNumber === vcn);
      if (!vc) {
        const max = num(F, `D${row}`, c("D"), "FPS Max"), min = num(F, `E${row}`, c("E"), "FPS Min");
        if (max < min) warn(F, `D${row}`, `FPS Max ${max} is below FPS Min ${min}`);
        vc = { virtualChannelNumber: vcn, virtualChannelName: c("C"), fps: { max, min }, frameOutput: [] };
        (cam.frameInformation as Json[]).push(vc);
      }
      const name = oneOf(F, `F${row}`, c("F"), ["Header", "Image", "Footer", "Statistic"], "Output Name", false);
      if (!name) { err(F, `F${row}`, "Output Name is empty"); continue; }
      const key = `${cam.model}|${vcn}|${name.toLowerCase()}`;
      if (outputs.has(key)) { err(F, `F${row}`, `${cam.model} VC ${vcn} has two "${name}" outputs`); continue; }
      const di = c("G");
      if (di && !/^0x[0-9a-f]{2}$/i.test(di)) err(F, `G${row}`, `Data Identifier "${di}" must look like 0x2A`);
      const out: Json = { name, dataIdentifier: di ? `0x${di.slice(2).toUpperCase()}` : "", dataFormat: c("H"), xSize: num(F, `I${row}`, c("I"), "X Size"), ySize: num(F, `J${row}`, c("J"), "Y Size") };
      (vc.frameOutput as Json[]).push(out);
      outputs.set(key, out);
    }

    // ---------------------------------------------------------------- Embedded Lines
    const E = "Embedded Lines";
    for (const { row, c } of dataRows(E, "J")) {
      const cam = camOf(E, row, c("A"));
      if (!cam) continue;
      const vcn = num(E, `B${row}`, c("B"), "VC Number");
      const out = outputs.get(`${cam.model}|${vcn}|${c("C").toLowerCase()}`);
      if (!out) { err(E, `C${row}`, `output "${c("C")}" of ${cam.model} VC ${vcn} is not in the Frame Outputs tab`); continue; }
      const ln = num(E, `D${row}`, c("D"), "Line Number");
      const lines = (out.embeddedLine ??= []) as Json[];
      let line = lines.find((l) => l.lineNumber === ln);
      if (!line) {
        line = { lineNumber: ln, info: [], tag_included: bool(E, `I${row}`, c("I"), "Tag Included"), byte_order: oneOf(E, `J${row}`, c("J"), BYTE_ORDERS, "Byte Order", true, "Big Indian") };
        lines.push(line);
      }
      (line.info as Json[]).push({ offset: num(E, `F${row}`, c("F"), "Offset"), length: num(E, `G${row}`, c("G"), "Length"), name: c("E"), Formula: c("H") });
    }

    // ---------------------------------------------------------------- I2C monitoring tabs
    const T = "Temp Monitor";
    for (const { row, c } of dataRows(T, "L")) {
      const cam = camOf(T, row, c("A"));
      if (!cam) continue;
      const max = num(T, `H${row}`, c("H"), "Max Limit"), min = num(T, `I${row}`, c("I"), "Min Limit");
      const mode = oneOf(T, `B${row}`, c("B"), I2C_MODES, "Mode", true, "Read");
      if (mode === "Read" && max <= min) warn(T, `H${row}`, `Max Limit ${max} is not above Min Limit ${min}`);
      (cam.i2c_monitoring.temperature_monitor as Json[]).push({
        Mode: mode, "Slave Address": hex(T, `C${row}`, c("C"), "Slave Address", 0xff),
        "Register(s)_IntegerBit": regs(T, row, ["D", "E"], "Integer Reg"),
        "Max Limit": max, "Min Limit": min, Description: c("J"),
        "Link Options": oneOf(T, `K${row}`, c("K"), LINK_OPTIONS, "Link Options", true, "None"),
        Value: num(T, `L${row}`, c("L"), "Value"),
        "Register(s)_FractionBit": regs(T, row, ["F", "G"], "Fraction Reg"),
      });
    }
    const R = "Register Monitor";
    for (const { row, c } of dataRows(R, "K")) {
      const cam = camOf(R, row, c("A"));
      if (!cam) continue;
      const mode = oneOf(R, `B${row}`, c("B"), I2C_MODES, "Mode", true, "Read");
      const r = regs(R, row, ["D", "E"], "Register");
      const bitMode = oneOf(R, `J${row}`, c("J"), BIT_MODES, "Bit Mode", true, "8-Bit");
      const readBytes = num(R, `K${row}`, c("K"), "Read Bytes", 1);
      if (readBytes < 1) err(R, `K${row}`, "Read Bytes must be at least 1");
      if (mode === "Read" && c("F") === "") warn(R, `F${row}`, "Read row without a Mask");
      if (bitMode === "8-Bit" && r.length === 2 && r[0] !== 0) warn(R, `D${row}`, "8-Bit device: Register 1 should be 0x00");
      (cam.i2c_monitoring.register_monitor as Json[]).push({
        Mode: mode, "Slave Address": hex(R, `C${row}`, c("C"), "Slave Address", 0xff), "Register(s)": r,
        Mask: hex(R, `F${row}`, c("F"), "Mask"), Expectation: mode === "Read" ? hex(R, `G${row}`, c("G"), "Expectation") : 0,
        "Error String": c("H"), "Link Options": oneOf(R, `I${row}`, c("I"), LINK_OPTIONS, "Link Options", true, "None"),
        "Bit Mode": bitMode, "Read Bytes": readBytes,
      });
    }
    const EC = "Error Count";
    for (const { row, c } of dataRows(EC, "H")) {
      const cam = camOf(EC, row, c("A"));
      if (!cam) continue;
      (cam.i2c_monitoring.error_count as Json[]).push({
        Mode: oneOf(EC, `B${row}`, c("B"), I2C_MODES, "Mode", true, "Read"), "Slave Address": hex(EC, `C${row}`, c("C"), "Slave Address", 0xff),
        "Register(s)": regs(EC, row, ["D", "E"], "Register"), Mask: hex(EC, `F${row}`, c("F"), "Mask"),
        "Error Description": c("G"), "Link Options": oneOf(EC, `H${row}`, c("H"), LINK_OPTIONS, "Link Options", true, "None"),
      });
    }

    // ---------------------------------------------------------------- Reaction Analysis
    const RA = "Reaction Analysis";
    for (const { row, c } of dataRows(RA, "M")) {
      const cam = camOf(RA, row, c("A"));
      if (!cam) continue;
      if (!c("B")) warn(RA, `B${row}`, "Rule without a Name");
      const worker = (col: string) => { const w = oneOf(RA, `${col}${row}`, c(col), RA_WORKERS, "Source Worker"); return RA_SAVED_WORKER[w] ?? w; };
      const timeout = num(RA, `M${row}`, c("M"), "Timeout (ms)");
      if (!(timeout > 0)) err(RA, `M${row}`, "Timeout (ms) must be a positive number");
      const fi = cam.faultInjection as Json;
      ((fi.reaction_analysis ??= []) as Json[]).push({
        faultName: c("B"), description: c("C"),
        trigger: { source_worker: worker("D"), parameter_name: oneOf(RA, `E${row}`, c("E"), RA_TRIGGER_PARAMS, "Trigger Parameter Name", false),
          operator: oneOf(RA, `F${row}`, c("F"), RA_OPERATORS, "Trigger Operator"), value: c("G"), trigger_data: c("H") },
        expectation: { source_worker: worker("I"), parameter_name: oneOf(RA, `J${row}`, c("J"), RA_EXPECT_PARAMS, "Expectation Parameter Name", false),
          operator: oneOf(RA, `K${row}`, c("K"), RA_OPERATORS, "Expectation Operator"), value: c("L"), timeout_ms: timeout },
      });
    }

    project.cameraModels = [...cams.values()];
    project.schemaVersion = schemaVersion;
    const json = errors.length ? null : { project };
    return { json, errors, warnings, summary: { cameras: [...cams.keys()], rows: rowsByTab } };
  }
}

/** B6: text DD-MM-YYYY, or an Excel date serial (a date-formatted cell) → DD-MM-YYYY. */
export function projectDate(v: string): string {
  if (/^\d{4,5}(\.\d+)?$/.test(v)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(v)) * 86_400_000);
    return `${String(d.getUTCDate()).padStart(2, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${d.getUTCFullYear()}`;
  }
  return v;
}

/** File name for the converted project: <project>_<version>.json (letters kept safe). */
export function projectFileName(json: Json | null): string {
  const p = (json?.project ?? {}) as Json;
  const clean = (s: unknown) => String(s ?? "").trim().replace(/[\\/:*?"<>|\s]+/g, "_");
  const name = clean(p.project) || "project";
  const ver = clean(String(p.version ?? "").replace(/^v\.?/i, ""));
  return `${name}${ver ? `_v${ver}` : ""}.json`;
}

/** The sheet id from a Google Sheets link (…/spreadsheets/d/<id>/…), or the id itself. */
export function sheetIdFromLink(link: string): string | null {
  const t = link.trim();
  const m = t.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/) ?? t.match(/^([a-zA-Z0-9_-]{25,})$/) ?? t.match(/[?&]id=([a-zA-Z0-9_-]{20,})/);
  return m ? m[1] : null;
}
