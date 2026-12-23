import { describe, expect, it } from "vitest";
import { FEATURE_NAMES, parseSequence, type TesterShape } from "../core/sequence";
import {
  changeFeature, docFromText, docToText, duplicateStep, freshId, insertStep, isSequenceText, makeStep, moveStep, newSequence, problemRef, removeStep,
  renameVariable, sequenceFileName, updateStep, variableUses, type SeqDoc,
} from "../core/sequenceDoc";

const TESTER: TesterShape = { name: "bench", cameras: [{ name: "Cam", channels: [{ name: "CH0", vcs: ["Image"] }], elFaults: ["F"], i2cFaults: [], fusaRules: ["R"] }] };
const ids = (d: SeqDoc) => [d.steps.map((s) => s.id).join(""), d.cleanup.map((s) => s.id).join("")];
const abc = (): SeqDoc => ({ ...newSequence(TESTER, "empty"), steps: ["a", "b", "c"].map((id) => ({ id, feature: "Wait", params: { ms: 1 } })), cleanup: [{ id: "z", feature: "Wait", params: { ms: 1 } }] });

describe("sequence document", () => {
  it("writes what it read, keeps unknown keys and drops empty ones", () => {
    const smoke = newSequence(TESTER, "smoke");
    expect(parseSequence(docToText(smoke), TESTER).problems).toEqual([]);
    expect(docFromText(docToText(smoke))).toEqual(smoke);
    const j = JSON.parse(docToText({ ...abc(), owner: "me", steps: [{ feature: "Wait", id: "w", intent: "", expected: {}, params: { ms: 1 }, custom: 3 }] }));
    expect(j.owner).toBe("me");
    expect(j.steps[0]).toEqual({ id: "w", feature: "Wait", params: { ms: 1 }, custom: 3 });
  });
  it("tells a sequence from other files", () => {
    expect(isSequenceText(docToText(abc()))).toBe(true);
    for (const t of ["{", '{"project":{}}', '{"kind":"vision-studio.sequence-result","sequenceId":"A","steps":[]}']) expect(isSequenceText(t)).toBe(false);
    expect(() => docFromText('{"cameraTester":{}}')).toThrow(/not a test sequence/);
  });
  it("names the file", () => {
    expect(sequenceFileName({ sequenceId: "SVC/SMOKE", version: "V.1.2.0" })).toBe("SVC_SMOKE_v1.2.0.sequence.json");
    expect(sequenceFileName({ sequenceId: "", version: "" })).toBe("Untitled.sequence.json");
  });
  it("moves steps within and between the lists", () => {
    const d = abc();
    const go = (f: ["steps" | "cleanup", number], t: ["steps" | "cleanup", number]) => {
      const r = moveStep(d, { section: f[0], index: f[1] }, { section: t[0], index: t[1] });
      return [...ids(r.doc), r.doc[r.at.section][r.at.index].id];
    };
    expect(go(["steps", 0], ["steps", 3])).toEqual(["bca", "z", "a"]);
    expect(go(["steps", 0], ["steps", 2])).toEqual(["bac", "z", "a"]);
    expect(go(["steps", 2], ["steps", 0])).toEqual(["cab", "z", "c"]);
    expect(go(["steps", 1], ["cleanup", 1])).toEqual(["ac", "zb", "b"]);
    expect(moveStep(d, { section: "steps", index: 0 }, { section: "steps", index: 1 }).doc).toBe(d);   // nothing changed
  });
  it("adds, duplicates and removes with unique ids", () => {
    let d = abc();
    d = duplicateStep(d, { section: "steps", index: 0 });
    expect(ids(d)[0]).toBe("aa2bc");
    expect(freshId(d, "a2")).toBe("a3");
    expect(ids(removeStep(d, { section: "steps", index: 1 }))[0]).toBe("abc");
  });
  it("a new step of any feature only lacks what must be typed", () => {
    for (const f of FEATURE_NAMES) {
      const at = { section: "steps", index: 0 } as const;
      const d = insertStep(newSequence(TESTER, "empty"), at, makeStep(newSequence(TESTER, "empty"), f, TESTER, at));
      const left = parseSequence(docToText(d), TESTER).problems.map((p) => p.message);
      for (const m of left) expect(m).toMatch(/parameter (slave|data|message|fault|rule|bootLoader|erase|firmware) is missing/);
    }
  });
  it("changes the feature and keeps the target", () => {
    let d = newSequence(TESTER, "smoke");
    const at = { section: "steps", index: 4 } as const;
    d = changeFeature(d, at, "SnapImage", TESTER);
    expect(d.steps[4]).toMatchObject({ id: "stream", title: "Stream 5 s", feature: "SnapImage", params: { cameraModel: "${cam}", channel: "${ch}" } });
    expect(d.steps[4].expected).toBeUndefined();
    expect("durationMs" in d.steps[4].params!).toBe(false);
  });
  it("renames a variable where it is used", () => {
    let d = newSequence(TESTER, "smoke");
    expect(variableUses(d, "cam")).toBeGreaterThan(5);
    d = renameVariable(d, "cam", "model");
    expect(variableUses(d, "cam")).toBe(0);
    expect(parseSequence(docToText(d), TESTER).problems).toEqual([]);
  });
  it("points a problem at its step", () => {
    const d = updateStep(abc(), { section: "cleanup", index: 0 }, (s) => ({ ...s, params: {} }));
    expect(parseSequence(docToText(d), TESTER).problems.map(problemRef)).toEqual([{ section: "cleanup", index: 0 }]);
    expect(problemRef({ path: "sequenceId", message: "", level: "error" })).toBeNull();
  });
});
