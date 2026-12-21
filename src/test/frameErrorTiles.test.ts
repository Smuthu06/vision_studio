import { describe, expect, it } from "vitest";
import { channelFailure, errorType, localTime, mergeFrameErrors, parseFrameErrors, summarizeChannel } from "../core/frameErrors";

const reply = (ch: string, rows: [string, string, string][]) =>
  JSON.stringify({ "Reply Data": rows.map(([t, e, m]) => ({ timeStamp: t, Error: e, Message: m })), channel: ch });

describe("frame error tiles", () => {
  const rows = mergeFrameErrors([
    parseFrameErrors(reply("Front", [
      ["2026-07-30T11:34:33.465Z", "CRC Error:", "26 ocurrencies"],
      ["2026-07-30T11:34:34.465Z", "Frame Drop:", "27 ocurrencies"],
      ["2026-07-30T11:34:35.465Z", "CRC Error:", "28 ocurrencies"],
    ]), "Front"),
    parseFrameErrors(reply("Rear", [["2026-07-30T11:34:36.465Z", "Line Count Error", "1 ocurrency"]]), "Rear"),
  ]);

  it("reads the error type", () => {
    expect(errorType("CRC Error: 26 ocurrencies")).toBe("CRC Error");
    expect(errorType("Line Count Error")).toBe("Line Count Error");
    expect(errorType("")).toBe("Error");
  });

  it("groups one channel's errors by type, most frequent first, latest kept", () => {
    const s = summarizeChannel(rows, "Front");
    expect(s.count).toBe(3);
    expect(s.rows.map((r) => r.error)).toEqual(["CRC Error: 28 ocurrencies", "Frame Drop: 27 ocurrencies", "CRC Error: 26 ocurrencies"]);
    expect(s.types.map((t) => [t.type, t.count])).toEqual([["CRC Error", 2], ["Frame Drop", 1]]);
    expect(s.types[0].latest.error).toBe("CRC Error: 28 ocurrencies");
  });

  it("ties: the more recent type first", () => {
    const r = mergeFrameErrors([parseFrameErrors(reply("A", [["2026-07-30T10:00:00Z", "B:", "x"], ["2026-07-30T10:00:05Z", "C:", "y"]]), "A")]);
    expect(summarizeChannel(r, "A").types.map((t) => t.type)).toEqual(["C", "B"]);
  });

  it("a channel without errors is empty", () => {
    expect(summarizeChannel(rows, "Left")).toEqual({ count: 0, rows: [], types: [] });
    expect(summarizeChannel([], "Front").count).toBe(0);
  });

  it("finds a channel's failure", () => {
    expect(channelFailure(["Front: no responders", "Rear: timeout"], "Rear")).toBe("timeout");
    expect(channelFailure(["Front: no responders"], "Fr")).toBeNull();
  });

  it("shows the local time only", () => {
    // in the PC's own time zone (not only whole hours from UTC: India is UTC+5:30, Nepal +5:45)
    const d = new Date("2026-07-30T11:34:36.465Z"), p = (n: number) => String(n).padStart(2, "0");
    expect(localTime(rows[0])).toBe(`${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`);
    expect(localTime({ timestamp: "garbage", time: NaN, error: "", channel: "" })).toBe("garbage");
  });
});
