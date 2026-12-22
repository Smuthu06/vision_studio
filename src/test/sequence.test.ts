import { describe, expect, it } from "vitest";
import { exampleSequence, meets, normHex, parseSequence, substitute, type TesterShape } from "../core/sequence";
import { SequenceRunner, abortableSleep, counts, type PromptAnswer, type RunResult, type SeqExec } from "../core/sequenceEngine";
import { readCommandReply, type FrameRow } from "../core/vision";

const TESTER: TesterShape = {
  name: "sample",
  cameras: [{ name: "Capture_Camera", channels: [{ name: "Front", vcs: ["Image", "EL"] }] }],
};

const seqText = (steps: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ schemaVersion: 1, sequenceId: "T1", variables: { cam: "Capture_Camera", ch: "Front" }, steps, ...extra });

describe("parseSequence", () => {
  it("reads the example written for the running tester without problems", () => {
    const { seq, problems } = parseSequence(exampleSequence(TESTER), TESTER);
    expect(problems).toEqual([]);
    expect(seq?.steps.map((s) => s.feature)).toContain("FrameAnalysis");
    expect(seq?.steps[0].params.cameraModel).toBe("Capture_Camera"); // ${cam} substituted
    expect(seq?.cleanup).toHaveLength(1);
  });

  it("reports bad JSON, unknown features, later features, missing params and unknown variables", () => {
    expect(parseSequence("{").problems[0].message).toMatch(/Not valid JSON/);
    const { seq, problems } = parseSequence(seqText([
      { id: "a", feature: "Teleport", params: {} },
      { id: "b", feature: "FaultInjection", params: {} },
      { id: "c", feature: "HardwareControl", params: { cameraModel: "${cam}", channel: "${nope}" } },
      { id: "c", feature: "Wait", params: { ms: "soon" } },
    ]), TESTER);
    expect(seq).toBeNull();
    const text = problems.map((p) => p.message).join("\n");
    expect(text).toMatch(/Unknown feature “Teleport”/);
    expect(text).toMatch(/FaultInjection comes with the sequence editor/);
    expect(text).toMatch(/parameter action is missing/);
    expect(text).toMatch(/Variable \$\{nope\} is not defined/);
    expect(text).toMatch(/Step id “c” is used twice/);
    expect(text).toMatch(/ms must be a number/);
  });

  it("checks targets against the tester and the expected keys against the feature", () => {
    const { problems } = parseSequence(seqText([
      { id: "a", feature: "FrameAnalysis", params: { cameraModel: "Other", channel: "Front" } },
      { id: "b", feature: "FrameAnalysis", params: { cameraModel: "${cam}", channel: "Rear" } },
      { id: "c", feature: "FrameAnalysis", params: { cameraModel: "${cam}", channel: "${ch}" }, expected: { voltage: { max: 1 } } },
      { id: "d", feature: "HardwareControl", params: { cameraModel: "${cam}", channel: "${ch}", action: "powerOn" }, expected: { voltage: { max: 1 } } },
      { id: "e", feature: "ImageVisualization", params: { cameraModel: "${cam}", channel: "${ch}", vc: "Raw" } },
      { id: "f", feature: "FrameAnalysis", params: { cameraModel: "${cam}", channel: "${ch}" }, expected: { fps: { min: 31, max: 29 } } },
    ], { tester: "other" }), TESTER);
    const text = problems.map((p) => `${p.level}: ${p.message}`).join("\n");
    expect(text).toMatch(/error: Camera model “Other” is not in tester “sample”/);
    expect(text).toMatch(/error: Channel “Rear” is not in camera model Capture_Camera/);
    expect(text).toMatch(/Frame analysis cannot check “voltage”/);
    expect(text).toMatch(/Action powerOn does not measure voltage/);
    expect(text).toMatch(/Virtual channel “Raw” is not in/);
    expect(text).toMatch(/fps: min is larger than max/);
    expect(text).toMatch(/warning: Written for tester “other”/);
  });

  it("accepts shorthand limits", () => {
    const { seq } = parseSequence(seqText([{ id: "a", feature: "FrameAnalysis", params: { cameraModel: "${cam}", channel: "${ch}" }, expected: { drops: 0 } }]), TESTER);
    expect(seq?.steps[0].expected.drops).toEqual({ equals: 0 });
  });
});

describe("limits and variables", () => {
  it("compares numbers and hex bytes", () => {
    expect(meets(12, { min: 11.5, max: 12.5 })).toBe(true);
    expect(meets(13, { max: 12.5 })).toBe(false);
    expect(meets(null, { max: 1 })).toBe(false);
    expect(meets("37 02", { equals: "0x37 0x02" })).toBe(true);
    expect(normHex("0x7,0x02")).toBe("0702");
    expect(substitute({ a: ["${x}-${y}"] }, { x: "1" }, new Set())).toEqual({ a: ["1-${y}"] });
  });
});

