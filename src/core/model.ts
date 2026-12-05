/**
 * Configuration tree model: node types, allowed children, JSON (de)serialisation
 * and validation.  Pure TypeScript – the UI only consumes these functions.
 *
 * Every node owns `params`: its JSON body exactly as it appears in the file,
 * minus keys represented by child nodes.  Unknown keys are preserved.
 */
import {
  BIT_MODES, BYTE_ORDERS, CRC_ALGORITHMS, DEFAULT_SCHEMA_VERSION, EL_FAULT_MODES,
  EL_OPERATIONS, ERROR, FEATURES, FEATURE_DATALOGGER, FEATURE_FAULTINJECTION, FRAME_OUTPUT_NAMES,
  GPIO_DIRECTIONS, GPIO_PINS, HW_KEY_CAPTURE, HW_KEY_PASSTHROUGH, I2C_ACK_NACK, I2C_COMMAND_TYPES,
  FI_KEYS_PASSTHROUGH, FI_KEY_REACTION, I2C_REG_MODES, RA_OPERATORS, RA_WORKER_LABELS, RA_WORKERS, LINK_OPTIONS, MODE_CAPTURE, MODE_PASSTHROUGH, MONITOR_MODES, PACKET_FORMATS, PROJECT_MODES,
  RE_AUTHOR, RE_DATE, RE_EMAIL, RE_PROJECT_NAME, RE_SEMVER, RE_VERSION, SERIAL_CHANNEL_MAX, VC_ALL, VC_MAX,
  VC_NAME_SUGGESTIONS, WARNING, checkRecord, getPath, isInt, isNum, isRealDate, ordered, todayDDMMYYYY,
  checkValue, FEATURE_EMC, I2C_WORKER_OPTIONS, isEmpty, isRequired, POC_MODES, SI_CHANNELS, SO_CHANNELS, SO_CSI_LANES,
  STREAMING_MODES, TESTER_CHANNELS, type FieldSpec, type Json, type Severity, type TableSpec,
} from "./schema";
import { exportTester, importCameraTester, schemaIssues } from "./ctpTester";
import {
  cascadeHardware, defaultCatalog, defaultHardware, inCatalog, missingHint, optionsFor, projectModeFeatures, resolveSpec,
  SOURCE_INFO, withOptionCache, type Catalog,
} from "./catalog";

export type NodeType =
  | "project" | "modes" | "mode" | "cameras" | "camera" | "hardware" | "hwCapture" | "hwPassthrough"
  | "frames" | "vc" | "fault" | "reactionAnalysis" | "reactionRule" | "passthroughFaults" | "monitoring"
  | "tester" | "testerMode" | "testerCamera" | "testerChannel" | "i2cWorker" | "testerVc" | "frameAnalysisWorker" | "testerFusa"
  | "testerFault" | "testerElFault" | "testerI2cFault";

/** Which configuration a document is: decided by its root node. */
export type DocKind = "project" | "tester";
export const docKind = (root: CNode): DocKind => (root.type === "tester" ? "tester" : "project");

export type IconName =
  | "project" | "modes" | "mode" | "camera" | "cameras" | "hardware" | "chip" | "film" | "vc" | "fault" | "gauge"
  | "gpio" | "stream" | "inject" | "ic" | "tester" | "testerMode" | "testerCamera" | "fusa";

export interface CNode {
  id: string;
  type: NodeType;
  params: Json;
  children: CNode[];
  jsonKey?: string;     // hw entries: original key ("CaptureMode" / "passthroughMode")
  unknown?: Json[];     // hardware container: unrecognised entries (preserved)
}

export interface Issue {
  severity: Severity;
  message: string;
  nodeId: string;
  field?: string;
  table?: string;       // table id: params path, e.g. "frameOutput[1].embeddedLine[0].info"
  row?: number;
  column?: string;
}

export interface ChildOption {
  label: string;
  type: NodeType;
  icon: IconName;
  description: string;
  enabled: boolean;
  reason?: string;
  create: () => CNode;
}

export class LoadError extends Error {}

let seq = 0;
export const newId = () => `n${Date.now().toString(36)}${(++seq).toString(36)}`;
export function mk(type: NodeType, params?: Json, children: CNode[] = [], extra: Partial<CNode> = {}): CNode {
  return { id: newId(), type, params: params === undefined ? DEFS[type].defaultParams() : structuredClone(params), children, ...extra };
}

/** Index of a tree for parent / ancestor lookups. */
export class TreeIndex {
  byId = new Map<string, CNode>();
  parent = new Map<string, CNode | null>();
  constructor(public root: CNode) {
    const visit = (n: CNode, p: CNode | null) => {
      this.byId.set(n.id, n);
      this.parent.set(n.id, p);
      n.children.forEach((c) => visit(c, n));
    };
    visit(root, null);
  }
  get(id: string | null | undefined) { return id ? this.byId.get(id) : undefined; }
  parentOf(n: CNode) { return this.parent.get(n.id) ?? null; }
  path(n: CNode): CNode[] {
    const out: CNode[] = [];
    let cur: CNode | null = n;
    while (cur) { out.unshift(cur); cur = this.parent.get(cur.id) ?? null; }
    return out;
  }
  ancestor(n: CNode, type: NodeType): CNode | null {
    let cur = this.parent.get(n.id) ?? null;
    while (cur && cur.type !== type) cur = this.parent.get(cur.id) ?? null;
    return cur;
  }
  siblings(n: CNode): CNode[] {
    const p = this.parentOf(n);
    return p ? p.children.filter((c) => c !== n && c.type === n.type) : [];
  }
}

export const findChild = (n: CNode, type: NodeType) => n.children.find((c) => c.type === type);
export function* walk(n: CNode): Generator<CNode> {
  yield n;
  for (const c of n.children) yield* walk(c);
}

function uniqueName(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  let i = 2;
  while (taken.has(`${base}_${i}`)) i++;
  return `${base}_${i}`;
}

// --------------------------------------------------------------------------
// Table specs
// --------------------------------------------------------------------------
const ADDR: Partial<FieldSpec> = { kind: "int", min: 0, max: 255, hex: true };

export const GPIO_TABLE: TableSpec = {
  key: "gpioRouting", title: "GPIO Routing", docId: "gpio", icon: "gpio", addLabel: "Add Route", itemName: "Route",
  help: "Backplane GPIO routing for ECU-to-camera communication.",
  columns: [
    { key: "direction", label: "Direction", kind: "enum", options: GPIO_DIRECTIONS, default: GPIO_DIRECTIONS[0], help: "SO to SI = Serializer Output to Serializer Input", width: 120 },
    { key: "serialChannel", label: "Channel", kind: "int", min: 0, max: SERIAL_CHANNEL_MAX, default: 0, help: "Serial link channel (0–3)", width: 90 },
    { key: "source", label: "Source", kind: "enum", options: GPIO_PINS, default: GPIO_PINS[0], help: "FPGA source pin", width: 110 },
    { key: "destination", label: "Destination", kind: "enum", options: GPIO_PINS, default: GPIO_PINS[0], help: "FPGA destination pin", width: 110 },
  ],
  factory: (rows) => {
    const last = rows[rows.length - 1];
    const ch = last && isInt(last.serialChannel) ? last.serialChannel : 0;
    const used = new Set(rows.filter((r) => r && typeof r === "object").map((r) => `${r.serialChannel}|${r.source}`));
    const pin = GPIO_PINS.find((p) => !used.has(`${ch}|${p}`)) ?? GPIO_PINS[0];
    return { direction: GPIO_DIRECTIONS[0], serialChannel: ch, source: pin, destination: pin };
  },
};

export function autoGpioRoutes(params: Json, channel = 0, direction = GPIO_DIRECTIONS[0]): number {
  if (!Array.isArray(params.gpioRouting)) params.gpioRouting = [];
  const rows: Json[] = params.gpioRouting;
  const used = new Set(rows.filter((r) => r && typeof r === "object").map((r) => `${r.serialChannel}|${r.source}`));
  let added = 0;
  for (const pin of GPIO_PINS) {
    if (!used.has(`${channel}|${pin}`)) {
      rows.push({ direction, serialChannel: channel, source: pin, destination: pin });
      added++;
    }
  }
  return added;
}

export const FRAME_OUTPUT_TABLE: TableSpec = {
  key: "frameOutput", title: "Frame Outputs", docId: "frameOutput", icon: "stream", addLabel: "Add Output", itemName: "Output",
  help: "Stream layouts transmitted over this virtual channel.",
  columns: [
    { key: "name", label: "Name", suggestions: FRAME_OUTPUT_NAMES, default: "Image", help: "Stream name: Image, Header, Metadata", width: 130 },
    { key: "dataIdentifier", label: "Data ID", kind: "hexstr", min: 0, max: 0x3f, hex: true, default: "0x2A", help: "MIPI CSI-2 data type identifier (0x00–0x3F)", width: 150, source: "dataTypes" },
    { key: "dataFormat", label: "Format", kind: "enum", options: PACKET_FORMATS, default: "raw16", width: 100, source: "imageFormats", strict: true },
    { key: "xSize", label: "Width", kind: "int", min: 1, max: 16384, default: 1920, help: "Horizontal resolution (pixels)", width: 90 },
    { key: "ySize", label: "Height", kind: "int", min: 1, max: 16384, default: 1080, help: "Vertical resolution (lines)", width: 90 },
  ],
  factory: (rows) => {
    const names = new Set(rows.map((r) => r?.name));
    if (!names.has("Image")) return { name: "Image", dataIdentifier: "0x2A", dataFormat: "raw16", xSize: 1920, ySize: 1080 };
    const last = rows[rows.length - 1] ?? {};
    return { name: "Header", dataIdentifier: "0x12", dataFormat: "raw8", xSize: last.xSize ?? 1920, ySize: 1 };
  },
};

export const EMBEDDED_LINE_TABLE: TableSpec = {
  key: "embeddedLine", title: "Embedded Lines", docId: "embeddedLine", icon: "stream", addLabel: "Add Line", itemName: "Line",
  columns: [
    { key: "lineNumber", label: "Line #", kind: "int", min: 0, default: 0, width: 80 },
    { key: "tag_included", label: "Tag Included", kind: "bool", default: false, width: 100 },
    { key: "byte_order", label: "Byte Order", kind: "enum", options: BYTE_ORDERS, default: BYTE_ORDERS[0], help: "Spelling 'Little Indian' is kept as defined by the schema", width: 130 },
  ],
  factory: (rows) => {
    const nums = rows.map((r) => r?.lineNumber).filter(isInt);
    return { lineNumber: nums.length ? Math.max(...nums) + 1 : 0, tag_included: false, byte_order: BYTE_ORDERS[0], info: [] };
  },
};

export const EMBEDDED_INFO_TABLE: TableSpec = {
  key: "info", title: "Line Fields", docId: "embeddedInfo", addLabel: "Add Field", itemName: "Field",
  columns: [
    { key: "name", label: "Name", default: "", help: "e.g. Frame Counter", width: 160 },
    { key: "offset", label: "Offset", kind: "int", min: 0, default: 0, help: "Byte offset within the line", width: 80 },
    { key: "length", label: "Length", kind: "int", min: 1, default: 1, help: "Field length in bytes", width: 80 },
    { key: "Formula", label: "Formula", required: false, default: "", help: "Optional conversion formula", width: 140 },
  ],
};

