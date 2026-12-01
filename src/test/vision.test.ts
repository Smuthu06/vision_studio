import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  connectPayload, defaultPulseConfig, firstFrames, frameInfoSubject, i2cCheckPayload, loggingPayload, parseFrameInfo,
  parseLoose, pulseConfigPayload, pulseConfigProblems, pulsePayload, readCommandReply, REQUEST_SUBJECTS, subjectToken, TOPIC,
} from "../core/vision";

describe("vision backend commands", () => {
  it("builds the payloads of the specification", () => {
    expect(connectPayload("sample", ["front", "rear"])).toEqual({ cameraModels: "sample", channelNames: ["front", "rear"] });
    expect(loggingPayload("sample", "start")).toEqual({ cameraModel: "sample", Action: "start" });
    expect(loggingPayload("sample", "resume")).toEqual({ cameraModel: "sample", Action: "resume" });
    expect(i2cCheckPayload("sample", "front", true)).toEqual({ cameraModel: "sample", channel: "front", state: true });
    expect(pulsePayload("sample", "front")).toEqual({ cameraModel: "sample", channelName: "front" });
    expect(frameInfoSubject("sample")).toBe("vision.frameInfo.sample.*");
    expect(frameInfoSubject("sample", "front")).toBe("vision.frameInfo.sample.front");
  });

  it("writes the pulse configuration exactly as specified", () => {
    const c = { ...defaultPulseConfig(), mode: "Continuous" };
    expect(JSON.stringify(pulseConfigPayload("sample", "front", c))).toBe(
      '{"Pulse Configuration Cluster":{"T_High_0.1us":10000,"T_Low_0.1us":32330,"GPIO_Settings":{"SERDES_ID":"None","GPIO":0,'
      + '"Output_Enable":[false,false,false,false,false,false,false,false,false,false,false,false]},"Pulse_Mode":"Continuous"},'
      + '"Cluster":{"cameraModel":"sample","channelName":"front"}}');
    expect(pulseConfigProblems(c)).toEqual([]);
    expect(pulseConfigProblems({ ...c, tHigh: 0, gpio: 1.5 })).toHaveLength(2);
  });

  it("reads the connect reply of the specification, malformed as given", () => {
    const text = '{"code":200,{"data":{"cameraModels":"sample","channelNames":["front","rear"], "status":"connected","first frame":[123.94,124.03]}}}';
    expect(parseLoose(text)).toBeTruthy();
    const r = readCommandReply(text);
    expect(r.ok).toBe(true);
    expect(r.message).toBe("connected");
    expect(firstFrames(r, ["front", "rear"])).toEqual({ front: 123.94, rear: 124.03 });
  });

  it("reads the logging reply (opening brace missing) and the other replies", () => {
    const logging = `"status": 200,
                "data": {
                        "cameraModel": "sample",
                        "status": "Done"
                }
}`;
    const r = readCommandReply(logging);
    expect(r).toMatchObject({ ok: true, message: "Done" });
    expect(readCommandReply('{"status":"ok"}')).toMatchObject({ ok: true, message: "ok" });
    expect(readCommandReply('{"Valid Config":true}')).toMatchObject({ ok: true, message: "valid configuration" });
    expect(readCommandReply('{"Valid Config":false}')).toMatchObject({ ok: false, message: "invalid configuration" });
    expect(readCommandReply('{"status":500,"data":{"status":"camera not found"}}')).toMatchObject({ ok: false, message: "camera not found" });
    expect(readCommandReply('{"status":"error","message":"no camera"}')).toMatchObject({ ok: false, message: "no camera" });
    expect(readCommandReply("")).toMatchObject({ ok: true, message: "(empty reply)" });
  });

  it("reads frame information", () => {
    const f = parseFrameInfo('{"cameraModel":"sample","channel":"front","FrameInfo":[{"vc":0,"fps":30.2,"frameCounter":1233,'
      + '"imageWidth":1280,"imageHeight":960,"FrameDropCounter":0,"BitRate":0.56}]}', "vision.frameInfo.sample.front");
    expect(f).toEqual({ cameraModel: "sample", channel: "front",
      frames: [{ vc: 0, fps: 30.2, frameCounter: 1233, imageWidth: 1280, imageHeight: 960, frameDrops: 0, bitRate: 0.56 }] });
    expect(parseFrameInfo('{"FrameInfo":[]}', "vision.frameInfo.sample.rear")).toMatchObject({ cameraModel: "sample", channel: "rear" });
    expect(parseFrameInfo("garbage")).toBeNull();
  });

  it("knows which names can be used in a subject", () => {
    expect(subjectToken("front")).toBe(true);
    expect(subjectToken("CH0 (1)")).toBe(false);
    expect(subjectToken("a.b")).toBe(false);
    expect(subjectToken("")).toBe(false);
  });

  it("allows the same subjects as the native app (src-tauri/src/nats.rs)", () => {
    const rs = fs.readFileSync(path.resolve(__dirname, "../../src-tauri/src/nats.rs"), "utf8");
    const start = rs.indexOf("pub const ALLOWED_SUBJECTS");
    const native = [...rs.slice(start, rs.indexOf("];", start)).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect([...native].sort()).toEqual([...REQUEST_SUBJECTS].sort());
    expect(REQUEST_SUBJECTS).toContain(TOPIC.pulseConfig);
  });
});
