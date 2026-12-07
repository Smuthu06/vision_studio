"""Builds the Camera Config Sheet test workbooks (spec: Google Sheet to JSON, schema 1.0.0).

  Camera_Config_Sheet.xlsx      valid: two camera models, every tab used
  Camera_Config_Sheet_bad.xlsx  the same with mistakes the converter must report

Run: python e2e/fixtures/sheet/make_sheet.py   (needs openpyxl)
"""
import datetime
from pathlib import Path

from openpyxl import Workbook

HERE = Path(__file__).parent
TABS = {
    "Camera": ["Camera Model", "Packet Format", "Imager", "Operating Voltage (V)", "Serializer", "EEPROM Length", "EEPROM Address",
               "Imager Address", "EEPROM Hash Reg Address", "Hash Length", "HW Mode", "Capture Hardware"],
    "Frame Outputs": ["Camera Model", "VC Number", "VC Name", "FPS Max", "FPS Min", "Output Name", "Data Identifier", "Data Format", "X Size", "Y Size"],
    "Embedded Lines": ["Camera Model", "VC Number", "Output Name", "Line Number", "Field Name", "Offset", "Length", "Formula", "Tag Included", "Byte Order"],
    "Temp Monitor": ["Camera Model", "Mode", "Slave Address", "Integer Reg 1", "Integer Reg 2", "Fraction Reg 1", "Fraction Reg 2", "Max Limit", "Min Limit",
                     "Description", "Link Options", "Value"],
    "Register Monitor": ["Camera Model", "Mode", "Slave Address", "Register 1", "Register 2", "Mask / Write or Delay Value", "Expectation", "Error String",
                         "Link Options", "Bit Mode", "Read Bytes"],
    "Error Count": ["Camera Model", "Mode", "Slave Address", "Register 1", "Register 2", "Mask / Write or Delay Value", "Error Description", "Link Options"],
    "Reaction Analysis": ["Camera Model", "Name", "Description", "Trigger: Source Worker", "Trigger: Parameter Name", "Trigger: Operator",
                          "Trigger: Comparison Value", "Trigger Data (E data)", "Expectation: Source Worker", "Expectation: Parameter Name",
                          "Expectation: Operator", "Expectation: Comparison Value", "Timeout (ms)"],
}

GOOD = {
    "Camera": [
        ["SVC", "yuv422 8bit", "OVT_X1G", 12, "TI933", None, None, "0x00", "0x00", None, "CaptureMode", "NationalInstruments | NI1486 | DS90UB954"],
        ["RVC", "raw12", "OVT_X3F", 9.5, "MAX96717", 256, "0x50, 0x51", "0x36", "0x1F", 32, "PassthroughMode", "NationalInstruments | NI1487 | MAX96716A"],
    ],
    "Frame Outputs": [
        ["SVC", 0, "VC", 30.1, 29.9, "Header", "0x1E", "yuv422 8bit", 1280, 2],
        ["SVC", 0, "ignored-name", 99, 1, "Image", "0x1E", "yuv422 8bit", 1280, 960],
        ["RVC", 1, "Rear", 30, 29.5, "Image", "0x2c", "raw12", 1920, 1080],
        ["RVC", 1, None, None, None, "Footer", "0x2C", "raw12", 1920, 1],
    ],
    "Embedded Lines": [
        ["SVC", 0, "Header", 0, "EL Data", 0, 16, None, "false", "Big Indian"],
        ["SVC", 0, "Header", 0, "Frame Counter", 16, 4, "x", None, None],
        ["SVC", 0, "Header", 1, "Temperature", 2, 1, "x - 50", "true", "Little Indian"],
    ],
    "Temp Monitor": [
        ["SVC", "Read", "0x6D", "0x4D", "0x25", "0x4D", "0x26", 125, -40, "SENSOR_TEMPERATURE", "None", 0],
        ["SVC", "Delay", None, None, None, None, None, None, None, "wait", "None", 100],
    ],
    "Register Monitor": [
        ["SVC", "Read", "0x61", "0x00", "0x04", "0xE9", "0xE9", "DEVICE_STS", "None", "8-Bit", None],
        ["RVC", "Write", "0x40", "0x01", "0x13", "0x08", None, "set", "Link A", "16-Bit", 2],
    ],
    "Error Count": [
        ["SVC", "Read", None, None, None, None, "ff", "None"],
        ["RVC", "Read", "0x51", "0x22", None, "0xFF", "DISPARITY", "Link B"],
    ],
    "Reaction Analysis": [
        ["SVC", "Turn on time", None, "I2C Worker", "I2C Write Payload", "Equal to", "0x90,0x2E,0x0E", "0x6C,0x4D,0x25,0x0A",
         "Frame Analysis Worker", "Frame Counter", "Greater than", "0,4,1", 500],
    ],
}