export const EL_FAULT_TABLE: TableSpec = {
  key: "embeddedLine", title: "Embedded Line Injection", docId: "elFault", primary: ["faultName", "virtualChannel", "lineNumber", "position", "length", "mode", "faultValues", "operation"], icon: "inject", addLabel: "Add Fault", itemName: "EL fault",
  help: "Corrupt specific bytes inside the CSI-2 embedded line (e.g. over-temperature injection).",
  columns: [
    { key: "faultName", label: "Fault Name", default: "", width: 180 },
    { key: "description", label: "Description", required: false, default: "", width: 160 },
    { key: "virtualChannel", label: "VC", kind: "int", min: 0, max: VC_ALL, default: 0, help: "Target virtual channel (0–15), or 255 (0xFF) for all virtual channels", width: 60 },
    { key: "dataIdentifier", label: "Data ID", kind: "int", min: 0, max: 0x3f, default: 0x12, help: "Embedded line data identifier (decimal or 0x-hex)", width: 80 },
    { key: "lineNumber", label: "Line #", kind: "int", min: 0, default: 0, width: 70 },
    { key: "position", label: "Position", kind: "int", min: 0, default: 0, help: "Byte start index within the line", width: 80 },
    { key: "length", label: "Length", kind: "int", min: 1, default: 1, help: "Corrupted byte count", width: 70 },
    { key: "mode", label: "Mode", kind: "intenum", intOptions: EL_FAULT_MODES, default: 0, width: 120 },
    { key: "faultValues", label: "Fault Values", kind: "hexstr", default: "00", help: "Hex payload to write", width: 100 },
    { key: "crcAlgorithm", label: "CRC", kind: "intenum", intOptions: CRC_ALGORITHMS, default: 0, width: 110 },
    { key: "crcPosition", label: "CRC Pos.", kind: "int", min: 0, default: 0, width: 80 },
    { key: "enableMipiCrcFault", label: "MIPI CRC Fault", kind: "bool", default: false, width: 110 },
    { key: "operation", label: "Operation", kind: "intenum", intOptions: EL_OPERATIONS, default: 0, width: 140 },
    { key: "frameQuantity", label: "Frames", kind: "int", min: 0, default: 0, help: "Duration in frames (0 = indefinite)", width: 80 },
  ],
  factory: (rows) => ({
    faultName: `EL_Fault_${rows.length + 1}`, description: "", virtualChannel: 0, dataIdentifier: 0x12, lineNumber: 0,
    position: 0, length: 1, mode: 0, faultValues: "00", crcAlgorithm: 0, crcPosition: 0, enableMipiCrcFault: false,
    operation: 0, frameQuantity: 0,
  }),
};

export const I2C_FAULT_TABLE: TableSpec = {
  key: "i2c", title: "I2C Injection", docId: "i2cFault", primary: ["faultName", "slaveAdress", "i2cMode", "registerAdress", "commandType", "faultValues"], icon: "ic", addLabel: "Add Fault", itemName: "I2C fault",
  help: "Intercept SerDes or sensor I2C transactions.",
  columns: [
    { key: "faultName", label: "Fault Name", default: "", width: 200 },
    { key: "description", label: "Description", required: false, default: "", width: 220 },
    { key: "slaveAdress", label: "Slave Addr.", ...ADDR, default: 0, help: "7-bit / 8-bit slave I2C address", width: 90 } as FieldSpec,
    { key: "i2cMode", label: "Register Width", kind: "intenum", intOptions: I2C_REG_MODES, default: 1, width: 150 },
    { key: "registerAdress", label: "Register", kind: "hexstr", default: "0000", help: "Hex register address", width: 90 },
    { key: "commandType", label: "Command", kind: "intenum", intOptions: I2C_COMMAND_TYPES, default: 0, width: 100 },
    { key: "interceptAttempt", label: "Intercept #", kind: "int", min: 0, max: 255, default: 255, help: "Trigger count (255 = all)", width: 90 },
    { key: "faultValues", label: "Fault Values", kind: "hexstr", default: "00", help: "Corrupted payload byte(s)", width: 100 },
    { key: "setAckNack", label: "ACK/NACK", kind: "intenum", intOptions: I2C_ACK_NACK, default: 0, width: 130 },
  ],
  factory: (rows) => ({
    faultName: `I2C_Fault_${rows.length + 1}`, description: "", slaveAdress: 0, i2cMode: 1, registerAdress: "0000",
    commandType: 0, interceptAttempt: 255, faultValues: "00", setAckNack: 0,
  }),
};

const REG_LIST: Partial<FieldSpec> = { kind: "intlist", min: 0, max: 255, hex: true, default: [0, 0], width: 120 };

export const REGISTER_MONITOR_TABLE: TableSpec = {
  key: "register_monitor", title: "Register Monitor", docId: "registerMonitor", primary: ["Slave Address", "Register(s)", "Mask", "Expectation", "Link Options", "Bit Mode"], icon: "ic", addLabel: "Add Monitor", itemName: "Register monitor",
  columns: [
    { key: "Mode", label: "Mode", kind: "enum", options: MONITOR_MODES, default: "Read", width: 80 },
    { key: "Slave Address", label: "Slave Addr.", ...ADDR, default: 0x51, width: 90 } as FieldSpec,
    { key: "Register(s)", label: "Register(s)", ...REG_LIST, help: "Register address bytes, e.g. 0x00, 0x13" } as FieldSpec,
    { key: "Mask", label: "Mask", ...ADDR, default: 0, width: 70 } as FieldSpec,
    { key: "Expectation", label: "Expect", ...ADDR, default: 0, width: 70 } as FieldSpec,
    { key: "Error String", label: "Error String", required: false, default: "", width: 260 },
    { key: "Link Options", label: "Link", kind: "enum", options: LINK_OPTIONS, default: "Link A", width: 90 },
    { key: "Bit Mode", label: "Bit Mode", kind: "enum", options: BIT_MODES, default: "16-Bit", width: 90 },
    { key: "Read Bytes", label: "Read Bytes", kind: "int", min: 1, max: 8, default: 1, width: 90 },
  ],
};

export const ERROR_COUNT_TABLE: TableSpec = {
  key: "error_count", title: "Error Counters", docId: "errorCount", icon: "ic", addLabel: "Add Counter", itemName: "Error counter",
  columns: [
    { key: "Mode", label: "Mode", kind: "enum", options: MONITOR_MODES, default: "Read", width: 80 },
    { key: "Slave Address", label: "Slave Addr.", ...ADDR, default: 0x51, width: 90 } as FieldSpec,
    { key: "Register(s)", label: "Register(s)", ...REG_LIST } as FieldSpec,
    { key: "Mask", label: "Mask", ...ADDR, default: 0, width: 70 } as FieldSpec,
    { key: "Error Description", label: "Error Description", required: false, default: "", width: 300 },
    { key: "Link Options", label: "Link", kind: "enum", options: LINK_OPTIONS, default: "Link A", width: 90 },
  ],
};

export const TEMPERATURE_MONITOR_TABLE: TableSpec = {
  key: "temperature_monitor", title: "Temperature Monitor", docId: "temperatureMonitor", primary: ["Slave Address", "Register(s)_IntegerBit", "Register(s)_FractionBit", "Min Limit", "Max Limit", "Link Options"], icon: "gauge", addLabel: "Add Sensor", itemName: "Temperature monitor",
  columns: [
    { key: "Mode", label: "Mode", kind: "enum", options: MONITOR_MODES, default: "Read", width: 80 },
    { key: "Slave Address", label: "Slave Addr.", ...ADDR, default: 0x35, width: 90 } as FieldSpec,
    { key: "Register(s)_IntegerBit", label: "Integer Reg(s)", ...REG_LIST } as FieldSpec,
    { key: "Register(s)_FractionBit", label: "Fraction Reg(s)", ...REG_LIST } as FieldSpec,
    { key: "Min Limit", label: "Min °C", kind: "float", default: -40, width: 80 },
    { key: "Max Limit", label: "Max °C", kind: "float", default: 125, width: 80 },
    { key: "Value", label: "Value", kind: "float", default: 0, width: 70 },
    { key: "Description", label: "Description", required: false, default: "", width: 260 },
    { key: "Link Options", label: "Link", kind: "enum", options: LINK_OPTIONS, default: "Link A", width: 90 },
  ],
};

/** A new tester channel: the next free bench channel, with its I2C worker. */
function makeTesterChannel(cam: CNode, mode?: Json): CNode {
  const used = new Set(cam.children.map((c) => c.params.channel));
  const passthrough = /^passthrough/i.test(String(mode ?? ""));
  const channel = (passthrough ? SI_CHANNELS : TESTER_CHANNELS).find((c) => !used.has(c)) ?? TESTER_CHANNELS[0];
  const out = SO_CHANNELS.find((c) => !cam.children.some((x) => x.params.outputChannel === c)) ?? SO_CHANNELS[0];
  return mk("testerChannel", { ...DEFS.testerChannel.defaultParams(), channel, channelName: channel, outputChannel: out, outputChannelName: out },
    [mk("i2cWorker", DEFS.i2cWorker.defaultParams())]);
}

// --------------------------------------------------------------------------
// Node definitions
// --------------------------------------------------------------------------
/** Fault Injection sub-nodes, one per mode. */
const FAULT_SUBNODES = [
  { type: "reactionAnalysis", mode: MODE_CAPTURE },
  { type: "passthroughFaults", mode: MODE_PASSTHROUGH },
] as const;

/** Reaction analysis: trigger (what is injected) and expectation (what must follow), field by field. */
const RA_WORKER: Partial<FieldSpec> = { kind: "enum", options: RA_WORKERS, optionLabels: RA_WORKER_LABELS };
const RA_OPERATOR: Partial<FieldSpec> = { kind: "enum", options: RA_OPERATORS };
const raFields = (side: "trigger" | "expectation", title: string): FieldSpec[] => [
  { key: `${side}.source_worker`, label: "Source Worker", ...RA_WORKER, group: title,
    help: side === "trigger" ? "Worker where the trigger is injected" : "Worker where the expectation is monitored" } as FieldSpec,
  { key: `${side}.parameter_name`, label: "Parameter Name", group: title, help: "Parameter of the source worker",
    suggestions: side === "trigger" ? RA_TRIGGER_PARAMS : RA_EXPECT_PARAMS } as FieldSpec,
  { key: `${side}.operator`, label: "Operator", ...RA_OPERATOR, group: title,
    help: side === "trigger" ? "How the value starts the trigger" : "How the value is matched" } as FieldSpec,
  { key: `${side}.value`, label: "Comparison Value", group: title, help: "I2C: slave address, register address, data – e.g. 0x90,0x2E,0x0E; EML: offset,length,value",
    placeholder: "e.g. 0x90,0x2E,0x0E" },
  side === "trigger"
    ? { key: "trigger.trigger_data", label: "Trigger Data (I2C trigger)", required: false, multiline: true, group: title,
      help: "I2C transactions that trigger the fault, one per line: slave address, register address, data", placeholder: "0x90,0x2E,0x0E" }
    : { key: "expectation.timeout_ms", label: "Timeout (ms)", kind: "int", min: 0, group: title, help: "Waiting time for the expectation check" },
];
const RA_TRIGGER_PARAMS = ["Write_Payload", "GPIO_Trigger", "FPS"];
const RA_EXPECT_PARAMS = ["Read_Payload", "GPIO_Monitor", "FPS"];

function makeReactionRule(ra: CNode): CNode {
  const taken = new Set(ra.children.map((c) => c.params.faultName));
  return mk("reactionRule", { ...DEFS.reactionRule.defaultParams(), faultName: uniqueName("Rule", taken) });
}

export interface NodeDef {
  type: NodeType;
  title: string;
  addLabel?: string;
  icon: IconName;
  description: string;
  fields?: FieldSpec[];
  tables?: TableSpec[];
  tableLayout?: "stack" | "tabs";
  childTypes?: NodeType[];
  singleton?: boolean;     // at most one per parent (default true)
  deletable?: boolean;     // default true
  duplicable?: boolean;
  jsonOrder?: string[];
  defaultParams: () => Json;
  label?: (n: CNode) => string;
  summary?: (n: CNode) => string;
  create?: (parent: CNode, idx: TreeIndex, catalog: Catalog) => CNode;
  childOptions?: (n: CNode, idx: TreeIndex, catalog: Catalog) => ChildOption[];
  checks?: (n: CNode, idx: TreeIndex) => Issue[];
}

/** CaptureMode: the board only receives (deserializer). PassthroughMode: deserializer and serializer, both required. */
const hwFields = (passthrough: boolean): FieldSpec[] => [
  { key: "manufacture", label: "Manufacturer", help: "Hardware vendor, e.g. NationalInstruments", source: "manufacturers" },
  { key: "model", label: "Board Model", help: "PXIe FPGA frame grabber / SerDes interface board, e.g. NI1487", source: "models" },
  { key: "deserializer", label: "Deserializer IC", required: true, help: "Receiver deserializer chip on the interface board", placeholder: "e.g. DES_IC_PART_B", source: "hwDeserializers" },
  ...(passthrough ? [{ key: "serializer", label: "Serializer IC", required: true, placeholder: "e.g. SER_IC_PART_A", source: "hwSerializers",
    help: "Transmitter serializer towards the ECU – mandatory in PassthroughMode" } as FieldSpec] : []),
];

