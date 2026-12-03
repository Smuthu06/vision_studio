import { describe, expect, it } from "vitest";
import {
  TOPIC, frameGrabPayload, showImagePayload, refreshPayload, refreshAllowed, vcImageSizes, decodeLiveFrame, imagePayload, readCommandReply, readElInfo, replyImage, replyPaths, saveElPayload, toCsv,
} from "../core/vision";
import { frameQuery, frameSeries, parseQueryReply } from "../core/measurements";

describe("virtual channel › Image Display", () => {
  it("builds the frame grab requests of the specification", () => {
    expect(TOPIC.frameGrab).toBe("vision.channel.frameGrab");
    expect(frameGrabPayload("sample", "front", "Image", "c:\\\\log"))
      .toEqual({ cameraModels: "sample", channelName: "front", type: "Image", path: "c:\\\\log" });
    expect(frameGrabPayload("sample", "front", "Raw_BigEndian", "c:\\\\log").type).toBe("Raw_BigEndian");
    expect(TOPIC.imageRefresh).toBe("vision.image.refresh");
    expect(imagePayload("sample", "front")).toEqual({ cameraModels: "sample", channelName: "front" });
  });

  it("finds the saved file in the reply (its key is empty)", () => {
    const img = readCommandReply('{"status":200,"data":{"cameraModel":"SVS","data":[{"channel":"CH0_In","":"c:\\\\log\\\\SVS-CH0_In (10).bmp"}]}}');
    expect(img.ok).toBe(true);
    expect(replyPaths(img)).toEqual(["c:\\log\\SVS-CH0_In (10).bmp"]);
    expect(replyImage(img)).toEqual({ path: "c:\\log\\SVS-CH0_In (10).bmp" });
    const raw = readCommandReply('{"status":200,"data":{"cameraModel":"SVS","data":[{"channel":"CH0_In","":"c:\\\\log\\\\SVS-CH0_In (10).bin"}]}}');
    expect(replyPaths(raw)).toEqual(["c:\\log\\SVS-CH0_In (10).bin"]);
    expect(replyImage(raw)).toBeNull(); // raw data is saved, not shown
    expect(replyImage(readCommandReply(`{"image":"data:image/png;base64,iVBORw0KGgo="}`))).toEqual({ dataUrl: "data:image/png;base64,iVBORw0KGgo=" });
    expect(replyImage(readCommandReply(`{"code":200,"data":{"image":"${"Qk0".padEnd(400, "A")}"}}`))?.dataUrl).toMatch(/^data:image\/bmp;base64,Qk0/);
  });
});

describe("virtual channel › Embedded Line Info", () => {
  it("reads Get EL Info and Save Lines replies", () => {
    expect(TOPIC.getElInfo).toBe("vision.image.getELInfo");
    expect(TOPIC.saveEl).toBe("vision.image.saveEL");
    const el = readElInfo(readCommandReply('{"code":200,"response":{"channelName":"front","cameraModel":"sample",'
      + '"EL_Response":[{"Name":"Frame Counter","EL Data":"25","Calculated Value":"A"}],"EL Raw":[[2,0],[0,0],[7,8]],'
      + '"Bitwise Monitoring":[{"Name":"Ci","Hex Value":"AD","Binary Value":"00-0-01111","Errors":["fr"]}]}}'));
    expect(el.rows).toEqual([{ name: "Frame Counter", hex: "25", calculated: "A" }]);
    expect(el.bitwise).toEqual([{ name: "Ci", hex: "AD", binary: "00-0-01111", errors: "fr" }]);
    expect(el.raw).toEqual([[2, 0], [0, 0], [7, 8]]);
    expect(saveElPayload("sample", "front", 1, 1)).toEqual({ cameraModel: "sample", channelName: "front", line_position: 1, "number_of _frame": 1 });
    const saved = readElInfo(readCommandReply('{"code":200,"response":{"channelName":"front","cameraModel":"sample","EL_Response":[{"Name":"Temp","EL Data":"0A0D"}],"EL Raw":[[0,4]]}}'));
    expect(saved.rows).toEqual([{ name: "Temp", hex: "0A0D", calculated: "" }]);
  });

  it("writes CSV that Excel reads", () => {
    expect(toCsv(["Item Name", "Data (Hex)"], [["Frame, Counter", "25"], ['say "hi"', ""]]))
      .toBe('Item Name,Data (Hex)\r\n"Frame, Counter",25\r\n"say ""hi""",\r\n');
  });
});

