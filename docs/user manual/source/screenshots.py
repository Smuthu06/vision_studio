"""Screenshots for the user manual (English UI, light theme, 1440 × 900).

Needs a running Vision Studio with a test bench and the fake NATS backend, e.g.:

    python e2e/fake_nats.py --port 14230 --record /tmp/rec --mode-file /tmp/mode
    VS_INI=<bench>/tools/vision_studio/vision-studio.ini npx vite preview --port 18820
      (the INI's [nats] url = nats://127.0.0.1:14230)

    python "docs/user manual/source/screenshots.py" http://127.0.0.1:18820/ "docs/user manual/source/images" [<grab folder>]

tools/docs/make_docs.py runs it against the program you built (with your branding).

The bench needs the e2e fixtures plus Sample_CaptureMode / Sample_PassthroughMode projects and
testers (see the README of this folder).
"""
import sys

from PIL import Image
from playwright.sync_api import sync_playwright

import pw_browser  # Chromium, Chrome or Edge (VS_BROWSER)

URL, OUT = sys.argv[1], sys.argv[2]
GRABS = sys.argv[3] if len(sys.argv) > 3 else "/tmp/vs_grabs"   # where the (fake) backend "saves" images
ERRORS: list = []




def leave_picker(page):
    """After Start the channel picker opens on Open bench: "Not now", then the Classic view (tree and Run pages)."""
    page.wait_for_selector("[data-testid=channel-picker]", timeout=15000)
    page.get_by_test_id("channel-picker").get_by_role("button", name="Not now").click()
    page.wait_for_selector("[data-testid=channel-picker]", state="detached")
    page.get_by_test_id("bench-view").get_by_role("radio", name="Classic").click()

def shot(page, name, clip=None):
    page.wait_for_timeout(350)
    if not page.locator(".topbar, header").count() or page.locator("#root").inner_html().strip() == "":
        raise RuntimeError(f"the app is not rendered before {name}; errors: {ERRORS}")
    path = f"{OUT}/{name}.png"
    page.screenshot(path=path, clip=clip)
    im = Image.open(path)
    if im.width > 2000:  # what the PDF build uses (about 300 dpi); keeps the repository small
        im.convert("RGB").resize((2000, round(im.height * 2000 / im.width)), Image.LANCZOS).save(path, optimize=True)
    print("shot", name)


def row(page, label, nth=0):
    loc = page.locator(".tree-row", has=page.locator(".tree-label", has_text=label)).nth(nth)
    try:
        loc.wait_for(timeout=5000)
    except Exception:
        raise RuntimeError(f"no tree row '{label}'; rows: {page.locator('.tree-row').all_inner_texts()}; errors: {ERRORS}")
    return loc


def menu(page, top, sub=None):
    page.click("#file-menu-btn")
    if sub is None:
        page.locator(".menu-item", has_text=top).first.click()
        return
    page.locator(".menu-item", has_text=top).first.hover()
    page.locator(".menu .menu-label").get_by_text(sub, exact=True).click()


def dismiss_toasts(page):
    """Hide notifications for clean pictures. Never remove React's nodes: that breaks the page."""
    page.add_style_tag(content=".toast { display: none !important; }")


