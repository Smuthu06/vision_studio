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
      { id: "c", feature: "HardwareControl", params: { cameraModel: "${cam}", channel: "${nope}" } },
      { id: "c", feature: "Wait", params: { ms: "soon" } },
    ]), TESTER);
    expect(seq).toBeNull();
    const text = problems.map((p) => p.message).join("\n");
    expect(text).toMatch(/Unknown feature “Teleport”/);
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
    expect(text).toMatch(/Camera power on does not measure voltage/);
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
    channels: () => ["Front"],
    logModel: () => undefined,
    isRecording: () => false,
    fault: (_cm, _t, name) => ({ faultName: name }),
    fusaRule: (_cm, name) => ({ faultName: name }),
    flashEvents: async () => () => undefined,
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
      frameInfo: () => undefined, vcs: () => [], channels: () => [], logModel: () => undefined, isRecording: () => false, fault: () => undefined, fusaRule: () => undefined, flashEvents: async () => () => undefined,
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
      request: () => new Promise(() => undefined), frameInfo: () => undefined, vcs: () => [], channels: () => [], logModel: () => undefined, isRecording: () => false, fault: () => undefined, fusaRule: () => undefined, flashEvents: async () => () => undefined,
      prompt: async () => "pass", sleep: async () => undefined, now: () => Date.now(),
    };
    const { seq } = parseSequence(seqText([{ id: "p", feature: "HardwareControl", timeoutMs: 30, params: { cameraModel: "${cam}", channel: "${ch}", action: "powerOn" } }]), TESTER);
    const result = await new SequenceRunner(seq!, exec, { onChange: () => undefined }, "sample").start();
    expect(result.steps[0]).toMatchObject({ status: "error", message: "Timed out after 0.03 s: no answer from the backend" });
    expect(result.verdict).toBe("error");
  });
});

// ------------------------------------------------------------------------------ the later step types
const FAULTY: TesterShape = { name: "sample", cameras: [{ ...TESTER.cameras[0], elFaults: ["CRC"], i2cFaults: ["NACK"], fusaRules: ["Reaction_1"] }] };
const T = { cameraModel: "${cam}", channel: "${ch}" };
const runWith = async (steps: unknown[], exec: SeqExec, extra: Record<string, unknown> = {}) => {
  const { seq, problems } = parseSequence(seqText(steps, { onStepFail: "continue", ...extra }), FAULTY);
  expect(problems).toEqual([]);
  return new SequenceRunner(seq!, exec, { onChange: () => undefined }, "sample").start();
};