// ------------------------------------------------------------------------------ engine
function fakeExec(opts: { answers?: Record<string, unknown>; prompt?: PromptAnswer; frames?: () => FrameRow[] } = {}) {
  let t = 0;
  const sent: Array<{ subject: string; payload: unknown }> = [];
  const exec: SeqExec = {
    async request(_title, subject, payload) {
      sent.push({ subject, payload });
      const a = opts.answers?.[subject];
      if (a === null) return null;
      return readCommandReply(JSON.stringify(a ?? { status: 200, data: { status: "done" } }));
    },
    frameInfo: () => (opts.frames ? { at: t, frames: opts.frames() } : undefined),
    vcs: () => ["Image"],
    async prompt() { return opts.prompt ?? "pass"; },
    async sleep(ms, signal) { if (signal.aborted) throw new Error("Aborted"); t += ms; },
    now: () => t,
  };
  return { exec, sent };
}

const run = async (text: string, exec: SeqExec) => {
  const { seq, problems } = parseSequence(text, TESTER);
  expect(problems.filter((p) => p.level === "error")).toEqual([]);
  const changes: RunResult[] = [];
  const r = new SequenceRunner(seq!, exec, { onChange: (x) => changes.push(x) }, "sample");
  return { result: await r.start(), changes };
};

