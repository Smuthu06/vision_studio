import { describe, expect, it } from "vitest";
import { flashPercent, parseFlashComplete, parseFlashProgress, parseHealth } from "../core/flash";
import { readCommandReply } from "../core/vision";

describe("health check", () => {
  it("reads the backend's reply", () => {
    expect(parseHealth('{"application_active":false,"timestamp":"04-12-2026 06:14:30","healthy":false}', 1).level).toBe("stopped");
    const w = parseHealth('{"application_active":true,"timestamp":"04-12-2026 06:14:30","healthy":false}', 1);
    expect([w.level, w.active, w.healthy, w.timestamp]).toEqual(["workers", true, false, "04-12-2026 06:14:30"]);
    expect(parseHealth('{"application_active":true,"healthy":true}', 1).level).toBe("healthy");
    expect(parseHealth("garbage", 1).level).toBe("unreachable");
  });
});

describe("camera flashing", () => {
  it("reads progress with the key as specified (space before _written)", () => {
    const p = parseFlashProgress('{"number_of_bytes _written":23,"error_status":{"status":false,"code":0,"source":""},"total_byte":230,"read_response":[45,78]}');
    expect(p).toEqual({ written: 23, total: 230, error: null, readResponse: [45, 78] });
    expect(flashPercent(p)).toBeCloseTo(10);
    expect(parseFlashProgress('{"number_of_bytes_written":5,"total_byte":10}')?.written).toBe(5);
    expect(parseFlashProgress('{"number_of_bytes _written":5,"total_byte":10,"error_status":{"status":true,"code":7,"source":"I2C"}}')?.error).toBe("error 7 (I2C)");
    expect(flashPercent({ written: 0, total: 0, error: null, readResponse: [] })).toBeNull();
  });
  it("reads the completion", () => {
    expect(parseFlashComplete('{"completed?":true,"bytes_written":230}')).toEqual({ completed: true, written: 230 });
    expect(parseFlashComplete('{"completed?":false}')?.completed).toBe(false);
    expect(parseFlashComplete("{}")).toBeNull();
  });
  it("sendI2CFile replies: completed + Response", () => {
    const ok = readCommandReply('{"completed":true,"Response":[44]}');
    expect([ok.ok, ok.message]).toEqual([true, "completed · Response 0x2C (44)"]);
    expect(readCommandReply('{"completed":false,"Response":[]}').ok).toBe(false);
    expect(readCommandReply('{"completed":true,"Response":[44,255,"0x0A"]}').message).toBe("completed · Response 0x2C (44), 0xFF (255), 0x0A (10)");
    expect(readCommandReply('{"Camera Info":{"cameraModel":"SVS01"},"Path":"c:\\\\flash\\\\test.bin","status":"flashing started"}').message).toBe("flashing started");
  });
});