describe("monitoring, embedded line, faults and FuSa", () => {
  it("checks parameters, results and names", () => {
    const { problems } = parseSequence(seqText([
      { id: "a", feature: "FaultInjection", params: { cameraModel: "${cam}", type: "i2c", fault: "CRC", action: "enable" } },
      { id: "b", feature: "FusaCheck", params: { ...T, rule: "Nope" } },
      { id: "c", feature: "I2CMonitoring", params: { ...T, action: "start" }, expected: { failed: 0 } },
      { id: "d", feature: "EmbeddedLine", params: T, expected: { value: { max: 1 } } },
      { id: "e", feature: "OperatorPrompt", params: { message: "?", channel: "Front" } },
      { id: "f", feature: "Wait", params: { ms: "${t}" } },
      { id: "g", feature: "I2CTransaction", params: { ...T, operation: "Write", slave: "5E", data: "10" }, expected: { response: "1" } },
      { id: "h", feature: "Wait", params: { ms: -1 } },
      { id: "i", feature: "toString", params: {} },
    ], { variables: { cam: "Capture_Camera", ch: "Front", t: "50" } }), FAULTY);
    const at = (i: number) => problems.filter((p) => p.path.startsWith(`steps[${i}]`)).map((p) => p.message).join("\n");
    expect(at(0)).toMatch(/“CRC” is not among the I2C faults/);
    expect(at(1)).toMatch(/“Nope” is not among the reaction analysis rules/);
    expect(at(2)).toMatch(/Start continuous monitoring does not measure failed/);
    expect(at(3)).toMatch(/give the parameter item/);
    expect(at(4)).toMatch(/channel together with cameraModel/);
    expect(at(5)).toBe("");                                // a number from a variable
    expect(at(6)).toMatch(/A Write returns no data/);
    expect(at(7)).toMatch(/ms must be 0 or more/);
    expect(at(8)).toMatch(/Unknown feature “toString”/);
  });

  it("only warns about faults when the project file is missing, and refuses a result file", () => {
    const { seq, problems } = parseSequence(seqText([{ id: "a", feature: "FaultInjection", params: { cameraModel: "${cam}", type: "i2c", fault: "X", action: "enable" } }]), TESTER);
    expect(seq).not.toBeNull();
    expect(problems.map((p) => p.level)).toEqual(["warning"]);
    expect(parseSequence('{"kind":"vision-studio.sequence-result","sequenceId":"A","steps":[]}').problems[0].message).toMatch(/saved result of a run/);
  });

  it("switches faults off by itself after a failure, but not twice", async () => {
    const { exec, sent } = fakeExec({ answers: { "vision.channel.powerEnable": { code: 500 }, "vision.faultInjection.setEmbeddedLineFault": {}, "vision.faultInjection.setI2CFault": {} } });
    const res = await runWith([
      { id: "a", feature: "FaultInjection", params: { cameraModel: "${cam}", type: "embeddedLine", fault: "CRC", action: "enable" } },
      { id: "b", feature: "FaultInjection", params: { cameraModel: "${cam}", type: "i2c", fault: "NACK", action: "enable" } },
      { id: "c", feature: "FaultInjection", params: { cameraModel: "${cam}", type: "i2c", fault: "NACK", action: "disable" } },
      { id: "d", feature: "HardwareControl", params: { ...T, action: "powerOn" } },
    ], exec, { onStepFail: "stop" });
    expect(res.verdict).toBe("failed");
    expect(res.steps.map((s) => s.status)).toEqual(["passed", "passed", "passed", "failed", "passed"]);
    expect(res.steps[4]).toMatchObject({ cleanup: true, title: "Switch off fault “CRC”" });
    const el = sent.filter((s) => s.subject.endsWith("setEmbeddedLineFault")).map((s) => s.payload as { enableFault: boolean; fault: { faultName: string } });
    expect(el.map((p) => [p.fault.faultName, p.enableFault])).toEqual([["CRC", true], ["CRC", false]]);
    expect(sent.filter((s) => s.subject.endsWith("setI2CFault"))).toHaveLength(2);
  });

  it("still switches a fault off when the answer to switching it on got lost", async () => {
    let n = 0;
    const { exec } = fakeExec();
    const res = await runWith([{ id: "a", feature: "FaultInjection", params: { cameraModel: "${cam}", type: "i2c", fault: "NACK", action: "enable" } }],
      { ...exec, request: async () => (n++ ? readCommandReply("{}") : null) });
    expect(res.steps.map((s) => s.status)).toEqual(["error", "passed"]);
  });

  it("FuSa: verdict, reaction time and data; no verdict is an error", async () => {
    const go = (answer: unknown) => runWith([{ id: "f", feature: "FusaCheck", params: { ...T, rule: "Reaction_1" }, expected: { timeMs: { max: 30 }, data: "DEBA" } }],
      fakeExec({ answers: { "vision.channel.fusaCheck": answer } }).exec);
    expect((await go({ fusa_time: 22, status: "passed", data: "DEBA", code: 200 })).steps[0]).toMatchObject({ status: "passed", message: "Reaction_1: passed in 22 ms" });
    expect((await go({ fusa_time: 37, status: "passed", data: "DEBA", code: 200 })).steps[0].message).toMatch(/timeMs 37 ms not ≤ 30 ms/);
    expect((await go({ fusa_time: 22, status: "failed", data: "DEBA", code: 200 })).steps[0].status).toBe("failed");
    expect((await go({ code: 500, message: "worker not running" })).steps[0]).toMatchObject({ status: "error", message: "worker not running" });
  });

  it("embedded line: an item, its number and the bitwise errors", async () => {
    const answer = { code: 200, response: { EL_Response: [{ Name: "Exposure", "EL Data": "0x01F4", "Calculated Value": "500 us" }],
      "Bitwise Monitoring": [{ Name: "Ci", "Hex Value": "AD", "Binary Value": "1", Errors: ["fr"] }, { Name: "S", "Hex Value": "00", "Binary Value": "0", Errors: [] }] } };
    const go = (params: object, expected: object) => runWith([{ id: "e", feature: "EmbeddedLine", params: { ...T, ...params }, expected }], fakeExec({ answers: { "vision.image.getELInfo": answer } }).exec);
    expect((await go({ item: "exposure" }, { value: { min: 400, max: 600 }, data: "01F4", bitErrors: 1 })).steps[0].status).toBe("passed");
    expect((await go({}, { bitErrors: 0 })).steps[0].status).toBe("failed");
    expect((await go({ item: "Gain" }, {})).steps[0].message).toMatch(/“Gain” is not in the embedded line \(Exposure\)/);
  });

  it("monitoring: only rows logged during the step count", async () => {
    const row = (t: number, v: number, status = "Passed", name = "CRC errors") => ({ timestamp: `2026-12-22 10:00:0${t}.000000`, measurement_type: `Front_${name}`, measurement_value: v,
      status, device: "Front", metadata: { config: { "Error Description": name } } });
    const old = [row(1, 3, "Failed"), row(0, 1)];
    const now = [row(4, 9), row(3, 7, "Failed"), row(3, 5, "Passed", "Lock"), row(2, 4), ...old];
    const mk = () => { let q = 0; const { exec } = fakeExec(); return { ...exec, request: async () => readCommandReply(JSON.stringify(q++ ? now : old.slice(0, 1))) }; };
    const res = await runWith([{ id: "m", feature: "I2CMonitoring", params: { ...T, action: "check", log: "errorCount", signal: "crc errors", durationMs: 3000 }, expected: { failed: 1, rows: 3, increase: 5, max: 9 } }], mk());
    expect(res.steps[0].message).toBe("3 rows in 3 s · failed: CRC errors");
    expect(res.steps[0].status).toBe("passed");
    const none = await runWith([{ id: "m", feature: "I2CMonitoring", params: { ...T, action: "check", log: "errorCount", signal: "Nope" } }], mk());
    expect(none.steps[0].message).toMatch(/“Nope” was not logged; the log has CRC errors, Lock/);
  });

  it("an operator check with a channel shows that channel first; a step timeout closes the question", async () => {
    const { exec, sent } = fakeExec();
    let closed = false;
    const res = await runWith([{ id: "q", feature: "OperatorPrompt", timeoutMs: 20, params: { message: "?", ...T } }], { ...exec,
      prompt: (_r, signal) => new Promise((resolve) => signal.addEventListener("abort", () => { closed = true; resolve("aborted"); })) });
    expect(sent[0].subject).toBe("vision.show.imageDisplay");
    expect(res.steps[0]).toMatchObject({ status: "error", message: "Timed out after 0.02 s" });
    expect(closed).toBe(true);
  });
});

