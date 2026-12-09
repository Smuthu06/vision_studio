import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { readXlsx, colIndex, colName } from "../core/xlsx";
import { convertWorkbook, projectDate, projectFileName, sheetIdFromLink } from "../core/sheetToProject";
import { documentFromJson, documentToJson } from "../core/model";

const fixture = (f: string) => readXlsx(readFileSync(`e2e/fixtures/sheet/${f}`));

describe("Camera Config Sheet → project JSON", () => {
  it("converts the sheet as specified (key order included)", () => {
    const r = convertWorkbook(fixture("Camera_Config_Sheet.xlsx"));
    expect(r.errors).toEqual([]);
    // a Windows checkout may turn the fixture's line endings into CRLF
    const expected = readFileSync("e2e/fixtures/sheet/expected_project.json", "utf8").replace(/\r\n/g, "\n");
    expect(JSON.stringify(r.json, null, 2) + "\n").toBe(expected);
    const p = r.json!.project;
    expect(p.date).toBe("07-12-2026");                    // an Excel date cell → DD-MM-YYYY
    expect(p.schemaVersion).toBe("1.0.0");                // B8 empty → default
    const svc = p.cameraModels[0];
    expect(svc.frameInformation[0].virtualChannelName).toBe("VC");   // first row of the VC wins
    expect(svc.frameInformation[0].frameOutput[1].embeddedLine).toBeUndefined();
    expect(svc.i2c_monitoring.temperature_monitor).toHaveLength(2);  // the empty row in between is skipped
    expect(svc.faultInjection.reaction_analysis[0].expectation.source_worker).toBe("FM Worker");
    expect(p.cameraModels[1].hw[0].passthroughMode.model).toBe("NI1487");
    expect(p.cameraModels[1].i2c_monitoring.error_count[0]["Register(s)"]).toEqual([34]); // only Register 1 → one element
    expect(r.warnings.map((w) => w.cell)).toEqual(["J3"]);           // soft drop-down override
  });

  it("the converted project opens in the editor and saves back unchanged", () => {
    const json = convertWorkbook(fixture("Camera_Config_Sheet.xlsx")).json!;
    const again = documentToJson(documentFromJson(json));
    const norm = (j: unknown) => JSON.parse(JSON.stringify(j, (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v)));
    expect(norm(again)).toEqual(norm(json));
  });

  it("reports every mistake with tab and cell, and creates nothing", () => {
    const r = convertWorkbook(fixture("Camera_Config_Sheet_bad.xlsx"));
    expect(r.json).toBeNull();
    const at = r.errors.map((e) => `${e.tab}!${e.cell}`);
    expect(at).toEqual(expect.arrayContaining(["Camera!A5", "Frame Outputs!A7", "Embedded Lines!C6", "Register Monitor!E5", "Register Monitor!K5",
      "Register Monitor!C5", "Register Monitor!I5", "Reaction Analysis!M4", "Reaction Analysis!D4", "Reaction Analysis!F4"]));
    expect(r.errors.find((e) => e.cell === "A7")!.message).toBe('camera model "XYZ" is used in a tab but not defined in the Camera tab');
  });

  it("names the missing tabs of a workbook that is not the sheet", () => {
    const wb = readXlsx(zipSync({
      "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
      "xl/worksheets/sheet1.xml": strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>x &amp; y</t></is></c></row></sheetData></worksheet>'),
    }));
    expect(wb.sheets.get("Sheet1")!.get("A1")).toBe("x & y");
    const r = convertWorkbook(wb);
    expect(r.json).toBeNull();
    expect(r.errors[0].message).toMatch(/Tabs missing: Project, Camera/);
    expect(() => readXlsx(strToU8("not a zip"))).toThrow(/not an \.xlsx/);
  });

  it("helpers", () => {
    expect([colIndex("A"), colIndex("L"), colIndex("AA"), colName(0), colName(27)]).toEqual([0, 11, 26, "A", "AB"]);
    expect(projectDate("46363")).toBe("07-12-2026");
    expect(projectDate("07-12-2026")).toBe("07-12-2026");
    expect(projectFileName({ project: { project: "MSIL SVC DV", version: "V.1.0.0" } })).toBe("MSIL_SVC_DV_v1.0.0.json");
    expect(sheetIdFromLink("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0")).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789");
    expect(sheetIdFromLink("https://example.com/x")).toBeNull();
  });
});
