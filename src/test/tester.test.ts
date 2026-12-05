import { describe, expect, it } from "vitest";
import { produce } from "immer";
import sample from "../assets/sample.json";
import { cascadeTesterCamera, defaultCatalog, optionsFor, type Catalog, type TesterContext } from "../core/catalog";
import { configFileName } from "../core/filename";
import { exportTester, i2cCheckingMonitoring, importCameraTester, multipleDisplayOn, schemaIssues, syncTesterFusa, testerFusaRules, testerPassFaults } from "../core/ctpTester";
import { elFaultPayload, i2cFaultPayload, parseFaultReply, elFaultFields, i2cFaultFields } from "../core/faultInjection";
import Ajv from "ajv";
import schema from "../assets/tester_configuration.schema.json";
import {
  copyName, duplicateNode, nextFreeChannel,
  childOptions, DEFS, documentFromJson, documentToJson, featureEnabled, findChild, insertChild, mk, newTesterDocument,
  fieldsInMode, nodeLabel, optionRecord, TreeIndex, validateTree, walk, type CNode,
} from "../core/model";

const project = () => documentFromJson(structuredClone(sample)).root;

function ctx(over: Partial<TesterContext> = {}, root: CNode | null = project()): Catalog {
  return {
    ...defaultCatalog(),
    ctx: {
      projectFiles: ["sample_v1.0.0.json"],
      project: { name: "sample_v1.0.0.json", root },
      bitfiles: ["FPGA_4IN4OUT_NI1487_Universal_v10.0.0.lvbitx", "FPGA_8IN_NI1486_capture_v10.0.0.lvbitx"],
      dataloggers: ["logger.json"],
      i2cFiles: ["front_init.txt"],
      dirs: {},
      ...over,
    },
  };
}

/** tester → CaptureMode → one camera model created through the right-click menus */
function build(c: Catalog) {
  const doc = newTesterDocument("sample_v1.0.0.json");
  const t = doc.root;
  let idx = new TreeIndex(t);
  const mode = childOptions(t, idx, c)[0].create();
  insertChild(t, mode);
  idx = new TreeIndex(t);
  const cam = childOptions(mode, idx, c)[0].create();
  insertChild(mode, cam);
  currentRoot = t;
  return { doc, t, mode, cam, idx: new TreeIndex(t) };
}

/** right-click camera › Add Channel (then channel › Add Virtual Channel) */
function addChannel(cam: CNode, c: Catalog, name = "Front") {
  const ch = childOptions(cam, new TreeIndex(rootOf(cam)), c)[0].create();
  ch.params.channelName = name;
  insertChild(cam, ch);
  return ch;
}
function addVc(ch: CNode, c: Catalog) {
  const opt = childOptions(ch, new TreeIndex(rootOf(ch)), c).find((o) => o.type === "testerVc")!;
  const vc = opt.create();
  insertChild(ch, vc);
  return vc;
}
let currentRoot: CNode;
const rootOf = (_n: CNode) => currentRoot;

const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);

/** A complete CaptureMode tester: camera with one channel (I2C worker) and one virtual channel. */
function complete(c: Catalog) {
  const b = build(c);
  Object.assign(b.t.params, { applicationName: "Nissan_ADAS_8MP_TESTER", author: "smuthusa", emailAddress: "user@valeo.com", date: "16/09/2026" });
  Object.assign(b.cam.params, { deviceResource: "PXI1Slot2", fpgaBitFile: "FPGA_4IN4OUT_NI1487_Universal_v10.0.0.lvbitx", deviceMode: "4in/4out", dataloggerCommands: "logger.json" });
  const ch = addChannel(b.cam, c);
  ch.params.i2cCommands = "front_init.txt";
  const vc = addVc(ch, c);
  return { ...b, ch, vc };
}