describe("a step's timeout and a slow backend", () => {
  const snap = { id: "s", feature: "SnapImage", timeoutMs: 20, params: { ...T, format: "BMP" } };
  it("waits for the late answer, says that it was only slow and keeps the file", async () => {
    const order: string[] = [];
    const { exec } = fakeExec();
    const slow: SeqExec = { ...exec, now: () => Date.now(), sleep: abortableSleep, request: async (_t, subject) => {
      order.push(`> ${subject}`);
      if (subject.endsWith("frameGrab")) await new Promise((r) => setTimeout(r, 60));
      order.push(`< ${subject}`);
      return readCommandReply(JSON.stringify({ status: 200, data: { data: [{ channel: "Front", path: "c:\\log\\a.bmp" }] } }));
    } };
    const { seq, problems } = parseSequence(seqText([snap, { id: "p", feature: "HardwareControl", params: { ...T, action: "powerOff" } }], { onStepFail: "continue" }), FAULTY);
    expect(problems).toMatchObject([{ level: "warning", message: expect.stringMatching(/probably too short/) }]);
    const res = await new SequenceRunner(seq!, slow, { onChange: () => undefined }, "sample").start();
    expect(res.steps[0].status).toBe("error");
    expect(res.steps[0].message).toMatch(/^Too slow: the backend did it .*Timeout is 0.02 s/);
    expect(res.steps[0].files).toEqual(["c:\\log\\a.bmp"]);
    expect(res.steps[1].status).toBe("passed");
    // the next request only after the slow one has ended
    expect(order).toEqual(["> vision.channel.frameGrab", "< vision.channel.frameGrab", "> vision.channel.powerDisable", "< vision.channel.powerDisable"]);
  });
  it("refuses a timeout shorter than the step itself", () => {
    const { problems } = parseSequence(seqText([{ id: "f", feature: "FrameAnalysis", timeoutMs: 1000, params: T }, { id: "w", feature: "Wait", timeoutMs: 500, params: { ms: 100 } }]), FAULTY);
    expect(problems.map((p) => [p.path, p.level])).toEqual([["steps[0] (f)", "error"]]);
  });
});

