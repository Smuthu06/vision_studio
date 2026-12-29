import { buildQuery as q1, failed as isFailed, frameQuery as fq, logModel } from "../core/measurements";
import { describe, expect, it } from "vitest";
import {
  QUERY_TOPIC, buildQuery, errorCountView, failed, hex, parseMetadata, parseQueryReply, queryPayload, registerView,
  sensorLimits, signalName, temperatureView, timeMs, transactionView,
} from "../core/measurements";
import { TOPIC } from "../core/vision";

// rows as in "CTP DuckDB log format"
const registerRow = {
  uuid: "BCC5C0D2-1325-48EF-9A19-03E02154217B", timestamp: "2026-10-29 10:09:14.593291",
  measurement_type: "CH0_FRAME_COUNTER_None", measurement_value: 51.0, status: "Passed", units: "", socket_id: 0,
  dut_id: "CH0", device: "CH0", serial_number: "", attachments: "", record: "I2C_RegisterMonitor", measurement_template: "",
  row_counter: 1783863,
  metadata: JSON.stringify({ command: "0x6D 0x81 0xC0", response: "0x33", config: { Mode: "Read", "Slave Address": 109, "Register(s)": [129, 192],
    Mask: 0, Expectation: 0, "Error String": "FRAME_COUNTER", "Link Options": "None", "Bit Mode": "16-Bit", "Read Bytes": 1 } }),
};
const transactionRow = {
  uuid: "", timestamp: "2026-10-29 10:19:15.67633", measurement_type: "MSIL_SVC_CH0_I2C_Transaction", measurement_value: 0.0,
  status: "Skipped", units: "", socket_id: 0, dut_id: "CH0", device: "CH0", serial_number: "", attachments: "",
  record: "I2C_Transaction", measurement_template: "", row_counter: 2385437,
  // double-encoded
  metadata: JSON.stringify(JSON.stringify({ "slave address": 108, registers: [77, 38], "read data": 77, timestamp: "2026-10-29T10:19:15.676330Z", mode: "Read",
    raw_data: [{ "Start Flag": true, "End Flag": false, Data: 582, "Data Lenght": 12, Event: 1, Error: 0, timestamp: 2377811.4584 }] })),
};