describe("tester configuration (CTP cameraTester schema)", () => {
  it("writes a self-contained cameraTester file that passes the schema", () => {
    const c = ctx({ dirs: { bitfile: "C:\\bench\\fpga_bitfile", datalogger: "/bench/datalogger_configuration", i2c: "C:\\bench\\configurations\\i2c_configuration" } });
    const { doc } = complete(c);
    const json = documentToJson(doc, c);
    expect(validate(json)).toBe(true);
    const t = json.cameraTester;
    expect(t).toMatchObject({ author: "smuthusa", emailAddress: "user@valeo.com", date: "16/09/2026", applicationName: "Nissan_ADAS_8MP_TESTER",
      version: "V.1.0.0", serviceName: "Nissan_ADAS_8MP_TESTER", project: { name: "ADAS_Vision_Project_Sample", version: "V.1.0.0" } });
    const m = t.testModes[0];
    expect(m.mode).toBe("CaptureMode");
    expect(m.features).toEqual(["DataLogger"]);
    expect(m.hardwareInfo).toEqual([{ manufacture: "NationalInstruments", model: "NI1487", deserializer: "DES_IC_PART_B" }]); // CaptureMode: no serializer
    const cam = m.cameraModels[0];
    expect(cam).toMatchObject({
      name: "ADAS_Camera_Model_A", cameraModel: "ADAS_Camera_Model_A", deviceResource: "PXI1Slot2", deviceModel: "NI1487",
      manufacturer: "NationalInstruments", fpgaBoardName: "board1", deviceMode: "4in/4out", operatingVoltage: 12,
      imager: "SENSOR_MODEL_X", packetFromat: "raw16", serializer: "SER_IC_PART_A",
      fpgaBitFile: "C:\\bench\\fpga_bitfile\\FPGA_4IN4OUT_NI1487_Universal_v10.0.0.lvbitx",
      dataloggerCommands: "/bench/datalogger_configuration/logger.json", fifoCommands: {},
      fpgaDefaults: { "SI_Ref_Clk_Freq_(Hz)": 25000000, "SO_Ref_Clk_Freq_(Hz)": 25000000, Frames_on_DMA_Buffer: 20,
        "Frame_Sync_Window_(# of Frames)": 30, "Frame_Sync_Tolerance_(us)": 650, LLP_FIFO_Depth: 200000000 },
      channelInfo: [{ Channel: "SI0", Name: "Front" }],
    });
    const ch = cam.channelConfiguration[0];
    expect(ch).toMatchObject({ channel: "SI0", channelName: "Front", pocMode: "Internal", streamingMode: "Single",
      i2cCommands: "C:\\bench\\configurations\\i2c_configuration\\front_init.txt", cybersecurity: { enable: false, lvClass: "" } });
    expect(ch.i2cWorker).toMatchObject({ i2cWorkerMode: "Monitoring", pauseTime: 100 });
    expect(ch.i2cWorker.i2cCheckingConfig).toBeNull(); // Monitoring only: nothing is checked
    const vc = ch.vcConfiguration[0];
    expect(vc).toMatchObject({ virtualChannel: "VC0", name: "Front", cameraDebayer: "RAW_RGGB_to_RGB", frameAnalysisWorker: ["Frame Verification"] });
    expect(vc.frameInfo).toMatchObject({ virtualChannelNumber: 0, virtualChannelName: "Front", fps: { max: 30.1, min: 29.9 } });
    expect(vc.debayerConfiguration).toMatchObject({ imageSize: { width: 1632, height: 1290 }, conversionParams: { Conv_Param_1: 0 },
      inputFormat: { dataSize: 2, bitDepthPerChannel: 12, useBigEndian: 1 } });
    // exactly the layout of the CTP's own tester files (e.g. Polaris_1MP_V.1.0.0.json)
    expect(JSON.stringify(vc.debayerConfiguration)).toBe(JSON.stringify({
      imageSize: { width: 1632, height: 1290 },
      inputFormat: { dataSize: 2, bitDepthPerChannel: 12, useBigEndian: 1, ImageFormat: "IMAGE_FORMAT_RAW", "Image Format Settings": { Format_Parameter_1: 3 } },
      outputFormat: { dataSize: 1, bitDepthPerChannel: 8, useBigEndian: 0, ImageFormat: "IMAGE_FORMAT_RGB", "Image Format Settings": { Format_Parameter_1: 3 } },
      conversionParams: { Conv_Param_1: 0 },
      deviceList: { preferred: "DEVICE_TYPE_GPU", alternative: "DEVICE_TYPE_CPU" },
    }));
    expect(JSON.stringify(cam.fpgaDefaults)).toBe(JSON.stringify({
      "SI_Ref_Clk_Freq_(Hz)": 25000000, "SO_Ref_Clk_Freq_(Hz)": 25000000, Frames_on_DMA_Buffer: 20,
      "Frame_Sync_Window_(# of Frames)": 30, "Frame_Sync_Tolerance_(us)": 650, LLP_FIFO_Depth: 200000000,
      Routing_signals: [{ Source: "PXI_Trig1", Destination: "Start_Trig" }, { Source: "PXI_Trig4", Destination: "BackPlane_CAM_Trig" }],
    }));
    expect(configFileName(doc.root)).toBe("Nissan_ADAS_8MP_TESTER_v1.0.0.json");
    expect(validateTree(doc.root, new TreeIndex(doc.root), c).filter((i) => i.severity === "error")).toEqual([]);
  });

  it("writes PassthroughMode channels as input/output pairs with GPIO routing", () => {
    const c = ctx();
    const doc = newTesterDocument("sample_v1.0.0.json");
    currentRoot = doc.root;
    const pass = mk("testerMode", { mode: "PassthroughMode", multipleDisplay: false });
    insertChild(doc.root, pass);
    const cam = childOptions(pass, new TreeIndex(doc.root), c)[0].create();
    insertChild(pass, cam);
    const opt = childOptions(cam, new TreeIndex(doc.root), c)[0];
    expect(opt.label).toBe("Add Channel Pair");
    const ch = opt.create();
    Object.assign(ch.params, { channelName: "CH0_In", outputChannelName: "CH0_Out", cybersecurityEnable: true, lvClass: "X3F(OVT)" });
    insertChild(cam, ch);
    addVc(ch, c);
    const json = documentToJson(doc, c);
    expect(validate(json)).toBe(true);
    const m = json.cameraTester.testModes[0];
    expect(m.features).toEqual(["DataLogger", "FaultInjection"]);
    // PassthroughMode hardware: serializer and GPIO routing too, in the project's key order
    expect(JSON.stringify(m.hardwareInfo)).toBe(JSON.stringify([{
      manufacture: "NationalInstruments", model: "NI1487", serializer: "SER_IC_PART_A", deserializer: "DES_IC_PART_B",
      gpioRouting: [
        { direction: "SO to SI", serialChannel: 0, source: "GPIO 0", destination: "GPIO 0" },
        { direction: "SO to SI", serialChannel: 0, source: "GPIO 1", destination: "GPIO 1" },
      ],
    }]));
    const jc = m.cameraModels[0];
    expect(jc.channelInfo).toEqual([{ inputChannel: "SI0", outputChannel: "SO0", name: "CH0_In" }]);
    expect(jc.channelConfiguration[0]).toMatchObject({
      input: { channel: "SI0", channelName: "CH0_In", pocMode: "Internal", streamingMode: "Single" },
      output: { channel: "SO0", channelName: "CH0_Out", pocMode: "Auxiliary", soCsiDataLane: "4 Lane", SoCsiDatarate: 1300000000 },
      cybersecurity: { enable: true, lvClass: "X3F(OVT)" },
    });
    expect(jc.channelConfiguration[0].input.vcConfiguration).toHaveLength(1);
    expect(jc.gpioRouting).toEqual([
      { direction: "SO to SI", serialChannel: 0, source: "GPIO 0", destination: "GPIO 0" },
      { direction: "SO to SI", serialChannel: 0, source: "GPIO 1", destination: "GPIO 1" },
    ]);
  });

  it("maps EMCfeature to EMCFeatures and writes the EMC values and multiple_display", () => {
    const p = project();
    findChild(p, "modes")!.children[0].params.features.push("EMCfeature");
    findChild(p, "cameras")!.children[0].params.imagerAddress = "0x34";
    const c = ctx({}, p);
    const { doc, mode } = complete(c);
    mode.params.multipleDisplay = true;
    const t = documentToJson(doc, c).cameraTester;
    expect(t.testModes[0].features).toEqual(["DataLogger", "EMCFeatures"]);
    expect(t.testModes[0].multiple_display).toBe(true);
    expect(t.testModes[0].cameraModels[0]).toMatchObject({ imagerAddress: 52, eeprom: { Lenght: 0, Address: [] } });
    expect(validate(documentToJson(doc, c))).toBe(true);
    // Run mode: no Show Image / live image for the virtual channels of this CaptureMode
    const idx = new TreeIndex(doc.root);
    const vc = [...walk(doc.root)].find((n) => n.type === "testerVc")!;
    expect(multipleDisplayOn(vc, idx, c)).toBe(true);
    mode.params.multipleDisplay = false;
    expect(multipleDisplayOn(vc, idx, c)).toBe(false);
    // PassthroughMode: never (the option is CaptureMode only)
    mode.params.multipleDisplay = true;
    mode.params.mode = "PassthroughMode";
    expect(multipleDisplayOn(vc, idx, c)).toBe(false);
    expect(documentToJson(doc, c).cameraTester.testModes[0].multiple_display).toBe(false);
    expect(fieldsInMode(DEFS.testerMode.fields!, mode, idx).some((f) => f.key === "multipleDisplay")).toBe(false);
    mode.params.mode = "CaptureMode";
    expect(fieldsInMode(DEFS.testerMode.fields!, mode, idx).some((f) => f.key === "multipleDisplay")).toBe(true);
  });

  it("always writes multiple_display: false without EMC, after hardwareInfo", () => {
    const c = ctx({}, project());
    const { doc, mode } = complete(c);
    mode.params.multipleDisplay = true;               // hidden without EMC: not used
    const m = documentToJson(doc, c).cameraTester.testModes[0];
    expect(m.multiple_display).toBe(false);
    expect(Object.keys(m)).toEqual(["mode", "features", "hardwareInfo", "multiple_display", "cameraModels"]);
  });

  it("reaction analysis: the project's rules go into the tester; a Reaction FuSa node follows them", () => {
    const c = ctx();
    const { doc, cam } = complete(c);
    const rules = sample.project.cameraModels[0].faultInjection.reaction_analysis;
    expect(rules.length).toBeGreaterThan(0);
    // the node is added in step with the project (not an edit of the file)
    expect(cam.children.some((k) => k.type === "testerFusa")).toBe(false);
    expect(syncTesterFusa(doc.root, c, false)).toBe(true);
    syncTesterFusa(doc.root, c);
    expect(cam.children.map((k) => k.type)).toEqual(["testerChannel", "testerFusa"]);
    expect(syncTesterFusa(doc.root, c, false)).toBe(false);
    const json = documentToJson(doc, c);
    const out = json.cameraTester.testModes[0].cameraModels[0];
    expect(out.reactionAnalysis).toEqual({ reaction_analysis: rules });
    const keys = Object.keys(out);
    expect(keys.indexOf("reactionAnalysis")).toBe(keys.indexOf("channelInfo") - 1);
    expect(validate(json)).toBe(true);
    expect(testerFusaRules(cam, c)).toEqual(rules);
    // opened again without the project: the node and the saved rules stay
    const back = documentFromJson(structuredClone(json));
    const bcam = back.root.children[0].children[0];
    expect(bcam.children.some((k) => k.type === "testerFusa")).toBe(true);
    expect(testerFusaRules(bcam, defaultCatalog())).toEqual(rules);
    expect(documentToJson(back, defaultCatalog()).cameraTester.testModes[0].cameraModels[0].reactionAnalysis).toEqual({ reaction_analysis: rules });
    // a project without rules: no reactionAnalysis, the node goes
    const noRules = produce(sample, (d: any) => { d.project.cameraModels[0].faultInjection = {}; });
    const c2 = ctx({}, documentFromJson(structuredClone(noRules)).root);
    expect(documentToJson(back, c2).cameraTester.testModes[0].cameraModels[0].reactionAnalysis).toBeUndefined();
    syncTesterFusa(back.root, c2);
    expect(bcam.children.some((k) => k.type === "testerFusa")).toBe(false);
  });

  it("fault injection: PassthroughMode camera models get the project's faults; payloads as the backend logs them", () => {
    const c = ctx();
    const { doc, cam, mode } = complete(c);
    mode.params.mode = "PassthroughMode";
    syncTesterFusa(doc.root, c);
    const fi = cam.children.find((k) => k.type === "testerFault")!;
    expect(fi.children.map((k) => k.type)).toEqual(["testerElFault", "testerI2cFault"]);
    expect(cam.children.some((k) => k.type === "testerFusa")).toBe(false);
    expect(syncTesterFusa(doc.root, c, false)).toBe(false);
    // not saved in the tester file
    const json = documentToJson(doc, c);
    expect(JSON.stringify(json)).not.toContain("CRC-Corruption");
    const f = testerPassFaults(cam, c);
    expect(f.embeddedLine[0].faultName).toBe("Over-Temperature CH0");
    expect(f.i2c[0].faultName).toBe("CRC-Corruption_SerDesInit_1");
    // back to CaptureMode: the Fault Injection node goes, Reaction FuSa comes
    mode.params.mode = "CaptureMode";
    syncTesterFusa(doc.root, c);
    expect(cam.children.map((k) => k.type)).toEqual(["testerChannel", "testerFusa"]);

    const el = { faultName: "OverTemp_AllCams", description: "Simulates an over-temperature condition in the embedded line Header",
      virtualChannel: 255, dataIdentifier: 19, lineNumber: 0, position: 26, length: 1, mode: 0, faultValues: "80", crcAlgorithm: 3,
      crcPosition: 950, enableMipiCrcFault: false, operation: 1, frameQuantity: 0 };
    expect(JSON.stringify(elFaultPayload("SVS", el, true))).toBe('{"cameraModel":"SVS","fault":{"faultName":"OverTemp_AllCams","description":"Simulates an over-temperature condition in the embedded line Header","virtualChannel":255,"mode":0,"faultValues":"80","dataIdentifier":19,"position":26,"length":1,"lineNumber":0,"crcAlgorithm":3,"crcPosition":950,"enableMipiCrcFault":false,"operation":1,"frameQuantity":0},"enableFault":true}');
    const i2c = (n: number, reg: string, v: string) => ({ faultName: `CRC-Corruption_SerDesInit_${n}`, description: "Corrupts the CRC Value during serializer Initialization",
      slaveAdress: 17, i2cMode: 1, registerAdress: reg, commandType: 0, interceptAttempt: 255, faultValues: v, setAckNack: 0 });
    expect(JSON.stringify(i2cFaultPayload("SVS", [i2c(1, "3180", "CC"), i2c(2, "3181", "BC")], true))).toBe('{"cameraModel":"SVS","fault":[{"faultName":"CRC-Corruption_SerDesInit_1","description":"Corrupts the CRC Value during serializer Initialization","slaveAdress":17,"i2cMode":1,"registerAdress":"3180","commandType":0,"interceptAttempt":255,"faultValues":"CC","setAckNack":0},{"faultName":"CRC-Corruption_SerDesInit_2","description":"Corrupts the CRC Value during serializer Initialization","slaveAdress":17,"i2cMode":1,"registerAdress":"3181","commandType":0,"interceptAttempt":255,"faultValues":"BC","setAckNack":0}],"enableFault":true}');
    // shown as the bench shows them
    const ef = Object.fromEntries(elFaultFields(el).map((x) => [x.label, x.value]));
    expect(ef).toMatchObject({ "Virtual Channel": "0xFF (all)", "Data Identifier": "0x13", Position: "0x1A", "CRC Position": "0x3B6", "CRC Algorithm": "CRC32C_X3N", Operation: "Continuous" });
    const iff = Object.fromEntries(i2cFaultFields(i2c(1, "3180", "CC")).map((x) => [x.label, x.value]));
    expect(iff).toMatchObject({ "Slave Address": "0x11", "I2C Mode": "16-bit registers", "Command Type": "Read", "Register Address": "0x3180", "Fault Values": "0xCC" });
    expect(parseFaultReply("{}")).toEqual({ ok: true, message: "" });
    expect(parseFaultReply('{"error":"not running"}').ok).toBe(false);
    expect(parseFaultReply('{"code":500,"message":"busy"}')).toEqual({ ok: false, message: "busy" });
  });

  it("opens an existing file and writes everything it does not edit back unchanged", () => {
    const c = ctx({ dirs: { bitfile: "C:\\bench\\fpga_bitfile" } });
    const { doc } = complete(c);
    const json = documentToJson(doc, c);
    const cam = json.cameraTester.testModes[0].cameraModels[0];
    cam.fifoCommands = { _comments: "kept", "0x01": { name: "channel", "address[0:7]": "0x01" } };
    cam.channelConfiguration[0].i2cWorker.monitoringCmd = { eventNumber: 3, dataStructure: [] };
    cam.channelConfiguration[0].vcConfiguration[0].frameAnalysisWorker.push({ Height: ["1536"], Width: ["1824"] });
    json.cameraTester.customKey = "x";
    const back = documentFromJson(structuredClone(json));
    expect(back.root.type).toBe("tester");
    expect(back.root.params.project).toBe("ADAS_Vision_Project_Sample_v1.0.0.json");
    expect(back.root.children[0].children[0].params.fpgaBitFile).toBe("FPGA_4IN4OUT_NI1487_Universal_v10.0.0.lvbitx");
    expect(documentToJson(back, c)).toEqual(json);
    // saving is stable: the written keys keep their order, kept keys follow them
    const once = JSON.stringify(documentToJson(back, c), null, 2);
    expect(JSON.stringify(documentToJson(documentFromJson(JSON.parse(once)), c), null, 2)).toBe(once);
    const fresh = JSON.stringify(documentToJson(doc, c), null, 2);   // a file Vision Studio wrote: identical after open + save
    expect(JSON.stringify(documentToJson(documentFromJson(JSON.parse(fresh)), c), null, 2)).toBe(fresh);
    expect(Object.keys(documentToJson(back, c).cameraTester).slice(0, 5)).toEqual(["author", "emailAddress", "date", "applicationName", "version"]);
    // without the project / settings the values from the file are kept
    const bare = documentToJson(back, defaultCatalog());
    expect(bare.cameraTester.testModes[0].cameraModels[0]).toMatchObject({ imager: "SENSOR_MODEL_X", fpgaDefaults: cam.fpgaDefaults });
    expect(bare.cameraTester.testModes[0].hardwareInfo).toEqual(json.cameraTester.testModes[0].hardwareInfo);
  });

  it("offers the modes, camera models and hardware of the selected project", () => {
    const c = ctx();
    expect(optionsFor("projectModes", c).values).toEqual(["CaptureMode", "PassthroughMode"]);
    expect(optionsFor("projectCameras", c).values).toEqual(["ADAS_Camera_Model_A"]);
    const rec = { cameraModel: "ADAS_Camera_Model_A", $mode: "CaptureMode" };
    expect(optionsFor("projectManufacturers", c, rec).values).toEqual(["NationalInstruments"]);
    expect(optionsFor("projectDeviceModels", c, { ...rec, manufacturer: "NationalInstruments" }).values).toEqual(["NI1487"]);
    expect(optionsFor("projectModes", defaultCatalog()).unknown).toBe(true);
    const params = { cameraModel: "ADAS_Camera_Model_A", manufacturer: "Acme", deviceModel: "X" };
    cascadeTesterCamera(params, c, "PassthroughMode");
    expect(params).toMatchObject({ manufacturer: "NationalInstruments", deviceModel: "NI1487" });
  });

  it("adds each project mode once and fills a new camera model from the project", () => {
    const c = ctx();
    const { t, cam, idx } = build(c);
    expect(childOptions(t, idx, c)[0]).toMatchObject({ enabled: true, description: "Next: PassthroughMode" });
    insertChild(t, childOptions(t, idx, c)[0].create());
    expect(childOptions(t, new TreeIndex(t), c)[0].enabled).toBe(false);
    expect(cam.params).toMatchObject({ cameraModel: "ADAS_Camera_Model_A", name: "ADAS_Camera_Model_A", deviceMode: "8in", fpgaBoardName: "board1" });
    expect(optionRecord(cam, idx).$mode).toBe("CaptureMode");
  });

  it("checks bit file, device and channels", () => {
    const c = ctx();
    const { doc, cam, ch } = complete(c);
    cam.params.fpgaBitFile = "FPGA_8IN_NI1486_capture_v10.0.0.lvbitx";
    cam.params.dataloggerCommands = "gone.json";
    const so = addChannel(cam, c, "ECU");
    so.params.channel = ch.params.channel;
    const msgs = validateTree(doc.root, new TreeIndex(doc.root), c).map((i) => `${i.severity}: ${i.message}`);
    expect(msgs).toContain("warning: Bit file FPGA_8IN_NI1486_capture_v10.0.0.lvbitx is built for NI1486, not for NI1487");
    expect(msgs).toContain("warning: Bit file FPGA_8IN_NI1486_capture_v10.0.0.lvbitx is a 8in build, but Device Mode is 4in/4out");
    expect(msgs).toContain("error: Datalogger Configuration 'gone.json' is not found in the datalogger_configuration folder");
    expect(msgs).toContain("error: Channel SI0 is used more than once in this camera model");
  });

  it("is self-contained: a missing project or Settings entry only warns when the file has the values", () => {
    const c = ctx();
    const { doc } = complete(c);
    const saved = exportTester(doc.root, c);
    saved.cameraTester.testModes[0].cameraModels[0].fpgaBoardName = "Board2";   // not in Settings
    saved.cameraTester.testModes[0].cameraModels[0].fpgaDefaults = { "SI_Ref_Clk_Freq_(Hz)": 25000000 };
    const vcj = saved.cameraTester.testModes[0].cameraModels[0].channelConfiguration[0].vcConfiguration[0];
    vcj.cameraDebayer = "MSIL_SVC";
    vcj.debayerConfiguration = { ...vcj.debayerConfiguration, imageSize: { width: 1280, height: 960 } };
    const debayer = structuredClone(vcj.debayerConfiguration);
    const opened = importCameraTester(saved).root;
    // the project file is gone and the Settings know neither Board2 nor MSIL_SVC
    const gone = ctx({ projectFiles: [], project: { name: "sample_v1.0.0.json", root: null, error: "gone" } }, null);
    const issues = validateTree(opened, new TreeIndex(opened), gone);
    const errors = issues.filter((i) => i.severity === "error").map((i) => i.message);
    expect(errors).toEqual([]);
    const warn = issues.filter((i) => i.severity === "warning").map((i) => i.message);
    expect(warn).toContain(`Project Configuration '${opened.params.project}' is not found in the project configuration folder – the values saved in this file are used`);
    expect(warn).toContain("FPGA Board Defaults 'Board2' is not in Settings › FPGA board defaults – the values saved in this file are used");
    expect(warn.some((m) => m.startsWith("Debayer Configuration 'MSIL_SVC' is not in Settings"))).toBe(true);
    // Save / Start write the saved values unchanged
    const again = exportTester(opened, gone).cameraTester;
    const cam = again.testModes[0].cameraModels[0];
    expect(cam.fpgaDefaults).toEqual({ "SI_Ref_Clk_Freq_(Hz)": 25000000 });
    expect(cam.channelConfiguration[0].vcConfiguration[0].debayerConfiguration).toEqual(debayer);
    expect(again.project).toEqual(saved.cameraTester.project);
    expect(again.testModes[0].hardwareInfo).toEqual(saved.cameraTester.testModes[0].hardwareInfo);
    // a new tester has no saved values: the same references are errors
    const fresh = complete(c);
    fresh.cam.params.fpgaBoardName = "Board2";
    const freshErrors = validateTree(fresh.doc.root, new TreeIndex(fresh.doc.root), c).filter((i) => i.severity === "error").map((i) => i.message);
    expect(freshErrors.some((m) => m.startsWith("FPGA Board Defaults 'Board2' is not one of"))).toBe(true);
  });

  it("reports what the schema rejects on the node it comes from", () => {
    const c = ctx();
    const { doc, mode, vc } = complete(c);
    mode.params.mode = "EMCMode"; // not a CTP test mode
    vc.params.virtualChannel = 7;  // not in the project → frameInfo comes out incomplete? no: default frameInfo is valid
    const issues = schemaIssues(doc.root, c);
    expect(issues.map((i) => i.message)).toContain('Tester schema: testModes[0].mode must be one of "CaptureMode", "PassthroughMode"');
    expect(issues.find((i) => i.message.includes("testModes[0].mode"))!.nodeId).toBe(mode.id);
  });

  it("writes i2cCheckingConfig from the project only with Monitoring & Checking", () => {
    const c = ctx();
    const { t, ch } = complete(c);
    const w = ch.children.find((x) => x.type === "i2cWorker")!;
    const idx = new TreeIndex(t);
    expect(i2cCheckingMonitoring(w, idx, c).checking).toBe(false);
    w.params.i2cWorkerMode = "Monitoring & Checking";
    const info = i2cCheckingMonitoring(w, idx, c);
    expect(info.checking).toBe(true);
    expect(info.monitoring?.type).toBe("monitoring");
    const out = exportTester(t, c) as any;
    const cfg = out.cameraTester.testModes[0].cameraModels[0].channelConfiguration[0].i2cWorker.i2cCheckingConfig;
    expect(Object.keys(cfg).sort()).toEqual(["error_count", "register_monitor", "temperature_monitor"]);
    expect(cfg.register_monitor).toEqual(info.monitoring!.params.register_monitor);
    expect(validate(out)).toBe(true);
    expect(schemaIssues(t, c).filter((i) => i.nodeId === w.id)).toEqual([]);
    // the project's camera model has no I2C Monitoring → warning on the worker, file carries null
    const p = project();
    const pc = findChild(p, "cameras")!.children[0];
    pc.children = pc.children.filter((k) => k.type !== "monitoring");
    const c2 = ctx({}, p);
    const out2 = exportTester(t, c2) as any;
    expect(out2.cameraTester.testModes[0].cameraModels[0].channelConfiguration[0].i2cWorker.i2cCheckingConfig).toBeNull();
    expect(schemaIssues(t, c2).filter((i) => i.nodeId === w.id).map((i) => i.severity)).toEqual(["warning"]);
  });

  it("lets the tester edit its own I2C checking config without changing the project", () => {
    const c = ctx();
    const { t, ch } = complete(c);
    const w = ch.children.find((x) => x.type === "i2cWorker")!;
    w.params.i2cWorkerMode = "Monitoring & Checking";
    const idx = new TreeIndex(t);
    const before = i2cCheckingMonitoring(w, idx, c);
    expect(before.own).toBe(false);
    const projectJson = JSON.stringify(before.projectConfig);
    // the tester's copy: one temperature sensor more
    w.params.checkingConfig = structuredClone(before.projectConfig);
    w.params.checkingConfig.temperature_monitor.push({ Mode: "Read", "Slave Address": 0x35, "Register(s)_IntegerBit": [1], "Register(s)_FractionBit": [2],
      "Min Limit": 90, "Max Limit": 10, Value: 0, Description: "PMIC", "Link Options": "Link A" });
    const after = i2cCheckingMonitoring(w, idx, c);
    expect(after.own).toBe(true);
    expect(JSON.stringify(after.projectConfig)).toBe(projectJson); // the project is untouched
    const out = exportTester(t, c) as any;
    const cfg = out.cameraTester.testModes[0].cameraModels[0].channelConfiguration[0].i2cWorker.i2cCheckingConfig;
    expect(cfg.temperature_monitor).toHaveLength(after.projectConfig!.temperature_monitor.length + 1);
    // the copy gets the project's checks (Min Limit above Max Limit)
    expect(validateTree(t, idx, c).some((i) => i.nodeId === w.id && i.table === "temperature_monitor" && i.severity === "error")).toBe(true);
    // opening the saved tester keeps the copy; Monitoring only writes null and keeps the copy for later
    const back = importCameraTester(out).root;
    const w2 = (function find(n: CNode): CNode | undefined { return n.type === "i2cWorker" ? n : n.children.map(find).find(Boolean); })(back)!;
    expect(w2.params.checkingConfig.temperature_monitor).toHaveLength(cfg.temperature_monitor.length);
    w.params.i2cWorkerMode = "Monitoring";
    expect((exportTester(t, c) as any).cameraTester.testModes[0].cameraModels[0].channelConfiguration[0].i2cWorker.i2cCheckingConfig).toBeNull();
    expect(w.params.checkingConfig).toBeTruthy();
  });

  it("reuses the written camera models for the schema check only while nothing changed", () => {
    const c = ctx({ dirs: { bitfile: "/a" } });
    const { t } = complete(c);
    const cams = (r: CNode, cat: Catalog) => (exportTester(r, cat, true) as any).cameraTester.testModes[0].cameraModels;
    const first = cams(t, c)[0];
    expect(cams(t, c)[0]).toBe(first);                                  // same node + catalog: reused
    expect((exportTester(t, c) as any).cameraTester.testModes[0].cameraModels[0]).not.toBe(first); // normal export: always fresh
    // edit the camera model the immer way (new node objects along the path)
    const t2 = produce(t, (d) => { d.children[0].children[0].params.deviceResource = "PXI9Slot9"; });
    expect(cams(t2, c)[0].deviceResource).toBe("PXI9Slot9");
    // other settings (catalog): written again
    const c2 = { ...c, ctx: { ...c.ctx!, dirs: { bitfile: "/b" } } };
    expect(cams(t2, c2)[0].fpgaBitFile).toBe("/b/FPGA_4IN4OUT_NI1487_Universal_v10.0.0.lvbitx");
    // the problems follow the edit
    const t3 = produce(t2, (d) => { d.children[0].children[0].params.deviceMode = "nonsense"; });
    expect(validateTree(t3, new TreeIndex(t3), c2).some((i) => i.field === "deviceMode")).toBe(true);
  });

  it("caches dropdown lists only during one validation pass", () => {
    const c = ctx();
    expect(optionsFor("projectCameras", c)).not.toBe(optionsFor("projectCameras", c));
    const p = project();
    const c2 = ctx({}, p);
    const before = optionsFor("projectCameras", c2).values;
    findChild(p, "cameras")!.children[0].params.model = "Renamed";      // outside a pass: seen right away
    expect(optionsFor("projectCameras", c2).values).not.toEqual(before);
  });

  it("duplicates a channel: same values, next free channel, numbered name", () => {
    const c = ctx();
    const { doc, cam, ch, vc } = complete(c);
    Object.assign(ch.params, { channelName: "CH0", pocMode: "Auxiliary", streamingMode: "Continuous", cybersecurityEnable: true, lvClass: "X3F(OVT)" });
    ch.children.find((k) => k.type === "i2cWorker")!.params.pauseTime = 250;
    vc.params.name = "Front_VC";
    const dup = (n: CNode) => { const d = duplicateNode(structuredClone(n), cam); cam.children.splice(cam.children.indexOf(n) + 1, 0, d); return d; };
    const d1 = dup(ch);
    expect([d1.params.channel, d1.params.channelName]).toEqual(["SI1", "CH0 (1)"]);
    // everything else, the I2C worker and the virtual channels are copied, with new ids
    const strip = (n: CNode): unknown => ({ type: n.type, params: { ...n.params, channel: undefined, channelName: undefined }, children: n.children.map(strip) });
    expect(strip(d1)).toEqual(strip(ch));
    const ids = (n: CNode): string[] => [n.id, ...n.children.flatMap(ids)];
    expect(ids(d1).some((i) => ids(ch).includes(i))).toBe(false);
    // again: SI2 / "CH0 (2)"; the copy of a copy keeps the base name
    expect([dup(ch).params.channel, cam.children[1].params.channelName]).toEqual(["SI2", "CH0 (2)"]);
    const d3 = dup(d1);
    expect([d3.params.channel, d3.params.channelName]).toEqual(["SI3", "CH0 (3)"]);
    // the file has two channels with distinct channels and names, and no problems from them
    const errs = validateTree(doc.root, new TreeIndex(doc.root), c).filter((i) => i.severity === "error");
    expect(errs).toEqual([]);
    // free gaps first after the source, then before it; none left → null
    expect(nextFreeChannel("SI2", ["SI0", "SI2", "SI3"])).toBe("SI4");
    expect(nextFreeChannel("SI6", ["SI0", "SI1", "SI6", "SI7"])).toBe("SI2");
    expect(nextFreeChannel("SO1", ["SO1"])).toBe("SO2");
    expect(nextFreeChannel("SI0", ["SI0", "SI1", "SI2", "SI3", "SI4", "SI5", "SI6", "SI7"])).toBeNull();
    expect(copyName("CH0 (2)", ["CH0", "CH0 (2)"])).toBe("CH0 (1)");
    expect(copyName("", [])).toBe("Channel (1)");
  });

  it("duplicates a PassthroughMode channel pair with a free output too", () => {
    const c = ctx();
    const doc = newTesterDocument("sample_v1.0.0.json");
    currentRoot = doc.root;
    const pass = mk("testerMode", { mode: "PassthroughMode", multipleDisplay: false });
    insertChild(doc.root, pass);
    const cam = childOptions(pass, new TreeIndex(doc.root), c)[0].create();
    insertChild(pass, cam);
    const ch = childOptions(cam, new TreeIndex(doc.root), c)[0].create();
    Object.assign(ch.params, { channelName: "CH0_In", outputChannelName: "CH0_Out", soCsiDatarate: 1500 });
    insertChild(cam, ch);
    const d = duplicateNode(structuredClone(ch), cam, "PassthroughMode");
    expect([d.params.channel, d.params.channelName, d.params.outputChannel, d.params.outputChannelName, d.params.soCsiDatarate])
      .toEqual(["SI1", "CH0_In (1)", "SO1", "CH0_Out (1)", 1500]);
  });

  it("gives every channel an I2C worker and every virtual channel a frame analysis worker", () => {
    const c = ctx();
    const { cam } = build(c);
    const ch = addChannel(cam, c);
    expect(ch.children.map((x) => x.type)).toEqual(["i2cWorker"]);
    expect(DEFS.i2cWorker.deletable).toBe(false);
    const vc = addVc(ch, c);
    expect(vc.children.map((x) => x.type)).toEqual(["frameAnalysisWorker"]);
    expect(vc.children[0].params.frameVerification).toBe(true);
    expect(nodeLabel(ch)).toBe("SI0 – Front");
    expect(nodeLabel(vc)).toBe("VC0 – Front");
  });

  it("shows Multiple Display only when the project enables EMCfeature", () => {
    const off = ctx();
    const { doc, mode, idx } = build(off);
    expect(featureEnabled(idx, "EMCfeature", off)).toBe(false);
    mode.params.multipleDisplay = "not a bool";
    expect(validateTree(doc.root, idx, off).filter((i) => i.field === "multipleDisplay")).toEqual([]);
  });

  it("exports without a project loaded (all lists unknown)", () => {
    const doc = newTesterDocument("x_v1.0.0.json");
    expect(exportTester(doc.root, defaultCatalog()).cameraTester.project).toEqual({ name: "x", version: "" });
  });
});
