import { describe, expect, it } from "vitest";
import { errorText, frameErrorPayload, mergeFrameErrors, parseFrameErrors } from "../core/frameErrors";

describe("frame errors (Frame Analysis Worker)", () => {
  it("builds the payload as specified", () => {
    expect(frameErrorPayload("sample", "front")).toEqual({ cameraModel: "sample", channel: "front", option: "500" });
  });
  it("reads the reply: timestamp, Error: Message, channel", () => {
    const rows = parseFrameErrors('{"Reply Data":[{"timeStamp":"2026-07-30T11:34:33.465Z","Error":"CRC Error:","Message":"26 ocurrencies in the last second"}],"channel":"front","cameraModel":"sample"}', "x");
    expect(rows).toEqual([{ timestamp: "2026-07-30T11:34:33.465Z", time: Date.parse("2026-07-30T11:34:33.465Z"), error: "CRC Error: 26 ocurrencies in the last second", channel: "front" }]);
    expect(parseFrameErrors('{"channel":"front"}', "front")).toEqual([]);
    expect(() => parseFrameErrors("nope", "front")).toThrow();
  });
  it("joins Error and Message with one colon", () => {
    expect(errorText("Frame Drop", "3")).toBe("Frame Drop: 3");
    expect(errorText("CRC Error:", "")).toBe("CRC Error");
    expect(errorText("", "only")).toBe("only");
  });
  it("merges channels newest first", () => {
    const a = parseFrameErrors('{"Reply Data":[{"timeStamp":"2026-07-30T11:00:01Z","Error":"A","Message":"1"}]}', "ch0");
    const b = parseFrameErrors('{"Reply Data":[{"timeStamp":"2026-07-30T11:00:02Z","Error":"B","Message":"2"},{"timeStamp":"bad","Error":"C","Message":"3"}]}', "ch1");
    expect(mergeFrameErrors([a, b]).map((r) => `${r.channel}:${r.error}`)).toEqual(["ch1:B: 2", "ch0:A: 1", "ch1:C: 3"]);
  });
});

import { fusaData, parseFusaReply } from "../core/fusa";
describe("Reaction FuSa reply", () => {
  it("reads fusa_time, status and the data bytes", () => {
    const r = parseFusaReply('{"fusa_time":22,"status":"passed","data":"DEBA","code":200}');
    expect([r.time, r.status, r.data, r.pass]).toEqual([22, "passed", "0xDE, 0xBA", true]);
    expect(parseFusaReply('{"fusa_time":40,"status":"failed","data":"","code":200}').pass).toBe(false);
    expect(parseFusaReply('{"code":500,"message":"worker not running"}')).toMatchObject({ pass: false, message: "worker not running" });
  });
  it("shows the data as hex bytes", () => {
    expect(fusaData("DEBA")).toBe("0xDE, 0xBA");
    expect(fusaData("0xDE,0xBA")).toBe("0xDE, 0xBA");
    expect(fusaData("de ba 1")).toBe("0xDE, 0xBA, 0x01");
    expect(fusaData([222, 186])).toBe("0xDE, 0xBA");
    expect(fusaData("ABC")).toBe("ABC");
    expect(fusaData(null)).toBe("");
  });
});
