import { describe, expect, it } from "vitest";
import {
  DROP_WINDOW_MS, HISTORY_MS, SAMPLE_EVERY_MS, STALE_MS, addFrames, channelState, countStates, groupDigits, recentDrops,
  sparkPoints, type ChannelLive,
} from "../core/streamTiles";
import type { FrameRow } from "../core/vision";

const row = (vc: number, fps: number | null, drops: number | null, counter = 100): FrameRow =>
  ({ vc, fps, frameCounter: counter, imageWidth: 1920, imageHeight: 1563, frameDrops: drops, bitRate: 1.08 });

/** Messages every 100 ms from t0 to t1 with fps(t) and drops(t). */
function stream(t0: number, t1: number, fps: (t: number) => number, drops: (t: number) => number, prev?: ChannelLive): ChannelLive {
  let ch = prev;
  for (let t = t0; t <= t1; t += 100) ch = addFrames(ch, [row(0, fps(t), drops(t))], t);
  return ch!;
}

describe("streaming tiles: state", () => {
  it("not connected before any message, no data after 2 s of silence", () => {
    expect(channelState(undefined, 1000)).toBe("off");
    const ch = stream(0, 5000, () => 30, () => 0);
    expect(channelState(ch, 5000 + STALE_MS)).toBe("streaming");
    expect(channelState(ch, 5000 + STALE_MS + 1)).toBe("nodata");
  });

  it("dropping frames while the counter went up within the last 10 s", () => {
    const ch = stream(0, 20_000, () => 30, (t) => (t >= 15_000 ? 37 : 0));
    expect(recentDrops(ch.history!["0"], 20_000)).toBe(37);
    expect(channelState(ch, 20_000)).toBe("dropping");
    // 10 s later with no new drops: streaming again
    const later = stream(20_100, 26_000, () => 30, () => 37, ch);
    expect(recentDrops(later.history!["0"], 26_000)).toBe(0);
    expect(channelState(later, 26_000)).toBe("streaming");
  });

  it("an old non-zero counter is not a new drop", () => {
    const ch = stream(0, 15_000, () => 30, () => 12);
    expect(channelState(ch, 15_000)).toBe("streaming");
  });

  it("a counter reset by the backend counts from zero", () => {
    const ch = stream(0, 15_000, () => 30, (t) => (t < 12_000 ? 50 : 3));
    expect(recentDrops(ch.history!["0"], 15_000)).toBe(3);
  });

  it("any virtual channel dropping makes the channel dropping", () => {
    let ch: ChannelLive | undefined;
    for (let t = 0; t <= 12_000; t += 100) ch = addFrames(ch, [row(0, 30, 0), row(1, 30, t > 11_000 ? 2 : 0)], t);
    expect(channelState(ch, 12_000)).toBe("dropping");
  });

  it("counts channels by state", () => {
    expect(countStates(["streaming", "dropping", "off", "streaming"])).toEqual({ streaming: 2, dropping: 1, nodata: 0, off: 1 });
  });
});

describe("streaming tiles: history", () => {
  it("keeps at most one sample per half second and only the last minute", () => {
    const ch = stream(0, 90_000, () => 30, () => 0);
    const h = ch.history!["0"];
    expect(h.length).toBeLessThanOrEqual(HISTORY_MS / SAMPLE_EVERY_MS + 1);
    expect(90_000 - h[0].at).toBeLessThanOrEqual(HISTORY_MS);
    expect(h[h.length - 1].at).toBe(90_000);
  });

  it("the newest values replace a sample in the same half second", () => {
    let ch = addFrames(undefined, [row(0, 30, 0)], 1000);
    ch = addFrames(ch, [row(0, 25, 4)], 1200);
    expect(ch.history!["0"]).toEqual([{ at: 1000, fps: 25, drops: 4 }]);
  });

  it("a virtual channel that disappears is dropped from the history", () => {
    let ch = addFrames(undefined, [row(0, 30, 0), row(1, 30, 0)], 0);
    ch = addFrames(ch, [row(0, 30, 0)], 600);
    expect(Object.keys(ch.history!)).toEqual(["0"]);
  });
});

describe("streaming tiles: trend line", () => {
  it("ends at the right edge, a steady rate is flat in the middle", () => {
    const ch = stream(0, 90_000, () => 30, () => 0);
    const pts = sparkPoints(ch.history!["0"], 90_000, 96, 26).split(" ").map((p) => p.split(",").map(Number));
    expect(pts[pts.length - 1][0]).toBe(96);
    expect(pts[0][0]).toBeLessThan(2);                  // the full minute fills the width
    expect(new Set(pts.map((p) => p[1]))).toEqual(new Set([13]));
  });

  it("a channel connected a moment ago still gets a full-width line", () => {
    const ch = stream(0, 8000, () => 30, () => 0);       // 8 s recorded
    const xs = sparkPoints(ch.history!["0"], 8000, 96, 26).split(" ").map((p) => Number(p.split(",")[0]));
    expect(xs[0]).toBe(0);
    expect(xs[xs.length - 1]).toBe(96);
    const brand = stream(0, 1000, () => 30, () => 0);    // 1 s: scaled to 5 s, so it grows from the right
    expect(Number(sparkPoints(brand.history!["0"], 1000, 96, 26).split(" ")[0].split(",")[0])).toBeCloseTo(76.8, 0);
  });

  it("samples newer than the page's clock still end at the right edge", () => {
    const ch = stream(0, 9000, () => 30, () => 0);
    const xs = sparkPoints(ch.history!["0"], 8200, 96, 26).split(" ").map((p) => Number(p.split(",")[0]));
    expect(Math.max(...xs)).toBe(96);
    expect(xs[0]).toBe(0);
  });

  it("a falling rate goes down, and needs two points", () => {
    const ch = stream(0, 10_000, (t) => 30 - t / 1000, () => 0);
    const ys = sparkPoints(ch.history!["0"], 10_000, 96, 26).split(" ").map((p) => Number(p.split(",")[1]));
    expect(ys[ys.length - 1]).toBeGreaterThan(ys[0]);  // SVG y grows downwards
    expect(sparkPoints([{ at: 0, fps: 30, drops: 0 }], 0, 96, 26)).toBe("");
    expect(sparkPoints(undefined, 0, 96, 26)).toBe("");
  });

  it("drop window and stale time are what the design says", () => {
    expect(DROP_WINDOW_MS).toBe(10_000);
    expect(STALE_MS).toBe(2000);
  });
});

describe("streaming tiles: numbers", () => {
  it("groups digits", () => {
    expect(groupDigits(171204)).toBe("171\u202f204");
    expect(groupDigits(37)).toBe("37");
    expect(groupDigits(null)).toBe("–");
  });
});