const VC_DEFAULT_NAMES: Record<number, string> = { 0: "Front", 1: "Rear", 2: "Left", 3: "Right" };
export function makeVc(number: number, packetFormat = "raw16"): CNode {
  const out = FRAME_OUTPUT_TABLE.factory!([]);
  out.dataFormat = typeof packetFormat === "string" && packetFormat ? packetFormat : "raw16";
  return mk("vc", { virtualChannelNumber: number, virtualChannelName: VC_DEFAULT_NAMES[number] ?? "VC", fps: { max: 30.1, min: 29.9 }, frameOutput: [out] });
}
const nextVcNumber = (frames: CNode): number | null => {
  const used = new Set(frames.children.map((c) => c.params.virtualChannelNumber));
  for (let n = 0; n <= VC_MAX; n++) if (!used.has(n)) return n;
  return null;
};

/**
 * Is `feature` enabled in any project mode? (case-insensitive)
 * In a tester configuration: in the project JSON the tester refers to (pass the catalog with its ctx).
 */
export function featureEnabled(idx: TreeIndex, feature: string, catalog?: Catalog): boolean {
  const f = feature.toLowerCase();
  const sets = idx.root.type === "tester"
    ? [...projectModeFeatures(catalog?.ctx?.project?.root).values()]
    : [...projectModes(idx).values()].map((x) => [...x]);
  return sets.some((feats) => feats.some((x) => String(x).toLowerCase() === f));
}

/**
 * The record used to look up dropdown options for a node: its params plus, for tester
 * camera models, the tester mode they belong to (`$mode`) – the project hardware differs per mode.
 */
/** Fields of a node that apply below its tester mode (FieldSpec.showInMode). */
export function fieldsInMode(fields: readonly FieldSpec[], n: CNode, idx: TreeIndex): FieldSpec[] {
  if (!fields.some((f) => f.showInMode)) return [...fields];
  const mode = String((n.type === "testerMode" ? n : idx.ancestor(n, "testerMode"))?.params.mode ?? "");
  return fields.filter((f) => !f.showInMode || f.showInMode.toLowerCase() === mode.toLowerCase());
}

/** IO density of a bit file from its name: FPGA_8IN_… → 8in, FPGA_4IN4OUT_… → 4in/4out, FPGA_4IN_… → 4in. */
export function bitFileDeviceMode(name: string): string | undefined {
  const m = /FPGA_(\d+)IN(?:(\d+)OUT)?_/i.exec(name);
  return m ? (m[2] ? `${m[1]}in/${m[2]}out` : `${m[1]}in`) : undefined;
}

export function optionRecord(n: CNode, idx: TreeIndex): Json {
  if (!["testerCamera", "testerChannel", "testerVc"].includes(n.type)) return n.params;
  const cam = n.type === "testerCamera" ? n : idx.ancestor(n, "testerCamera");
  return { ...n.params, $mode: idx.ancestor(n, "testerMode")?.params.mode, $cameraModel: cam?.params.cameraModel };
}

export function projectModes(idx: TreeIndex): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const modes = idx.root.type === "project" ? findChild(idx.root, "modes") : undefined;
  for (const m of modes?.children ?? []) out.set(m.params.mode, new Set(Array.isArray(m.params.features) ? m.params.features : []));
  return out;
}

const issue = (severity: Severity, message: string, n: CNode, extra: Partial<Issue> = {}): Issue =>
  ({ severity, message, nodeId: n.id, ...extra });

