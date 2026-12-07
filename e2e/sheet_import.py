"""File > Convert Sheet to Project: .xlsx file, Google Sheets link (Drive API, public link), errors.

Usage: python e2e/sheet_import.py <url> <fixtures/sheet folder> <screenshots dir>
(fake_drive.py serves the sheet: SHARED_SHEET through the Drive API, PUBLIC_SHEET as a public link.)
"""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

URL, FIX, OUT = sys.argv[1:4]
FIX = Path(FIX)
EXPECTED = json.loads((FIX / "expected_project.json").read_text(encoding="utf-8"))
errors = []


def open_dialog(page):
    page.click("#file-menu-btn")
    page.locator(".menu-item", has_text="Convert Sheet to Project").click()
    d = page.get_by_test_id("sheet-import")
    d.wait_for()
    return d


with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 950})
    page.on("console", lambda m: m.type == "error" and "favicon" not in m.text and errors.append(m.text))
    page.goto(URL)
    page.wait_for_selector("[data-testid=start-screen]")

    # ---- an .xlsx with mistakes: errors listed by tab and cell, no project
    d = open_dialog(page)
    d.get_by_test_id("sheet-file").set_input_files(str(FIX / "Camera_Config_Sheet_bad.xlsx"))
    d.get_by_test_id("sheet-report").wait_for()
    assert "errors to fix in the sheet" in d.get_by_test_id("sheet-verdict").inner_text()
    report = d.get_by_test_id("sheet-report").inner_text()
    assert 'camera model "XYZ" is used in a tab but not defined in the Camera tab' in report and "Register Monitor" in report
    assert d.get_by_test_id("sheet-open").is_disabled()
    page.screenshot(path=f"{OUT}/sheet_errors.png")

    # ---- not an .xlsx
    bogus = Path(OUT) / "not-a-sheet.xlsx"
    bogus.write_text("hello")
    d.get_by_test_id("sheet-file").set_input_files(str(bogus))
    assert "not an .xlsx file" in d.get_by_test_id("sheet-failure").inner_text()

    # ---- the valid .xlsx → report → Open as new project
    d.get_by_test_id("sheet-file").set_input_files(str(FIX / "Camera_Config_Sheet.xlsx"))
    page.wait_for_selector("[data-testid=sheet-verdict]:has-text('Ready')")
    report = d.get_by_test_id("sheet-report").inner_text()
    assert "MSIL_SVC_DV" in report and "SVC, RVC" in report and "Frame Outputs 4" in report, report
    assert "Frame Counter" in report, "the soft drop-down warning is listed"
    page.screenshot(path=f"{OUT}/sheet_ready.png")
    d.get_by_test_id("sheet-open").click()
    d.wait_for(state="detached")
    page.wait_for_selector(".tree-row")
    assert page.locator(".tree-row", has_text="SVC").count() and page.locator(".tree-row", has_text="RVC").count()
    assert "MSIL_SVC_DV_vV.1.0.0.json" not in page.title() and "MSIL_SVC_DV_v1.0.0.json" in page.title(), page.title()
    assert page.title().startswith("●"), "unsaved"
    page.screenshot(path=f"{OUT}/sheet_opened.png")

    # ---- Google Sheets link, read through the Config Manager's Drive access
    d = open_dialog(page)
    d.get_by_role("tab", name="Google Sheets link").click()
    d.get_by_label("Google Sheets link").fill("https://docs.google.com/spreadsheets/d/1SharedSheetForTheConfigManager0001/edit#gid=0")
    d.get_by_test_id("sheet-fetch").click()
    page.wait_for_selector("[data-testid=sheet-verdict]:has-text('Ready')")
    assert "Camera_Config_Sheet" in d.get_by_test_id("sheet-report").inner_text()
    # a public ("Anyone with the link") sheet, which the service account cannot see
    d.get_by_label("Google Sheets link").fill("https://docs.google.com/spreadsheets/d/1PublicSheetAnyoneWithTheLink000002/edit")
    d.get_by_test_id("sheet-fetch").click()
    page.wait_for_selector("[data-testid=sheet-verdict]:has-text('Ready'), [data-testid=sheet-failure]")
    if d.get_by_test_id("sheet-failure").count():
        raise AssertionError("public sheet: " + d.get_by_test_id("sheet-failure").inner_text())
    assert "Google Sheet" in d.get_by_test_id("sheet-report").inner_text()
    # a private sheet nobody shared
    d.get_by_label("Google Sheets link").fill("https://docs.google.com/spreadsheets/d/1PrivateSheetNobodySharedThisOne03/edit")
    d.get_by_test_id("sheet-fetch").click()
    fail = d.get_by_test_id("sheet-failure")
    fail.wait_for()
    assert "not shared publicly" in fail.inner_text() and "service account" in fail.inner_text(), fail.inner_text()
    d.get_by_label("Google Sheets link").fill("https://example.com/not-a-sheet")
    d.get_by_test_id("sheet-fetch").click()
    assert "not a Google Sheets link" in d.get_by_test_id("sheet-failure").inner_text()
    page.keyboard.press("Escape")
    d.wait_for(state="detached")
    b.close()

assert not errors, errors
print("sheet import e2e ok")
