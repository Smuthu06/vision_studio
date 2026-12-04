import { describe, expect, it } from "vitest";
import { popoutStaysOpen, popoutUrl, readPopoutInfo, type PopoutInfo } from "../core/popout";

const info: PopoutInfo = { vcId: "vc", channelId: "ch", cameraId: "cam", title: "C › CH1 › VC0 (Image)", sizes: [[1280, 960]], streamingMode: "Single" };
const base = ["root", "mode", "cam"];

describe("pop-out image window", () => {
  it("round-trips its details through the URL", () => {
    const url = popoutUrl(info, "/");
    expect(readPopoutInfo(url.slice(url.indexOf("?")))).toEqual(info);
    expect(readPopoutInfo("?x=1")).toBeNull();
    expect(readPopoutInfo("?popout=%7Bbroken")).toBeNull();
  });
  it("stays open for its camera model and channel, closes for another channel or VC", () => {
    expect(popoutStaysOpen(info, base, "testerCamera")).toBe(true);
    expect(popoutStaysOpen(info, [...base, "ch"], "testerChannel")).toBe(true);
    expect(popoutStaysOpen(info, [...base, "ch", "i2c"], "i2cWorker")).toBe(true);
    expect(popoutStaysOpen(info, [...base, "ch", "vc"], "testerVc")).toBe(true);
    expect(popoutStaysOpen(info, ["root"], "tester")).toBe(true);
    expect(popoutStaysOpen(info, [...base, "ch2"], "testerChannel")).toBe(false);
    expect(popoutStaysOpen(info, [...base, "ch", "vc1"], "testerVc")).toBe(false);
    expect(popoutStaysOpen(info, ["root", "mode", "cam2"], "testerCamera")).toBe(false);
  });
});
