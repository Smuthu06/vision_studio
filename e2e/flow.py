"""End-to-end: build a configuration step by step from an empty project, then save it.

Runs against a page WITHOUT the Vision Studio API (Save must explain and offer a download), e.g.
  npm run build && python3 -m http.server -d dist 4180 &   python e2e/flow.py http://localhost:4180/
(the API probes answer 404 there; those console messages are expected)."""
import json, sys, os, tempfile
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:4173"
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(tempfile.gettempdir(), "shots")
os.makedirs(OUT, exist_ok=True)
errors = []

def shot(page, name):
    page.screenshot(path=f"{OUT}/{name}.png")

def row(page, label):
    return page.locator(".tree-row", has=page.locator(".tree-label", has_text=label)).first

def ctx_add(page, node_label, item):
    row(page, node_label).click(button="right")
    page.locator(".menu-item", has_text=item).first.click()

def field(page, label):
    return page.locator(".form-row", has=page.locator(".form-label", has_text=label)).first.locator("input, select").first

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 900}, accept_downloads=True)
    page.add_init_script("delete window.showSaveFilePicker; delete window.showOpenFilePicker; localStorage.clear()")
    page.on("console", lambda m: m.type == "error" and "404" not in m.text and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL)
    # nothing is open at start: the start screen, no tree, Save / Validate disabled
    page.wait_for_selector("[data-testid=start-screen]")
    assert page.locator(".tree-row").count() == 0, "nothing may be open before the user chooses"
    assert page.locator(".tb", has_text="Save").is_disabled()
    page.click("#file-menu-btn")
    assert page.locator(".menu-item", has_text="Camera Flashing").is_disabled()       # in the File menu, after Start only
    page.keyboard.press("Escape")
    assert "No configuration open" in page.locator(".statusbar").inner_text()
    page.keyboard.press("Control+s"); page.keyboard.press("F5")              # ignored: nothing to save / validate
    assert page.locator(".modal").count() == 0 and page.locator(".tree-row").count() == 0
    shot(page, "00_start_screen")
    page.locator(".start-card[data-kind=project] .btn", has_text="New Project").click()
    page.wait_for_selector(".tree-row")
    assert page.locator(".tree-row").count() == 1, "a new project only contains the project"
    # gentle validation: a fresh project is not shown in red
    assert page.locator(".banner, .banner-mini, .tree-count, .inp.has-error").count() == 0
    shot(page, "01_new_project")

    field(page, "Author").fill("engineer_user")
    field(page, "Email Address").fill("engineer@company")
    shot(page, "02_inline_validation")
    field(page, "Email Address").fill("engineer@company.com")
    field(page, "Project Name").fill("ADAS_Front_Camera")

    row(page, "ADAS_Front_Camera").click(button="right")
    page.wait_for_selector(".menu")
    shot(page, "03_context_menu")
    page.locator(".menu-item", has_text="Add Project Modes").click()
    ctx_add(page, "Project Modes", "Add CaptureMode")
    # no add/delete buttons in the toolbar – only the node's right-click menu
    assert page.locator(".toolbar", has_text="Add Node").count() == 0
    assert page.locator('.toolbar [aria-label="Delete"]').count() == 0
    # right-clicking a leaf (CaptureMode) also offers its parent's additions
    ctx_add(page, "CaptureMode", "Add PassthroughMode")
    page.locator(".chip", has_text="FaultInjection").click()

    ctx_add(page, "ADAS_Front_Camera", "Add Camera Models")
    ctx_add(page, "Camera Models", "Add Camera Model")
    field(page, "Model").fill("ADAS_Camera_Model_A")
    field(page, "Imager").select_option(label="SENSOR_MODEL_X")       # dropdowns fed by Settings
    field(page, "Serializer IC").select_option(label="SER_IC_PART_A")
    # EMC parameters stay locked until a project mode enables EMCfeature
    assert field(page, "Imager I2C Address").is_disabled()
    shot(page, "04a_emc_locked")
    page.locator(".feature-card button.link", has_text="Enable it in Project Modes").click()
    page.locator(".chip", has_text="EMCfeature").click()
    row(page, "ADAS_Camera_Model_A").click()
    assert not field(page, "Imager I2C Address").is_disabled()
    assert "EMCfeature enabled" in page.locator(".feature-pill").inner_text()
    field(page, "Imager I2C Address").fill("0x34")
    field(page, "Imager I2C Address").focus()
    fc = page.locator(".focus-card")
    assert "Imager I2C Address" in fc.inner_text() and "52" in fc.inner_text(), fc.inner_text()
    assert "project.cameraModels[0].imagerAddress" in fc.inner_text()
    shot(page, "04_camera_details")

    # a new camera model already has Hardware and Frame Information
    assert row(page, "Hardware").count() == 1 and row(page, "Frame Information").count() == 1
    # build-guide step opens the right node's context menu
    page.locator(".step", has_text="Hardware").click()
    page.wait_for_selector(".menu")
    page.locator(".menu-item", has_text="Add Capture Hardware").click()
    assert field(page, "Deserializer IC").input_value() != "__invalid"    # pre-filled from Settings
    labels = page.locator(".editor-scroll .form-label").all_inner_texts()
    assert not any(l.strip().rstrip(" *") == "Serializer IC" for l in labels), labels   # CaptureMode: no serializer
    ctx_add(page, "Hardware", "Add Passthrough Hardware")
    labels = [l.strip().rstrip(" *") for l in page.locator(".editor-scroll .form-label").all_inner_texts()]
    assert "Serializer IC" in labels and "Deserializer IC" in labels, labels
    page.locator("button", has_text="Auto 1:1").click()
    shot(page, "05_gpio_routing")

    ctx_add(page, "Frame Information", "Add Virtual Channel")
    # edit a cell with an invalid value, check highlight, then fix
    w = page.locator("#c-frameOutput-0-xSize")
    w.fill("0")
    assert "has-error" in w.get_attribute("class")
    assert "Width" in page.locator(".focus-card").inner_text()
    assert "must be between 1 and 16384" in page.locator(".focus-card").inner_text()
    shot(page, "06a_cell_details")
    w.fill("1824")
    page.locator("#c-frameOutput-0-ySize").fill("1536")
    page.locator(".table-card", has_text="Frame Outputs").locator(".btn-primary", has_text="Add Output").click()
    page.locator(".table-card", has_text="Embedded Lines").first.locator(".btn-primary", has_text="Add Line").click()
    page.locator(".table-card", has_text="Fields").last.locator(".btn-primary", has_text="Add Field").click()
    page.locator('[id$="-0-name"]').last.fill("Frame Counter")
    shot(page, "06_virtual_channel")

    ctx_add(page, "ADAS_Camera_Model_A", "Add Fault Injection")
    # one sub-node per project mode
    assert row(page, "Reaction Analysis").count() == 1 and row(page, "Passthrough Faults").count() == 1
    # CaptureMode: a reaction analysis rule (trigger + expectation)
    ctx_add(page, "Reaction Analysis", "Add Reaction Analysis Rule")
    field(page, "Name").fill("I2C_Write_Ack")
    trig = page.locator(".card", has=page.locator(".card-title", has_text="Trigger"))
    exp = page.locator(".card", has=page.locator(".card-title", has_text="Expectation"))
    assert [o.strip() for o in trig.locator("select").first.locator("option").all_inner_texts()][:3] == \
        ["I2C Worker", "Frame Analysis Worker (FM Worker)", "GPIO Worker"]
    trig.locator(".form-row", has=page.locator(".form-label", has_text="Comparison Value")).locator("input").fill("0x90,0x2E,0x0E")
    trig.locator("textarea").fill("0x90,0x2E,0x0E\n0x6C,0x4D,0x25,0x0A")
    exp.locator(".form-row", has=page.locator(".form-label", has_text="Comparison Value")).locator("input").fill("0x90,0x2E,0x0E")
    exp.locator(".form-row", has=page.locator(".form-label", has_text="Timeout")).locator("input").fill("100")
    exp.locator("select").nth(1).select_option(label="Less than")
    shot(page, "07a_reaction_analysis")
    row(page, "Passthrough Faults").click()
    page.locator(".btn-primary", has_text="Add Fault").click()
    # wide table: secondary settings live in the row drawer
    assert page.locator(".row-drawer #c-embeddedLine-0-crcAlgorithm").count() == 1
    page.locator(".tab", has_text="I2C Injection").click()
    page.locator(".btn-primary", has_text="Add Fault").click()
    shot(page, "07_fault_injection")

    # keyboard: Shift+F10 on the tree opens the node menu, Delete removes via the menu
    row(page, "I2C Monitoring").count() == 0
    page.locator(".tree").focus()
    page.keyboard.press("Shift+F10")
    page.wait_for_selector(".menu")
    shot(page, "07b_node_menu")
    page.keyboard.press("Escape")
    page.keyboard.press("F5")
    page.wait_for_selector(".problems")
    shot(page, "08_validated")
    errs = page.locator(".status-btn").inner_text()
    print("status:", errs.replace("\n", " "))

    # undo / redo
    page.keyboard.press("Control+z"); page.keyboard.press("Control+y")

    # no Vision Studio backend here: Save explains why it can't use the folder, no silent download
    page.wait_for_selector(".status-warn:has-text(\"No folder access\")")
    page.keyboard.press("Control+s")
    page.wait_for_selector(".modal h3:has-text(\"Can't save to the configurations folder\")")
    assert "VisionStudio.exe" in page.locator(".modal").inner_text()
    page.wait_for_timeout(200)
    page.screenshot(path=f"{OUT}/save_no_backend.png")
    with page.expect_download() as dl:
        page.locator(".modal .btn", has_text="Download a copy instead").click()
    path = dl.value.path()
    data = json.load(open(path, encoding="utf-8"))
    pr = data["project"]
    assert list(pr)[:5] == ["author", "emailAddress", "version", "date", "project"], list(pr)
    cam = pr["cameraModels"][0]
    assert [list(h)[0] for h in cam["hw"]] == ["CaptureMode", "passthroughMode"]
    assert "serializer" not in cam["hw"][0]["CaptureMode"] and cam["hw"][1]["passthroughMode"]["serializer"]
    fi = cam["faultInjection"]
    assert list(fi) == ["reaction_analysis", "embeddedLine", "i2c"], fi
    assert len(fi["embeddedLine"]) == 1 and len(fi["i2c"]) == 1
    assert fi["reaction_analysis"] == [{"faultName": "I2C_Write_Ack", "description": "",
        "trigger": {"source_worker": "I2C Worker", "parameter_name": "Write_Payload", "operator": "Equal to", "value": "0x90,0x2E,0x0E",
                    "trigger_data": "0x90,0x2E,0x0E\n0x6C,0x4D,0x25,0x0A"},
        "expectation": {"source_worker": "I2C Worker", "parameter_name": "Read_Payload", "operator": "Less than", "value": "0x90,0x2E,0x0E",
                        "timeout_ms": 100}}], fi["reaction_analysis"]
    assert len(cam["hw"][1]["passthroughMode"]["gpioRouting"]) == 12
    assert cam["imagerAddress"] == 52
    assert cam["frameInformation"][0]["frameOutput"][0]["xSize"] == 1824
    assert pr["projectModes"][1] == {"mode": "PassthroughMode", "features": ["DataLogger", "FaultInjection"]}
    assert pr["projectModes"][0] == {"mode": "CaptureMode", "features": ["DataLogger", "EMCfeature"]}, pr["projectModes"][0]
    json.dump(data, open(f"{OUT}/built.json", "w", encoding="utf-8"), indent=2)
    # no project folder in a plain browser: Save downloads <project>_v<version>.json, no name prompt
    assert dl.value.suggested_filename == "ADAS_Front_Camera_v1.0.0.json", dl.value.suggested_filename
    print("download:", dl.value.suggested_filename, "keys:", list(cam))

    # light theme + sample project + problem navigation
    page.locator(".theme-seg button[aria-label='Light theme']").click()
    assert page.locator(".theme-seg").inner_text().strip() == "" and page.locator("button.tb-toggle[aria-label='Details']").inner_text().strip() == "", "icons only"
    page.click("#file-menu-btn")
    page.locator(".menu-item", has_text="Open sample project").click()
    page.locator(".modal .btn", has_text="Don't save").click() if page.locator(".modal").count() else None
    row(page, "VC0 (Front)").click()
    shot(page, "09_light_vc_sample")
    row(page, "I2C Monitoring").click()
    page.locator(".tab", has_text="Temperature Monitor").click()
    shot(page, "10_light_monitoring")
    page.locator(".tab", has_text="JSON Preview").click()
    row(page, "Passthrough Faults").click()
    shot(page, "11_json_preview")
    b.close()

print("console errors:", errors)
sys.exit(1 if errors else 0)