export const DEFS: Record<NodeType, NodeDef> = {
  project: {
    type: "project", title: "Project", icon: "project", deletable: false,
    description: "Project metadata for the camera test bench configuration.",
    childTypes: ["modes", "cameras"],
    fields: [
      { key: "project", label: "Project Name", pattern: RE_PROJECT_NAME, hint: "may only contain letters, digits and underscores", help: "e.g. ADAS_Vision_Project_Sample" },
      { key: "version", label: "Version", pattern: RE_VERSION, hint: "must have the form V.<major>.<minor>.<patch>, e.g. V.1.0.0", help: "Format V.x.y.z, e.g. V.1.0.0" },
      { key: "author", label: "Author", pattern: RE_AUTHOR, hint: "must be a short name (e.g. smuthusa) or a full name with single spaces (e.g. Muthu Samy)", help: "Short name or full name, e.g. smuthusa or Muthu Samy", placeholder: "Short name or full name" },
      { key: "emailAddress", label: "Email Address", pattern: RE_EMAIL, hint: "must have the form name@domain.com (e.g. abc.yu@xyz.com)", help: "Email address, e.g. abc.yu@xyz.com", placeholder: "abc.yu@xyz.com" },
      { key: "date", label: "Date", pattern: RE_DATE, hint: "must be DD/MM/YYYY or DD-MM-YYYY", help: "Creation / revision date (DD-MM-YYYY or DD/MM/YYYY)" },
      { key: "schemaVersion", label: "Schema Version", pattern: RE_SEMVER, hint: "must be a semantic version, e.g. 1.0.0", help: "Schema specification version (default 1.0.0)" },
    ],
    jsonOrder: ["author", "emailAddress", "version", "date", "project", "projectModes", "cameraModels", "schemaVersion"],
    defaultParams: () => ({ author: "", emailAddress: "", version: "V.1.0.0", date: todayDDMMYYYY(), project: "New_Project", schemaVersion: DEFAULT_SCHEMA_VERSION }),
    label: (n) => String(n.params.project || "(unnamed project)"),
    checks: (n) => {
      const out: Issue[] = [];
      const d = n.params.date;
      if (typeof d === "string" && RE_DATE.test(d) && !isRealDate(d)) out.push(issue(ERROR, `Date '${d}' is not a valid calendar date`, n, { field: "date" }));
      // Missing sections are not validation issues – the build guide tracks what is left to add.
      return out;
    },
  },

  modes: {
    type: "modes", title: "Project Modes", icon: "modes", childTypes: ["mode"],
    description: "Operational test bench modes enabled for this project.",
    defaultParams: () => ({}),
    summary: (n) => n.children.map((c) => c.params.mode).join(", ") || "empty",
    childOptions: (n) => {
      const present = new Set(n.children.map((c) => c.params.mode));
      return PROJECT_MODES.map((m) => ({
        label: `Add ${m}`, type: "mode" as NodeType, icon: "mode" as IconName, enabled: !present.has(m),
        reason: present.has(m) ? "already present" : undefined,
        description: m === MODE_CAPTURE ? "Camera → frame grabber capture" : "Camera ↔ bench ↔ ECU routing",
        create: () => mk("mode", { mode: m, features: [FEATURE_DATALOGGER] }),
      }));
    },
  },

  mode: {
    type: "mode", title: "Mode", icon: "mode", singleton: false,
    description: "Operational hardware routing mode. DataLogger logs frame data to disk; FaultInjection enables controlled error injection.",
    fields: [
      { key: "mode", label: "Mode", kind: "enum", options: PROJECT_MODES, help: "CaptureMode: DUT → frame grabber. PassthroughMode: camera ↔ ECU routed through the bench." },
      { key: "features", label: "Features", kind: "multi", options: FEATURES, required: false, help: "Bench features enabled in this mode", source: "features", strict: true },
    ],
    jsonOrder: ["mode", "features"],
    defaultParams: () => ({ mode: MODE_CAPTURE, features: [FEATURE_DATALOGGER] }),
    label: (n) => String(n.params.mode || "Mode"),
    summary: (n) => (Array.isArray(n.params.features) && n.params.features.length ? n.params.features.join(", ") : "no features"),
    checks: (n, idx) => {
      const out: Issue[] = [];
      const mode = n.params.mode;
      if (idx.siblings(n).some((s) => s.params.mode === mode)) out.push(issue(ERROR, `Mode '${mode}' is defined more than once`, n, { field: "mode" }));
      return out;
    },
  },

  cameras: {
    type: "cameras", title: "Camera Models", icon: "cameras", childTypes: ["camera"],
    description: "Device Under Test (DUT) camera models configured in this project.",
    defaultParams: () => ({}),
    summary: (n) => `${n.children.length} camera model(s)`,
  },

  camera: {
    type: "camera", title: "Camera Model", icon: "camera", singleton: false, duplicable: true,
    description: "Device Under Test (DUT) camera hardware.",
    childTypes: ["hardware", "frames", "fault", "monitoring"],
    fields: [
      { key: "model", label: "Model", help: "Camera model identifier, e.g. ADAS_Camera_Model_A" },
      { key: "packetFormat", label: "Packet Format", kind: "enum", options: PACKET_FORMATS, help: "MIPI CSI-2 raw packet encoding", source: "imageFormats", strict: true },
      { key: "imager", label: "Imager", help: "Sensor IC model, e.g. SENSOR_MODEL_X", placeholder: "e.g. SENSOR_MODEL_X", source: "imagers" },
      { key: "operatingVoltage", label: "Operating Voltage (V)", kind: "float", min: 1, max: 48, help: "Nominal supply voltage, 1.0–48.0 V" },
      { key: "serializer", label: "Serializer IC", help: "Camera serializer IC part number", placeholder: "e.g. SER_IC_PART_A", source: "serializers" },
      // EMC parameters: editable only when a project mode enables EMCfeature
      { key: "imagerAddress", label: "Imager I2C Address", kind: "int", min: 0, max: 255, hex: true, help: "Sensor I2C slave address (0–255), decimal or 0x-hex", requiresFeature: FEATURE_EMC },
      { key: "eeprom.Lenght", label: "EEPROM Length", kind: "int", min: 0, help: "Calibration EEPROM length (schema key 'Lenght')", requiresFeature: FEATURE_EMC },
      { key: "eeprom.Address", label: "EEPROM Address(es)", kind: "intlist", min: 0, hex: true, help: "Comma separated list, e.g. 0x50, 0x51", placeholder: "e.g. 0x50, 0x51", requiresFeature: FEATURE_EMC },
      { key: "eepromHashRegAddress", label: "Hash Register Address", kind: "int", min: 0, hex: true, help: "Hash register start address", requiresFeature: FEATURE_EMC },
      { key: "lenghtHash", label: "Hash Length (bytes)", kind: "int", min: 0, help: "Byte length of calibration hash (schema key 'lenghtHash')", requiresFeature: FEATURE_EMC },
    ],
    jsonOrder: ["model", "packetFormat", "imager", "operatingVoltage", "serializer", "eeprom", "imagerAddress",
      "eepromHashRegAddress", "lenghtHash", "hw", "frameInformation", "faultInjection", "i2c_monitoring"],
    defaultParams: () => ({ model: "Camera_Model", packetFormat: "raw16", imager: "", operatingVoltage: 12, serializer: "",
      eeprom: { Lenght: 0, Address: [] }, imagerAddress: 0, eepromHashRegAddress: 0, lenghtHash: 0 }),
    label: (n) => String(n.params.model || "(unnamed camera)"),
    summary: (n) => {
      const vcs = findChild(n, "frames")?.children.length ?? 0;
      return [n.params.packetFormat, n.params.imager, `${vcs} VC`].filter(Boolean).join(" · ");
    },
    create: (parent) => {
      const taken = new Set(parent.children.map((c) => c.params.model));
      // a new camera model always has its Hardware and Frame Information nodes
      return mk("camera", { ...DEFS.camera.defaultParams(), model: uniqueName("Camera_Model", taken) },
        [mk("hardware", {}, [], { unknown: [] }), mk("frames", {})]);
    },
    checks: (n, idx) => {
      const out: Issue[] = [];
      const model = n.params.model;
      if (model && idx.siblings(n).some((s) => s.params.model === model)) out.push(issue(ERROR, `Camera model '${model}' is defined more than once`, n, { field: "model" }));
      const modes = projectModes(idx);
      const hw = findChild(n, "hardware");
      if (modes.has(MODE_CAPTURE) && !(hw && findChild(hw, "hwCapture")))
        out.push(issue(WARNING, "CaptureMode is enabled but this camera has no Capture Hardware", n));
      if (modes.has(MODE_PASSTHROUGH) && !(hw && findChild(hw, "hwPassthrough")))
        out.push(issue(WARNING, "PassthroughMode is enabled but this camera has no Passthrough Hardware", n));
      const frames = findChild(n, "frames");
      if (!frames || !frames.children.length) out.push(issue(WARNING, "No virtual channels defined (add Frame Information)", n));
      return out;
    },
  },

  hardware: {
    type: "hardware", title: "Hardware", icon: "hardware", childTypes: ["hwCapture", "hwPassthrough"],
    description: "Mode-specific FPGA boards and serializer/deserializer pairings.",
    defaultParams: () => ({}),
    summary: (n) => n.children.map((c) => DEFS[c.type].title).join(", ") || "empty",
    checks: (n) => (n.unknown ?? []).map((e) => issue(WARNING, `Unrecognised hardware entry '${Object.keys(e).join(", ")}' is preserved but not editable`, n)),
  },

  hwCapture: {
    type: "hwCapture", title: "Capture Hardware", icon: "chip",
    description: "FPGA frame grabber used in CaptureMode (deserializer only; no serializer).",
    fields: hwFields(false),
    jsonOrder: ["manufacture", "model", "deserializer"],
    defaultParams: () => defaultHardware(defaultCatalog(), false),
    label: (n) => (n.params.model ? `Capture Hardware (${n.params.model})` : "Capture Hardware"),
    summary: (n) => [n.params.manufacture, n.params.model, n.params.deserializer].filter(Boolean).join(" · "),
    create: (_parent, _idx, catalog) => mk("hwCapture", defaultHardware(catalog, false), [], { jsonKey: HW_KEY_CAPTURE }),
  },

  hwPassthrough: {
    type: "hwPassthrough", title: "Passthrough Hardware", icon: "chip",
    description: "SerDes interface board used in PassthroughMode (camera ↔ bench ↔ ECU). A serializer is mandatory; GPIO routing maps backplane pins for ECU-to-camera communication.",
    fields: hwFields(true),
    tables: [GPIO_TABLE],
    jsonOrder: ["manufacture", "model", "serializer", "deserializer", "gpioRouting"],
    defaultParams: () => ({ ...defaultHardware(defaultCatalog(), true), gpioRouting: [] }),
    label: (n) => (n.params.model ? `Passthrough Hardware (${n.params.model})` : "Passthrough Hardware"),
    summary: (n) => [n.params.manufacture, n.params.model, `${(n.params.gpioRouting ?? []).length} GPIO routes`].filter(Boolean).join(" · "),
    create: (parent, idx, catalog) => {
      const cam = idx.get(parent.id) ? idx.ancestor(parent, "camera") : null;
      const params = { ...defaultHardware(catalog, true, cam?.params.serializer), gpioRouting: [] };
      const cap = findChild(parent, "hwCapture");
      if (cap && cap.params.manufacture === params.manufacture && cap.params.model === params.model && cap.params.deserializer)
        params.deserializer = cap.params.deserializer;
      return mk("hwPassthrough", params, [], { jsonKey: HW_KEY_PASSTHROUGH });
    },
    checks: (n, idx) => {
      const out = serializerCheck(n, idx);
      const routes = n.params.gpioRouting;
      if (!Array.isArray(routes)) return out;
      const src = new Map<string, number>(), dst = new Map<string, number>();
      routes.forEach((r: Json, i: number) => {
        if (!r || typeof r !== "object") return;
        const ks = `${r.serialChannel}|${r.direction}|${r.source}`, kd = `${r.serialChannel}|${r.direction}|${r.destination}`;
        if (src.has(ks)) out.push(issue(ERROR, `Route ${i + 1}: ${r.source} on channel ${r.serialChannel} is already routed by route ${src.get(ks)! + 1}`, n, { table: "gpioRouting", row: i, column: "source" }));
        else src.set(ks, i);
        if (dst.has(kd)) out.push(issue(WARNING, `Route ${i + 1}: destination ${r.destination} on channel ${r.serialChannel} is also driven by route ${dst.get(kd)! + 1}`, n, { table: "gpioRouting", row: i, column: "destination" }));
        else dst.set(kd, i);
      });
      return out;
    },
  },

  frames: {
    type: "frames", title: "Frame Information", icon: "film", childTypes: ["vc"],
    description: "MIPI CSI-2 virtual channels (VC0–VC15) output by the SerDes link.",
    defaultParams: () => ({}),
    summary: (n) => `${n.children.length} virtual channel(s)`,
    childOptions: (n, idx) => {
      const num = nextVcNumber(n);
      const cam = idx.get(n.id) ? idx.ancestor(n, "camera") : null;
      return [{
        label: "Add Virtual Channel", type: "vc", icon: "vc", enabled: num !== null,
        reason: num === null ? "all 16 virtual channels in use" : undefined,
        description: num !== null ? `Next free: VC${num}` : "",
        create: () => makeVc(nextVcNumber(n) ?? 0, cam?.params.packetFormat ?? "raw16"),
      }];
    },
  },

  vc: {
    type: "vc", title: "Virtual Channel", icon: "vc", singleton: false, duplicable: true,
    description: "MIPI CSI-2 virtual channel output by the SerDes link and the streams it carries.",
    fields: [
      { key: "virtualChannelNumber", label: "Virtual Channel #", kind: "int", min: 0, max: VC_MAX, help: "MIPI CSI-2 virtual channel index (0–15)" },
      { key: "virtualChannelName", label: "Name", suggestions: VC_NAME_SUGGESTIONS, help: "Friendly identifier, e.g. Front" },
      { key: "fps.min", label: "FPS Min", kind: "float", min: 0.01, max: 1000, help: "Lower acceptable frame-rate boundary" },
      { key: "fps.max", label: "FPS Max", kind: "float", min: 0.01, max: 1000, help: "Upper acceptable frame-rate boundary" },
    ],
    tables: [FRAME_OUTPUT_TABLE],
    jsonOrder: ["virtualChannelNumber", "virtualChannelName", "fps", "frameOutput"],
    defaultParams: () => makeVc(0).params,
    label: (n) => (n.params.virtualChannelName ? `VC${n.params.virtualChannelNumber} (${n.params.virtualChannelName})` : `VC${n.params.virtualChannelNumber}`),
    summary: (n) => {
      const fps = n.params.fps ?? {};
      const outs = Array.isArray(n.params.frameOutput) ? n.params.frameOutput : [];
      return [`${fps.min}–${fps.max} fps`, outs.map((o: Json) => `${o?.name} ${o?.xSize}×${o?.ySize}`).join(", ")].filter(Boolean).join(" · ");
    },
    checks: (n, idx) => vcChecks(n, idx),
  },

  fault: {
    type: "fault", title: "Fault Injection", icon: "fault",
    description: "Faults per mode: Reaction Analysis rules in CaptureMode, embedded-line and I2C faults in PassthroughMode.",
    childTypes: ["reactionAnalysis", "passthroughFaults"],
    jsonOrder: [FI_KEY_REACTION, ...FI_KEYS_PASSTHROUGH],
    defaultParams: () => ({}),
    summary: (n) => n.children.map((c) => DEFS[c.type].title).join(", ") || "empty",
    // a new Fault Injection gets the sub-node of every mode the project has
    create: (parent, idx) => {
      const modes = idx.get(parent.id) ? projectModes(idx) : new Map();
      return mk("fault", {}, FAULT_SUBNODES.filter((f) => modes.has(f.mode)).map((f) => mk(f.type, DEFS[f.type].defaultParams())));
    },
    childOptions: (n, idx) => FAULT_SUBNODES.map((f) => {
      const has = !!findChild(n, f.type), mode = projectModes(idx).has(f.mode);
      return {
        label: `Add ${DEFS[f.type].title}`, type: f.type, icon: DEFS[f.type].icon, enabled: !has && mode,
        reason: has ? "already added" : !mode ? `the project has no ${f.mode}` : undefined,
        description: `Faults for ${f.mode}`,
        create: () => mk(f.type, DEFS[f.type].defaultParams()),
      };
    }),
    checks: (n, idx) => {
      const modes = projectModes(idx);
      return FAULT_SUBNODES.filter((f) => findChild(n, f.type) && !modes.has(f.mode))
        .map((f) => issue(WARNING, `${DEFS[f.type].title} is for ${f.mode}, which the project does not have`, n));
    },
  },

  reactionAnalysis: {
    type: "reactionAnalysis", title: "Reaction Analysis", icon: "inject", childTypes: ["reactionRule"],
    description: "CaptureMode faults: rules that inject a trigger and check how the camera reacts (expectation).",
    defaultParams: () => ({}),
    summary: (n) => `${n.children.length} rule(s)`,
    childOptions: (n) => [{
      label: "Add Reaction Analysis Rule", type: "reactionRule", icon: "inject", enabled: true,
      description: "Trigger + expectation",
      create: () => makeReactionRule(n),
    }],
  },

  reactionRule: {
    type: "reactionRule", title: "Reaction Analysis Rule", icon: "inject", singleton: false, duplicable: true,
    description: "One reaction analysis rule: inject a trigger through a worker, then check the expectation on a worker within the timeout.",
    fields: [
      { key: "faultName", label: "Name", help: "Name of the reaction analysis rule", pattern: /\S/, hint: "must not be blank" },
      { key: "description", label: "Description", required: false, help: "What the rule checks" },
      ...raFields("trigger", "Trigger"),
      ...raFields("expectation", "Expectation"),
    ],
    jsonOrder: ["faultName", "description", "trigger", "expectation"],
    defaultParams: () => ({
      faultName: "Rule", description: "",
      trigger: { source_worker: "I2C Worker", parameter_name: "Write_Payload", operator: "Equal to", value: "", trigger_data: "" },
      expectation: { source_worker: "I2C Worker", parameter_name: "Read_Payload", operator: "Equal to", value: "", timeout_ms: 0 },
    }),
    label: (n) => String(n.params.faultName || "(unnamed rule)"),
    summary: (n) => [n.params.trigger?.source_worker, "→", n.params.expectation?.source_worker].filter(Boolean).join(" "),
    checks: (n, idx) => reactionRuleChecks(n, idx),
  },

  passthroughFaults: {
    type: "passthroughFaults", title: "Passthrough Faults", icon: "inject",
    description: "PassthroughMode faults: corruption of CSI-2 embedded lines and interception of I2C transactions on the camera ↔ ECU link.",
    tables: [EL_FAULT_TABLE, I2C_FAULT_TABLE], tableLayout: "tabs",
    jsonOrder: ["embeddedLine", "i2c"],
    defaultParams: () => ({ embeddedLine: [], i2c: [] }),
    summary: (n) => `${(n.params.embeddedLine ?? []).length} embedded-line, ${(n.params.i2c ?? []).length} I2C`,
    checks: (n, idx) => faultChecks(n, idx),
  },

  // ------------------------------------------------------------------ tester configuration
  // Parameter names follow the CTP tester schema (tester_configuration.schema.json, see ctpTester.ts).
  tester: {
    type: "tester", title: "Tester", icon: "tester", deletable: false,
    description: "Tester configuration (cameraTester): the bench set-up used to test the camera models of one project configuration.",
    childTypes: ["testerMode"],
    fields: [
      { key: "applicationName", label: "Application Name", pattern: RE_PROJECT_NAME, hint: "may only contain letters, digits and underscores", help: "Name of the tester application, e.g. Nissan_ADAS_8MP_TESTER" },
      { key: "version", label: "Version", pattern: RE_VERSION, hint: "must have the form V.<major>.<minor>.<patch>, e.g. V.1.0.0", help: "Format V.x.y.z, e.g. V.1.0.0" },
      { key: "author", label: "Author", pattern: RE_AUTHOR, hint: "must be a short name (e.g. smuthusa) or a full name with single spaces (e.g. Muthu Samy)", help: "Short name or full name, e.g. smuthusa or Muthu Samy", placeholder: "Short name or full name" },
      { key: "emailAddress", label: "Email Address", pattern: RE_EMAIL, hint: "must have the form name@domain.com (e.g. abc.yu@xyz.com)", help: "Email address, e.g. abc.yu@xyz.com", placeholder: "abc.yu@xyz.com" },
      { key: "date", label: "Date", pattern: RE_DATE, hint: "must be DD/MM/YYYY or DD-MM-YYYY", help: "Creation / revision date (DD/MM/YYYY or DD-MM-YYYY)" },
      { key: "project", label: "Project Configuration", help: "The project JSON (in the project configuration folder) whose modes and camera models this tester uses; saved as project { name, version }", source: "projectFiles", strict: true, embedded: "project" },
    ],
    jsonOrder: ["author", "emailAddress", "date", "applicationName", "version", "project"],
    defaultParams: () => ({ applicationName: "New_Tester", version: "V.1.0.0", author: "", emailAddress: "", date: todayDDMMYYYY(), project: "" }),
    label: (n) => String(n.params.applicationName || "(unnamed tester)"),
    summary: (n) => [n.params.project, `${n.children.length} mode(s)`].filter(Boolean).join(" · "),
    childOptions: (n, _idx, catalog) => {
      const { values, unknown } = optionsFor("projectModes", catalog, {});
      const used = new Set(n.children.map((c) => c.params.mode));
      const free = values.filter((m) => !used.has(m));
      const enabled = unknown || free.length > 0;
      return [{
        label: "Add Mode", type: "testerMode", icon: "testerMode", enabled,
        reason: enabled ? undefined : values.length ? "every mode of the project is already added" : "the selected project has no modes",
        description: free.length ? `Next: ${free[0]}` : "A mode of the selected project, with its camera models",
        create: () => mk("testerMode", { mode: free[0] ?? "", multipleDisplay: false }),
      }];
    },
    checks: (n) => {
      const out: Issue[] = [];
      const d = n.params.date;
      if (typeof d === "string" && RE_DATE.test(d) && !isRealDate(d)) out.push(issue(ERROR, `Date '${d}' is not a valid calendar date`, n, { field: "date" }));
      return out;
    },
  },

  testerMode: {
    type: "testerMode", title: "Mode", icon: "testerMode", singleton: false,
    description: "A test mode (CaptureMode or PassthroughMode) of the selected project, and the camera models tested in it. Its features and hardware info are taken from the project when saving.",
    childTypes: ["testerCamera"],
    fields: [
      { key: "mode", label: "Mode", help: "Mode from the selected project configuration", source: "projectModes", strict: true },
      { key: "multipleDisplay", label: "Multiple Display", kind: "bool", required: false, help: "CaptureMode: the backend shows the images in its own pop-up windows (multiple_display); Vision Studio then neither switches nor reads the image display", showIf: FEATURE_EMC, showInMode: "CaptureMode" },
    ],
    jsonOrder: ["mode", "multipleDisplay"],
    defaultParams: () => ({ mode: "", multipleDisplay: false }),
    label: (n) => String(n.params.mode || "(select a mode)"),
    summary: (n) => `${n.children.length} camera model(s)`,
    childOptions: (n, idx, catalog) => [{
      label: "Add Camera Model", type: "testerCamera", icon: "testerCamera", enabled: true,
      description: "A camera model of the project on this bench",
      create: () => DEFS.testerCamera.create!(n, idx, catalog),
    }],
    checks: (n, idx) => {
      const out: Issue[] = [];
      const mode = n.params.mode;
      if (mode && idx.siblings(n).some((s) => s.params.mode === mode)) out.push(issue(ERROR, `Mode '${mode}' is defined more than once`, n, { field: "mode" }));
      if (mode && !["CaptureMode", "PassthroughMode"].includes(mode))
        out.push(issue(ERROR, `The tester schema only knows CaptureMode and PassthroughMode, not '${mode}'`, n, { field: "mode" }));
      return out;
    },
  },

  testerCamera: {
    type: "testerCamera", title: "Camera Model", icon: "testerCamera", singleton: false, duplicable: true,
    description: "One camera model of the project on this bench. Imager, packet format, serializer, operating voltage and the EMC values are taken from the project when saving; FPGA defaults from Settings.",
    fields: [
      { key: "cameraModel", label: "Camera Model", help: "Camera model from the selected project configuration", source: "projectCameras", strict: true },
      { key: "name", label: "Camera Model Name", pattern: /\S/, hint: "must not be blank", help: "Logical name of this camera model on the bench; shown in the tree", placeholder: "e.g. Front_Camera" },
      { key: "manufacturer", label: "Device Manufacturer", help: "Hardware manufacturer configured for this camera model in the project", source: "projectManufacturers", strict: true },
      { key: "deviceModel", label: "Device Model", help: "Capture card model configured for this camera model in the project, e.g. NI1487", source: "projectDeviceModels", strict: true },
      { key: "deviceMode", label: "Device Mode", help: "IO density configuration: 8in, 4in/4out or 4in (list in Settings › Device modes)", source: "deviceModes", strict: true },
      { key: "deviceResource", label: "Device Resource", help: "PXI chassis resource address, e.g. PXI1Slot2", placeholder: "e.g. PXI1Slot2" },
      { key: "fpgaBitFile", label: "Bit File", help: "FPGA bit file (.lvbitx) from the fpga_bitfile folder; saved with its full path", source: "bitfiles", strict: true },
      { key: "dataloggerCommands", label: "Datalogger Configuration", required: false, help: "Datalogger configuration (.json) from the datalogger_configuration folder; saved with its full path", source: "dataloggers", strict: true },
      { key: "fpgaBoardName", label: "FPGA Board Defaults", help: "FPGA board (Settings › FPGA board defaults); its values are saved as fpgaDefaults", source: "boardDefaults", strict: true, embedded: "fpgaDefaults" },
    ],
    childTypes: ["testerChannel", "testerFusa", "testerFault"],
    childOptions: (n, idx) => {
      const passthrough = /^passthrough/i.test(String(idx.ancestor(n, "testerMode")?.params.mode ?? ""));
      const pool = passthrough ? SI_CHANNELS : TESTER_CHANNELS;
      const free = pool.filter((c) => !n.children.some((x) => x.params.channel === c));
      return [{
        label: passthrough ? "Add Channel Pair" : "Add Channel", type: "testerChannel", icon: "stream", enabled: free.length > 0,
        reason: free.length ? undefined : passthrough ? "all inputs SI0–SI7 are used" : "all 16 channels (SI0–SI7, SO0–SO7) are used",
        description: free.length ? `Next: ${free[0]}${passthrough ? " → SO output" : ""} – with an I2C worker` : "A bench channel used by this camera model",
        create: () => makeTesterChannel(n, idx.ancestor(n, "testerMode")?.params.mode),
      }];
    },
    jsonOrder: ["name", "cameraModel", "deviceResource", "deviceModel", "manufacturer", "fpgaBoardName", "deviceMode", "fpgaBitFile", "dataloggerCommands"],
    defaultParams: () => ({ cameraModel: "", name: "", manufacturer: "", deviceModel: "", deviceMode: "", deviceResource: "",
      fpgaBitFile: "", dataloggerCommands: "", fpgaBoardName: "" }),
    label: (n) => String(n.params.name || n.params.cameraModel || "(new camera model)"),
    summary: (n) => [n.params.cameraModel, n.params.deviceModel, n.params.deviceMode, `${n.children.length} channel(s)`].filter(Boolean).join(" · "),
    create: (parent, idx, catalog) => {
      const p = DEFS.testerCamera.defaultParams();
      const mode = parent.params.mode;
      const rec = { ...p, $mode: mode };
      const first = (src: Parameters<typeof optionsFor>[0], r: Json = rec) => optionsFor(src, catalog, r).values[0] ?? "";
      const used = new Set(parent.children.map((c) => c.params.cameraModel));
      const cams = optionsFor("projectCameras", catalog, rec).values;
      p.cameraModel = cams.find((c) => !used.has(c)) ?? cams[0] ?? "";
      p.name = uniqueName(p.cameraModel || "Camera", new Set(parent.children.map((c) => c.params.name)));
      p.manufacturer = first("projectManufacturers", { ...p, $mode: mode });
      p.deviceModel = first("projectDeviceModels", { ...p, $mode: mode });
      p.deviceMode = first("deviceModes");
      p.fpgaBoardName = first("boardDefaults");
      void idx;
      return mk("testerCamera", p);
    },
    checks: (n, idx) => {
      const out: Issue[] = [];
      const name = n.params.name;
      if (name && idx.siblings(n).some((s) => s.params.name === name)) out.push(issue(ERROR, `Camera model name '${name}' is used more than once in this mode`, n, { field: "name" }));
      if (!n.children.length) out.push(issue(WARNING, "No channels defined – right-click the camera model to add one", n));
      // bit files are built per capture card and IO density: FPGA_4IN4OUT_NI1487_…, FPGA_8IN_NI1486_…
      const bitFile = String(n.params.fpgaBitFile ?? "");
      const bit = /NI(\d{4})/i.exec(bitFile)?.[1];
      const dev = /(\d{4})\s*$/.exec(String(n.params.deviceModel ?? ""))?.[1];
      if (dev && bit && dev !== bit)
        out.push(issue(WARNING, `Bit file ${bitFile} is built for NI${bit}, not for ${n.params.deviceModel}`, n, { field: "fpgaBitFile" }));
      const density = bitFileDeviceMode(bitFile);
      if (density && n.params.deviceMode && density !== n.params.deviceMode)
        out.push(issue(WARNING, `Bit file ${bitFile} is a ${density} build, but Device Mode is ${n.params.deviceMode}`, n, { field: "deviceMode" }));
      return out;
    },
  },

  testerChannel: {
    type: "testerChannel", title: "Channel", icon: "stream", singleton: false, duplicable: true,
    description: "A bench channel of the camera model. CaptureMode: one channel (SI0–SI7 or SO0–SO7). PassthroughMode: an input (SI) and the output (SO) it is passed to. It always has an I2C worker; right-click to add the virtual channels it carries.",
    fields: [
      { key: "channel", label: "Channel", kind: "enum", options: TESTER_CHANNELS, help: "SI0–SI7 (inputs) or SO0–SO7 (outputs); the input in PassthroughMode" },
      { key: "channelName", label: "Channel Name", pattern: /\S/, hint: "must not be blank", help: "Name of the signal on this channel, e.g. Front or CH0_In", placeholder: "e.g. Front" },
      { key: "pocMode", label: "PoC Mode", kind: "enum", options: POC_MODES, help: "Power over Coax: Internal, Auxiliary or None" },
      { key: "streamingMode", label: "Streaming Mode", kind: "enum", options: STREAMING_MODES, help: "Single or Continuous" },
      { key: "i2cCommands", label: "I2C Commands File", required: false, help: "I2C initialisation script (.txt) from the i2c_configuration folder; saved with its full path", source: "i2cFiles", strict: true },
      { key: "outputChannel", label: "Output Channel", kind: "enum", options: SO_CHANNELS, help: "Serializer output the input is passed to", showInMode: "PassthroughMode", group: "Output (serializer)" },
      { key: "outputChannelName", label: "Output Channel Name", pattern: /\S/, hint: "must not be blank", help: "e.g. CH0_Out", showInMode: "PassthroughMode", group: "Output (serializer)" },
      { key: "outputPocMode", label: "Output PoC Mode", kind: "enum", options: POC_MODES, help: "Power over Coax of the output", showInMode: "PassthroughMode", group: "Output (serializer)" },
      { key: "outputI2cCommands", label: "Output I2C Commands File", required: false, help: "I2C script (.txt) for the serializer side", source: "i2cFiles", strict: true, showInMode: "PassthroughMode", group: "Output (serializer)" },
      { key: "soCsiDataLane", label: "SO CSI Data Lanes", kind: "enum", options: SO_CSI_LANES, help: "MIPI CSI-2 lanes of the output", showInMode: "PassthroughMode", group: "Output (serializer)" },
      { key: "soCsiDatarate", label: "SO CSI Data Rate (bit/s)", kind: "int", min: 1, help: "e.g. 1300000000", showInMode: "PassthroughMode", group: "Output (serializer)" },
      { key: "cybersecurityEnable", label: "Cybersecurity", kind: "bool", required: false, help: "Enable the cybersecurity (authentication) check", group: "Cybersecurity" },
      { key: "lvClass", label: "LV Class", required: false, help: "LabVIEW class implementing the check, e.g. X3F(OVT)", placeholder: "e.g. X3F(OVT)", group: "Cybersecurity" },
    ],
    childTypes: ["i2cWorker", "testerVc"],
    jsonOrder: ["channel", "channelName", "pocMode", "streamingMode", "i2cCommands"],
    defaultParams: () => ({ channel: "SI0", channelName: "", pocMode: "Internal", streamingMode: "Single", i2cCommands: "",
      outputChannel: "SO0", outputChannelName: "", outputPocMode: "Auxiliary", outputI2cCommands: "", soCsiDataLane: "4 Lane", soCsiDatarate: 1300000000,
      cybersecurityEnable: false, lvClass: "" }),
    label: (n) => (n.params.channelName ? `${n.params.channel} – ${n.params.channelName}` : String(n.params.channel || "(channel)")),
    summary: (n) => [n.params.pocMode, n.params.streamingMode, `${n.children.filter((c) => c.type === "testerVc").length} virtual channel(s)`].filter(Boolean).join(" · "),
    childOptions: (n, idx, catalog) => [{
      label: "Add Virtual Channel", type: "testerVc", icon: "vc", enabled: true,
      description: "A virtual channel of the project camera model, with its frame analysis worker",
      create: () => DEFS.testerVc.create!(n, idx, catalog),
    }, ...(n.children.some((c) => c.type === "i2cWorker") ? [] : [{
      label: "Add I2C Worker", type: "i2cWorker" as NodeType, icon: "ic" as IconName, enabled: true,
      description: "Monitors (and checks) the I2C traffic of this channel",
      create: () => mk("i2cWorker", DEFS.i2cWorker.defaultParams()),
    }])],
    checks: (n, idx) => {
      const out: Issue[] = [];
      const ch = n.params.channel;
      if (ch && idx.siblings(n).some((s) => s.params.channel === ch)) out.push(issue(ERROR, `Channel ${ch} is used more than once in this camera model`, n, { field: "channel" }));
      if (/^passthrough/i.test(String(idx.ancestor(n, "testerMode")?.params.mode ?? ""))) {
        if (ch && !String(ch).startsWith("SI")) out.push(issue(ERROR, `In PassthroughMode the input must be an SI channel, not ${ch}`, n, { field: "channel" }));
        const o = n.params.outputChannel;
        if (o && idx.siblings(n).some((s) => s.params.outputChannel === o)) out.push(issue(ERROR, `Output ${o} is used more than once in this camera model`, n, { field: "outputChannel" }));
      }
      if (n.params.cybersecurityEnable === true && !String(n.params.lvClass ?? "").trim())
        out.push(issue(ERROR, "LV Class is required when cybersecurity is enabled", n, { field: "lvClass" }));
      return out;
    },
  },

  i2cWorker: {
    type: "i2cWorker", title: "I2C Worker", icon: "ic", deletable: false,
    description: "Worker that reads the I2C traffic of the channel while the bench runs: monitoring only, or monitoring and checking. With Monitoring & Checking, the register, error-count and temperature monitors are shown here and saved as i2cCheckingConfig: taken from the project's I2C Monitoring of the camera model, and editable for this tester (the project is not changed). With Monitoring only, i2cCheckingConfig is saved as null.",
    fields: [
      { key: "i2cWorkerMode", label: "I2C Worker Mode", kind: "enum", options: I2C_WORKER_OPTIONS, help: "Monitoring, or Monitoring & Checking" },
      { key: "pauseTime", label: "Pause Time (ms)", kind: "int", min: 0, max: 600000, help: "Pause between two I2C cycles in milliseconds" },
    ],
    jsonOrder: ["i2cWorkerMode", "pauseTime"],
    defaultParams: () => ({ i2cWorkerMode: I2C_WORKER_OPTIONS[0], pauseTime: 100 }),
    label: () => "I2C Worker",
    summary: (n) => `${n.params.i2cWorkerMode} · ${n.params.pauseTime} ms${n.params.checkingConfig ? " · own checking config" : ""}`,
    // the tester's own checking config gets the checks of the project's I2C Monitoring
    checks: (n) => (n.params.i2cWorkerMode === I2C_WORKER_OPTIONS[1] && n.params.checkingConfig && typeof n.params.checkingConfig === "object"
      ? monitoringChecks({ ...n, params: n.params.checkingConfig }) : []),
  },

  testerVc: {
    type: "testerVc", title: "Virtual Channel", icon: "vc", singleton: false, duplicable: true,
    description: "A virtual channel of the project camera model carried on this bench channel. Its frame information is taken from the project and its debayer configuration from Settings when saving. It always has a frame analysis worker.",
    fields: [
      { key: "virtualChannel", label: "Virtual Channel", kind: "int", help: "Virtual channel of the camera model in the selected project; saved as VC<n>", source: "projectVcs", strict: true },
      { key: "name", label: "Name", pattern: /\S/, hint: "must not be blank", help: "Name of this virtual channel, e.g. Image" },
      { key: "debayer", label: "Debayer Configuration", help: "Debayer configuration (Settings › Debayer configurations); saved as cameraDebayer + debayerConfiguration", source: "debayerConfigs", strict: true, embedded: "debayerConfiguration" },
    ],
    childTypes: ["frameAnalysisWorker"],
    jsonOrder: ["virtualChannel", "name", "debayer"],
    defaultParams: () => ({ virtualChannel: 0, name: "", debayer: "" }),
    label: (n) => (n.params.name ? `VC${n.params.virtualChannel} – ${n.params.name}` : `VC${n.params.virtualChannel}`),
    summary: (n) => [n.params.debayer].filter(Boolean).join(" · "),
    create: (parent, idx, catalog) => {
      const rec = optionRecord(parent, idx);
      const vcs = optionsFor("projectVcs", catalog, rec);
      const used = new Set(parent.children.filter((c) => c.type === "testerVc").map((c) => String(c.params.virtualChannel)));
      const v = vcs.values.find((x) => !used.has(x)) ?? vcs.values[0];
      const num = v !== undefined ? Number(v) : 0;
      const name = v !== undefined && vcs.labels[v] ? vcs.labels[v] : `VC${num}`;
      return mk("testerVc", { virtualChannel: num, name, debayer: optionsFor("debayerConfigs", catalog).values[0] ?? "" },
        [mk("frameAnalysisWorker", DEFS.frameAnalysisWorker.defaultParams())]);
    },
    checks: (n, idx) => {
      const v = n.params.virtualChannel;
      return idx.siblings(n).some((s) => s.type === "testerVc" && s.params.virtualChannel === v)
        ? [issue(ERROR, `Virtual channel ${v} is used more than once on this channel`, n, { field: "virtualChannel" })] : [];
    },
  },

  frameAnalysisWorker: {
    type: "frameAnalysisWorker", title: "Frame Analysis Worker", icon: "gauge", deletable: false,
    description: "Worker that analyses the frames of the virtual channel while the bench runs. Frame Verification checks every frame against the frame information of the project.",
    fields: [
      { key: "frameVerification", label: "Frame Verification", kind: "bool", required: false, help: "Check every frame (saved as \"Frame Verification\")" },
    ],
    jsonOrder: ["frameVerification"],
    defaultParams: () => ({ frameVerification: true }),
    label: () => "Frame Analysis Worker",
    summary: (n) => (n.params.frameVerification ? "Frame Verification" : "–"),
  },

  testerFusa: {
    type: "testerFusa", title: "Reaction FuSa", icon: "fusa", deletable: false,
    description: "The reaction analysis rules of the camera model, from the project's Fault Injection › Reaction Analysis (CaptureMode). Saved as reactionAnalysis; read-only here. In Run mode a rule is checked on a channel (Check FuSa).",
    defaultParams: () => ({}),
    label: () => "Reaction FuSa",
    summary: () => "Reaction analysis (FuSa)",
  },

  testerFault: {
    type: "testerFault", title: "Fault Injection", icon: "fault", deletable: false,
    description: "The PassthroughMode faults of the camera model, from the project's Fault Injection › Passthrough Faults. Not saved in the tester file; read-only here. In Run mode the faults are enabled on the bench.",
    childTypes: ["testerElFault", "testerI2cFault"],
    defaultParams: () => ({}),
    label: () => "Fault Injection",
    summary: () => "Embedded line and I2C injection",
  },
  testerElFault: {
    type: "testerElFault", title: "Embedded Line Injection", icon: "inject", deletable: false,
    description: "The embedded line faults of the camera model, from the project. In Run mode one fault is chosen and enabled (vision.faultInjection.setEmbeddedLineFault).",
    defaultParams: () => ({}),
    label: () => "Embedded Line Injection",
    summary: () => "Embedded line faults (from the project)",
  },
  testerI2cFault: {
    type: "testerI2cFault", title: "I2C Injection", icon: "ic", deletable: false,
    description: "The I2C faults of the camera model, from the project. In Run mode one or more faults are chosen and enabled together (vision.faultInjection.setI2CFault).",
    defaultParams: () => ({}),
    label: () => "I2C Injection",
    summary: () => "I2C faults (from the project)",
  },

  monitoring: {
    type: "monitoring", title: "I2C Monitoring", icon: "gauge",
    description: "Continuous health verification of SerDes link integrity over I2C.",
    tables: [REGISTER_MONITOR_TABLE, ERROR_COUNT_TABLE, TEMPERATURE_MONITOR_TABLE], tableLayout: "tabs",
    jsonOrder: ["register_monitor", "error_count", "temperature_monitor"],
    defaultParams: () => ({ register_monitor: [], error_count: [], temperature_monitor: [] }),
    summary: (n) => DEFS.monitoring.tables!.map((t) => `${(n.params[t.key] ?? []).length} ${t.title.toLowerCase()}`).join(", "),
    checks: (n) => monitoringChecks(n),
  },
};

