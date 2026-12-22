/**
 * Image viewer (Open bench): live quality numbers and overlays for an RGBA frame.
 *
 * Everything works on the 8-bit RGBA pixels the viewer draws (the backend's 0xAARRGGBB image,
 * already in R, G, B, A order). Statistics use a sample grid (about 200 000 pixels), so a
 * 1920 × 1563 frame costs a few milliseconds; overlays touch every pixel of a copy.
 */

/** Luma (BT.601), 0–255. */
export const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/** Pixels at or above this (any channel) count as clipped; all channels at or below DARK as crushed. */
export const CLIP = 250;
export const DARK = 5;
export const HIST_BINS = 64;

export interface ImageStats {
  /** mean luma, 0–255 */
  mean: number;
  /** standard deviation of luma (global contrast) */
  contrast: number;
  /** share of sampled pixels with a channel ≥ CLIP, 0–1 */
  clipped: number;
  /** share of sampled pixels with every channel ≤ DARK, 0–1 */
  dark: number;
  /** variance of the Laplacian of luma on the sample grid: higher = sharper (compare like with like) */
  sharpness: number;
  /** HIST_BINS bins per channel, counts of sampled pixels */
  hist: { r: number[]; g: number[]; b: number[] };
  /** pixels sampled */
  samples: number;
}

/** Sample stride so that about `target` pixels are looked at. */
export function sampleStep(w: number, h: number, target = 200_000) {
  return Math.max(1, Math.floor(Math.sqrt((w * h) / target)));
}

export function imageStats(data: Uint8ClampedArray, w: number, h: number, step = sampleStep(w, h)): ImageStats {
  const bins = (n: number) => Math.min(HIST_BINS - 1, (n * HIST_BINS) >> 8);
  const hist = { r: new Array(HIST_BINS).fill(0), g: new Array(HIST_BINS).fill(0), b: new Array(HIST_BINS).fill(0) };
  let n = 0, sum = 0, sum2 = 0, clipped = 0, dark = 0;
  let lapN = 0, lapSum = 0, lapSum2 = 0;
  const L = (x: number, y: number) => { const i = (y * w + x) * 4; return luma(data[i], data[i + 1], data[i + 2]); };
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const l = luma(r, g, b);
      n++; sum += l; sum2 += l * l;
      if (r >= CLIP || g >= CLIP || b >= CLIP) clipped++;
      if (r <= DARK && g <= DARK && b <= DARK) dark++;
      hist.r[bins(r)]++; hist.g[bins(g)]++; hist.b[bins(b)]++;
      // Laplacian on the sample grid (neighbours `step` pixels away)
      if (x >= step && y >= step && x + step < w && y + step < h) {
        const lap = L(x - step, y) + L(x + step, y) + L(x, y - step) + L(x, y + step) - 4 * l;
        lapN++; lapSum += lap; lapSum2 += lap * lap;
      }
    }
  }
  const mean = n ? sum / n : 0;
  const lapMean = lapN ? lapSum / lapN : 0;
  return {
    mean,
    contrast: n ? Math.sqrt(Math.max(0, sum2 / n - mean * mean)) : 0,
    clipped: n ? clipped / n : 0,
    dark: n ? dark / n : 0,
    sharpness: lapN ? Math.max(0, lapSum2 / lapN - lapMean * lapMean) : 0,
    hist,
    samples: n,
  };
}

/**
 * A cheap fingerprint of a frame (sampled luma), to tell whether the image changes at all
 * (frozen-frame check). Equal fingerprints over time = the same picture.
 */
export function frameSignature(data: Uint8ClampedArray, w: number, h: number): number {
  const step = sampleStep(w, h, 4096);
  let hsh = 2166136261 >>> 0;
  for (let y = 0; y < h; y += step)
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      hsh = Math.imul(hsh ^ (data[i] + 3 * data[i + 1] + 7 * data[i + 2]), 16777619) >>> 0;
    }
  return hsh;
}

export interface Overlays {
  /** rule-of-thirds lines */
  grid: boolean;
  /** clipped pixels red, crushed pixels blue */
  clipping: boolean;
  /** strong edges (in focus) cyan */
  peaking: boolean;
}
export const NO_OVERLAYS: Overlays = { grid: false, clipping: false, peaking: false };

/** Edge strength (luma gradient, 0–255 scale) above which focus peaking marks a pixel. */
export const PEAK_LEVEL = 60;

/** A copy of the frame with the overlays drawn in (the original is not changed). */
export function withOverlays(data: Uint8ClampedArray, w: number, h: number, o: Overlays): Uint8ClampedArray {
  if (!o.grid && !o.clipping && !o.peaking) return data;
  const out = new Uint8ClampedArray(data);
  if (o.peaking) {
    const l = new Float32Array(w * h);
    for (let p = 0, i = 0; p < w * h; p++, i += 4) l[p] = luma(data[i], data[i + 1], data[i + 2]);
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const p = y * w + x;
        const gx = l[p + 1] - l[p - 1], gy = l[p + w] - l[p - w];
        if (Math.abs(gx) + Math.abs(gy) > PEAK_LEVEL) { const i = p * 4; out[i] = 0; out[i + 1] = 230; out[i + 2] = 255; }
      }
  }
  if (o.clipping)
    for (let i = 0; i < out.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (r >= CLIP || g >= CLIP || b >= CLIP) { out[i] = 255; out[i + 1] = 0; out[i + 2] = 0; }
      else if (r <= DARK && g <= DARK && b <= DARK) { out[i] = 0; out[i + 1] = 80; out[i + 2] = 255; }
    }
  if (o.grid) {
    const t = Math.max(1, Math.round(Math.min(w, h) / 600));
    const line = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 4; out[i] = 255; out[i + 1] = 255; out[i + 2] = 255; }
    };
    for (const f of [1 / 3, 2 / 3]) {
      const x = Math.round(w * f), y = Math.round(h * f);
      line(Math.max(0, x - (t >> 1)), 0, Math.min(w, x - (t >> 1) + t), h);
      line(0, Math.max(0, y - (t >> 1)), w, Math.min(h, y - (t >> 1) + t));
    }
  }
  return out;
}
