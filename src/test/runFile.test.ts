import { addRunCamera, endRunCamera } from "../core/runFile";
import { backendVersionOf } from "../core/runFile";
import { describe, expect, it } from "vitest";
import { backendVersions, finishRunFile, localStamp, logFolderOf, sequenceResults, startRunFile } from "../core/runFile";
import { checkSequence, loggingProblems, type SeqStep } from "../core/sequence";
import { readCommandReply } from "../core/vision";
import type { RunResult } from "../core/sequenceEngine";

const step = (id: string, feature: string, params: Record<string, unknown> = {}, disabled = false): SeqStep =>
  ({ id, title: id, feature: feature as SeqStep["feature"], params, expected: {}, retries: 0, disabled });
const logStart = (id: string, cm = "Cam") => step(id, "Logging", { cameraModel: cm, action: "start" });

describe("run.json", () => {
  it("reads the run folder from the Start logging reply, also the spec's reply without its opening brace", () => {
    const text = '"status": 200,\n  "data": {\n    "cameraModel": "Cam",\n    "status": "Done",\n    "logFolder": "C:\\\\log\\\\test\\\\28_12_26_10_41_01"\n  }\n}';
    expect(logFolderOf(readCommandReply(text))).toBe("C:\\log\\test\\28_12_26_10_41_01");
    expect(logFolderOf(readCommandReply('{"status": 200, "data": {"path": "/log/a"}}'))).toBe("/log/a");
    expect(logFolderOf(readCommandReply('"status": 200, "data": {"status": "Done"}}'))).toBeNull();
    expect(logFolderOf(readCommandReply('"status": 500, "data": {"status": "Failed", "logFolder": "x"}}'))).toBeNull();
    expect(logFolderOf(null)).toBeNull();
  });
  it("is in progress at the start and finished at Stop, with the verdict of a sequence", () => {
    const at = new Date(2026, 11, 28, 10, 41, 1, 5).getTime();
    const f = startRunFile({ at, cameraModel: "Cam", channels: ["CH0", "CH1"], mode: "sequence", tester: { name: "Bench", snapshot: {} }, project: null,
      sequence: { sequenceId: "S", title: "Smoke", version: "1.0.0" }, backend: { backendVersion: "2.1" } });
    expect(f).toMatchObject({ status: "in_progress", startedAt: "2026-12-28 10:41:01.005", endedAt: null, verdict: null, mode: "sequence" });
    const done = finishRunFile(f, at + 61_000, { verdict: "failed", logFiles: ["a.duckdb"] });
    expect(done).toMatchObject({ status: "finished", endedAt: "2026-12-28 10:42:02.005", verdict: "failed", logFiles: ["a.duckdb"], sequence: { verdict: "failed" } });
    expect(localStamp(at)).toBe("2026-12-28 10:41:01.005");
  });
  it("collects the backend's versions from its replies", () => {
    expect(backendVersions({ status: "ok", version: "V.1.0.0", versions: { backend: "3.2" } }, { data: { firmwareVersion: "7", bitfile: "NI1487 v10" } }))
      .toEqual({ backend: "3.2", firmwareVersion: "7", bitfile: "NI1487 v10" });
    expect(backendVersions(null, undefined)).toEqual({});
  });
  it("turns a sequence result into rows for sequence_results.duckdb", () => {
    const res: RunResult = { sequenceId: "S", title: "Smoke", version: "1", tester: "Bench", startedAt: 0, endedAt: 1000, verdict: "passed",
      steps: [{ id: "a", title: "A", feature: "Wait", cleanup: false, status: "passed", message: "", measurements: [{ name: "x", value: 1, unit: "V", limit: "0 … 2 V", ok: true }],
        attempts: 1, startedAt: 0, endedAt: 500, files: [] }] };
    const r = sequenceResults(res, [{ stepId: "a", question: "OK?", answer: "pass", at: 200 }], { file: "s.sequence.json" });
    expect(r.run).toMatchObject({ sequenceId: "S", verdict: "passed", file: "s.sequence.json", startedAt: localStamp(0) });
    expect(r.steps[0].measurements[0]).toEqual({ name: "x", value: 1, unit: "V", limit: "0 … 2 V", ok: true });
    expect(r.decisions).toEqual([{ stepId: "a", question: "OK?", answer: "pass", at: localStamp(200) }]);
  });
});