const ADD_DESCRIPTIONS: Partial<Record<NodeType, string>> = {
  modes: "CaptureMode / PassthroughMode and their features",
  cameras: "Device-under-test camera models",
  camera: "A new DUT camera with its parameters",
  hardware: "FPGA boards & SerDes pairing per mode",
  frames: "MIPI CSI-2 virtual channels and streams",
  fault: "Embedded-line and I2C fault injection",
  monitoring: "Register, error-counter and temperature monitors",
  hwCapture: "Frame grabber for CaptureMode",
  hwPassthrough: "SerDes board + GPIO routing for PassthroughMode",
};

function serializerCheck(n: CNode, idx: TreeIndex): Issue[] {
  const cam = idx.ancestor(n, "camera");
  const ser = n.params.serializer;
  if (cam && ser && cam.params.serializer && ser !== cam.params.serializer)
    return [issue(WARNING, `Serializer '${ser}' differs from the camera serializer '${cam.params.serializer}'`, n, { field: "serializer" })];
  return [];
}

function vcChecks(n: CNode, idx: TreeIndex): Issue[] {
  const out: Issue[] = [];
  const num = n.params.virtualChannelNumber;
  if (isInt(num) && idx.siblings(n).some((s) => s.params.virtualChannelNumber === num))
    out.push(issue(ERROR, `Virtual channel number ${num} is used more than once`, n, { field: "virtualChannelNumber" }));
  const lo = getPath(n.params, "fps.min"), hi = getPath(n.params, "fps.max");
  if (isNum(lo) && isNum(hi) && lo > hi) out.push(issue(ERROR, `FPS Min (${lo}) is greater than FPS Max (${hi})`, n, { field: "fps.min" }));
  const outputs = n.params.frameOutput;
  if (!Array.isArray(outputs) || !outputs.length) {
    out.push(issue(WARNING, "No frame outputs defined for this virtual channel", n, { table: "frameOutput" }));
    return out;
  }
  const pf = idx.ancestor(n, "camera")?.params.packetFormat;
  const seen = new Map<string, number>();
  outputs.forEach((row: Json, r: number) => {
    if (!row || typeof row !== "object") return;
    const raw = String(row.dataIdentifier ?? "").trim();
    const key = /^(0[xX])?[0-9A-Fa-f]+$/.test(raw) ? String(parseInt(raw.replace(/^0[xX]/, ""), 16)) : raw.toLowerCase();
    if (raw && seen.has(key)) out.push(issue(WARNING, `Output ${r + 1}: data identifier ${row.dataIdentifier} is also used by output ${seen.get(key)! + 1}`, n, { table: "frameOutput", row: r, column: "dataIdentifier" }));
    else seen.set(key, r);
    if (row.name === "Image" && typeof pf === "string" && pf && typeof row.dataFormat === "string" && row.dataFormat && row.dataFormat !== pf)
      out.push(issue(WARNING, `Output ${r + 1}: Image format ${row.dataFormat} differs from the camera packet format ${pf}`, n, { table: "frameOutput", row: r, column: "dataFormat" }));
    const lines = row.embeddedLine;
    if (lines === undefined) return;
    const tid = `frameOutput[${r}].embeddedLine`;
    const prefix = `Output '${row.name}' · `;
    for (const i of checkTable(n, EMBEDDED_LINE_TABLE, lines, tid)) out.push({ ...i, message: prefix + i.message });
    if (Array.isArray(lines)) lines.forEach((line: Json, li: number) => {
      if (line && typeof line === "object" && line.info !== undefined)
        for (const i of checkTable(n, EMBEDDED_INFO_TABLE, line.info, `${tid}[${li}].info`)) out.push({ ...i, message: `${prefix}Line ${li + 1} · ${i.message}` });
    });
  });
  return out;
}

