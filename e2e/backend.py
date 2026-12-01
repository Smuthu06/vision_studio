"""End-to-end: Start / Stop sends the tester configuration to the vision backend over NATS.

Runs against the real binary in web mode, with e2e/fake_nats.py as NATS server + backend.

Usage: python e2e/backend.py <url> <bench> <record dir> <mode file> <screenshots>
  <bench> has configurations/tester_configuration/Backend_Bench_v1.0.0.json and the project
  sample_v1.0.0.json; the fake server writes each request to <record dir>/request_<n>.json and
  answers as <mode file> says (ok, error, text, silent, none).
"""
import glob, json, os, sys
from playwright.sync_api import sync_playwright

URL, BENCH, RECORD, MODE_FILE, OUT = sys.argv[1:6]
TESTER = os.path.join(BENCH, "configurations", "tester_configuration", "Backend_Bench_v1.0.0.json")
errors = []


def set_mode(m):
    with open(MODE_FILE, "w", encoding="utf-8") as f:
        f.write(m)


def requests():
    return sorted(glob.glob(os.path.join(RECORD, "request_*.json")), key=lambda p: int(p.rsplit("_", 1)[1].split(".")[0]))


def start_btn(page):
    return page.locator(".tb", has_text="Start")


def file_menu(page, top, sub):
    page.click("#file-menu-btn")
    page.locator(".menu-item", has_text=top).first.hover()
    page.locator(".menu .menu-label").get_by_text(sub, exact=True).click()


def last_entry(page):
    return page.locator(".backend-entry").first      # newest first


def start_and_run(page):
    """Start, and wait until Running – or say why not (Backend log + fake NATS log)."""
    # a toast of an earlier Start must not count as this one's answer
    page.wait_for_function("() => ![...document.querySelectorAll('.toast')].some(t => t.textContent.includes('Not started'))", timeout=20000)
    start_btn(page).click()
    page.wait_for_function(
        "() => !!document.querySelector('.status-run.run-running') || [...document.querySelectorAll('.toast')].some(t => t.textContent.includes('Not started'))",
        timeout=30000)
    if page.locator(".status-run.run-running").count() == 0:
        page.wait_for_timeout(300)
        why = page.locator(".backend-log").inner_text() if page.locator(".backend-log").count() else "(no Backend tab)"
        fake = ""
        if os.environ.get("FAKE_NATS_LOG"):
            with open(os.environ["FAKE_NATS_LOG"], encoding="utf-8", errors="replace") as f:
                fake = f.read()[-3000:]
        page.screenshot(path=f"{OUT}/backend_not_running.png")
        raise AssertionError(f"Start did not run.\n--- Backend log ---\n{why}\n--- fake NATS ---\n{fake}")
    page.wait_for_selector(".tb:has-text('Stop')")


