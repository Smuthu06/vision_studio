import { describe, expect, it } from "vitest";
import {
  answer, chipData, clearsOnRead, fieldValue, linkProblem, matchChip, meaning, parseQuestion, recipeText,
  type ChipData, type ChipInfo, type Chosen, type Reg, type RegField,
} from "../core/i2cAssistant";
import { cameraChips } from "../core/ctpTester";
import { defaultCatalog } from "../core/catalog";
import { documentFromJson } from "../core/model";
import fs from "node:fs";

// made-up chips: real datasheet contents aren't in the repository
const info = (device: string, role: string, bits = 16, write = ["0x80"]): ChipInfo =>
  ({ device, vendor: "", role, document: "Rev 1", status: "draft", regAddrBits: bits, i2cWrite: write, i2c7bit: write.map((w) => `0x${(parseInt(w, 16) / 2).toString(16)}`), selectedBy: "", registers: 1 });
const F = (msb: number, lsb: number, name: string, p: Partial<RegField> = {}): RegField =>
  ({ msb, lsb, name, type: "R/W", def: 0, description: "", decode: "", reserved: false, review: "", ...p });
const R = (addr: number, name: string, fields: RegField[], p: Partial<Reg> = {}): Reg =>
  ({ space: "main", addr, hex: `0x${addr.toString(16).toUpperCase().padStart(2, "0")}`, name, reset: "0x00", page: 5, reserved: false, block: "", portPaged: false, description: "", review: "", fields, ...p });

const INFOS = [info("MAX96717F", "serializer"), info("DS90UB953-Q1", "serializer", 8, ["0x30", "0x32"]), info("DS90UB933-Q1", "serializer", 8), info("MAX96716A", "deserializer"), info("DS90UB954-Q1", "deserializer", 8)];
const LOCK = R(0x13, "CTRL3", [F(3, 3, "LOCKED", { type: "R", decode: "0b0: Link not locked\n0b1: Link locked" }), F(1, 0, "MODE", { decode: "0b01: One\n0b10: Two" })]);
const DATA: ChipData = {
  device: "X", rules: [{ text: "Wait for LOCKED before writing 0x0013", page: 9 }],
  recipes: [{ name: "Set link A to 3Gbps", when: "Link A", conditions: "", page: 7, status: "draft", steps: [{ addr: "0x01", value: "0x01", mask: "0x03", note: "rate" }] }],
  registers: [R(0x01, "REG1", [F(1, 0, "RX_RATE")]), LOCK, R(0x30, "GPIOA", [F(5, 0, "GPIO_CDLY", { def: 1 })]), R(0x31, "GPIOB", [F(0, 0, "GPIO_EN")]), R(0x40, "RESERVED", [], { reserved: true }),
    R(0x13, "PAT", [F(7, 0, "PAT_VAL")], { space: "indirect 0" })],
};
const pick = (ser: string, des = "", data: ChipData | undefined = DATA): Chosen[] => [["serializer", ser], ["deserializer", des], ["imager", ""]].map(([role, name]) => {
  const chip = matchChip(name, role as Chosen["role"], INFOS)?.chip;
  return { role: role as Chosen["role"], name: chip?.device ?? name, info: chip, data: chip && data };
});
const one = (q: string, c = pick("MAX96717F", "MAX96716A")) => { const a = answer(q, c); expect(a).toHaveLength(1); return a[0]; };