describe("Start logging first", () => {
  it("is quiet when logging starts the sequence, also for several camera models", () => {
    expect(loggingProblems({ steps: [logStart("l"), step("w", "Wait", { ms: 1 })] })).toEqual([]);
    expect(loggingProblems({ steps: [logStart("a", "A"), logStart("b", "B"), step("w", "Wait")] })).toEqual([]);
    expect(loggingProblems({ steps: [step("off", "Wait", {}, true), logStart("l"), step("w", "Wait")] })).toEqual([]);
    expect(loggingProblems({ steps: [] })).toEqual([]);
  });
  it("warns when no step starts logging, when it starts later, and when it starts twice", () => {
    expect(loggingProblems({ steps: [step("w", "Wait")] })[0].message).toMatch(/No step starts logging/);
    const late = loggingProblems({ steps: [step("w", "Wait"), logStart("l")] });
    expect(late).toHaveLength(1);
    expect(late[0]).toMatchObject({ path: "steps[1] (l)", level: "warning" });
    expect(late[0].message).toMatch(/not the first step/);
    const twice = loggingProblems({ steps: [logStart("a"), step("w", "Wait"), step("s", "Logging", { cameraModel: "Cam", action: "stop" }), logStart("b")] });
    expect(twice.map((p) => p.path)).toEqual(["steps[3] (b)"]);
    expect(twice[0].message).toMatch(/more than once/);
    const other = loggingProblems({ steps: [logStart("a", "A"), step("w", "Wait"), logStart("b", "B")] });
    expect(other[0].message).toMatch(/comes after other steps/);
  });
  it("is part of the checks of a whole file, also one with errors", () => {
    const text = JSON.stringify({ sequenceId: "S", steps: [{ id: "w", feature: "Wait", params: { ms: 5 } }] });
    expect(checkSequence(text).problems.map((p) => p.message)).toEqual([expect.stringMatching(/No step starts logging/)]);
    const broken = JSON.stringify({ sequenceId: "S", steps: [{ id: "w", feature: "Wait", params: {} }] });
    const p = checkSequence(broken).problems;
    expect(p.some((x) => x.level === "error") && p.some((x) => /No step starts logging/.test(x.message))).toBe(true);
  });
});

describe("Help › Info: the backend's version in the health check", () => {
  it("reads the usual places, and says when there is none", () => {
    expect(backendVersionOf('{"healthy":true,"version":"2.4.0"}')).toBe("2.4.0");
    expect(backendVersionOf('{"version":"1","versions":{"backend":"2.5.1 (abc)"}}')).toBe("2.5.1 (abc)");
    expect(backendVersionOf('{"status":200,"data":{"backendVersion":3.1}}')).toBe("3.1");
    for (const none of ['{"application_active":true,"healthy":true}', '{"version":" "}', "ok", "null", "[]"]) expect(backendVersionOf(none)).toBeNull();
  });
});

describe("run.json: several camera models in one folder", () => {
  it("lists them all; the run ends with the last one", () => {
    const at = new Date(2026, 11, 29, 10, 0, 0).getTime();
    const a = startRunFile({ at, cameraModel: "SVC1", channels: ["Front"], mode: "manual", tester: { name: "B", snapshot: null }, project: null, sequence: null, backend: {} });
    const b = addRunCamera(a, "SVC2", ["Front", "Rear"], at + 1000);
    expect(b.cameras!.map((c) => [c.cameraModel, c.channels, c.endedAt])).toEqual([["SVC1", ["Front"], null], ["SVC2", ["Front", "Rear"], null]]);
    const one = endRunCamera(b, "SVC1", at + 2000);
    expect(one.last).toBe(false);
    expect(one.file.status).toBe("in_progress");
    const two = endRunCamera(one.file, "SVC2", at + 3000);
    expect(two.last).toBe(true);
    // the first one starts again into the same, already finished folder
    const again = addRunCamera(finishRunFile(two.file, at + 3000, { logFiles: ["x.duckdb"], endReason: "Stop" }), "SVC1", ["Front"], at + 4000);
    expect([again.status, again.endedAt, again.cameras!.length, again.logFiles]).toEqual(["in_progress", null, 2, undefined]);
  });
});
