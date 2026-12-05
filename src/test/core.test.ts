import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  autoGpioRoutes, childOptions, documentFromJson, documentFromText, documentToJson, duplicateNode, findChild,
  DEFS, ERROR_COUNT_TABLE, insertChild, LoadError, mk, newDocument, REGISTER_MONITOR_TABLE, TEMPERATURE_MONITOR_TABLE, TreeIndex, validateTree,
  type CNode, type ConfigDocument,
} from "../core/model";
import { computeSteps } from "../core/guide";
import { coerceValue, parseIntList, parseIntStrict, RE_AUTHOR, RE_EMAIL } from "../core/schema";

const SAMPLE = JSON.parse(fs.readFileSync(path.join(__dirname, "../../samples/ADAS_Vision_Project_Sample.json"), "utf8"));
// canonical reference JSON = sample without the extras (header output + monitoring)
const CANONICAL = structuredClone(SAMPLE);
const cam0 = CANONICAL.project.cameraModels[0];
delete cam0.i2c_monitoring;
cam0.frameInformation[0].frameOutput = [cam0.frameInformation[0].frameOutput[0]];

const issues = (doc: ConfigDocument, sev?: string) => validateTree(doc.root).filter((i) => !sev || i.severity === sev);
const byType = (root: CNode, t: string) => { const out: CNode[] = []; const v = (n: CNode) => { if (n.type === t) out.push(n); n.children.forEach(v); }; v(root); return out; };

describe("serialisation", () => {
  it("round-trips the canonical JSON losslessly and in order", () => {
    const out = documentToJson(documentFromJson(CANONICAL));
    expect(out).toEqual(CANONICAL);
    expect(JSON.stringify(out)).toEqual(JSON.stringify(CANONICAL));
  });
  it("round-trips the sample", () => {
    expect(JSON.stringify(documentToJson(documentFromJson(SAMPLE)))).toEqual(JSON.stringify(SAMPLE));
  });
  it("preserves unknown keys", () => {
    const d = structuredClone(CANONICAL);
    d.project.custom = { a: 1 };
    d.project.cameraModels[0].vendorNotes = "keep";
    d.project.cameraModels[0].hw.push({ FutureMode: { x: 1 } });
    d.toolMeta = 5;
    expect(documentToJson(documentFromJson(d))).toEqual(d);
  });
  it.each([["{", "Invalid JSON"], ["[]", "must be an object"], ['{"a":1}', "Missing root key"], ['{"project":{"cameraModels":3}}', "must be a JSON array"]])(
    "rejects %s", (text, frag) => {
      expect(() => documentFromText(text)).toThrow(LoadError);
      expect(() => documentFromText(text)).toThrow(frag);
    });
});