describe("measurement log (I2C worker tabs)", () => {
  it("queries one channel and record, newest first", () => {
    expect(QUERY_TOPIC).toBe(TOPIC.queryMeasurements);
    expect(buildQuery("front", "temperature", 500)).toBe(
      "SELECT * FROM measurement_data WHERE device = 'front' AND record = 'I2C_Temperature' ORDER BY timestamp DESC LIMIT 500;");
    expect(buildQuery("CH0", "registers", null)).toBe(
      "SELECT * FROM measurement_data WHERE device = 'CH0' AND record = 'I2C_RegisterMonitor' ORDER BY timestamp DESC;");
    expect(buildQuery("it's", "transactions", 10)).toContain("device = 'it''s'");
    expect(queryPayload("SELECT 1;")).toEqual({ query: "SELECT 1;", return_data: true });
  });

  it("reads the reply rows, with JSON and double-encoded metadata", () => {
    const rows = parseQueryReply(JSON.stringify([registerRow, transactionRow]));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ type: "CH0_FRAME_COUNTER_None", value: 51, status: "Passed", device: "CH0", rowCounter: 1783863 });
    expect(rows[0].metadata.response).toBe("0x33");
    expect(rows[1].metadata["read data"]).toBe(77);
    // the dummy reply of the specification: "unit" and "socket_ID"
    expect(parseQueryReply('[{"uuid":"dd","timestamp":"dd","measurement_type":"dd","measurement_value":5,"status":"passed","socket_ID":0,'
      + '"dut_id":"ff","device":"ff","serial_number":"dd","attachments":"","record":"Frame_Measurement","metadata":"","unit":"d","measurement_template":""}]')[0])
      .toMatchObject({ units: "d", value: 5, metadata: {} });
    expect(parseQueryReply('{"code":200,"data":[]}')).toEqual([]);
    expect(() => parseQueryReply('{"status":"error","message":"no such table"}')).toThrow("no such table");
    expect(parseMetadata({ a: 1 })).toEqual({ a: 1 });
    expect(parseMetadata("not json")).toEqual({});
  });

  it("shows the four views like the bench PC", () => {
    const [reg, tr] = parseQueryReply(JSON.stringify([registerRow, transactionRow]));
    expect(transactionView(tr)).toEqual({ timestamp: "2026-10-29T10:19:15.676330Z", command: "0x6C 0x4D 0x26", operation: "Read", output: "0x4D", status: "Skipped" });
    expect(registerView(reg)).toEqual({ timestamp: "2026-10-29T10:09:14.593291", command: "0x6D 0x81 0xC0", output: "0x33", error: "FRAME_COUNTER", status: "Passed" });
    expect(errorCountView({ ...reg, value: 3 }).count).toBe(3);
    expect(hex(5)).toBe("0x5");
    expect(hex(218)).toBe("0xDA");
    expect(signalName("CH0_FRAME_COUNTER_None", "CH0")).toBe("FRAME_COUNTER_None");
    expect(signalName("__Height", "")).toBe("Height");
    expect(failed("Passed;Failed")).toBe(true);
    expect(failed("Passed")).toBe(false);
  });

  it("takes temperature limits from the row, else from the configured sensor", () => {
    const [t] = parseQueryReply(JSON.stringify([{ ...registerRow, record: "I2C_Temperature", measurement_type: "CH0_PMIC_TEMP", measurement_value: 41.5,
      units: "C", metadata: { command: "0x35 0x10", response: "0x29" } }]));
    const limits = sensorLimits({ temperature_monitor: [{ Description: "PMIC_TEMP", "Min Limit": -40, "Max Limit": 105 }] });
    expect(temperatureView(t, limits)).toMatchObject({ sensor: "PMIC_TEMP", actual: 41.5, min: -40, max: 105, command: "0x35 0x10", output: "0x29", units: "C" });
    const [t2] = parseQueryReply(JSON.stringify([{ ...registerRow, record: "I2C_Temperature", measurement_type: "CH0_X", measurement_value: 30,
      metadata: { config: { "Min Limit": 0, "Max Limit": 90, Description: "Imager" } } }]));
    expect(temperatureView(t2, limits)).toMatchObject({ min: 0, max: 90, error: "Imager" });
    expect(timeMs("2026-10-29 10:09:14.5")).toBe(Date.UTC(2026, 9, 29, 10, 9, 14, 500));
  });
});

describe("several camera models in one log", () => {
  const cams = [{ name: "SVC1", channels: [{ name: "Front" }, { name: "Rear" }] }, { name: "Capture_Camera", channels: [{ name: "Front" }] }];
  it("names the camera model in a query only when the channel name occurs twice", () => {
    expect(logModel(cams, "SVC1", "Front")).toBe("SVC1");
    expect(logModel(cams, "SVC1", "Rear")).toBeUndefined();
    expect(q1("Front", "temperature", 5, "SVC1")).toBe("SELECT * FROM measurement_data WHERE device = 'Front' AND starts_with(measurement_type, 'SVC1_Front_') AND record = 'I2C_Temperature' ORDER BY timestamp DESC LIMIT 5;");
    expect(fq("Front", "FPS", "O'B")).toContain("starts_with(measurement_type, 'O''B_Front_') AND record = 'Frame_Measurement' AND units = 'FrameRate'");
  });
  it("takes camera model and channel off the measurement name", () => {
    expect(signalName("SVC1_Front_EL Frame Counter", "Front")).toBe("EL Frame Counter");
    expect(signalName("Capture_Camera_Front_PMIC_TEMP", "Front")).toBe("PMIC_TEMP");
    expect(signalName("Other", "Front")).toBe("Other");
  });
  it("every status but Passed, Skipped and OK is a failure", () => {
    for (const s of ["Failed", "Timeout", "Passed;Failed", "error"]) expect(isFailed(s)).toBe(true);
    for (const s of ["Passed", "pass", "SKIPPED", "ok", "", "Passed;Passed"]) expect(isFailed(s)).toBe(false);
  });
});