with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 900})
    page.on("console", lambda m: m.type == "error" and "502" not in m.text and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL)
    page.wait_for_selector("[data-testid=start-screen]")

    # nothing open, then a project: Start disabled, no Backend tab
    assert start_btn(page).is_disabled()
    page.locator(".start-card[data-kind=project] .start-file", has_text="sample_v1.0.0.json").click()
    page.wait_for_selector(".tree-row")
    assert start_btn(page).is_disabled(), "Start is for tester configurations only"
    assert "tester configurations" in (start_btn(page).get_attribute("title") or "")
    assert page.locator(".bottom-tabs .tab", has_text="Backend").count() == 0

    # a tester: Start enabled
    page.click("#file-menu-btn"); page.locator(".menu-item", has_text="Close").click()
    page.wait_for_selector("[data-testid=start-screen]")
    page.locator(".start-card[data-kind=tester] .start-file", has_text="Backend_Bench_v1.0.0.json").click()
    page.wait_for_selector(".tree-row:has-text('Backend_Bench')")
    assert start_btn(page).is_enabled(), "Start enabled for a tester"
    assert "vision.loadTesterConfig" in start_btn(page).get_attribute("title")

    # 1. backend accepts → Running, reply shown, payload = the complete tester JSON
    set_mode("ok")
    start_and_run(page)
    page.wait_for_selector(".toast:has-text('Started – backend: Tester configuration loaded')")
    body = last_entry(page).locator(".be-body").inner_text()
    reply = json.loads(body)
    assert reply["status"] == "ok" and reply["applicationName"] == "Backend_Bench" and reply["channels"] == 2, reply
    assert reply["testModes"] == ["CaptureMode", "PassthroughMode"], reply
    page.screenshot(path=f"{OUT}/backend_running.png")
    # the payload is the complete tester configuration: exactly what Save writes (JSON Preview › Whole file)
    with open(requests()[-1], encoding="utf-8") as f:
        sent = f.read()
    page.locator(".bottom-tabs .tab", has_text="JSON Preview").click()
    page.locator(".bottom-tabs .seg button", has_text="Whole file").click()
    preview = page.locator(".json-preview").inner_text()
    assert json.loads(sent) == json.loads(preview), "payload = whole tester JSON"
    t = json.loads(sent)["cameraTester"]
    assert t["applicationName"] == "Backend_Bench" and len(t["testModes"]) == 2
    assert os.path.isabs(t["testModes"][0]["cameraModels"][0]["fpgaBitFile"]), "full paths of this bench"
    page.locator(".bottom-tabs .tab", has_text="Backend").click()

    # ---- Run mode: configuration locked; camera models and channels have Configuration / Status pages
    def node(label):
        page.locator(".tree-row", has_text=label).first.click()
        page.wait_for_timeout(150)
    def field_input(label):
        return page.locator(".form-row", has=page.locator(".form-label", has_text=label)).first.locator("input, select").first
    node("Backend_Bench")
    assert page.locator("fieldset.run-locked").count() == 1 and field_input("Application Name").is_disabled()
    assert page.locator(".run-pages").count() == 0, "the tester has no Status page"
    node("CaptureMode")
    assert page.locator("fieldset.run-locked").count() == 1 and page.locator(".run-pages").count() == 0
    node("Capture_Camera")
    assert page.locator(".run-page.on").inner_text().strip() == "Status"
    cs = page.locator("[data-testid=camera-status]")
    for t in ["Connect All", "Start Logging", "Pause Logging", "Start Continuous Monitoring"]:
        assert cs.locator(".btn", has_text=t).count() == 1, t
    assert cs.locator(".btn", has_text="Pause Logging").is_disabled(), "pause needs logging"
    assert page.locator("[data-testid=frame-info]").count() == 1
    cs.locator(".btn", has_text="Start Logging").click()
    cs.locator(".btn", has_text="Pause Logging").click()
    assert cs.locator(".btn", has_text="Resume Logging").count() == 1 and "Logging paused" in cs.inner_text()
    cs.locator(".btn", has_text="Resume Logging").click()
    cs.locator(".btn", has_text="Stop Logging").click()
    cs.locator(".btn", has_text="Start Continuous Monitoring").click()
    assert cs.locator(".btn", has_text="Stop Continuous Monitoring").count() == 1
    cs.locator(".btn", has_text="Connect All").click()
    page.locator(".run-page", has_text="Configuration").click()
    assert page.locator("fieldset.run-locked").count() == 1 and field_input("Device Resource").is_disabled()
    page.locator(".run-page", has_text="Status").click()
    node("SI0 – Front")
    chs = page.locator("[data-testid=channel-status]")
    assert page.locator("[data-testid=first-frame-time]").inner_text().startswith("—")
    chs.locator(".btn", has_text="Get 1st Frame Time").click()
    send = chs.locator(".btn", has_text="Send")
    assert send.is_disabled(), "choose a file first"
    chs.locator("select[aria-label='I2C text file']").select_option("front_init.txt")
    assert chs.locator(".path-full").inner_text().replace("\\", "/").endswith("configurations/i2c_configuration/front_init.txt")
    send.click()
    chs.locator(".btn", has_text="Connect").click()
    assert page.locator("[data-testid=camera-info]").count() == 1
    node("I2C Worker")
    assert page.locator("fieldset.run-locked").count() == 1 and page.locator(".run-pages").count() == 0
    # the commands are logged (sent to the backend in the next step)
    page.locator(".bottom-tabs .tab", has_text="Backend").click() if page.locator(".backend-log").count() == 0 else None
    logtext = page.locator(".backend-log").inner_text()
    for t in ["Start logging – Capture_Camera", "Pause logging", "Resume logging", "Stop logging", "Start continuous monitoring",
              "Connect all – Capture_Camera", "Get 1st frame time – Capture_Camera › SI0 – Front",
              "Send I2C file front_init.txt – Capture_Camera › SI0 – Front", "Connect – Capture_Camera › SI0 – Front"]:
        assert t in logtext, (t, logtext)
    # structural edits are refused: Delete key, Ctrl+D, Ctrl+Z, right-click menu
    rows = page.locator(".tree-row").count()
    node("VC0 – Front")
    page.locator(".tree").press("Delete"); page.locator(".tree").press("Control+d"); page.locator(".tree").press("Control+z")
    page.wait_for_timeout(200)
    assert page.locator(".modal").count() == 0 and page.locator(".tree-row").count() == rows
    page.wait_for_selector(".toast:has-text('locked while running')")
    page.locator(".tree-row", has_text="Capture_Camera").first.click(button="right")
    page.wait_for_selector(".menu")
    assert page.locator(".menu-item", has_text="Locked while running").count() == 1 and page.locator(".menu-item", has_text="Add").count() == 0
    page.keyboard.press("Escape")
    node("Capture_Camera")
    page.screenshot(path=f"{OUT}/run_camera_status.png")

    # Stop returns to editing
    page.locator(".tb", has_text="Stop").click()
    page.wait_for_selector(".tb:has-text('Start')")
    assert page.locator(".status-run").count() == 0
    assert "Stopped" in last_entry(page).inner_text()
    assert page.locator(".run-pages").count() == 0 and page.locator("fieldset.run-locked").count() == 0
    assert field_input("Device Resource").is_enabled(), "editable again after Stop"

    # 2. backend refuses → not started, its message is shown
    set_mode("error")
    start_btn(page).click()
    page.wait_for_selector(".toast:has-text('Not started – backend: Bit file not found on the bench PC')")
    assert start_btn(page).is_enabled() and page.locator(".status-run").count() == 0
    assert "be-error" in last_entry(page).get_attribute("class")

    # 3. plain-text reply → accepted, text shown
    set_mode("text")
    start_btn(page).click()
    page.wait_for_selector(".toast:has-text('Started – backend: loaded')")
    page.locator(".tb", has_text="Stop").click()

    # 4. no backend listening → clear message, still idle
    set_mode("none")
    start_btn(page).click()
    page.wait_for_selector(".toast:has-text('is the vision backend running?')")
    assert start_btn(page).is_enabled()

    # 5. backend silent → timeout after [nats] timeout_ms; "Starting…" meanwhile
    set_mode("silent")
    start_btn(page).click()
    page.wait_for_selector(".tb:has-text('Starting…')")
    assert page.locator(".tb", has_text="Starting…").is_disabled()
    page.wait_for_selector(".toast:has-text('no reply on vision.loadTesterConfig')", timeout=20000)
    assert start_btn(page).is_enabled()
    page.screenshot(path=f"{OUT}/backend_log.png")
    assert page.locator(".backend-entry").count() >= 9, page.locator(".backend-log").inner_text()

    # errors in the configuration block Start (nothing is sent)
    n = len(requests())
    page.locator(".tree-row", has_text="Backend_Bench").first.click()
    page.locator(".form-row", has=page.locator(".form-label", has_text="Application Name")).first.locator("input").fill("")
    page.keyboard.press("Tab")
    start_btn(page).click()
    page.wait_for_selector(".toast:has-text('before starting')")
    assert len(requests()) == n, "nothing sent with errors"
    page.keyboard.press("Control+z")

    # running, then another configuration is opened → stopped
    set_mode("ok")
    start_and_run(page)
    page.click("#file-menu-btn"); page.locator(".menu-item", has_text="Open sample project").click()
    if page.locator(".modal .btn", has_text="Don't save").count():
        page.locator(".modal .btn", has_text="Don't save").click()
    page.wait_for_selector(".tree-row:has-text('ADAS_Vision_Project_Sample')")
    assert page.locator(".status-run").count() == 0 and start_btn(page).is_disabled()
    b.close()

print("requests sent:", len(requests()))
print("console errors:", errors)
assert not errors
print("backend e2e ok")