describe("camera flashing", () => {
  const files = { bootLoader: "c:\\f\\boot.txt", erase: "c:\\f\\erase.txt", firmware: "c:\\f\\fw.bin" };
  const step = { id: "fl", feature: "CameraFlashing", params: { ...T, ...files } };
  const off = { cleanup: [{ id: "off", feature: "HardwareControl", params: { ...T, action: "powerOff" } }] };
  /** progress messages at these times (ms after flashFW); onTime: runs as the clock moves */
  const bench = (msgs: Array<[number, string, object]>, answers: Record<string, unknown> = {}, onTime?: (sinceFlash: number) => void) => {
    let t = 0, t0 = -1, on: ((m: { subject: string; payload: string }) => void) | null = null;
    const log: string[] = [];
    const queue = [...msgs];
    const exec: SeqExec = { ...fakeExec().exec, now: () => t,
      flashEvents: async (f) => { on = f; log.push("listen"); return () => { on = null; log.push("unlisten"); }; },
      request: async (_t, subject, payload) => {
        log.push(subject.replace("vision.channel.", "") + ((payload as { filepath?: string }).filepath ? ` ${(payload as { filepath: string }).filepath.split("\\").pop()}` : ""));
        if (subject.endsWith("flashFW")) t0 = t;
        const a = subject in answers ? answers[subject] : { status: "ok" };
        return a === null ? null : readCommandReply(JSON.stringify(a));
      },
      sleep: async (ms) => { t += ms; await Promise.resolve(); if (t0 < 0) return; onTime?.(t - t0);
        while (queue.length && queue[0][0] <= t - t0) { const [, k, p] = queue.shift()!; on?.({ subject: `vision.cameraflash.${k}`, payload: JSON.stringify(p) }); } } };
    return { exec, log };
  };
  const prog = (written: number, bad = false) => ({ "number_of_bytes _written": written, error_status: { status: bad, code: bad ? 7 : 0, source: bad ? "verify" : "" }, total_byte: 200, read_response: [] });
  const done = { "completed?": true, bytes_written: 200 };
  const seqOf = (s: object = step, extra: object = off) => parseSequence(seqText([s], extra as Record<string, unknown>), FAULTY);

  it("needs only the files of its action, with the right extension", () => {
    const msgs = (params: object) => seqOf({ id: "a", feature: "CameraFlashing", params: { ...T, ...params } }).problems.map((p) => p.message).join();
    expect(msgs({})).toMatch(/bootLoader is missing.*erase is missing.*firmware is missing/);
    expect(msgs({ action: "serdes" })).toBe("");
    expect(msgs({ action: "firmware", firmware: "c:\\fw.txt" })).toMatch(/firmware must be a .bin file/);
  });
  it("runs everything in order, listens before it flashes and cleans up after the end", async () => {
    const { exec, log } = bench([[400, "progress", prog(100)], [3000, "complete", done]]);
    const seen: Array<number | null | undefined> = [];
    const { seq } = seqOf({ ...step, expected: { bytes: 200 } });
    const res = await new SequenceRunner(seq!, exec, { onChange: (x) => seen.push(x.steps[0].progress) }, "s").start();
    expect(log).toEqual(["connect", "sendI2CFile boot.txt", "sendI2CFile erase.txt", "listen", "flashFW fw.bin", "unlisten", "powerDisable"]);
    expect(res.steps[0]).toMatchObject({ status: "passed", message: "SerDes initialized, boot loader flashed, flash memory erased, firmware written (200 bytes in 3 s)" });
    expect(seen).toContain(50);
    expect("progress" in res.steps[0]).toBe(false);
  });
  it("Abort lets the firmware finish before the cleanup switches the power off", async () => {
    let runner: SequenceRunner | null = null, end = false;
    const { exec, log } = bench([[400, "progress", prog(100)], [5000, "complete", done]], {}, (ms) => { if (ms >= 1000) runner?.abort(); end = ms >= 5000; });
    const request = exec.request;
    exec.request = (t, s, p) => { if (s.endsWith("powerDisable")) expect(end).toBe(true); return request(t, s, p); };
    runner = new SequenceRunner(seqOf().seq!, exec, { onChange: () => undefined }, "s");
    const res = await runner.start();
    expect(res.steps[0]).toMatchObject({ status: "aborted", message: "Aborted after the firmware was written completely" });
    expect(log[log.length - 1]).toBe("powerDisable");
  });
  it("a refused boot loader stops before the erase; a failed firmware warns about the erased camera", async () => {
    const a = bench([], { "vision.channel.sendI2CFile": { completed: false, Response: [], message: "NACK" } });
    const r1 = await new SequenceRunner(seqOf().seq!, a.exec, { onChange: () => undefined }, "s").start();
    expect(a.log).toEqual(["connect", "sendI2CFile boot.txt", "powerDisable"]);
    expect(r1.steps[0].status).toBe("failed");
    expect(r1.steps[0].message).not.toMatch(/erased/);
    const b = bench([[400, "progress", prog(120, true)]]);
    const r2 = await new SequenceRunner(seqOf().seq!, b.exec, { onChange: () => undefined }, "s").start();
    expect(r2.steps[0].status).toBe("failed");
    expect(r2.steps[0].message).toMatch(/at 120 of 200 bytes.*may be erased without a new firmware/);
  });
  it("silence is an error that is not retried", async () => {
    const { exec, log } = bench([[400, "progress", prog(100)]]);
    const res = await new SequenceRunner(seqOf({ ...step, retries: 3 }).seq!, exec, { onChange: () => undefined }, "s").start();
    expect(res.steps[0]).toMatchObject({ status: "error", attempts: 1 });
    expect(res.steps[0].message).toMatch(/no progress for 120 s after 100 of 200 bytes/);
    expect(log.filter((l) => l.startsWith("flashFW"))).toHaveLength(1);
  });
  it("a lost answer to flashFW: the progress still counts", async () => {
    const { exec } = bench([[400, "progress", prog(100)], [900, "complete", done]], { "vision.channel.flashFW": null });
    expect((await new SequenceRunner(seqOf().seq!, exec, { onChange: () => undefined }, "s").start()).steps[0].status).toBe("passed");
  });
  it("does not flash when the progress cannot be heard", async () => {
    const { exec, log } = bench([]);
    exec.flashEvents = async () => { throw new Error("offline"); };
    const res = await new SequenceRunner(seqOf({ ...step, params: { ...T, action: "firmware", firmware: files.firmware } }).seq!, exec, { onChange: () => undefined }, "s").start();
    expect(res.steps[0]).toMatchObject({ status: "failed", message: "Not started: no progress messages (offline)" });
    expect(log).toEqual(["powerDisable"]);
  });
  it("a Timeout waits for the end of the firmware too", async () => {
    const { exec, log } = bench([]);
    let send: ((m: { subject: string; payload: string }) => void) | null = null;
    exec.flashEvents = async (f) => { send = f; return () => undefined; };
    exec.now = () => Date.now();
    exec.sleep = (ms, s) => abortableSleep(Math.min(ms, 5), s);
    const { seq, problems } = seqOf({ ...step, timeoutMs: 30 });
    expect(problems.map((p) => p.level)).toEqual(["warning"]);
    setTimeout(() => { log.push("written"); send?.({ subject: "vision.cameraflash.complete", payload: JSON.stringify(done) }); }, 120);
    const res = await new SequenceRunner(seq!, exec, { onChange: () => undefined }, "s").start();
    expect(res.steps[0].status).toBe("error");
    expect(res.steps[0].message).toMatch(/^Too slow: the firmware was written completely, but the step's Timeout is 0.03 s/);
    expect(res.steps[0].message).not.toMatch(/erased/);
    expect(log.slice(-2)).toEqual(["written", "powerDisable"]);
  });
});

describe("logging and continuous monitoring", () => {
  it("reads only this camera model's rows when another one has a channel of the same name", async () => {
    const { exec, sent } = fakeExec();
    await runWith([{ id: "c", feature: "I2CMonitoring", params: { ...T, action: "check" } }], { ...exec, logModel: (cm, ch) => (ch === "Front" ? cm : undefined) });
    const q = sent.filter((s) => s.subject.endsWith("query_measurements")).map((s) => (s.payload as { query: string }).query);
    expect(q.length).toBeGreaterThan(0);
    for (const x of q) expect(x).toContain("device = 'Front' AND starts_with(measurement_type, 'Capture_Camera_Front_') AND record = 'I2C_RegisterMonitor'");
  });
  const log = (action: string, more: object = {}) => ({ id: `l_${action}`, feature: "Logging", params: { cameraModel: "${cam}", action, ...more } });
  const mon = (action: string, more: object = {}) => ({ id: `m_${action}`, feature: "I2CMonitoring", params: { cameraModel: "${cam}", action, ...more } });
  const short = (sent: Array<{ subject: string; payload: unknown }>) => sent.map((s) => { const p = s.payload as Record<string, unknown>;
    return s.subject.includes("logging") ? `log ${String(p.Action)}` : s.subject.endsWith("i2cCheck") ? `mon ${String(p.channel)} ${p.state ? "on" : "off"}` : s.subject.split(".").pop(); });

  it("stops what the sequence started, monitoring before logging, and only that", async () => {
    const { exec, sent } = fakeExec();
    const res = await runWith([log("start"), mon("start"), log("pause"), log("resume")], { ...exec, channels: () => ["Front", "Rear"] });
    expect(short(sent)).toEqual(["log start", "mon Front on", "mon Rear on", "log pause", "log resume", "mon Front off", "mon Rear off", "log stop"]);
    expect(sent[0]).toEqual({ subject: "vision.logging.startStop", payload: { cameraModel: "Capture_Camera", Action: "start" } });
    expect(sent[3].subject).toBe("vision.logging.pauseResume");
    expect(res.steps.slice(4).map((s) => [s.title, s.cleanup, s.status])).toEqual([["Stop continuous monitoring – Capture_Camera", true, "passed"], ["Stop logging – Capture_Camera", true, "passed"]]);
    expect(res.verdict).toBe("passed");
  });
  it("does not stop twice, keeps what should stay on or was on before", async () => {
    const a = fakeExec(); await runWith([log("start"), mon("start"), mon("stop"), log("stop")], a.exec);
    expect(short(a.sent)).toEqual(["log start", "mon Front on", "mon Front off", "log stop"]);
    const b = fakeExec(); await runWith([log("start", { atEnd: "keep" }), mon("start", { atEnd: "keep" })], b.exec);
    expect(short(b.sent)).toEqual(["log start", "mon Front on"]);
    const c = fakeExec(); await runWith([log("start"), mon("start", { channel: "${ch}" })], { ...c.exec, isRecording: () => true });
    expect(short(c.sent)).toEqual(["log start", "mon Front on"]);
  });
  it("stops after a failure too; a refused start is not stopped, a lost answer is", async () => {
    const a = fakeExec({ answers: { "vision.channel.powerEnable": { code: 500 } } });
    await runWith([log("start"), { id: "p", feature: "HardwareControl", params: { ...T, action: "powerOn" } }], a.exec, { onStepFail: "stop" });
    expect(short(a.sent)).toEqual(["log start", "powerEnable", "log stop"]);
    const b = fakeExec({ answers: { "vision.logging.startStop": { status: "error", message: "disk full" } } });
    const r = await runWith([log("start")], b.exec);
    expect(r.steps).toHaveLength(1);
    expect(r.steps[0]).toMatchObject({ status: "failed", message: "Refused: disk full" });
    const c = fakeExec(); let n = 0;
    const lost = await runWith([log("start")], { ...c.exec, request: async (t, s, p) => (n++ ? c.exec.request(t, s, p) : null) });
    expect(lost.steps.map((s) => s.status)).toEqual(["error", "passed"]);
  });
  it("all channels: names the one that refused and still stops the others", async () => {
    const f = fakeExec();
    const res = await runWith([mon("start")], { ...f.exec, channels: () => ["Front", "Rear"], request: async (t, s, p) => { const r = await f.exec.request(t, s, p);
      return (p as { channel: string; state: boolean }).channel === "Rear" && (p as { state: boolean }).state ? readCommandReply('{"status":"error","message":"not connected"}') : r; } });
    expect(res.steps[0]).toMatchObject({ status: "failed", message: "Refused for 1 of 2 channels: Rear: not connected" });
    expect(short(f.sent)).toEqual(["mon Front on", "mon Rear on", "mon Front off"]);
  });
  it("checks everything since monitoring was started, without waiting", async () => {
    const row = (t: number, status = "Passed") => ({ timestamp: `2026-12-22 10:00:0${t}.000000`, measurement_type: "Front_Lock", measurement_value: 1, status, device: "Front", metadata: {} });
    let t = 1; const { exec } = fakeExec();
    const bench: SeqExec = { ...exec, sleep: async (ms) => { t += ms / 1000; },
      request: async (_x, s) => readCommandReply(s.endsWith("query_measurements") ? JSON.stringify(Array.from({ length: t }, (_, i) => row(t - i, t - i === 3 ? "Failed" : "Passed"))) : "{}") };
    const res = await runWith([mon("start"), { id: "w", feature: "Wait", params: { ms: 4000 } },
      { id: "c", feature: "I2CMonitoring", params: { ...T, action: "check", window: "start" }, expected: { failed: 0 } }], bench);
    expect(res.steps[2].measurements.slice(0, 2).map((m) => [m.name, m.value])).toEqual([["failed", 1], ["rows", 4]]);
    expect(res.steps[2].status).toBe("failed");
    expect(t).toBe(5);                                     // only the Wait took time
  });
  it("problems: a check without its start or without a channel; a duration that does not count", () => {
    const of = (steps: unknown[]) => parseSequence(seqText(steps), FAULTY).problems.map((p) => `${p.path} ${p.message}`);
    expect(of([{ id: "c", feature: "I2CMonitoring", params: { ...T, action: "check", window: "start" } }, mon("start")])).toEqual([expect.stringMatching(/steps\[0\] \(c\) .*no step before it starts monitoring/)]);
    expect(of([mon("check")])).toEqual([expect.stringMatching(/choose the channel whose log is checked/)]);
    expect(of([mon("start"), { id: "c", feature: "I2CMonitoring", timeoutMs: 2000, params: { ...T, action: "check", window: "start" } }])).toEqual([]);
    expect(of([{ id: "l", feature: "Logging", params: { cameraModel: "Nope", action: "start" } }])).toEqual([expect.stringMatching(/“Nope” is not in tester/)]);
  });
});