describe("validation", () => {
  it("canonical and sample are clean", () => {
    expect(issues(documentFromJson(CANONICAL))).toEqual([]);
    expect(issues(documentFromJson(SAMPLE))).toEqual([]);
  });
  it.each([
    ["version", "1.0.0", "V.<major>"], ["project", "bad name!", "letters, digits"], ["date", "2026-01-01", "DD/MM/YYYY"],
    ["date", "31-02-2026", "not a valid calendar date"], ["emailAddress", "x", "name@domain.com"], ["author", "", "required"],
  ])("project %s=%s", (field, value, frag) => {
    const doc = documentFromJson(CANONICAL);
    doc.root.params[field] = value;
    const e = issues(doc, "error").filter((i) => i.field === field);
    expect(e.length).toBeGreaterThan(0);
    expect(e[0].message).toContain(frag);
  });
  it("email: any domain in the form name@domain.com", () => {
    for (const ok of ["abc.yu@xyz.com", "a@gmail.com", "first.last-2@sub.example.co.in", "x_y+tag@a-b.org"]) expect(RE_EMAIL.test(ok), ok).toBe(true);
    for (const bad of ["abc", "abc@", "@xyz.com", "abc.yu@xyz", "abc..yu@xyz.com", ".abc@xyz.com", "abc.@xyz.com", "abc yu@xyz.com", "abc@xyz..com", "abc@-xyz.com", "abc@xyz.c"])
      expect(RE_EMAIL.test(bad), bad).toBe(false);
    const doc = documentFromJson(CANONICAL);
    doc.root.params.emailAddress = "abc.yu@xyz.com";
    expect(issues(doc).filter((i) => i.field === "emailAddress")).toEqual([]);
  });
  it("author: short name or full name with spaces", () => {
    for (const ok of ["smuthusa", "engineer_user", "Muthu Samy", "Muthu K. Samy", "José Müller", "O'Neil", "a.b-c"]) expect(RE_AUTHOR.test(ok), ok).toBe(true);
    for (const bad of [" Muthu", "Muthu ", "Muthu  Samy", "a@b", "x".repeat(65), "name!"]) expect(RE_AUTHOR.test(bad), bad).toBe(false);
  });
  it("camera ranges and enums", () => {
    const doc = documentFromJson(CANONICAL);
    const cam = byType(doc.root, "camera")[0];
    byType(doc.root, "mode")[0].params.features.push("EMCfeature");   // imagerAddress is an EMC parameter
    Object.assign(cam.params, { operatingVoltage: 60, imagerAddress: 300, packetFormat: "raw9" });
    const f = new Set(issues(doc, "error").map((i) => i.field));
    ["operatingVoltage", "imagerAddress", "packetFormat"].forEach((k) => expect(f.has(k)).toBe(true));
  });
  it("vc rules, cell-level issues and duplicates", () => {
    const doc = documentFromJson(CANONICAL);
    const frames = byType(doc.root, "frames")[0];
    const vc = frames.children[0];
    vc.params.fps.min = 31;
    frames.children.push(mk("vc", vc.params));
    vc.params.frameOutput[0].dataIdentifier = "0x99";
    vc.params.frameOutput[0].xSize = 0;
    const e = issues(doc, "error");
    expect(e.some((i) => i.message.includes("greater than FPS Max"))).toBe(true);
    expect(e.some((i) => i.message.includes("used more than once"))).toBe(true);
    expect(e.some((i) => i.table === "frameOutput" && i.row === 0 && i.column === "dataIdentifier")).toBe(true);
    expect(e.some((i) => i.table === "frameOutput" && i.column === "xSize")).toBe(true);
  });
  it("gpio auto routes + duplicate detection", () => {
    const doc = documentFromJson(CANONICAL);
    const pt = byType(doc.root, "hwPassthrough")[0];
    expect(autoGpioRoutes(pt.params)).toBe(10);
    expect(issues(doc, "error")).toEqual([]);
    pt.params.gpioRouting.push({ ...pt.params.gpioRouting[0] });
    expect(issues(doc, "error").find((i) => i.table === "gpioRouting")?.row).toBe(12);
  });
  it("fault + cross-node checks", () => {
    const doc = documentFromJson(CANONICAL);
    const fi = byType(doc.root, "passthroughFaults")[0];
    fi.params.embeddedLine[0].virtualChannel = 5;
    fi.params.embeddedLine[0].crcAlgorithm = 7;
    fi.params.i2c[0].registerAdress = "XYZ";
    const s = validateTree(doc.root).filter((i) => i.nodeId === fi.id).map((i) => `${i.severity}:${i.column}`);
    expect(s).toEqual(expect.arrayContaining(["warning:virtualChannel", "error:crcAlgorithm", "error:registerAdress"]));
    const hw = byType(doc.root, "hardware")[0];
    hw.children.pop();
    expect(issues(doc, "warning").some((i) => i.message.includes("no Passthrough Hardware"))).toBe(true);
    byType(doc.root, "mode")[1].params.features = ["DataLogger"];
    expect(issues(doc, "warning").some((i) => i.message.includes("FaultInjection feature"))).toBe(true);
  });
  it("nested embedded-line issues carry a nested table id", () => {
    const doc = documentFromJson(SAMPLE);
    const vc = byType(doc.root, "vc")[0];
    vc.params.frameOutput[1].embeddedLine[0].info[0].length = 0;
    expect(issues(doc, "error")[0].table).toBe("frameOutput[1].embeddedLine[0].info");
  });
});