/** "0x90,0x2E,0x0E" (8-bit register) or "0x6C,0x4D,0x25,0x0A" (16-bit register): 3 or 4 bytes. */
const I2C_PAYLOAD = /^\s*(0[xX][0-9a-fA-F]{1,2}|\d{1,3})(\s*,\s*(0[xX][0-9a-fA-F]{1,2}|\d{1,3})){2,3}\s*$/;

function reactionRuleChecks(n: CNode, idx: TreeIndex): Issue[] {
  const out: Issue[] = [];
  const name = n.params.faultName;
  if (name && idx.siblings(n).some((s) => s.params.faultName === name))
    out.push(issue(WARNING, `Rule name '${name}' is used more than once`, n, { field: "faultName" }));
  for (const side of ["trigger", "expectation"] as const) {
    const t = n.params[side] ?? {};
    const v = String(t.value ?? "").trim();
    if (t.source_worker === "I2C Worker" && v && !I2C_PAYLOAD.test(v))
      out.push(issue(WARNING, `${side === "trigger" ? "Trigger" : "Expectation"} value '${v}': an I2C value is slave address, register address, data – e.g. 0x90,0x2E,0x0E (8-bit register) or 0x6C,0x4D,0x25,0x0A (16-bit)`, n, { field: `${side}.value` }));
    if (t.operator && t.operator !== "Equal to" && t.source_worker === "I2C Worker")
      out.push(issue(WARNING, `${side === "trigger" ? "Trigger" : "Expectation"}: '${t.operator}' compares an I2C payload; usually 'Equal to' is meant`, n, { field: `${side}.operator` }));
  }
  const lines = String(n.params.trigger?.trigger_data ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const bad = lines.find((l) => !I2C_PAYLOAD.test(l));
  if (bad) out.push(issue(WARNING, `Trigger data line '${bad}': expected slave address, register address, data – e.g. 0x90,0x2E,0x0E`, n, { field: "trigger.trigger_data" }));
  return out;
}

function faultChecks(n: CNode, idx: TreeIndex): Issue[] {
  const out: Issue[] = [];
  const el: Json[] = Array.isArray(n.params.embeddedLine) ? n.params.embeddedLine : [];
  const i2c: Json[] = Array.isArray(n.params.i2c) ? n.params.i2c : [];
  const cam = idx.ancestor(n, "camera");
  const frames = cam ? findChild(cam, "frames") : undefined;
  const vcs = new Set((frames?.children ?? []).map((c) => c.params.virtualChannelNumber));
  el.forEach((row, r) => {
    if (row && isInt(row.virtualChannel) && row.virtualChannel !== VC_ALL && !vcs.has(row.virtualChannel))
      out.push(issue(WARNING, `EL fault ${r + 1}: virtual channel ${row.virtualChannel} is not defined in Frame Information`, n, { table: "embeddedLine", row: r, column: "virtualChannel" }));
  });
  const names = new Set<string>();
  for (const [table, rows] of [["embeddedLine", el], ["i2c", i2c]] as const) {
    rows.forEach((row: Json, r: number) => {
      if (!row?.faultName) return;
      if (names.has(row.faultName)) out.push(issue(WARNING, `Fault name '${row.faultName}' is used more than once`, n, { table, row: r, column: "faultName" }));
      names.add(row.faultName);
    });
  }
  i2c.forEach((row, r) => {
    if (!row || typeof row.registerAdress !== "string" || ![0, 1].includes(row.i2cMode)) return;
    const digits = row.registerAdress.trim().replace(/^0[xX]/, "").length;
    if (digits > (row.i2cMode === 0 ? 2 : 4))
      out.push(issue(WARNING, `I2C fault ${r + 1}: register ${row.registerAdress} is wider than ${row.i2cMode === 0 ? 8 : 16} bits`, n, { table: "i2c", row: r, column: "registerAdress" }));
  });
  if (el.length || i2c.length) {
    const modes = projectModes(idx);
    if (![...modes.values()].some((f) => f.has(FEATURE_FAULTINJECTION)))
      out.push(issue(WARNING, "Faults are defined but no project mode enables the FaultInjection feature", n));
  }
  return out;
}

function monitoringChecks(n: CNode): Issue[] {
  const out: Issue[] = [];
  for (const key of ["register_monitor", "error_count"]) {
    const rows = Array.isArray(n.params[key]) ? n.params[key] : [];
    rows.forEach((row: Json, r: number) => {
      const want = ({ "8-Bit": 1, "16-Bit": 2 } as Record<string, number>)[row?.["Bit Mode"]];
      const regs = row?.["Register(s)"];
      if (want && Array.isArray(regs) && regs.length !== want)
        out.push(issue(WARNING, `Row ${r + 1}: ${row["Bit Mode"]} addressing expects ${want} register byte(s), got ${regs.length}`, n, { table: key, row: r, column: "Register(s)" }));
    });
  }
  const temps = Array.isArray(n.params.temperature_monitor) ? n.params.temperature_monitor : [];
  temps.forEach((row: Json, r: number) => {
    const lo = row?.["Min Limit"], hi = row?.["Max Limit"];
    if (isNum(lo) && isNum(hi) && lo >= hi)
      out.push(issue(ERROR, `Temperature monitor ${r + 1}: Min Limit (${lo}) must be below Max Limit (${hi})`, n, { table: "temperature_monitor", row: r, column: "Min Limit" }));
  });
  return out;
}

/** The opened file's saved data for `key` (params.$source[key]) – a non-empty object. */
const hasEmbedded = (record: Json, key: string): boolean => {
  const v = record?.$source?.[key];
  return !!v && typeof v === "object" && Object.keys(v).length > 0;
};

/**
 * Check a record against specs. Catalog-backed specs: strict ones must use a listed
 * value (error); the others are checked for format and get a warning when unlisted.
 */
export function checkFields(specs: readonly FieldSpec[], record: Json, catalog: Catalog,
  featureOn: (feature: string) => boolean = () => true): Array<[Severity, string, string]> {
  // inputs locked or hidden behind a disabled feature are kept as they are and not checked
  specs = specs.filter((s) => (!s.requiresFeature || featureOn(s.requiresFeature)) && (!s.showIf || featureOn(s.showIf)));
  if (!specs.some((s) => s.source)) return checkRecord(specs, record);
  if (record === null || typeof record !== "object" || Array.isArray(record)) return [[ERROR, "", "Entry must be a JSON object"]];
  const out: Array<[Severity, string, string]> = [];
  for (const spec of specs) {
    const value = getPath(record, spec.key);
    if (!spec.source) { for (const [sev, msg] of checkValue(spec, value)) out.push([sev, spec.key, msg]); continue; }
    const settings = SOURCE_INFO[spec.source].section ? `Settings › ${SOURCE_INFO[spec.source].label}` : null;
    if (spec.strict) {
      const resolved = resolveSpec(spec, catalog, record);
      const offered = resolved.options ?? resolved.intOptions;
      if (!offered) { for (const [sev, msg] of checkValue(resolved, value)) out.push([sev, spec.key, msg]); continue; } // list unknown
      const info = SOURCE_INFO[spec.source];
      if (!settings && !offered.length && info.empty && (isRequired(spec) || !isEmpty(value))) {
        if (!isEmpty(value) && spec.embedded && hasEmbedded(record, spec.embedded))
          out.push([WARNING, spec.key, `${spec.label} '${value}' is ${missingHint(spec.source)} – the values saved in this file are used`]);
        else out.push([ERROR, spec.key, `${spec.label}: nothing to choose from – ${info.empty}`]);
        continue;
      }
      for (const [sev, msg] of checkValue(resolved, value)) {
        if (sev !== ERROR || / is required$/.test(msg)) out.push([sev, spec.key, msg]);
        else if (spec.embedded && hasEmbedded(record, spec.embedded))   // a reference: the file carries the values
          out.push([WARNING, spec.key, `${spec.label} '${value}' is ${settings ? `not in ${settings}` : missingHint(spec.source)} – the values saved in this file are used`]);
        else if (settings) out.push([sev, spec.key, `${msg} (add it in ${settings})`]);
        else out.push([sev, spec.key, `${spec.label} '${value}' is ${missingHint(spec.source)}`]);
      }
      continue;
    }
    const base = checkValue(spec, value);
    for (const [sev, msg] of base) out.push([sev, spec.key, msg]);
    if (!base.length && !isEmpty(value) && !inCatalog(spec, catalog, record, value))
      out.push([WARNING, spec.key, settings ? `${spec.label} '${value}' is not in the list in ${settings}` : `${spec.label} '${value}' is ${missingHint(spec.source)}`]);
  }
  return out;
}

export function checkTable(n: CNode, spec: TableSpec, rows: Json, tableId: string, catalog: Catalog = defaultCatalog()): Issue[] {
  if (rows === undefined || rows === null) return [];
  if (!Array.isArray(rows)) return [issue(ERROR, `${spec.title} must be a list`, n, { table: tableId })];
  const out: Issue[] = [];
  rows.forEach((row, r) => {
    for (const [sev, key, msg] of checkFields(spec.columns, row, catalog))
      out.push(issue(sev, `${spec.itemName} ${r + 1}: ${msg}`, n, { table: tableId, row: r, column: key || undefined }));
  });
  return out;
}

// --------------------------------------------------------------------------
// Tree operations
// --------------------------------------------------------------------------
export const defOf = (n: CNode) => DEFS[n.type];
export const nodeLabel = (n: CNode) => defOf(n).label?.(n) ?? defOf(n).title;
export const nodeSummary = (n: CNode) => defOf(n).summary?.(n) ?? "";
export const canDelete = (n: CNode, idx: TreeIndex) => defOf(n).deletable !== false && idx.parentOf(n) !== null;

export function childOptions(n: CNode, idx: TreeIndex, catalog: Catalog = defaultCatalog()): ChildOption[] {
  const def = defOf(n);
  if (def.childOptions) return def.childOptions(n, idx, catalog);
  return (def.childTypes ?? []).map((t) => {
    const cd = DEFS[t];
    const exists = cd.singleton !== false && n.children.some((c) => c.type === t);
    return {
      label: `Add ${cd.addLabel ?? cd.title}`, type: t, icon: cd.icon, enabled: !exists,
      reason: exists ? "already present" : undefined, description: ADD_DESCRIPTIONS[t] ?? cd.description,
      create: () => (cd.create ? cd.create(n, idx, catalog) : mk(t)),
    };
  });
}

/** Insert `child` at its canonical position (UI additions). Mutates `parent`. */
export function insertChild(parent: CNode, child: CNode): void {
  const order = defOf(parent).childTypes ?? [];
  const rank = (c: CNode) => {
    if (parent.type === "modes") { const i = (PROJECT_MODES as readonly string[]).indexOf(c.params.mode); return i < 0 ? 99 : i; }
    const i = order.indexOf(c.type);
    return i < 0 ? 99 : i;
  };
  const r = rank(child);
  const at = parent.children.findIndex((c) => rank(c) > r);
  if (at < 0) parent.children.push(child);
  else parent.children.splice(at, 0, child);
}

/** Deep copy with fresh ids (and a unique name / free VC number where needed). */
export function duplicateNode(n: CNode, parent: CNode, mode?: Json): CNode {
  const clone = (x: CNode): CNode => ({ ...structuredClone({ ...x, children: [] }), id: newId(), children: x.children.map(clone) });
  const c = clone(n);
  if (n.type === "camera") {
    const taken = new Set(parent.children.map((s) => s.params.model));
    c.params.model = uniqueName(`${n.params.model || "Camera_Model"}_copy`, taken);
  }
  if (n.type === "testerCamera") {
    const taken = new Set(parent.children.map((s) => s.params.name));
    c.params.name = uniqueName(`${n.params.name || n.params.cameraModel || "Camera"}_copy`, taken);
  }
  if (n.type === "vc") {
    const num = nextVcNumber(parent);
    if (num !== null) c.params.virtualChannelNumber = num;
  }
  if (n.type === "testerChannel") {
    // same values, I2C worker and virtual channels; the next free channel and a numbered name
    const sib = parent.children.filter((s) => s.type === "testerChannel");
    c.params.channel = nextFreeChannel(n.params.channel, sib.map((s) => s.params.channel)) ?? n.params.channel;
    c.params.channelName = copyName(n.params.channelName, sib.map((s) => s.params.channelName));
    if (/^passthrough/i.test(String(mode ?? ""))) { // PassthroughMode: the output pair gets a free one too
      c.params.outputChannel = nextFreeChannel(n.params.outputChannel, sib.map((s) => s.params.outputChannel)) ?? n.params.outputChannel;
      c.params.outputChannelName = copyName(n.params.outputChannelName, sib.map((s) => s.params.outputChannelName));
    }
  }
  return c;
}

/**
 * The next unused channel of the same kind after `ch`: SI0 → SI1 → … SI7, then the free ones
 * before it. null when every SI (or SO) channel is in use.
 */
export function nextFreeChannel(ch: Json, used: Json[]): string | null {
  const m = /^(SI|SO)(\d+)$/.exec(String(ch ?? ""));
  if (!m) return null;
  const family = m[1] === "SI" ? SI_CHANNELS : SO_CHANNELS;
  const taken = new Set(used.map(String));
  const from = Number(m[2]);
  const order = [...family.filter((c) => Number(c.slice(2)) > from), ...family.filter((c) => Number(c.slice(2)) < from)];
  return order.find((c) => !taken.has(c)) ?? null;
}

/** "CH0" → "CH0 (1)" → "CH0 (2)" …: the base name with the lowest free number. */
export function copyName(name: Json, used: Json[]): string {
  const base = String(name ?? "").replace(/\s*\(\d+\)$/, "") || "Channel";
  const taken = new Set(used.map(String));
  for (let i = 1; ; i++) if (!taken.has(`${base} (${i})`)) return `${base} (${i})`;
}

// --------------------------------------------------------------------------
// Serialisation
// --------------------------------------------------------------------------
const asList = (v: Json, what: string): Json[] => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new LoadError(`'${what}' must be a JSON array`);
  return v;
};
const asDict = (v: Json, what: string): Json => {
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new LoadError(`'${what}' must be a JSON object`);
  return v;
};