describe("SequenceRunner", () => {
  it("measures, checks limits, fails the run and still runs cleanup", async () => {
    const { exec, sent } = fakeExec({ answers: { "vision.channel.getVoltage": { code: 200, data: { voltage: 9.73 } }, "vision.channel.getCurrent": { code: 200, data: { current: 0.5 } } } });
    const { result } = await run(seqText([
      { id: "vi", feature: "HardwareControl", params: { cameraModel: "${cam}", channel: "${ch}", action: "measurePower" }, expected: { voltage: { min: 11.5, max: 12.5 } } },
      { id: "next", feature: "Wait", params: { ms: 10 } },
    ], { cleanup: [{ id: "off", feature: "HardwareControl", params: { cameraModel: "${cam}", channel: "${ch}", action: "powerOff" } }] }), exec);
    expect(result.verdict).toBe("failed");
    expect(result.steps[0].status).toBe("failed");
    expect(result.steps[0].message).toMatch(/voltage 9.73 V not 11.5 … 12.5 V/);
    expect(result.steps[0].measurements.find((m) => m.name === "current")?.ok).toBeNull(); // shown, not checked
    expect(result.steps[1].status).toBe("skipped");                                         // onStepFail defaults to stop
    expect(result.steps[2]).toMatchObject({ id: "off", cleanup: true, status: "passed" });
    expect(sent.map((s) => s.subject)).toEqual(["vision.channel.getVoltage", "vision.channel.getCurrent", "vision.channel.powerDisable"]);
  });

  it("retries a failing step and continues with onStepFail continue", async () => {
    const { exec, sent } = fakeExec({ answers: { "vision.channel.powerEnable": { code: 500, data: { status: "no power supply" } } } });
    const { result } = await run(seqText([
      { id: "p", feature: "HardwareControl", params: { cameraModel: "${cam}", channel: "${ch}", action: "powerOn" }, retries: 2 },
      { id: "w", feature: "Wait", params: { ms: 5 } },
    ], { onStepFail: "continue" }), exec);
    expect(result.steps[0]).toMatchObject({ status: "failed", attempts: 3 });
    expect(result.steps[0].message).toMatch(/Refused: no power supply/);
    expect(sent.filter((s) => s.subject === "vision.channel.powerEnable")).toHaveLength(3);
    expect(result.steps[1].status).toBe("passed");
    expect(counts(result.steps)).toMatchObject({ passed: 1, failed: 1 });
  });

  it("analyses frame information over the duration", async () => {
    let n = 0;
    const { exec } = fakeExec({ frames: () => [{ vc: 0, fps: 30, frameCounter: n, imageWidth: 1920, imageHeight: 1080, frameDrops: n++ < 3 ? 0 : 2, bitRate: 1.1 }] });
    const { result } = await run(seqText([
      { id: "f", feature: "FrameAnalysis", params: { cameraModel: "${cam}", channel: "${ch}", durationMs: 2000 },
        expected: { fps: { min: 29, max: 31 }, width: 1920, drops: { max: 0 } } },
    ]), exec);
    const m = Object.fromEntries(result.steps[0].measurements.map((x) => [x.name, x]));
    expect(m.fps).toMatchObject({ value: 30, ok: true });
    expect(m.width).toMatchObject({ value: 1920, ok: true });
    expect(m.height.ok).toBeNull();
    expect(m.drops).toMatchObject({ value: 2, ok: false });
    expect(result.steps[0].status).toBe("failed");
  });

  it("fails frame analysis without frame information", async () => {
    const { exec } = fakeExec();
    const { result } = await run(seqText([{ id: "f", feature: "FrameAnalysis", params: { cameraModel: "${cam}", channel: "${ch}", durationMs: 500 } }]), exec);
    expect(result.steps[0].status).toBe("failed");
    expect(result.steps[0].message).toMatch(/No frame information/);
  });

  it("reads I2C bytes and checks them; Write needs no data", async () => {
    const { exec, sent } = fakeExec({ answers: { "vision.channel.sendI2C": { response: [{ mode: "read", response: [55, 2] }] } } });
    const { result } = await run(seqText([
      { id: "r", feature: "I2CTransaction", params: { cameraModel: "${cam}", channel: "${ch}", operation: "Read", slave: "5e", data: "0xAC 0x03", count: 2 }, expected: { response: "0x37 0x02" } },
      { id: "w", feature: "I2CTransaction", params: { cameraModel: "${cam}", channel: "${ch}", operation: "Write", slave: "5E", data: "1001" } },
    ]), exec);
    expect(result.steps[0]).toMatchObject({ status: "passed", message: "Read 37 02" });
    expect(result.steps[1]).toMatchObject({ status: "passed", message: "Written" });
    const p = sent[0].payload as { i2c: Array<Record<string, unknown>> };
    expect(p.i2c[0]).toMatchObject({ operation: "Read", slave: "0x5E", data: "AC03", number_of_bits_to_read: 2 });
  });

  it("operator answers: pass, fail, timeout = skipped (run still passes)", async () => {
    for (const [answer, status] of [["pass", "passed"], ["fail", "failed"], ["timeout", "skipped"]] as const) {
      const { exec, sent } = fakeExec({ prompt: answer });
      const { result } = await run(seqText([
        { id: "v", feature: "ImageVisualization", params: { cameraModel: "${cam}", channel: "${ch}" }, uiView: { prompt: "Sharp?", timeoutMs: 1000 } },
      ]), exec);
      expect(result.steps[0].status).toBe(status);
      expect(result.verdict).toBe(answer === "fail" ? "failed" : "passed");
      expect(sent[0]).toEqual({ subject: "vision.show.imageDisplay", payload: { cameraModel: "Capture_Camera", channelName: "Front", virtualChannel: "Image" } });
    }
  });

  it("snaps BMP and RAW", async () => {
    const { exec, sent } = fakeExec();
    const { result } = await run(seqText([{ id: "s", feature: "SnapImage", params: { cameraModel: "${cam}", channel: "${ch}", path: "C:\\grabs" } }]), exec);
    expect(result.steps[0].status).toBe("passed");
    expect(sent.map((s) => (s.payload as { type: string }).type)).toEqual(["Image", "Raw_BigEndian"]);
  });

  it("aborts: the running step is aborted, the rest not run, cleanup runs", async () => {
    const sent: string[] = [];
    let runner: SequenceRunner | null = null;
    const exec: SeqExec = {
      async request(_t, subject) { sent.push(subject); return readCommandReply('{"status":200}'); },
      frameInfo: () => undefined, vcs: () => [],
      prompt: async () => "pass",
      sleep: (ms, signal) => { if (ms >= 1000) setTimeout(() => runner?.abort(), 5); return abortableSleep(Math.min(ms, 50), signal); },
      now: () => Date.now(),
    };
    const { seq } = parseSequence(seqText([
      { id: "w", feature: "Wait", params: { ms: 60000 } },
      { id: "x", feature: "Wait", params: { ms: 1 } },
    ], { cleanup: [{ id: "off", feature: "HardwareControl", params: { cameraModel: "${cam}", channel: "${ch}", action: "powerOff" } }] }), TESTER);
    runner = new SequenceRunner(seq!, exec, { onChange: () => undefined }, "sample");
    const result = await runner.start();
    expect(result.verdict).toBe("aborted");
    expect(result.steps.map((s) => s.status)).toEqual(["aborted", "aborted", "passed"]);
    expect(sent).toEqual(["vision.channel.powerDisable"]);
  });

  it("times a slow step out", async () => {
    const exec: SeqExec = {
      request: () => new Promise(() => undefined), frameInfo: () => undefined, vcs: () => [],
      prompt: async () => "pass", sleep: abortableSleep, now: () => Date.now(),
    };
    const { seq } = parseSequence(seqText([{ id: "p", feature: "HardwareControl", timeoutMs: 30, params: { cameraModel: "${cam}", channel: "${ch}", action: "powerOn" } }]), TESTER);
    const result = await new SequenceRunner(seq!, exec, { onChange: () => undefined }, "sample").start();
    expect(result.steps[0]).toMatchObject({ status: "error", message: "Timed out after 0.03 s" });
    expect(result.verdict).toBe("error");
  });
});
