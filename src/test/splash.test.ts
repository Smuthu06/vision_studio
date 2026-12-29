import { describe, expect, it } from "vitest";
import { splashRest } from "../splash";

describe("loading screen", () => {
  it("is seen for a moment on a fast start, once per window", () => {
    expect(splashRest(300, false, false)).toBe(1400);
    expect(splashRest(5000, false, false)).toBe(0);
    expect(splashRest(300, true, false)).toBe(0);
    expect(splashRest(300, false, true)).toBe(0);
  });
});
