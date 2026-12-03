import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  channelPayload, hexBytes, i2cResponseText, replyNumber, sendI2cFilePayload, sendI2cPayload,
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

  it("builds and reads the channel commands of the specification", () => {
    expect(channelPayload("sample", "front")).toEqual({ cameraModel: "sample", channelName: "front" });
    expect(TOPIC.getFirstFrame).toBe("vision.channel.getFirstFrame");
    expect(TOPIC.getVoltage).toBe("vision.channel.getVoltage");
    expect(TOPIC.getCurrent).toBe("vision.channel.getCurrent");
    const ff = readCommandReply('{"code":200, "data":{"cameraModel":"sample","channelName":"front", "first frame":123.9}}');
    expect(ff.ok).toBe(true);
    expect(replyNumber(ff, "first frame")).toBe(123.9);
    expect(replyNumber(readCommandReply('{"code":200, "data":{"cameraModel":"sample","channelName":"front", "current":0.73}}'), "current")).toBe(0.73);
    expect(replyNumber(readCommandReply('{"code":200, "data":{"cameraModel":"sample","channelName":"front", "voltage":9.73}}'), "voltage")).toBe(9.73);
    expect(replyNumber(readCommandReply('{"code":200,"data":{}}'), "voltage")).toBeNull();
    expect(readCommandReply('{"code":500,"data":{"status":"no power supply"}}')).toMatchObject({ ok: false, message: "no power supply" });
    expect(sendI2cFilePayload("sample", "front", "c:\\path\\to\\file.txt"))
      .toEqual({ cameraModel: "sample", channelName: "front", filepath: "c:\\path\\to\\file.txt" });
  });

  it("reads the camera power replies", () => {
    expect(TOPIC.powerEnable).toBe("vision.channel.powerEnable");
    expect(TOPIC.powerDisable).toBe("vision.channel.powerDisable");
    expect(readCommandReply('{"code":200, "data":{"response":"power enabled sucessfully"}}'))
      .toMatchObject({ ok: true, message: "power enabled sucessfully" });
    expect(readCommandReply('{"code":200, "data":{"response":"power disabled sucessfully"}}'))
      .toMatchObject({ ok: true, message: "power disabled sucessfully" });
    expect(readCommandReply('{"code":500, "data":{"response":"no power supply"}}')).toMatchObject({ ok: false, message: "no power supply" });
  });

  it("builds the I2C transaction exactly as specified and reads its response", () => {
    const p = sendI2cPayload("sample", "front", { operation: "Read", slave: "5e", mode: "8 Bit", data: "0xAC 0x03", count: 1 });
    expect(JSON.stringify(p)).toBe('{"i2c":[{"operation":"Read","slave":"0x5E","bit":"","data":"AC03","number_of_bits_to_read":1,'
      + '"mode":"8 Bit","mask":"","expectation":"","name":""}],"cameraModel":"sample","channelName":"front"}');
    expect(sendI2cPayload("s", "f", { operation: "Write", slave: "50", mode: "16 Bit", data: "AC03 0E", count: 4 }).i2c[0])
      .toMatchObject({ operation: "Write", slave: "0x50", data: "AC030E", number_of_bits_to_read: 0, mode: "16 Bit" });
    expect(hexBytes("AC03")).toBe("AC03");
    expect(hexBytes("0xac,0x3")).toBe("AC03");
    expect(hexBytes("zz")).toBeNull();
    expect(hexBytes("")).toBeNull();
    const r = readCommandReply('{"response":[{"mode":"read","mask":"","expectation":"","response":[55],"name":""}]}');
    expect(r.ok).toBe(true);
    expect(i2cResponseText(r)).toBe("0x37 (55)");
    expect(i2cResponseText(readCommandReply('{"response":[{"response":[1,255],"name":"id"}]}'))).toBe("id: 0x01 (1) 0xFF (255)");
    expect(i2cResponseText(readCommandReply('{"status":"ok"}'))).toBeNull();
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