export function nodeToJson(n: CNode): Json {
  const def = defOf(n);
  switch (n.type) {
    case "project": {
      const body = { ...n.params };
      const modes = findChild(n, "modes"), cams = findChild(n, "cameras");
      if (modes) body.projectModes = nodeToJson(modes);
      if (cams) body.cameraModels = nodeToJson(cams);
      return { project: ordered(body, def.jsonOrder!) };
    }
    case "modes": case "cameras": case "frames":
      return n.children.map(nodeToJson);
    case "tester": case "testerMode": case "testerCamera": case "testerChannel": case "testerVc":
      return ordered({ ...n.params }, def.jsonOrder ?? []); // internal; files are written by ctpTester.exportTester
    case "hardware":
      return [...n.children.map(nodeToJson), ...structuredClone(n.unknown ?? [])];
    case "hwCapture": case "hwPassthrough":
      return { [n.jsonKey ?? (n.type === "hwCapture" ? HW_KEY_CAPTURE : HW_KEY_PASSTHROUGH)]: ordered(n.params, def.jsonOrder!) };
    case "camera": {
      const body = { ...n.params };
      for (const [t, key] of [["hardware", "hw"], ["frames", "frameInformation"], ["fault", "faultInjection"], ["monitoring", "i2c_monitoring"]] as const) {
        const c = findChild(n, t);
        if (c) body[key] = nodeToJson(c);
      }
      body.faultInjection ??= {}; // always written; empty when no faults are configured
      return ordered(body, def.jsonOrder!);
    }
    case "fault": {
      const body: Json = { ...n.params }; // keys this editor doesn't know are kept
      const ra = findChild(n, "reactionAnalysis");
      if (ra) body[FI_KEY_REACTION] = ra.children.map(nodeToJson);
      const pf = findChild(n, "passthroughFaults");
      if (pf) Object.assign(body, nodeToJson(pf)); // embeddedLine, i2c directly inside faultInjection
      return ordered(body, def.jsonOrder!);
    }
    default:
      return ordered(n.params, def.jsonOrder ?? []);
  }
}