describe("virtual channel › Frame Analysis", () => {
  it("queries 500 points of the four signals of the channel", () => {
    expect(frameQuery("CH0", "Width")).toBe("SELECT * FROM measurement_data WHERE device = 'CH0' AND record = 'Frame_Measurement' "
      + "AND units = 'Width' ORDER BY timestamp DESC LIMIT 500;");
    expect(frameQuery("CH0", "FPS")).toContain("units = 'FrameRate'");
    expect(frameQuery("CH0", "Frame Counter")).toContain("units = 'FPGACounter'");
    expect(frameQuery("CH0", "Height")).toContain("units = 'Height'");
  });

  it("turns the rows into one series per signal, oldest first, for this VC", () => {
    const meta = (vc: number) => JSON.stringify({ Height: 960, Width: 1280, FPS: 30.02, VC: vc, "Frame Counter": 1234 });
    const UNITS: Record<string, string> = { FPS: "FrameRate", Width: "Width", Height: "Height", "Frame Counter": "FPGACounter" };
    const row = (type: string, v: number, t: string, vc = 0) => ({ uuid: "", timestamp: `2026-10-29 10:09:${t}`, measurement_type: type,
      measurement_value: v, status: "Passed", units: UNITS[type.slice(4)], socket_id: 0, dut_id: "", device: "CH0", record: "Frame_Measurement", metadata: meta(vc) });
    const rows = parseQueryReply(JSON.stringify([row("CH0_FPS", 30.1, "15.0"), row("CH0_FPS", 30.0, "14.5"), row("CH0_Width", 1280, "14.5"),
      row("CH0_FPS", 15, "14.5", 1), row("CH0_Frame Counter", 1234, "14.5")]));
    const s = frameSeries(rows, "CH0", 0);
    expect(s.FPS.map((p) => p.value)).toEqual([30.0, 30.1]);
    expect(s.Width).toHaveLength(1);
    expect(s["Frame Counter"][0].value).toBe(1234);
    expect(s.Height).toEqual([]);
    expect(frameSeries(rows, "CH0", 1).FPS.map((p) => p.value)).toEqual([15]);
    // the signal comes from units, whatever measurement_type says
    const odd = parseQueryReply(JSON.stringify([{ ...row("CH0_FPS", 1280, "16.0"), measurement_type: "CH0_X", units: "Width" }]));
    expect(frameSeries(odd, "CH0", 0).Width.map((p) => p.value)).toEqual([1280]);
  });
});

describe("show image", () => {
  it("names the virtual channel as vc<n>", () => {
    // as the CTP's own UI sends it
    expect(showImagePayload("MSIL_SVC", "CH1", "Image")).toEqual({ cameraModel: "MSIL_SVC", channelName: "CH1", virtualChannel: "Image" });
    expect(refreshPayload("MSIL_SVC", "CH1")).toEqual({ cameraModel: "MSIL_SVC", channelName: "CH1" });
  });
});

describe("live image", () => {
  it("takes the debayer size first, then the Image frame output", () => {
    const vc = { debayerConfiguration: { imageSize: { width: 1632, height: 1290 } },
      frameInfo: { frameOutput: [{ name: "Header", xSize: 1824, ySize: 2 }, { name: "Image", xSize: 1824, ySize: 1536 }] } };
    expect(vcImageSizes(vc)).toEqual([[1632, 1290], [1824, 1536]]);
    expect(vcImageSizes({ debayerConfiguration: {}, frameInfo: { frameOutput: [{ name: "Image", xSize: 640, ySize: 480 }] } })).toEqual([[640, 480]]);
    expect(vcImageSizes({ debayerConfiguration: { imageSize: { width: 640, height: 480 } }, frameInfo: { frameOutput: [{ name: "Image", xSize: 640, ySize: 480 }] } })).toEqual([[640, 480]]);
    expect(vcImageSizes(null)).toEqual([]);
  });
  it("decodes the reader's frame", () => {
    const buf = new ArrayBuffer(8 + 2 * 1 * 4);
    const v = new DataView(buf); v.setUint32(0, 2, true); v.setUint32(4, 1, true);
    new Uint8Array(buf, 8).set([1, 2, 3, 255, 4, 5, 6, 255]);
    const f = decodeLiveFrame(buf);
    expect([f.width, f.height, Array.from(f.data)]).toEqual([2, 1, [1, 2, 3, 255, 4, 5, 6, 255]]);
    expect(() => decodeLiveFrame(buf.slice(0, 12))).toThrow(/short frame/);
    const none = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, ...new TextEncoder().encode("does not exist yet")]).buffer;
    expect(() => decodeLiveFrame(none)).toThrow("does not exist yet");
  });
});

describe("refresh image", () => {
  it("is allowed only in the Single streaming mode", () => {
    expect(refreshAllowed("Single")).toBe(true);
    expect(refreshAllowed(" single ")).toBe(true);
    expect(refreshAllowed("Continuous")).toBe(false);
    expect(refreshAllowed("")).toBe(false);
    expect(refreshAllowed(undefined)).toBe(false);
  });
});