describe("tree building", () => {
  it("a new document holds only the project", () => {
    const doc = newDocument();
    expect(doc.root.children).toEqual([]);
    const idx = new TreeIndex(doc.root);
    expect(childOptions(doc.root, idx).map((o) => [o.label, o.enabled])).toEqual([["Add Project Modes", true], ["Add Camera Models", true]]);
  });
  it("builds step by step with singletons and canonical order", () => {
    const doc = newDocument();
    const root = doc.root;
    const add = (parent: CNode, label: string) => {
      const opt = childOptions(parent, new TreeIndex(root)).find((o) => o.label === label)!;
      expect(opt.enabled).toBe(true);
      const n = opt.create();
      insertChild(parent, n);
      return n;
    };
    const cams = add(root, "Add Camera Models");
    const modes = add(root, "Add Project Modes");
    expect(root.children.map((c) => c.type)).toEqual(["modes", "cameras"]);
    add(modes, "Add PassthroughMode");
    add(modes, "Add CaptureMode");
    expect(modes.children.map((c) => c.params.mode)).toEqual(["CaptureMode", "PassthroughMode"]);
    expect(childOptions(modes, new TreeIndex(root)).every((o) => !o.enabled)).toBe(true);
    const cam = add(cams, "Add Camera Model");
    const cam2 = add(cams, "Add Camera Model");
    expect([cam.params.model, cam2.params.model]).toEqual(["Camera_Model", "Camera_Model_2"]);
    // a new camera model comes with Hardware and Frame Information
    expect(cam.children.map((c) => c.type)).toEqual(["hardware", "frames"]);
    const [hw, frames] = cam.children;
    add(cam, "Add I2C Monitoring");
    expect(cam.children.map((c) => c.type)).toEqual(["hardware", "frames", "monitoring"]);
    cam.params.serializer = "SER_X";                 // not supported by the default board model
    const pt = add(hw, "Add Passthrough Hardware");
    expect(pt.params.serializer).toBe("SER_IC_PART_A"); // → the model's first serializer
    expect(pt.params.deserializer).toBe("DES_IC_PART_B");
    expect(pt.jsonKey).toBe("passthroughMode");
    const vc0 = add(frames, "Add Virtual Channel");
    const vc1 = add(frames, "Add Virtual Channel");
    expect([vc0.params.virtualChannelName, vc1.params.virtualChannelNumber]).toEqual(["Front", 1]);
    const json = documentToJson(doc);
    expect(Object.keys(json.project.cameraModels[0])).toContain("hw");
    expect(json.project.cameraModels[0].hw[0]).toHaveProperty("passthroughMode");
    expect(json.project.cameraModels[0].faultInjection).toEqual({}); // no faults: empty object
  });

  it("capture hardware has no serializer; passthrough needs deserializer and serializer", () => {
    const doc = newDocument();
    const root = doc.root;
    const opt = (p: CNode, label: string) => { const o = childOptions(p, new TreeIndex(root)).find((x) => x.label === label)!; const n = o.create(); insertChild(p, n); return n; };
    opt(root, "Add Project Modes");
    const cam = opt(opt(root, "Add Camera Models"), "Add Camera Model");
    const hw = cam.children[0];
    const cap = opt(hw, "Add Capture Hardware"), pt = opt(hw, "Add Passthrough Hardware");
    expect(DEFS.hwCapture.fields!.map((f) => f.key)).not.toContain("serializer");
    expect(cap.params).not.toHaveProperty("serializer");
    expect(Object.keys(documentToJson(doc).project.cameraModels[0].hw[0].CaptureMode)).toEqual(["manufacture", "model", "deserializer"]);
    pt.params.serializer = ""; pt.params.deserializer = "";
    const errs = validateTree(root).filter((i) => i.nodeId === pt.id && i.severity === "error").map((i) => i.field);
    expect(errs).toEqual(expect.arrayContaining(["serializer", "deserializer"]));
    cap.params.deserializer = "";
    expect(validateTree(root).some((i) => i.nodeId === cap.id && i.field === "deserializer" && i.severity === "error")).toBe(true);
    // an older file with a serializer in CaptureMode: dropped
    const old = documentToJson(doc);
    old.project.cameraModels[0].hw[0].CaptureMode.serializer = "SER_IC_PART_A";
    expect(documentToJson(documentFromJson(old)).project.cameraModels[0].hw[0].CaptureMode).not.toHaveProperty("serializer");
  });

  it("I2C monitoring links: Link A, Link B, None", () => {
    for (const t of [REGISTER_MONITOR_TABLE, ERROR_COUNT_TABLE, TEMPERATURE_MONITOR_TABLE])
      expect(t.columns.find((c) => c.key === "Link Options")!.options).toEqual(["Link A", "Link B", "None"]);
  });

  it("fault injection: one sub-node per mode, empty {} without faults", () => {
    const doc = documentFromJson(CANONICAL);
    const cam = byType(doc.root, "camera")[0];
    const fi = byType(doc.root, "fault")[0];
    expect(fi.children.map((c) => c.type)).toEqual(["reactionAnalysis", "passthroughFaults"]);
    // the file layout: reaction_analysis, embeddedLine, i2c directly inside faultInjection
    expect(Object.keys(documentToJson(doc).project.cameraModels[0].faultInjection)).toEqual(["reaction_analysis", "embeddedLine", "i2c"]);
    // no Fault Injection → {}
    cam.children = cam.children.filter((c) => c.type !== "fault");
    expect(documentToJson(doc).project.cameraModels[0].faultInjection).toEqual({});
    // a new Fault Injection gets Reaction Analysis (CaptureMode) and Passthrough Faults (PassthroughMode)
    const idx = new TreeIndex(doc.root);
    const nf = childOptions(cam, idx).find((o) => o.type === "fault")!.create();
    expect(nf.children.map((c) => c.type)).toEqual(["reactionAnalysis", "passthroughFaults"]);
    insertChild(cam, nf);
    expect(documentToJson(doc).project.cameraModels[0].faultInjection).toEqual({ reaction_analysis: [], embeddedLine: [], i2c: [] });
    // only the modes the project has
    const modes = byType(doc.root, "modes")[0];
    modes.children = modes.children.filter((m) => m.params.mode !== "CaptureMode");
    const idx2 = new TreeIndex(doc.root);
    expect(childOptions(nf, idx2).find((o) => o.type === "reactionAnalysis")!.reason).toBe("already added");
    expect(validateTree(doc.root).some((i) => i.nodeId === nf.id && /Reaction Analysis is for CaptureMode/.test(i.message))).toBe(true);
    nf.children = [];
    expect(childOptions(nf, idx2).find((o) => o.type === "reactionAnalysis")!.enabled).toBe(false);
    expect(childOptions(nf, idx2).find((o) => o.type === "passthroughFaults")!.enabled).toBe(true);
    expect(documentToJson(doc).project.cameraModels[0].faultInjection).toEqual({});
  });

  it("reaction analysis rules: the saved format, new rules, checks", () => {
    // as saved by the bench UI (MSIL_V.1.0.0.json)
    const saved = {
      faultName: "hu", description: "oijop",
      trigger: { source_worker: "FM Worker", parameter_name: "FPS", operator: "Less than", value: "30.1", trigger_data: "tyyug" },
      expectation: { source_worker: "I2C Worker", parameter_name: "Read_Payload", operator: "Equal to", value: "m;k", timeout_ms: 0 },
    };
    const d = structuredClone(CANONICAL);
    d.project.cameraModels[0].faultInjection = { reaction_analysis: [saved] };
    const doc = documentFromJson(d);
    expect(documentToJson(doc)).toEqual(d);                                   // lossless, same key order
    expect(JSON.stringify(documentToJson(doc))).toEqual(JSON.stringify(d));
    const rule = byType(doc.root, "reactionRule")[0];
    expect(DEFS.reactionRule.label!(rule)).toBe("hu");
    const msgs = validateTree(doc.root).filter((i) => i.nodeId === rule.id);
    expect(msgs.every((i) => i.severity === "warning")).toBe(true);
    expect(msgs.map((i) => i.field).sort()).toEqual(["expectation.value", "trigger.trigger_data"]);
    // a new rule
    const ra = byType(doc.root, "reactionAnalysis")[0];
    const r2 = childOptions(ra, new TreeIndex(doc.root))[0].create();
    insertChild(ra, r2);
    expect(r2.params.faultName).toBe("Rule");
    expect(Object.keys(r2.params.trigger)).toEqual(["source_worker", "parameter_name", "operator", "value", "trigger_data"]);
    expect(Object.keys(r2.params.expectation)).toEqual(["source_worker", "parameter_name", "operator", "value", "timeout_ms"]);
    // required: comparison values; enums: workers and operators
    const errs = () => validateTree(doc.root).filter((i) => i.nodeId === r2.id && i.severity === "error").map((i) => i.field).sort();
    expect(errs()).toEqual(["expectation.value", "trigger.value"]);
    r2.params.trigger.value = "0x6C,0x4D,0x25,0x0A"; r2.params.expectation.value = "0x90,0x2E,0x0E";
    r2.params.trigger.source_worker = "Frame Analysis Worker"; r2.params.expectation.operator = "About";
    expect(errs()).toEqual(["expectation.operator", "trigger.source_worker"]);
    r2.params.trigger.source_worker = "GPIO Worker"; r2.params.expectation.operator = "Greater than";
    r2.params.trigger.trigger_data = "0x90,0x2E,0x0E\n0x6C,0x4D,0x25,0x0A";
    expect(validateTree(doc.root).filter((i) => i.nodeId === r2.id)
      .map((i) => i.field)).toEqual(["expectation.operator"]);               // I2C payload with 'Greater than': warning only
    r2.params.faultName = "hu";
    expect(validateTree(doc.root).some((i) => i.nodeId === r2.id && i.field === "faultName")).toBe(true);
  });
  it("duplicates with fresh ids and unique names", () => {
    const doc = documentFromJson(CANONICAL);
    const cams = byType(doc.root, "cameras")[0];
    const c = duplicateNode(cams.children[0], cams);
    expect(c.params.model).toBe("ADAS_Camera_Model_A_copy");
    expect(c.id).not.toBe(cams.children[0].id);
    expect(c.children[0].id).not.toBe(cams.children[0].children[0].id);
    const frames = findChild(cams.children[0], "frames")!;
    expect(duplicateNode(frames.children[0], frames).params.virtualChannelNumber).toBe(1);
  });
});