with sync_playwright() as p:
    b = pw_browser.launch(p)
    ctx = b.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2, color_scheme="light")
    page = ctx.new_page()
    errors = ERRORS
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(URL)
    page.wait_for_selector("[data-testid=start-screen]")
    page.locator(".theme-seg button[aria-label='Light theme']").click()
    shot(page, "01_start_screen")

    # ---- project: the sample project (listed in the bench's project folder)
    page.locator(".start-file", has_text="ADAS_Vision_Project_Sample_v1.0.0.json").first.click()
    page.wait_for_selector(".tree-row")
    dismiss_toasts(page)
    row(page, "ADAS_Camera_Model_A").click()
    shot(page, "02_main_window")

    # right-click menu of the camera model
    row(page, "ADAS_Camera_Model_A").click(button="right")
    page.wait_for_selector(".menu")
    shot(page, "03_context_menu", clip={"x": 0, "y": 0, "width": 760, "height": 560})
    page.keyboard.press("Escape")

    # modes and features
    row(page, "CaptureMode").click()
    shot(page, "04_mode_features")

    # passthrough hardware with GPIO routing
    row(page, "Passthrough Hardware").click()
    shot(page, "05_passthrough_hardware")

    # virtual channel with frame outputs
    row(page, "VC0").click()
    shot(page, "06_virtual_channel")

    # reaction analysis rule
    row(page, "I2C_Write_Ack").click()
    shot(page, "07_reaction_rule")

    # passthrough faults
    row(page, "Passthrough Faults").click()
    shot(page, "08_passthrough_faults")

    # I2C monitoring
    row(page, "I2C Monitoring").click()
    shot(page, "09_i2c_monitoring")

    # a problem: validation + Problems panel
    row(page, "ADAS_Vision_Project_Sample").click()
    page.locator(".form-row", has=page.locator(".form-label", has_text="Version")).first.locator("input").fill("1.0")
    page.keyboard.press("F5")
    page.wait_for_selector(".problem")
    dismiss_toasts(page)
    shot(page, "10_validation_problems")
    page.keyboard.press("Control+z")

    # Settings
    page.keyboard.press("Control+,")
    page.wait_for_selector(".settings")
    page.locator(".settings-nav button, .settings-nav .nav-item", has_text="FPGA board defaults").first.click()
    shot(page, "11_settings_fpga")
    page.locator(".settings-nav button, .settings-nav .nav-item", has_text="Debayer configurations").first.click()
    help_btn = page.locator(".btn", has_text="Show help")
    if help_btn.count():
        help_btn.first.click()
    shot(page, "12_settings_debayer")
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    if page.locator(".modal .btn", has_text="Discard").count():
        page.locator(".modal .btn", has_text="Discard").click()

    # ---- tester
    menu(page, "Close")
    if page.locator(".modal .btn", has_text="Don't save").count():
        page.locator(".modal .btn", has_text="Don't save").click()
    page.wait_for_selector("[data-testid=start-screen]")
    page.locator(".start-card[data-kind=tester] .btn", has_text="New Tester").click()
    page.wait_for_selector(".pick-project")
    page.locator(".pick-project select").select_option(label="Sample_PassthroughMode_v1.0.0.json")
    shot(page, "13_new_tester_pick_project")
    page.locator(".pick-project .btn", has_text="Cancel").click()

    page.locator(".start-card[data-kind=tester] .start-file", has_text="Sample_PassthroughMode_Tester_v1.0.0.json").click()
    page.wait_for_selector(".tree-row:has-text('Sample_PassthroughMode_Tester')")
    dismiss_toasts(page)
    row(page, "Front_Camera").click()
    shot(page, "14_tester_camera")
    row(page, "SI0 – CH0_In").click()
    shot(page, "15_tester_channel_pair")
    row(page, "SI0 – CH0_In").click(button="right")
    page.wait_for_selector(".menu")
    shot(page, "16_channel_menu_duplicate", clip={"x": 0, "y": 0, "width": 760, "height": 560})
    page.keyboard.press("Escape")
    row(page, "I2C Worker").click()
    shot(page, "17_i2c_worker_checking")
    row(page, "CH0_VC0").click()
    shot(page, "18_tester_vc")

    # ---- Start / Run mode
    page.locator(".tb", has_text="Start").click()
    page.wait_for_selector(".tb:has-text('Stop')")
    leave_picker(page)
    page.wait_for_timeout(400)
    shot(page, "19_started_backend_tab")
    dismiss_toasts(page)
    page.locator(".btn[title='Hide panel']").click() if page.locator(".btn[title='Hide panel']").count() else None
    row(page, "Sample_PassthroughMode_Tester").click()
    shot(page, "20_run_locked_root")
    row(page, "Front_Camera").click()
    page.locator(".btn", has_text="Connect All").click()
    page.wait_for_selector("[data-testid=badge-connected].on")
    page.locator(".btn", has_text="Start Logging").click()
    page.wait_for_selector("[data-testid=badge-logging].on")
    page.wait_for_selector("[data-testid=frame-tiles] .stile[data-state=streaming]", timeout=10000)
    page.wait_for_timeout(2500)          # a few seconds of trend line
    dismiss_toasts(page)
    shot(page, "21_run_camera_status")
    row(page, "SI0 – CH0_In").click()
    page.locator(".run-page", has_text="Status").click()
    page.locator("select[aria-label='I2C text file']").select_option("front_init.txt")
    page.wait_for_timeout(600)
    shot(page, "22_run_channel_status")
    page.locator(".run-page", has_text="I2C Transaction").click()
    page.locator("select[aria-label='Operation']").select_option("Write")
    page.locator("textarea[aria-label='Input data']").fill("0x2E 0x0E")
    shot(page, "24_run_channel_i2c")
    row(page, "I2C Worker").click()
    page.locator(".run-page", has_text="Temperature").click()
    page.get_by_test_id("log-fetch").click()
    page.wait_for_selector("[data-testid=temp-chart] svg path")
    page.locator("[data-testid=temp-chart] svg").hover(position={"x": 380, "y": 110})
    page.wait_for_selector(".chart-tip")
    shot(page, "25_run_worker_temperature")
    # ---- virtual channel: Image Display, Embedded Line Info, Frame Analysis
    row(page, "CH0_VC0").click()
    page.locator(".run-page", has_text="Image Display").click()
    page.get_by_label("Folder the backend saves the images in").fill(GRABS)
    page.get_by_test_id("save-image").click()
    page.wait_for_function("() => /\\d+ × \\d+ px/.test(document.querySelector('[data-testid=viewer-status]').innerText)", timeout=10000)
    page.get_by_role("button", name="Crosshair").click()
    page.locator(".viewer-box").hover(position={"x": 330, "y": 250})
    dismiss_toasts(page)
    shot(page, "26_run_vc_image")
    page.locator(".run-page", has_text="Embedded Line Info").click()
    page.get_by_test_id("get-el").click()
    page.wait_for_selector("[data-testid=el-table] .log-row:has-text('Frame Counter')")
    page.get_by_role("tab", name="Bitwise Monitoring").click()
    dismiss_toasts(page)
    shot(page, "27_run_vc_el")
    page.locator(".run-page", has_text="Frame Analysis").click()
    page.wait_for_function("() => /points of/.test(document.querySelector('[data-testid=frames-meta]').innerText)", timeout=10000)
    page.locator(".mini-chart").first.locator("svg").hover(position={"x": 420, "y": 80})
    dismiss_toasts(page)
    shot(page, "28_run_vc_frames")
    page.locator(".tb", has_text="Stop").click()
    page.wait_for_selector(".tb:has-text('Start')")

    # ---- Pulse: CaptureMode cameras only (the PassthroughMode sample has none)
    page.locator(".tb", has_text="File").click()
    page.locator(".menu .menu-item", has_text="Close").first.click()
    page.locator(".start-card[data-kind=tester] .start-file", has_text="Sample_CaptureMode_Tester_v1.0.0.json").click()
    page.wait_for_selector(".tree-row:has-text('Sample_CaptureMode_Tester')")
    dismiss_toasts(page)
    page.locator(".tb", has_text="Start").click()
    page.wait_for_selector(".tb:has-text('Stop')")
    leave_picker(page)
    hide = page.locator(".btn[title='Hide panel']")
    if hide.count():
        hide.click()
    row(page, "Front_Camera").click()
    page.locator(".btn", has_text="Connect All").click()
    page.wait_for_selector("[data-testid=badge-connected].on")
    page.locator(".run-page", has_text="Pulse").click()
    page.locator("select[aria-label='Pulse mode']").select_option("Continuous")
    for bit in ("0", "3"):
        page.locator("label.oe-bit", has_text=bit).first.click()
    page.get_by_test_id("pulse-update").click()
    page.wait_for_selector("[data-testid=badge-pulse-config].on")
    dismiss_toasts(page)
    shot(page, "23_run_camera_pulse")
    page.locator(".tb", has_text="Stop").click()
    page.wait_for_selector(".tb:has-text('Start')")

    # ---- test sequence: the editor (Backend_Bench: a capture and a passthrough camera)
    page.locator(".tb", has_text="File").click()
    page.locator(".menu .menu-item", has_text="Close").first.click()
    page.wait_for_selector("[data-testid=start-screen]")
    page.evaluate("() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; }")
    page.locator(".start-card[data-kind=sequence] .btn", has_text="New Sequence").click()
    page.locator("#se-new-tester").select_option("Backend_Bench_v1.0.0.json")
    page.get_by_test_id("se-create").click()
    ed = page.get_by_test_id("sequence-editor")
    ed.wait_for()
    ed.get_by_test_id("se-step-vi").click()
    dismiss_toasts(page)
    shot(page, "32_sequence_editor")
    ed.get_by_test_id("se-step-look").click()
    ed.get_by_test_id("se-add-steps").click()
    page.wait_for_timeout(300)
    shot(page, "33_sequence_add_step", clip={"x": 0, "y": 0, "width": 760, "height": 640})
    page.keyboard.press("Escape")
    page.keyboard.press("Control+s")
    page.wait_for_selector(".se-title:not(:has-text('unsaved changes'))", timeout=10000)
    ed.get_by_test_id("se-close").click()
    ed.wait_for(state="detached")

    # ---- Open bench: channel picker, camera wall (Cockpit), viewer
    page.locator(".start-card[data-kind=tester] .start-file", has_text="Backend_Bench_v1.0.0.json").first.click()
    page.wait_for_selector(".tree-row:has-text('Backend_Bench')")
    dismiss_toasts(page)
    page.locator(".tb", has_text="Start").click()
    page.wait_for_selector(".tb:has-text('Stop')")
    pk = page.get_by_test_id("channel-picker")
    pk.wait_for(timeout=15000)
    if pk.get_by_test_id("picker-count").inner_text() != "2":
        pk.get_by_role("button", name="Clear").click()
        pk.get_by_test_id("pick-Capture_Camera/Front").click()
        pk.get_by_test_id("pick-Pass_Camera/Front").click()
    page.wait_for_timeout(400)
    shot(page, "29_open_bench_picker")
    pk.get_by_test_id("picker-ok").click()
    pk.wait_for(state="detached")
    hide = page.locator(".btn[title='Hide panel']")
    if hide.count():
        hide.click()
    page.wait_for_function("() => document.querySelectorAll('[data-testid=wall] canvas.tile-canvas:not(.hidden)').length >= 1", timeout=15000)
    page.get_by_test_id("tile-Capture_Camera/Front").locator(".tile-hit").click(position={"x": 40, "y": 60})
    page.wait_for_timeout(1500)
    dismiss_toasts(page)
    shot(page, "30_open_bench_cockpit")
    page.get_by_test_id("tile-Capture_Camera/Front").locator(".tile-hit").dblclick(position={"x": 40, "y": 60})
    cv = page.get_by_test_id("channel-viewer")
    cv.wait_for()
    page.wait_for_function("() => !!document.querySelector('[data-testid=viewer-metrics]') && !document.querySelector('[data-testid=viewer-metrics]').innerText.includes('—')", timeout=15000)
    dismiss_toasts(page)
    shot(page, "31_open_bench_viewer")
    cv.get_by_test_id("viewer-back").click()
    page.wait_for_selector("[data-testid=wall]")

    # ---- test sequence: run it (Open bench › Sequence)
    page.get_by_test_id("bench-view").get_by_role("radio", name="Sequence").click()
    sp = page.get_by_test_id("sequence-page")
    sp.wait_for()
    sp.get_by_test_id("seq-open").click()
    page.locator(".open-dialog .open-row", has_text="SMOKE_01_v1.0.0.sequence.json").first.dblclick()
    sp.get_by_test_id("seq-run").click()
    pr = sp.get_by_test_id("seq-prompt")
    pr.wait_for(timeout=40000)
    page.wait_for_selector("[data-testid=seq-prompt] canvas.tile-canvas:not(.hidden)", timeout=15000)
    page.wait_for_timeout(500)
    dismiss_toasts(page)
    shot(page, "34_sequence_prompt")
    pr.get_by_test_id("seq-pass").click()
    sp.get_by_test_id("seq-verdict").wait_for(timeout=40000)
    sp.get_by_test_id("seq-step-vi").click()
    dismiss_toasts(page)
    shot(page, "35_sequence_result")
    page.locator(".tb", has_text="Stop").click()
    print("page errors:", errors)
    b.close()