function cameraFromJson(data: Json): CNode {
  const params = { ...asDict(data, "cameraModels[]") };
  const { hw, frameInformation, faultInjection, i2c_monitoring } = params;
  delete params.hw; delete params.frameInformation; delete params.faultInjection; delete params.i2c_monitoring;
  const cam = mk("camera", params);
  if (hw !== undefined) {
    const h = mk("hardware", {}, [], { unknown: [] });
    asList(hw, "hw").forEach((item, i) => {
      const e = asDict(item, `hw[${i}]`);
      const keys = Object.keys(e);
      const k = keys.length === 1 ? keys[0] : "";
      if (k.toLowerCase() === HW_KEY_CAPTURE.toLowerCase()) {
        const { serializer: _noSerializerInCapture, ...cap } = asDict(e[k], `hw[${i}].${k}`); // CaptureMode has no serializer
        h.children.push(mk("hwCapture", cap, [], { jsonKey: k }));
      }
      else if (k.toLowerCase() === HW_KEY_PASSTHROUGH.toLowerCase()) h.children.push(mk("hwPassthrough", asDict(e[k], `hw[${i}].${k}`), [], { jsonKey: k }));
      else h.unknown!.push(e);
    });
    cam.children.push(h);
  }
  if (frameInformation !== undefined)
    cam.children.push(mk("frames", {}, asList(frameInformation, "frameInformation").map((v, i) => mk("vc", asDict(v, `frameInformation[${i}]`)))));
  if (faultInjection !== undefined) {
    const fi = faultFromJson(asDict(faultInjection, "faultInjection"));
    if (fi) cam.children.push(fi);
  }
  if (i2c_monitoring !== undefined) cam.children.push(mk("monitoring", asDict(i2c_monitoring, "i2c_monitoring")));
  return cam;
}

/**
 * "faultInjection": { "reaction_analysis": [rules…], "embeddedLine": […], "i2c": […] }.
 * reaction_analysis → Reaction Analysis (one node per rule); embeddedLine / i2c → Passthrough Faults.
 * An empty {} means no faults: no node. Other keys are kept.
 */
function faultFromJson(d: Json): CNode | null {
  const rest = { ...d };
  const kids: CNode[] = [];
  if (rest[FI_KEY_REACTION] !== undefined) {
    kids.push(mk("reactionAnalysis", {}, asList(rest[FI_KEY_REACTION], `faultInjection.${FI_KEY_REACTION}`)
      .map((r, i) => mk("reactionRule", asDict(r, `faultInjection.${FI_KEY_REACTION}[${i}]`)))));
    delete rest[FI_KEY_REACTION];
  }
  if (FI_KEYS_PASSTHROUGH.some((k) => rest[k] !== undefined)) {
    const pf: Json = {};
    for (const k of FI_KEYS_PASSTHROUGH) if (rest[k] !== undefined) { pf[k] = rest[k]; delete rest[k]; }
    kids.push(mk("passthroughFaults", { ...DEFS.passthroughFaults.defaultParams(), ...pf }));
  }
  if (!kids.length && !Object.keys(rest).length) return null;
  return mk("fault", rest, kids);
}

export interface ConfigDocument {
  root: CNode;
  extraTop: Json;
}

export function newDocument(): ConfigDocument {
  return { root: mk("project"), extraTop: {} };
}

/** An empty tester configuration for the project file `projectFile`. */
export function newTesterDocument(projectFile: string): ConfigDocument {
  return { root: mk("tester", { ...DEFS.tester.defaultParams(), project: projectFile }), extraTop: {} };
}

export function documentFromJson(data: Json): ConfigDocument {
  if (data === null || typeof data !== "object" || Array.isArray(data)) throw new LoadError("The top-level JSON value must be an object");
  if ("cameraTester" in data) {
    try { return importCameraTester(data); } catch (e) { throw new LoadError((e as Error).message); }
  }
  if (!("project" in data)) throw new LoadError("Missing root key 'project' (project configuration) or 'cameraTester' (tester configuration)");
  const params = { ...asDict(data.project, "project") };
  const { projectModes: pm, cameraModels: cms } = params;
  delete params.projectModes; delete params.cameraModels;
  const root = mk("project", params);
  if (pm !== undefined) root.children.push(mk("modes", {}, asList(pm, "projectModes").map((m, i) => mk("mode", asDict(m, `projectModes[${i}]`)))));
  if (cms !== undefined) root.children.push(mk("cameras", {}, asList(cms, "cameraModels").map(cameraFromJson)));
  const extraTop: Json = {};
  for (const k of Object.keys(data)) if (k !== "project") extraTop[k] = data[k];
  return { root, extraTop };
}

export function documentFromText(text: string): ConfigDocument {
  let data: Json;
  try {
    data = JSON.parse(text.replace(/^﻿/, ""));
  } catch (e) {
    throw new LoadError(`Invalid JSON: ${(e as Error).message}`);
  }
  return documentFromJson(data);
}

/**
 * The JSON of a document as saved. Tester configurations are written in the CTP format
 * (cameraTester, see ctpTester.ts), filled in from the project and Settings in `catalog`.
 */
export function documentToJson(doc: ConfigDocument, catalog: Catalog = defaultCatalog()): Json {
  if (doc.root.type === "tester") return structuredClone({ ...exportTester(doc.root, catalog), ...doc.extraTop });
  return structuredClone({ ...nodeToJson(doc.root), ...doc.extraTop });
}

export const documentToText = (doc: ConfigDocument, catalog?: Catalog) => JSON.stringify(documentToJson(doc, catalog), null, 2) + "\n";

// --------------------------------------------------------------------------
// Validation
// --------------------------------------------------------------------------
export function validateNode(n: CNode, idx: TreeIndex, catalog: Catalog = defaultCatalog()): Issue[] {
  const def = defOf(n);
  const out: Issue[] = [];
  if (def.fields) for (const [sev, key, msg] of checkFields(fieldsInMode(def.fields, n, idx), optionRecord(n, idx), catalog, (f) => featureEnabled(idx, f, catalog)))
    out.push(issue(sev, msg, n, { field: key || undefined }));
  for (const t of def.tables ?? []) out.push(...checkTable(n, t, getPath(n.params, t.key), t.key, catalog));
  if (def.checks) out.push(...def.checks(n, idx));
  return out;
}

export function validateTree(root: CNode, idx = new TreeIndex(root), catalog: Catalog = defaultCatalog()): Issue[] {
  return withOptionCache(() => {
    const out: Issue[] = [];
    for (const n of walk(root)) for (const i of validateNode(n, idx, catalog)) out.push(i);
    // tester: the file Save writes must pass tester_configuration.schema.json
    if (root.type === "tester") for (const i of schemaIssues(root, catalog)) out.push(i);
    return out;
  });
}

export { cascadeHardware };