describe("build guide", () => {
  it("guides a new project step by step", () => {
    const doc = newDocument();
    doc.root.params.author = "me"; doc.root.params.emailAddress = "me@company.com";
    let steps = computeSteps(doc.root, validateTree(doc.root));
    expect(steps.map((s) => s.status).slice(0, 3)).toEqual(["done", "todo", "todo"]);
    expect(steps[1].action).toEqual({ kind: "add", parentId: doc.root.id, type: "modes" });
    const full = documentFromJson(SAMPLE);
    steps = computeSteps(full.root, validateTree(full.root));
    expect(steps.every((s) => s.status === "done")).toBe(true);
  });
});

describe("parsers", () => {
  it("parses ints, hex and lists", () => {
    expect(parseIntStrict("0x2A")).toBe(42);
    expect(() => parseIntStrict("1.5")).toThrow();
    expect(parseIntList("[0, 19]")).toEqual([0, 19]);
    expect(coerceValue({ key: "x", label: "X", kind: "int" }, "abc")).toBe("abc");
    expect(coerceValue({ key: "x", label: "X", kind: "intlist" }, "0x00, 0x13")).toEqual([0, 19]);
  });
});

import { columnDoc, constraintRows, FIELD_DOCS, fieldDoc, jsonPathOf, NODE_DOCS, resolveTable, TABLE_DOCS } from "../core/docs";
import { EMBEDDED_INFO_TABLE, EMBEDDED_LINE_TABLE } from "../core/model";

