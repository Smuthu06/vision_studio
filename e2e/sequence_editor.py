"""Sequence editor, without a running tester: new from the start screen, edit, check, undo, save, reopen.

Usage: python e2e/sequence_editor.py <url> <bench folder> <screenshots dir>     (after e2e/backend.py, on the same bench)
"""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

URL, BENCH, OUT = sys.argv[1], Path(sys.argv[2]), sys.argv[3]
DIR = BENCH / "configurations" / "sequence_configuration"
errors = []

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 900})
    page.add_init_script("delete window.showSaveFilePicker; delete window.showOpenFilePicker")
    page.on("console", lambda m: m.type == "error" and "502" not in m.text and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL)
    card = page.locator(".start-card[data-kind=sequence]")
    card.locator(".start-file").first.wait_for()
    page.screenshot(path=f"{OUT}/start_sequence.png")

    # ---- New: for a tester, from the smoke test template
    card.locator(".btn", has_text="New Sequence").click()
    page.locator("#se-new-tester").select_option("Backend_Bench_v1.0.0.json")
    page.get_by_test_id("se-create").click()
    ed = page.get_by_test_id("sequence-editor")
    ed.wait_for()
    check, js = ed.get_by_test_id("se-check"), lambda: json.loads(ed.get_by_test_id("se-json").inner_text())
    steps = lambda: [r.inner_text().split(". ", 1)[-1].split("\n")[0] for r in ed.get_by_test_id("se-steps").locator("li .se-row").all()]
    assert check.inner_text() == "Ready to run", check.inner_text()
    first = steps()
    assert len(first) == 9 and first[0] == "Start logging", first   # logging first: the whole run is in one log folder

    # ---- settings
    ed.get_by_test_id("se-settings").click()
    ed.locator("#se-s-id").fill("")
    assert check.inner_text() == "1 error"
    ed.locator("#se-s-id").fill("EDITOR_TEST")
    ed.locator("#se-s-title").fill("Editor test")
    assert "EDITOR_TEST_v1.0.0.sequence.json" in ed.inner_text()

    # ---- a fault step: added after the selected one; types and names come from the tester and its project
    ed.get_by_test_id("se-step-stream").click()
    ed.get_by_test_id("se-add-steps").click()
    page.screenshot(path=f"{OUT}/sequence_editor_add.png")
    ed.get_by_test_id("se-feature-FaultInjection").click()
    assert steps()[6] == "Fault injection", steps()
    assert "parameter fault is missing" in ed.get_by_test_id("se-problems").inner_text()
    ed.locator("#se-p-cameraModel").select_option("Pass_Camera")
    ed.locator("#se-p-type").select_option("i2c")
    names = ed.locator("#se-p-fault option").all_inner_texts()
    assert "CRC-Corruption_SerDesInit_2" in names, names
    ed.locator("#se-p-fault").select_option("CRC-Corruption_SerDesInit_2")
    assert check.inner_text() == "Ready to run", ed.get_by_test_id("se-problems").inner_text()
    ed.locator("#se-p-type").select_option("embeddedLine")
    assert "is not among the embedded line faults" in ed.get_by_test_id("se-problems").inner_text()
    # typing is one undo step, a choice another
    page.keyboard.press("Control+z")
    assert ed.locator("#se-p-type").input_value() == "i2c" and check.inner_text() == "Ready to run"
    ed.get_by_test_id("se-title").fill("NACK the serializer")
    page.keyboard.press("Control+z")
    assert js()["title"] == "Fault injection"
    page.keyboard.press("Control+y")
    assert js()["title"] == "NACK the serializer"

    # ---- FuSa rules belong to the capture camera
    ed.get_by_test_id("se-add-steps").click(); ed.get_by_test_id("se-feature-FusaCheck").click()
    ed.locator("#se-p-cameraModel").select_option("${cam}")
    assert "Decoder Test" in ed.locator("#se-p-rule option").all_inner_texts()
    ed.locator("#se-p-rule").select_option("Decoder Test")

    # ---- expected results: every condition
    lim = ed.get_by_test_id("se-limit-timeMs")
    cond = lim.get_by_role("combobox")
    cond.select_option("between")
    lim.get_by_label("Reaction time: min").fill("5"); lim.get_by_label("Reaction time: max").fill("30.5")
    assert js()["expected"] == {"timeMs": {"min": 5, "max": 30.5}}, js()
    cond.select_option("max")
    assert js()["expected"] == {"timeMs": {"max": 30.5}}, js()
    cond.select_option("equals")
    lim.get_by_label("Reaction time: value").fill("22")
    ed.get_by_test_id("se-limit-data").get_by_role("combobox").select_option("equals")
    ed.get_by_test_id("se-limit-data").get_by_label("Data: value").fill("0xDE 0xBA")
    assert js()["expected"] == {"timeMs": {"equals": 22}, "data": {"equals": "0xDE 0xBA"}}, js()
    cond.select_option("")
    assert js()["expected"] == {"data": {"equals": "0xDE 0xBA"}}, js()
    assert check.inner_text() == "Ready to run", ed.get_by_test_id("se-problems").inner_text()
    page.screenshot(path=f"{OUT}/sequence_editor.png")

    # a parameter that ends a result: its limit goes with it
    ed.get_by_test_id("se-step-i2c").click()
    ed.get_by_test_id("se-limit-response").get_by_role("combobox").select_option("equals")
    ed.get_by_test_id("se-limit-response").get_by_label("Bytes read: value").fill("37")
    ed.locator("#se-p-operation").select_option("Write")
    assert "expected" not in js() and "count" not in js()["params"] and ed.get_by_test_id("se-expected").count() == 0, js()
    page.keyboard.press("Control+z")
    assert js()["expected"] == {"response": {"equals": "37"}} and js()["params"]["count"] == 1, js()

    # ---- camera flashing: only the files of the chosen action, checked by extension
    ed.get_by_test_id("se-add-steps").click(); ed.get_by_test_id("se-feature-CameraFlashing").click()
    assert "3 errors" in check.inner_text(), check.inner_text()
    page.screenshot(path=f"{OUT}/sequence_editor_flash.png")
    ed.locator("#se-p-action").select_option("firmware")
    assert ed.locator("#se-p-erase").count() == 0
    ed.locator("#se-p-firmware").fill("C:\\fw\\cam.txt")
    assert "must be a .bin file" in ed.get_by_test_id("se-problems").inner_text()
    ed.locator("#se-p-firmware").fill("C:\\fw\\cam.bin")
    assert check.inner_text() == "Ready to run", ed.get_by_test_id("se-problems").inner_text()
    ed.get_by_role("button", name="Delete step").click()

    # ---- logging (camera model only) and continuous monitoring (one or all channels)
    ed.get_by_test_id("se-add-steps").click(); ed.get_by_test_id("se-feature-Logging").click()
    # a second Start logging for the camera model: warned, since each one makes a new run folder
    assert check.inner_text() == "1 warning", ed.get_by_test_id("se-problems").inner_text()
    assert "appears more than once" in ed.get_by_test_id("se-problems").inner_text()
    assert js()["params"] == {"cameraModel": "${cam}", "action": "start"} and ed.locator("#se-p-channel").count() == 0, js()
    assert ed.locator("#se-p-atEnd").input_value() == "stop"
    ed.locator("#se-p-action").select_option("pause")
    assert ed.locator("#se-p-atEnd").count() == 0 and check.inner_text() == "Ready to run"
    ed.get_by_role("button", name="Delete step").click()
    # without the first step: warned that no step starts logging first
    ed.get_by_test_id("se-step-log").click()
    ed.get_by_role("button", name="Delete step").click()
    assert check.inner_text() == "1 warning" and "No step starts logging" in ed.get_by_test_id("se-problems").inner_text(), ed.get_by_test_id("se-problems").inner_text()
    page.keyboard.press("Control+z")
    assert check.inner_text() == "Ready to run", ed.get_by_test_id("se-problems").inner_text()
    ed.get_by_test_id("se-step-stream").click()
    ed.get_by_test_id("se-add-steps").click(); ed.get_by_test_id("se-feature-I2CMonitoring").click()
    assert check.inner_text() == "Ready to run" and "channel" not in js()["params"], js()
    assert "All channels" in ed.locator("#se-p-channel option").all_inner_texts()
    page.screenshot(path=f"{OUT}/sequence_editor_monitoring.png")
    ed.locator("#se-p-action").select_option("check")
    assert "choose the channel" in ed.get_by_test_id("se-problems").inner_text()
    ed.locator("#se-p-channel").select_option("${ch}")
    assert check.inner_text() == "Ready to run", ed.get_by_test_id("se-problems").inner_text()
    ed.locator("#se-p-window").select_option("start")
    assert "no step before it starts monitoring" in ed.get_by_test_id("se-problems").inner_text() and ed.locator("#se-p-durationMs").count() == 0
    ed.get_by_role("button", name="Delete step").click()
    assert check.inner_text() == "Ready to run"

    # ---- order: buttons, keys, drag into Cleanup and back; duplicate, off, delete
    ed.get_by_test_id("se-step-settle").click()
    ed.get_by_role("button", name="Move up").click()
    assert steps()[1:3] == ["Let the camera start", "Camera power on"], steps()
    page.keyboard.press("Alt+ArrowDown")
    assert steps()[:3] == first[:3], steps()
    ed.get_by_test_id("se-step-snap").drag_to(ed.get_by_test_id("se-cleanup").locator(".se-end"))
    assert ed.get_by_test_id("se-cleanup").locator("li .se-row").count() == 2 and "Snap image" not in steps()
    page.keyboard.press("Control+z")
    assert "Snap image" in steps()
    ed.get_by_test_id("se-step-vi").click()
    ed.get_by_role("button", name="Duplicate").click()
    assert js()["id"] == "vi2", js()
    ed.get_by_label("On", exact=True).uncheck()
    assert js()["disabled"] is True
    ed.get_by_role("button", name="Delete step").click()
    assert ed.get_by_test_id("se-step-vi2").count() == 0

    # ---- variables: rename follows into the steps; an unknown one is a problem that leads to its step
    ed.get_by_test_id("se-variables").click()
    ed.get_by_label("Name of ch", exact=True).fill("chan"); page.keyboard.press("Enter")
    assert check.inner_text() == "Ready to run"
    ed.get_by_label("Value of chan").fill("Rear9")
    assert "errors" in check.inner_text()
    ed.get_by_test_id("se-problems").get_by_role("button").first.click()
    assert js()["params"]["channel"] == "${chan}", js()
    page.keyboard.press("Control+z")
    assert check.inner_text() == "Ready to run"

    # ---- save into the sequence folder, close asks for unsaved changes, reopen from the start screen
    page.keyboard.press("Control+s")
    page.wait_for_selector(".toast:has-text('EDITOR_TEST_v1.0.0.sequence.json')")
    saved = json.loads((DIR / "EDITOR_TEST_v1.0.0.sequence.json").read_text(encoding="utf-8"))
    assert saved["tester"] == "Backend_Bench" and saved["variables"] == {"cam": "Capture_Camera", "chan": "Front"}, saved
    assert [s["feature"] for s in saved["steps"]][6:8] == ["FaultInjection", "FusaCheck"], saved
    assert ed.get_by_test_id("se-save").is_disabled(), "nothing to save"
    ed.get_by_test_id("se-settings").click()
    ed.locator("#se-s-desc").fill("changed")
    ed.get_by_test_id("se-close").click()
    page.get_by_role("button", name="Cancel").click()
    assert ed.is_visible()
    ed.get_by_test_id("se-close").click()
    page.get_by_role("button", name="Don't save").click()
    ed.wait_for(state="detached")
    assert "description" not in json.loads((DIR / "EDITOR_TEST_v1.0.0.sequence.json").read_text(encoding="utf-8"))
    card.locator(".start-file", has_text="EDITOR_TEST_v1.0.0").click()
    ed.wait_for()
    assert ed.get_by_test_id("se-tester").input_value() == "Backend_Bench_v1.0.0.json" and check.inner_text() == "Ready to run"
    # its own file is replaced without a question; another version's file only after one
    ed.get_by_test_id("se-settings").click()
    ed.locator("#se-s-title").fill("Editor test 2"); page.keyboard.press("Control+s")
    page.wait_for_selector(".se-title:has-text('Editor test 2'):not(:has-text('unsaved changes'))")
    # Ctrl+S while a slow save is still being written: the newer change is saved right after it
    page.evaluate("""() => { const f = window.fetch; window.realFetch = f; window.slowSaves = 0;
        window.fetch = async (u, o) => { if (o?.method === 'PUT') { window.slowSaves++; await new Promise((r) => setTimeout(r, 1500)); } return f(u, o); }; }""")
    ed.locator("#se-s-title").fill("Editor test 3"); page.keyboard.press("Control+s")
    page.wait_for_function("() => window.slowSaves === 1")
    ed.locator("#se-s-title").fill("Editor test 4"); page.keyboard.press("Control+s")
    page.wait_for_selector(".se-title:has-text('Editor test 4'):not(:has-text('unsaved changes'))", timeout=10000)
    page.evaluate("() => { window.fetch = window.realFetch; }")
    assert json.loads((DIR / "EDITOR_TEST_v1.0.0.sequence.json").read_text(encoding="utf-8"))["title"] == "Editor test 4"
    ed.locator("#se-s-id").fill("E2E_SEQ"); ed.locator("#se-s-version").fill("1.1.0"); page.keyboard.press("Control+s")
    page.locator(".modal", has_text="Replace E2E_SEQ_v1.1.0.sequence.json?").get_by_role("button", name="Cancel").click()
    assert json.loads((DIR / "E2E_SEQ_v1.1.0.sequence.json").read_text(encoding="utf-8"))["title"] == "E2E smoke"
    ed.get_by_test_id("se-close").click(); page.get_by_role("button", name="Don't save").click()
    ed.wait_for(state="detached")

    # ---- File › Open › Sequence, and without a tester: names are typed
    page.click("#file-menu-btn")
    page.locator(".menu-item", has_text="Open").first.hover()
    page.locator(".menu-item", has_text="Sequence…").click()
    page.locator(".open-dialog .open-row", has_text="EDITOR_TEST").dblclick()
    ed.wait_for()
    ed.get_by_test_id("se-tester").select_option("")
    ed.get_by_test_id("se-step-stream").click()
    assert ed.locator("input#se-p-cameraModel").input_value() == "${cam}"
    ed.get_by_test_id("se-close").click()
    ed.wait_for(state="detached")
    b.close()

assert not errors, errors
print("sequence editor e2e ok")
