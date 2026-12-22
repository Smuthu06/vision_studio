import { describe, expect, it } from "vitest";
import { CLIP, HIST_BINS, frameSignature, imageStats, sampleStep, withOverlays } from "../core/imageStats";
import { powerLocked } from "../ui/RunPanels";

/** An RGBA image filled by fn(x, y) → [r, g, b]. */
function img(w: number, h: number, fn: (x: number, y: number) => [number, number, number]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = fn(x, y); d.set([r, g, b, 255], (y * w + x) * 4); }
  return d;
}

describe("image statistics (viewer)", () => {
  it("measures a flat grey image", () => {
    const s = imageStats(img(40, 30, () => [128, 128, 128]), 40, 30);
    expect(s.mean).toBeCloseTo(128, 3);
    expect(s.contrast).toBeCloseTo(0, 3);
    expect(s.clipped).toBe(0);
    expect(s.dark).toBe(0);
    expect(s.sharpness).toBeCloseTo(0, 3);
    expect(s.samples).toBe(1200);
    expect(s.hist.r).toHaveLength(HIST_BINS);
    expect(s.hist.g[32]).toBe(1200);
  });

  it("counts clipped and crushed pixels", () => {
    // left half white, right half black
    const s = imageStats(img(20, 10, (x) => (x < 10 ? [255, 255, 255] : [0, 0, 0])), 20, 10);
    expect(s.clipped).toBeCloseTo(0.5, 5);
    expect(s.dark).toBeCloseTo(0.5, 5);
    expect(s.contrast).toBeGreaterThan(100);
  });

  it("finds a sharp pattern sharper than a blurred one", () => {
    const sharp = imageStats(img(64, 64, (x, y) => (((x >> 2) + (y >> 2)) % 2 ? [230, 230, 230] : [20, 20, 20])), 64, 64);
    const soft = imageStats(img(64, 64, (x) => { const v = 20 + (210 * x) / 63; return [v, v, v]; }), 64, 64);
    expect(sharp.sharpness).toBeGreaterThan(soft.sharpness * 10);
  });

  it("samples big frames instead of reading every pixel", () => {
    expect(sampleStep(1920, 1563)).toBe(3);
    expect(sampleStep(320, 240)).toBe(1);
  });

  it("tells a changing image from a frozen one", () => {
    const a = img(64, 48, (x, y) => [x * 3, y * 4, 90]);
    const b = img(64, 48, (x, y) => [x * 3, y * 4, 90]);
    const c = img(64, 48, (x, y) => [x * 3 + 10, y * 4, 90]);
    expect(frameSignature(a, 64, 48)).toBe(frameSignature(b, 64, 48));
    expect(frameSignature(a, 64, 48)).not.toBe(frameSignature(c, 64, 48));
  });
});

describe("viewer overlays", () => {
  it("leaves the frame alone without overlays", () => {
    const d = img(9, 9, () => [100, 100, 100]);
    expect(withOverlays(d, 9, 9, { grid: false, clipping: false, peaking: false })).toBe(d);
  });

  it("paints clipped pixels red and crushed pixels blue, on a copy", () => {
    const d = img(2, 1, (x) => (x === 0 ? [CLIP, 10, 10] : [0, 0, 0]));
    const o = withOverlays(d, 2, 1, { grid: false, clipping: true, peaking: false });
    expect([...o.slice(0, 3)]).toEqual([255, 0, 0]);
    expect([...o.slice(4, 7)]).toEqual([0, 80, 255]);
    expect([...d.slice(0, 3)]).toEqual([CLIP, 10, 10]);
  });

  it("draws the thirds and marks strong edges", () => {
    const d = img(30, 30, (x) => (x < 15 ? [0, 0, 0] : [200, 200, 200]));
    const grid = withOverlays(d, 30, 30, { grid: true, clipping: false, peaking: false });
    expect([...grid.slice((5 * 30 + 10) * 4, (5 * 30 + 10) * 4 + 3)]).toEqual([255, 255, 255]);   // x = 10 (one third)
    const peak = withOverlays(d, 30, 30, { grid: false, clipping: false, peaking: true });
    expect([...peak.slice((5 * 30 + 15) * 4, (5 * 30 + 15) * 4 + 3)]).toEqual([0, 230, 255]);     // the edge
    expect([...peak.slice((5 * 30 + 5) * 4, (5 * 30 + 5) * 4 + 3)]).toEqual([0, 0, 0]);          // flat area
  });
});

describe("camera power and PoC Mode", () => {
  it("is switched by the bench only with PoC Mode Internal", () => {
    expect(powerLocked("Internal")).toBeUndefined();
    expect(powerLocked(" internal ")).toBeUndefined();
    expect(powerLocked("Auxiliary")).toMatch(/PoC Mode is Auxiliary/);
    expect(powerLocked("None")).toMatch(/only with PoC Mode Internal/);
    expect(powerLocked(undefined)).toMatch(/not set/);
  });
});