def build(path: Path, data: dict, project: dict) -> None:
    wb = Workbook()
    ins = wb.active
    ins.title = "Instructions"
    ins["A1"] = "Fill in the tabs; data from row 3."
    p = wb.create_sheet("Project")
    p["A1"] = "Project"
    for row, (label, value) in enumerate([("Author", project["author"]), ("Email address", project["email"]), ("Version", project["version"]),
                                          ("Date", project["date"]), ("Project name", project["name"]), ("Schema version", project["schema"])], start=3):
        p.cell(row=row, column=1, value=label)
        c = p.cell(row=row, column=2, value=value)
        if isinstance(value, datetime.date):
            c.number_format = "DD-MM-YYYY"
    p["A11"] = "Mode"
    for i, (mode, feats) in enumerate(project["modes"]):
        p.cell(row=12 + i, column=1, value=mode)
        for j, f in enumerate(feats):
            p.cell(row=12 + i, column=2 + j, value=f)
    for tab, header in TABS.items():
        ws = wb.create_sheet(tab)
        ws.append(header)
        ws.append([f"hint: {h}" for h in header])  # row 2: hints, ignored
        rows = data.get(tab, [])
        for r, values in enumerate(rows, start=3):
            for col, v in enumerate(values, start=1):
                if v is None:
                    continue
                c = ws.cell(row=r + (2 if tab == "Temp Monitor" and r == 4 else 0), column=col, value=v)  # leaves an empty row 4
                if isinstance(v, str) and v.lower().startswith("0x"):
                    c.number_format = "@"  # text, as the sheet does
    lists = wb.create_sheet("Lists")
    lists["A1"] = "Project Mode"
    wb.save(path)


build(HERE / "Camera_Config_Sheet.xlsx", GOOD, {
    "author": "Jane Architect", "email": "jane.architect@example.com", "version": "V.1.0.0", "date": datetime.date(2026, 12, 7),
    "name": "MSIL_SVC_DV", "schema": None,
    "modes": [("CaptureMode", ["DataLogger"]), ("PassthroughMode", ["DataLogger", "FaultInjection", "EMCFeatures"])]})

BAD = {k: [list(r) for r in v] for k, v in GOOD.items()}
BAD["Camera"].append(["SVC", "raw8", "OVT_X1G", 12, "", None, None, "0x00", "0x00", None, "CaptureMode", "NI | NI1486"])   # duplicate + bad hardware
BAD["Frame Outputs"].append(["XYZ", 0, "VC", 30, 29, "Image", "0x2A", "raw8", 10, 10])                                  # unknown camera
BAD["Embedded Lines"].append(["SVC", 0, "Footer", 0, "x", 0, 1, None, "false", "Big Indian"])                            # output not in Frame Outputs
BAD["Register Monitor"].append(["SVC", "Read", "0xZZ", "0x00", "0x100", "0xFF", "0x01", "bad", "Link C", "8-Bit", 0])   # bad hex, reg > 0xFF, link, read bytes
BAD["Reaction Analysis"].append(["SVC", "R2", None, "Some Worker", "custom", "Equal", "1", "", "I2C Worker", "I2C Read Payload", "Equal to", "1", None])
build(HERE / "Camera_Config_Sheet_bad.xlsx", BAD, {
    "author": "Jane", "email": "", "version": "V.1.0.1", "date": "07-12-2026", "name": "BAD", "schema": "1.0.0",
    "modes": [("CaptureMode", ["DataLogger"])]})
print("written", HERE)
