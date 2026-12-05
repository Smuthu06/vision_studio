/**
 * Run mode › Fault Injection (PassthroughMode). The faults come from the project camera model's
 * Fault Injection › Passthrough Faults.
 *
 *   vision.faultInjection.setEmbeddedLineFault
 *     {"cameraModel":"SVS","fault":{<one embedded line fault>},"enableFault":true}  → {}
 *   vision.faultInjection.setI2CFault
 *     {"cameraModel":"SVS","fault":[<I2C fault>, …],"enableFault":true}           → {}
 *
 * enableFault false (Disable) sends the same faults to switch them off again.
 */
import { CRC_ALGORITHMS, EL_FAULT_MODES, EL_OPERATIONS, I2C_ACK_NACK, I2C_COMMAND_TYPES, I2C_REG_MODES, VC_ALL, type IntOption, type Json } from "./schema";
import { parseLoose } from "./vision";

/** Key order of one embedded line fault, as the backend logs it. */
const EL_KEYS = ["faultName", "description", "virtualChannel", "mode", "faultValues", "dataIdentifier", "position", "length",
  "lineNumber", "crcAlgorithm", "crcPosition", "enableMipiCrcFault", "operation", "frameQuantity"];
const I2C_KEYS = ["faultName", "description", "slaveAdress", "i2cMode", "registerAdress", "commandType", "interceptAttempt",
  "faultValues", "setAckNack"];

const EL_DEFAULTS: Json = { description: "", virtualChannel: 0, mode: 0, faultValues: "00", dataIdentifier: 0x12, position: 0, length: 1,
  lineNumber: 0, crcAlgorithm: 0, crcPosition: 0, enableMipiCrcFault: false, operation: 0, frameQuantity: 0 };
const I2C_DEFAULTS: Json = { description: "", slaveAdress: 0, i2cMode: 1, registerAdress: "0000", commandType: 0, interceptAttempt: 255,
  faultValues: "00", setAckNack: 0 };

function shaped(f: Json, keys: string[], defaults: Json): Json {
  const out: Json = {};
  for (const k of keys) out[k] = f[k] ?? defaults[k] ?? "";
  for (const [k, v] of Object.entries(f)) if (!(k in out)) out[k] = v; // keys we don't know travel along
  return out;
}

export const elFaultPayload = (cameraModel: string, fault: Json, enableFault: boolean) =>
  ({ cameraModel, fault: shaped(fault, EL_KEYS, EL_DEFAULTS), enableFault });

export const i2cFaultPayload = (cameraModel: string, faults: Json[], enableFault: boolean) =>
  ({ cameraModel, fault: faults.map((f) => shaped(f, I2C_KEYS, I2C_DEFAULTS)), enableFault });

/** The backend's reply: {} (or any object without an error) is success. */
export function parseFaultReply(text: string): { ok: boolean; message: string } {
  const t = text.trim();
  if (!t) return { ok: true, message: "" };
  const j = parseLoose(t);
  if (!j || typeof j !== "object" || Array.isArray(j)) return { ok: false, message: `Unexpected reply: ${t.slice(0, 120)}` };
  const o = j as Record<string, unknown>;
  const code = typeof o.code === "number" ? o.code : null;
  const err = o.error ?? (o.status && /^(fail|failed|error)$/i.test(String(o.status)) ? o.message ?? o.status : undefined);
  if (err !== undefined && err !== null && err !== "" && err !== false) return { ok: false, message: String(err) };
  if (code !== null && (code < 200 || code > 299)) return { ok: false, message: String(o.message ?? `code ${code}`) };
  return { ok: true, message: String(o.message ?? "") };
}

// ---------------------------------------------------------------------------- display
const label = (opts: IntOption[], v: unknown) => opts.find(([n]) => n === v)?.[1] ?? (v === undefined || v === null ? "" : String(v));
const hex = (v: unknown, pad = 2) => (typeof v === "number" && Number.isInteger(v) ? `0x${v.toString(16).toUpperCase().padStart(pad, "0")}` : String(v ?? ""));
const hexStr = (v: unknown) => { const t = String(v ?? "").trim(); return t ? `0x${t.replace(/^0x/i, "").toUpperCase()}` : ""; };
const dec = (v: unknown) => (v === undefined || v === null ? "" : String(v));

export interface FaultField { label: string; value: string; wide?: boolean }

/** One embedded line fault as label / value pairs (numbers as the hardware shows them). */
export function elFaultFields(f: Json): FaultField[] {
  const vc = f.virtualChannel === VC_ALL ? "0xFF (all)" : hex(f.virtualChannel);
  return [
    { label: "Virtual Channel", value: vc },
    { label: "Data Identifier", value: hex(f.dataIdentifier) },
    { label: "Line Number", value: dec(f.lineNumber) },
    { label: "Position", value: hex(f.position) },
    { label: "Length", value: dec(f.length) },
    { label: "Mode", value: label(EL_FAULT_MODES, f.mode) },
    { label: "Fault Values", value: hexStr(f.faultValues), wide: true },
    { label: "CRC Algorithm", value: label(CRC_ALGORITHMS, f.crcAlgorithm) },
    { label: "CRC Position", value: hex(f.crcPosition) },
    { label: "MIPI CRC Fault", value: f.enableMipiCrcFault ? "Enabled" : "Off" },
    { label: "Operation", value: label(EL_OPERATIONS, f.operation) },
    { label: "Frame Quantity", value: f.frameQuantity === 0 ? "0 (indefinite)" : dec(f.frameQuantity) },
  ];
}

/** One I2C fault as label / value pairs. */
export function i2cFaultFields(f: Json): FaultField[] {
  return [
    { label: "Slave Address", value: hex(f.slaveAdress) },
    { label: "I2C Mode", value: label(I2C_REG_MODES, f.i2cMode) },
    { label: "Command Type", value: label(I2C_COMMAND_TYPES, f.commandType) },
    { label: "Register Address", value: hexStr(f.registerAdress) },
    { label: "Fault Values", value: hexStr(f.faultValues) },
    { label: "Intercept Attempt", value: f.interceptAttempt === 255 ? "255 (all)" : dec(f.interceptAttempt) },
    { label: "Set ACK / NACK", value: label(I2C_ACK_NACK, f.setAckNack) },
  ];
}
