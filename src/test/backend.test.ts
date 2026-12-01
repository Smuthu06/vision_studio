import { describe, expect, it } from "vitest";
import { readReply } from "../ui/BackendLog";

describe("Start: reading the vision backend's reply", () => {
  it("accepts JSON replies and shows their message", () => {
    expect(readReply('{"status":"ok","message":"Tester configuration loaded"}')).toMatchObject({ accepted: true, message: "Tester configuration loaded" });
    expect(readReply('{"status":"OK"}')).toMatchObject({ accepted: true, message: "OK" });
    expect(readReply('{"loaded":true}')).toMatchObject({ accepted: true, message: "accepted" });
    expect(readReply('{"status":"ok"}').pretty).toBe('{\n  "status": "ok"\n}');
  });
  it("treats status error / failed / nok and ok|success = false as a refusal", () => {
    for (const r of ['{"status":"error","message":"Bit file not found"}', '{"status":"FAILED","message":"Bit file not found"}',
      '{"status":"NOK","error":"Bit file not found"}', '{"ok":false,"message":"Bit file not found"}', '{"success":false,"error":"Bit file not found"}'])
      expect(readReply(r)).toMatchObject({ accepted: false, message: expect.stringMatching(/Bit file not found|failed|nok/i) });
    expect(readReply('{"status":"rejected"}')).toMatchObject({ accepted: false, message: "rejected" });
  });
  it("accepts plain text and shows it (shortened)", () => {
    expect(readReply("loaded")).toMatchObject({ accepted: true, message: "loaded", pretty: "loaded" });
    expect(readReply("").message).toBe("(empty reply)");
    expect(readReply("x".repeat(200)).message).toHaveLength(118);
    expect(readReply("[1,2]")).toMatchObject({ accepted: true });
  });
});