describe("input documentation", () => {
  const allTables = () => {
    const t = new Set([EMBEDDED_LINE_TABLE, EMBEDDED_INFO_TABLE]);
    Object.values(DEFS).forEach((d) => d.tables?.forEach((x) => t.add(x)));
    return [...t];
  };
  it("documents every node, field and table column", () => {
    for (const [type, def] of Object.entries(DEFS)) {
      expect(NODE_DOCS[type as keyof typeof NODE_DOCS], type).toBeTruthy();
      for (const f of def.fields ?? []) expect(fieldDoc(def.type, f.key)?.doc, `${type}.${f.key}`).toBeTruthy();
    }
    for (const t of allTables()) {
      expect(t.docId && TABLE_DOCS[t.docId]?.doc, t.title).toBeTruthy();
      for (const c of t.columns) expect(columnDoc(t, c.key)?.doc, `${t.title}.${c.key}`).toBeTruthy();
      // no stale docs for columns that no longer exist
      expect(Object.keys(TABLE_DOCS[t.docId!].columns).sort()).toEqual(t.columns.map((c) => c.key).sort());
    }
    for (const [type, docs] of Object.entries(FIELD_DOCS)) {
      const keys = (DEFS[type as keyof typeof DEFS].fields ?? []).map((f) => f.key);
      for (const k of Object.keys(docs)) expect(keys, `${type}.${k}`).toContain(k);
    }
  });
  it("generates constraint summaries from the specs", () => {
    const cam = DEFS.camera.fields!.find((f) => f.key === "imagerAddress")!;
    expect(constraintRows(cam)).toEqual(expect.arrayContaining([["Range", "0 (0x0) – 255 (0xFF)"], ["Required", "Yes"]]));
    const crc = DEFS.passthroughFaults.tables![0].columns.find((c) => c.key === "crcAlgorithm")!;
    expect(constraintRows(crc).find(([k]) => k === "Allowed")?.[1]).toBe("0 = None, 1 = CRC-8, 2 = CRC-16, 3 = CRC32C_X3N");
  });
  it("computes JSON locations and resolves nested tables", () => {
    const doc = documentFromJson(SAMPLE);
    const idx = new TreeIndex(doc.root);
    const pt = byType(doc.root, "hwPassthrough")[0];
    expect(jsonPathOf(pt, idx)).toBe("project.cameraModels[0].hw[1].passthroughMode");
    expect(jsonPathOf(byType(doc.root, "vc")[0], idx)).toBe("project.cameraModels[0].frameInformation[0]");
    expect(jsonPathOf(byType(doc.root, "mode")[1], idx)).toBe("project.projectModes[1]");
    const vc = byType(doc.root, "vc")[0];
    expect(resolveTable(vc, "frameOutput[1].embeddedLine[0].info")).toBe(EMBEDDED_INFO_TABLE);
    expect(resolveTable(byType(doc.root, "passthroughFaults")[0], "embeddedLine")?.docId).toBe("elFault");
  });
});

describe("decluttered validation", () => {
  it("a new project only reports its empty required fields – no 'nothing added yet' warnings", () => {
    const doc = newDocument();
    const msgs = validateTree(doc.root).map((i) => i.message);
    expect(msgs.every((m) => / is required$/.test(m))).toBe(true);
  });
  it("wide tables list valid primary columns", () => {
    for (const def of Object.values(DEFS)) for (const t of def.tables ?? []) {
      if (!t.primary) continue;
      const keys = t.columns.map((c) => c.key);
      t.primary.forEach((k) => expect(keys, `${t.title}.${k}`).toContain(k));
      expect(t.primary.length).toBeLessThan(keys.length);
    }
  });
});