describe("I2C Assistant", () => {
  it("finds the chip for the names benches use", () => {
    const m = (n: string, r: "serializer" | "deserializer" = "serializer") => { const x = matchChip(n, r, INFOS); return x && [x.chip.device, x.exact]; };
    expect(m("MAX96717F")).toEqual(["MAX96717F", true]);
    expect(m("max96717")).toEqual(["MAX96717F", false]);
    expect(m("TI933")).toEqual(["DS90UB933-Q1", false]);
    expect(m("DS90UB953")).toEqual(["DS90UB953-Q1", true]);
    expect(m("DS90UB954", "deserializer")).toEqual(["DS90UB954-Q1", true]);
    expect(m("DS90UB954")).toBeNull();              // a deserializer is never offered as the serializer
    expect(m("SER_IC_PART_A")).toBeNull();
    expect(m("")).toBeNull();
    const two = [...INFOS, info("MAX96717R", "serializer")];
    expect(matchChip("MAX96717", "serializer", two)).toBeNull();   // two variants: the user chooses
  });

  it("warns about GMSL with FPD-Link", () => {
    expect(linkProblem(INFOS[0], INFOS[4])).toContain("can't be linked");
    expect(linkProblem(INFOS[0], INFOS[3])).toBeNull();
    expect(linkProblem(undefined, INFOS[3])).toBeNull();
  });

  it("takes questions apart", () => {
    expect(parseQuestion("what is the 0x30 regisert in serializer.")).toMatchObject({ roles: ["serializer"], addr: 0x30, value: null });
    expect(parseQuestion("register 30 in the deserializer")).toMatchObject({ roles: ["deserializer"], addr: 0x30 });
    expect(parseQuestion("0x13 = 0x18")).toMatchObject({ roles: [], addr: 0x13, value: 0x18 });
    expect(parseQuestion("set link A to 3Gbps").addr).toBeNull();
    expect(parseQuestion("temperature sensor").roles).toEqual([]);
  });

  it("answers an address: known, reserved, not described, and the chip's own I2C address", () => {
    expect(one("what is the 0x30 register in serializer")).toMatchObject({ kind: "register", role: "serializer", chip: "MAX96717F", reg: { name: "GPIOA" } });
    expect(one("0x40 in the serializer").kind).toBe("reserved");
    expect(one("0x32 in the serializer", pick("DS90UB953"))).toMatchObject({ kind: "missing", hex: "0x32", ownAddress: true });
    const far = one("0x35 in the serializer");
    expect(far.kind === "missing" && [far.hex, far.near.map((r) => r.hex), far.ownAddress]).toEqual(["0x0035", ["0x13", "0x30", "0x31"], false]);
    const both = one("0x13 in the serializer");
    expect(both.kind === "register" && [both.reg.name, both.sameAddress.map((r) => r.name), both.rules.length]).toEqual(["CTRL3", ["PAT"], 1]);
  });

  it("asks for a chip, says when there is no data, and uses both chips when none is named", () => {
    expect(one("0x30 in the serializer", pick("")).kind).toBe("choose");
    expect(one("0x30 in the serializer", pick("SER_IC_PART_A"))).toMatchObject({ kind: "noData", chip: "SER_IC_PART_A" });
    expect(answer("0x30", pick("MAX96717F", "MAX96716A")).map((a) => a.role)).toEqual(["serializer", "deserializer"]);
    expect(answer("0x30 of the MAX96716A", pick("MAX96717F", "MAX96716A")).map((a) => a.role)).toEqual(["deserializer"]);
  });

  it("finds registers by words and sequences by purpose", () => {
    expect(one("is the link locked, serializer")).toMatchObject({ kind: "register", reg: { name: "CTRL3" } });
    expect(one("GPIO_CDLY serializer")).toMatchObject({ kind: "register", reg: { name: "GPIOA" } });
    expect(one("how do I set the link to 3Gbps in the serializer?")).toMatchObject({ kind: "recipes", all: false });
    expect(one("init sequence serializer")).toMatchObject({ kind: "recipes", all: true });
    expect(one("init sequence serializer", pick("MAX96717F", "", { ...DATA, recipes: [] })).kind).toBe("noSequence");
    expect(one("banana serializer").kind).toBe("nothing");
    expect(recipeText("X", DATA.recipes[0])).toContain("DRAFT");
  });

  it("decodes values with the datasheet's own words, and never invents one", () => {
    const [locked, mode] = LOCK.fields;
    expect([fieldValue(locked, 0x18), fieldValue(mode, 0x02)]).toEqual([1, 2]);
    expect(meaning(locked, 1)).toBe("Link locked");
    expect(meaning(mode, 2)).toBe("Two");
    expect(meaning(mode, 3)).toBeNull();
    expect(meaning(F(1, 0, "X", { description: "10: Two GPIOs" }), 2)).toBe("Two GPIOs");
    expect(meaning(F(3, 0, "X", { decode: "0b0XX1: any" }), 1)).toBeNull();
  });

  it("knows registers that change when they are read", () => {
    expect(clearsOnRead(R(1, "A", [F(0, 0, "E", { type: "R/RC" })]))).toBe(true);
    expect(clearsOnRead(R(1, "A", [F(0, 0, "E", { type: "R", description: "This bit is cleared on read." })]))).toBe(true);
    expect(clearsOnRead(LOCK)).toBe(false);
  });

  it("shares the bits of a register range", () => {
    const d = chipData({ ...DATA, registers: [R(0x50, "ID", [F(7, 0, "ID_X")]), R(0x51, "ID", []), R(0x52, "RESERVED", [], { reserved: true })] });
    expect(d.registers.map((r) => r.fields.length)).toEqual([1, 1, 0]);
  });

  it("takes the camera's chips from a tester, not the ECU-side serializer of the board", () => {
    const root = documentFromJson(JSON.parse(fs.readFileSync("e2e/fixtures/backend/Backend_Bench_v1.0.0.json", "utf8"))).root;
    const cams = cameraChips(root, defaultCatalog());
    expect(cams.length).toBeGreaterThan(0);
    expect(cams[0]).toMatchObject({ imager: "SENSOR_MODEL_X", serializer: "SER_IC_PART_A", deserializer: "DES_IC_PART_B" });
    expect(cams[0].channels.length).toBeGreaterThan(0);
    const json = JSON.parse(fs.readFileSync("e2e/fixtures/backend/Backend_Bench_v1.0.0.json", "utf8"));
    const mode = json.cameraTester.testModes[0];
    mode.mode = "PassthroughMode";
    mode.hardwareInfo.forEach((h: Record<string, string>) => { h.serializer = "ECU_SIDE"; });
    expect(cameraChips(documentFromJson(json).root, defaultCatalog())[0].serializer).toBe("SER_IC_PART_A");
  });
});
