"""End-to-end: Start / Stop sends the tester configuration to the vision backend over NATS, and
the Run mode pages send their commands and show the live frame information.

Runs against the real binary in web mode, with e2e/fake_nats.py as NATS server + backend.

Usage: python e2e/backend.py <url> <bench> <record dir> <mode file> <screenshots>
  <bench> has configurations/tester_configuration/Backend_Bench_v1.0.0.json and the project
  sample_v1.0.0.json; the fake server writes each request to <record dir>/request_<n>.json and
  answers as <mode file> says (ok, error, text, silent, none).
"""
import glob, json, os, re, sys, time
from playwright.sync_api import sync_playwright
from open_sample import open_sample

URL, BENCH, RECORD, MODE_FILE, OUT = sys.argv[1:6]

# the project of the bench gets two reaction analysis rules (Reaction FuSa): one passes, one fails
FUSA_RULES = [
    {"faultName": "Decoder Test", "description": "Test",
     "trigger": {"source_worker": "I2C Worker", "parameter_name": "Write_Payload", "operator": "Equal to",
                 "value": "0x38,0x36,0xC6,[0x1F,0xF8]", "trigger_data": "0x38,0x3A,0xBE,[0x00,0x00]\n0x38,0x36,0xC6,[0x1F,0xF8]"},
     "expectation": {"source_worker": "FM Worker", "parameter_name": "EML", "operator": "Equal to", "value": "14,1,[0x11]", "timeout_ms": 30}},
    {"faultName": "Fail_Check", "description": "Expected to fail",
     "trigger": {"source_worker": "I2C Worker", "parameter_name": "Write_Payload", "operator": "Equal to", "value": "0x38,0x36,0xC6", "trigger_data": "0x38,0x36,0xC6"},
     "expectation": {"source_worker": "I2C Worker", "parameter_name": "Read_Payload", "operator": "Equal to", "value": "0x38,0xB1,0xFA", "timeout_ms": 30}},
]
_proj = os.path.join(BENCH, "configurations", "project_configuration", "sample_v1.0.0.json")
with open(_proj, encoding="utf-8") as _f:
    _pj = json.load(_f)
_pj["project"]["cameraModels"][0].setdefault("faultInjection", {})["reaction_analysis"] = FUSA_RULES
# PassthroughMode fault injection: a second I2C fault, so two can be enabled together
I2C_FAULT_2 = {"faultName": "CRC-Corruption_SerDesInit_2", "description": "Corrupts the CRC Value during serializer Initialization",
               "slaveAdress": 17, "i2cMode": 1, "registerAdress": "3181", "commandType": 0, "interceptAttempt": 255, "faultValues": "BC", "setAckNack": 0}
_pj["project"]["cameraModels"][0]["faultInjection"]["i2c"].append(I2C_FAULT_2)
EL_FAULTS = _pj["project"]["cameraModels"][0]["faultInjection"]["embeddedLine"]
I2C_FAULTS = _pj["project"]["cameraModels"][0]["faultInjection"]["i2c"]
with open(_proj, "w", encoding="utf-8") as _f:
    json.dump(_pj, _f, indent=2)
TESTER = os.path.join(BENCH, "configurations", "tester_configuration", "Backend_Bench_v1.0.0.json")
errors = []


def set_mode(m):
    with open(MODE_FILE, "w", encoding="utf-8") as f:
        f.write(m)


def requests():
    return sorted(glob.glob(os.path.join(RECORD, "request_*.json")), key=lambda p: int(p.rsplit("_", 1)[1].split(".")[0]))


def flash_item_disabled(page):
    page.click("#file-menu-btn")
    off = page.locator(".menu-item", has_text="Camera Flashing").is_disabled()
    page.keyboard.press("Escape")
    return off


def commands():
    try:
        with open(os.path.join(RECORD, "commands.jsonl"), encoding="utf-8") as f:
            return [json.loads(l) for l in f if l.strip()]
    except FileNotFoundError:
        return []


def start_btn(page):
    return page.locator(".tb", has_text="Start")


def file_menu(page, top, sub):
    page.click("#file-menu-btn")
    page.locator(".menu-item", has_text=top).first.hover()
    page.locator(".menu .menu-label").get_by_text(sub, exact=True).click()


def last_entry(page):
    return page.locator(".backend-entry").first      # newest first


def stays_in_classic(page):
    """Start shows Classic, whatever was used last, and asks nothing: the channel picker belongs to Cockpit."""
    page.get_by_test_id("bench-view").get_by_role("radio", name="Classic", checked=True).wait_for()
    page.wait_for_timeout(300)
    assert page.get_by_test_id("channel-picker").count() == 0, "the channel picker opened at Start"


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
    stays_in_classic(page)


with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 900})
    # voltage and current every 10 s would interleave with the commands checked below: off here, tested on its own
    page.add_init_script("try { if (!sessionStorage.getItem('e2e')) { localStorage.setItem('vision-studio.autoMeasure', 'off'); sessionStorage.setItem('e2e', '1') } } catch (e) {}")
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
    sent_cams = [c for m in json.load(open(requests()[-1], encoding="utf-8"))["cameraTester"]["testModes"] for c in m["cameraModels"]]
    assert sent_cams[0]["reactionAnalysis"] == {"reaction_analysis": FUSA_RULES} and "reactionAnalysis" not in sent_cams[1], "reaction analysis from the project (CaptureMode only)"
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
    assert [t.strip() for t in page.locator(".run-page").all_inner_texts()] == ["Status", "Pulse", "Frame Analysis Worker", "Configuration"]
    cs = page.locator("[data-testid=camera-status]")
    for t in ["Connect All", "Start Logging", "Pause Logging", "Start Continuous Monitoring"]:
        assert cs.locator(".btn", has_text=t).count() == 1, t
    assert cs.locator(".btn", has_text="Pause Logging").is_disabled(), "pause needs logging"
    # subscribed to vision.frameInfo.Capture_Camera.* – no frames before Connect
    page.wait_for_selector("[data-testid=live-state].live-listening")
    assert "vision.frameInfo.Capture_Camera.*" in cs.locator("[data-testid=live-state]").inner_text()
    tiles = page.locator("[data-testid=frame-tiles]")
    assert tiles.locator(".stile[data-channel=Front]").get_attribute("data-state") == "off", "no frames before Connect"
    assert "Not connected" in tiles.inner_text() and "1 not connected" in tiles.locator("[data-testid=stiles-summary]").inner_text()
    # Connect All → vision.channel.connect; the malformed reply of the specification is understood
    cs.locator(".btn", has_text="Connect All").click()
    page.wait_for_selector("[data-testid=badge-connected].on")
    assert commands()[-1] == {"subject": "vision.channel.connect", "payload": {"cameraModels": "Capture_Camera", "channelNames": ["Front"]}}
    # frames stream in (fake backend: 30 per second): the tile shows the latest values and a trend line
    page.wait_for_selector("[data-testid=frame-tiles] .stile[data-channel=Front][data-state=streaming]", timeout=10000)
    tile = tiles.locator(".stile[data-channel=Front]")
    digits = lambda loc: int(re.sub(r"\D", "", loc.inner_text()))
    t1 = digits(tile.locator("[data-field=frameCounter]").first)
    page.wait_for_timeout(1300)
    t2 = digits(tile.locator("[data-field=frameCounter]").first)
    assert t2 > t1, ("tile frame counter updates", t1, t2)
    assert tile.locator("[data-field=size]").first.inner_text() == "1920×1563"
    assert re.match(r"(29|30)\.\d\d$", tile.locator("[data-field=fps]").first.inner_text()), tile.locator("[data-field=fps]").first.inner_text()
    assert tile.locator(".stile-spark polyline").count() >= 1, "trend line after a second"
    assert page.locator(".tree-row:has-text('SI0 – Front') [data-testid=run-dot].st-streaming").count() == 1, "tree dot"
    assert "1 streaming" in tiles.locator("[data-testid=stiles-summary]").inner_text()
    page.screenshot(path=f"{OUT}/run_camera_tiles.png")
    # the previous tree view is still there: Table
    tiles.locator(".seg button", has_text="Table").click()
    page.wait_for_function("() => { const t = document.querySelector('[data-testid=frame-info]'); return t && t.innerText.includes('Frame_Counter') && t.innerText.includes('streaming'); }", timeout=10000)
    tree = page.locator("[data-testid=frame-info]")
    c1 = int(tree.locator("[data-field=Frame_Counter] .ti-val").inner_text())
    page.wait_for_timeout(700)
    c2 = int(tree.locator("[data-field=Frame_Counter] .ti-val").inner_text())
    assert c2 > c1, ("frame counter updates", c1, c2)
    assert tree.locator("[data-field=Width] .ti-val").inner_text() == "1920" and "VC_0" in tree.inner_text()
    tiles.locator(".seg button", has_text="Tiles").click()
    page.wait_for_selector("[data-testid=frame-tiles] .stile[data-channel=Front]")
    # a channel dropping frames: amber tile, amber dot, "Frame errors" on the tile
    set_mode("drops")
    page.wait_for_selector("[data-testid=frame-tiles] .stile[data-channel=Front][data-state=dropping]", timeout=10000)
    assert "Dropping frames" in tile.locator("[data-testid=tile-state]").inner_text()
    assert page.locator(".tree-row:has-text('SI0 – Front') [data-testid=run-dot].st-dropping").count() == 1
    assert tile.locator(".btn", has_text="Frame errors").count() == 1 and "dropped in the last 10 s" in tile.inner_text()
    page.screenshot(path=f"{OUT}/run_camera_tiles_dropping.png")
    set_mode("ok")
    # a tile's button opens the channel's page
    tile.locator(".btn", has_text="Frame errors").click()
    page.wait_for_selector(".run-page.on:has-text('Frame Analysis Worker')")
    page.locator(".run-page", has_text="Status").click()
    cs = page.locator("[data-testid=camera-status]")
    # logging: start / pause / resume / stop with their topics
    for btn, badge in [("Start Logging", ".on"), ("Pause Logging", ".warn"), ("Resume Logging", ".on"), ("Stop Logging", ":not(.on)")]:
        cs.locator(".btn", has_text=btn).click()
        page.wait_for_selector(f"[data-testid=badge-logging]{badge}")
    assert [c["payload"]["Action"] for c in commands()[-4:]] == ["start", "pause", "resume", "stop"]
    assert [c["subject"] for c in commands()[-4:]] == ["vision.logging.startStop", "vision.logging.pauseResume",
                                                       "vision.logging.pauseResume", "vision.logging.startStop"]
    # continuous monitoring: vision.channel.i2cCheck for every channel
    cs.locator(".btn", has_text="Start Continuous Monitoring").click()
    page.wait_for_selector("[data-testid=badge-monitoring].on")
    assert commands()[-1] == {"subject": "vision.channel.i2cCheck", "payload": {"cameraModel": "Capture_Camera", "channel": "Front", "state": True}}
    cs.locator(".btn", has_text="Stop Continuous Monitoring").click()
    page.wait_for_selector("[data-testid=badge-monitoring]:not(.on)")
    assert commands()[-1]["payload"]["state"] is False
    page.screenshot(path=f"{OUT}/run_camera_status.png")
    # Pulse tab: Update / Start / Stop
    page.locator(".run-page", has_text="Pulse").click()
    pulse = page.locator("[data-testid=camera-pulse]")
    pulse.locator("select[aria-label='Pulse mode']").select_option("Continuous")
    pulse.locator("label.oe-bit", has_text="11").click()
    pulse.get_by_test_id("pulse-update").click()
    page.wait_for_selector("[data-testid=badge-pulse-config].on")
    sent = commands()[-1]
    assert sent["subject"] == "vision.set.pulse.configuration", sent
    assert sent["payload"] == {"Pulse Configuration Cluster": {"T_High_0.1us": 10000, "T_Low_0.1us": 32330,
        "GPIO_Settings": {"SERDES_ID": "None", "GPIO": 0, "Output_Enable": [False] * 11 + [True]}, "Pulse_Mode": "Continuous"},
        "Cluster": {"cameraModel": "Capture_Camera", "channelName": "Front"}}, sent
    pulse.get_by_test_id("pulse-start").click(); page.wait_for_selector("[data-testid=badge-pulse].on")
    assert commands()[-1] == {"subject": "vision.start.pulse", "payload": {"cameraModel": "Capture_Camera", "channelName": "Front"}}
    pulse.get_by_test_id("pulse-stop").click(); page.wait_for_selector("[data-testid=badge-pulse]:not(.on)")
    assert commands()[-1]["subject"] == "vision.stop.pulse"
    pulse.locator("input[aria-label='T High in 0.1 µs']").fill("0")
    assert pulse.get_by_test_id("pulse-update").is_disabled() and "T High" in pulse.locator(".run-problems").inner_text()
    pulse.locator("input[aria-label='T High in 0.1 µs']").fill("10000")
    page.screenshot(path=f"{OUT}/run_camera_pulse.png")
    page.locator(".run-page", has_text="Configuration").click()
    assert page.locator("fieldset.run-locked").count() == 1 and field_input("Device Resource").is_disabled()
    page.locator(".run-page", has_text="Status").click()
    # channel: Configuration · Status · I2C Transaction
    node("SI0 – Front")
    assert [t.strip() for t in page.locator(".run-page").all_inner_texts()] == ["Status", "I2C Transaction", "Configuration"]
    chs = page.locator("[data-testid=channel-status]")
    assert page.locator("[data-testid=first-frame-time]").inner_text().startswith("123.940"), "1st frame time from the connect reply"
    assert page.locator("[data-testid=channel-tiles] .stile[data-channel=Front]").get_attribute("data-state") in ("streaming", "dropping")
    n = len(commands())
    chs.locator(".btn", has_text="Connect").click()
    page.wait_for_timeout(300)
    assert commands()[-1]["payload"] == {"cameraModels": "Capture_Camera", "channelNames": ["Front"]} and len(commands()) == n + 1
    chan = {"cameraModel": "Capture_Camera", "channelName": "Front"}
    # Get first frame / voltage / current: the values of the replies
    for btn, subject, testid, value in [(("First valid frame", "Execute"), "vision.channel.getFirstFrame", "first-frame-time", "123.900"),
                                        (("Power measurements", "Get Voltage"), "vision.channel.getVoltage", "voltage", "9.730"),
                                        (("Power measurements", "Get Current"), "vision.channel.getCurrent", "current", "0.730")]:
        chs.locator(".run-card", has_text=btn[0]).locator(".btn", has_text=btn[1]).click()
        page.wait_for_function(f"() => document.querySelector('[data-testid={testid}]').innerText.startsWith('{value}')")
        assert commands()[-1] == {"subject": subject, "payload": chan}, commands()[-1]
    # Send file: the full path of the chosen I2C file; Completed? lights up
    send = chs.locator(".run-card", has_text="Send file")
    assert send.locator(".btn", has_text="Execute").is_disabled(), "no file chosen yet"
    chs.locator("select[aria-label='I2C text file']").select_option("front_init.txt")
    full = chs.locator(".path-full").inner_text()
    assert full.replace("\\", "/").endswith("configurations/i2c_configuration/front_init.txt")
    send.locator(".btn", has_text="Execute").click()
    page.wait_for_selector("[data-testid=file-done].on")
    assert commands()[-1] == {"subject": "vision.channel.sendI2CFile", "payload": {**chan, "filepath": full}}, commands()[-1]
    assert "Completed · Response 0x2C (44)" in page.locator("[data-testid=file-response]").inner_text(), page.locator("[data-testid=file-response]").inner_text()
    # Camera power: a switch – on → powerEnable, off → powerDisable; data.response is shown
    sw = chs.get_by_test_id("power-switch")
    assert sw.get_attribute("aria-checked") == "false" and chs.get_by_test_id("power-state").inner_text() == "Not switched yet"
    sw.click()
    page.wait_for_function("() => document.querySelector('[data-testid=power-response]').innerText.includes('power enabled')")
    assert commands()[-1] == {"subject": "vision.channel.powerEnable", "payload": chan}, commands()[-1]
    assert sw.get_attribute("aria-checked") == "true" and chs.get_by_test_id("power-state").inner_text() == "On"
    sw.click()
    page.wait_for_function("() => document.querySelector('[data-testid=power-response]').innerText.includes('power disabled')")
    assert commands()[-1] == {"subject": "vision.channel.powerDisable", "payload": chan}, commands()[-1]
    assert sw.get_attribute("aria-checked") == "false" and chs.get_by_test_id("power-state").inner_text() == "Off"
    # voltage and current every 10 s: both at once when switched on, quietly (not in the Backend tab)
    n = len(commands())
    chs.get_by_label("Measure voltage and current every 10 s").check()
    page.wait_for_function("() => !!document.querySelector('[data-testid=measured-at]')")
    polled = [c["subject"] for c in commands()[n:]]
    assert sorted(polled[:2]) == ["vision.channel.getCurrent", "vision.channel.getVoltage"], polled
    chs.get_by_label("Measure voltage and current every 10 s").uncheck()
    page.wait_for_timeout(300)
    # I2C Transaction: vision.channel.sendI2C, response shown as hex and decimal
    page.locator(".run-page", has_text="I2C Transaction").click()
    i2c = page.locator("[data-testid=channel-i2c]")
    i2c.locator("input[aria-label='Slave address (hex)']").fill("zz")
    assert i2c.locator(".btn", has_text="Execute").is_disabled()
    i2c.locator("input[aria-label='Slave address (hex)']").fill("5e")
    i2c.locator("select[aria-label='Register address mode']").select_option("8 Bit")
    i2c.locator("[aria-label='Input data']").fill("0xAC 0x03")
    i2c.locator("input[aria-label='Number of bytes to read']").fill("2")
    i2c.locator(".btn", has_text="Execute").click()
    page.wait_for_function("() => document.querySelector('[data-testid=i2c-response]').innerText.includes('0x37 (55)')")
    assert i2c.get_by_test_id("i2c-response").inner_text() == "0x37 (55) 0x38 (56)"
    assert commands()[-1] == {"subject": "vision.channel.sendI2C", "payload": {"i2c": [{"operation": "Read", "slave": "0x5E", "bit": "", "data": "AC03",
        "number_of_bits_to_read": 2, "mode": "8 Bit", "mask": "", "expectation": "", "name": ""}], **chan}}, commands()[-1]
    page.screenshot(path=f"{OUT}/run_channel_i2c.png")
    page.locator(".run-page", has_text="Status").click()
    page.screenshot(path=f"{OUT}/run_channel_status.png")
    # I2C worker: Configuration · I2C Transactions · Register Monitoring · Error Count · Temperature
    node("I2C Worker")
    assert [t.strip() for t in page.locator(".run-page").all_inner_texts()] == \
        ["I2C Transactions", "Register Monitoring", "Error Count", "Temperature", "Configuration"]
    assert page.locator(".run-page.on").inner_text().strip() == "Register Monitoring"
    log = page.locator("[data-testid=log-registers]")
    assert "Not fetched yet" in log.get_by_test_id("log-meta").inner_text()
    log.get_by_test_id("log-fetch").click()
    page.wait_for_function("() => /\\d+ rows/.test(document.querySelector('[data-testid=log-meta]').innerText)")
    q = commands()[-1]
    assert q == {"subject": "vision.measurements.query_measurements", "payload": {"query":
        "SELECT * FROM measurement_data WHERE device = 'Front' AND starts_with(measurement_type, 'Capture_Camera_Front_') AND record = 'I2C_RegisterMonitor' ORDER BY timestamp DESC LIMIT 500;",
        "return_data": True}}, q
    assert "failed" in log.get_by_test_id("log-meta").inner_text(), "the fake logs a failing monitor"
    # a manual Fetch is listed in the Backend tab with the SQL it sent
    page.wait_for_selector(".backend-entry .be-title:has-text('Register Monitoring – Front:')", state="attached")
    entry = page.locator(".backend-entry", has=page.locator(".be-title", has_text="Register Monitoring – Front:")).first
    assert "row(s)" in entry.locator(".be-title").inner_text() and "I2C_RegisterMonitor" in (entry.text_content() or "") and "\"return_data\":true" in (entry.text_content() or ""), (entry.text_content() or "")[:300]
    first = log.locator(".log-row[data-row='0']").inner_text()
    assert "0x6D 0x81 0xC0" in first and "0x33" in first and "FRAME_COUNTER" in first and "Passed" in first, first
    assert log.locator(".log-row.bad").count() > 0
    # Fetch Options: All → no LIMIT
    log.locator("select[aria-label='Fetch options']").select_option("all")
    log.get_by_test_id("log-fetch").click()
    page.wait_for_function("() => document.querySelector('[data-testid=log-fetch]').getAttribute('aria-busy') === 'false'")
    page.wait_for_timeout(200)
    assert commands()[-1]["payload"]["query"].endswith("ORDER BY timestamp DESC;"), commands()[-1]
    # I2C Transactions: double-encoded metadata → command, operation, read data
    page.locator(".run-page", has_text="I2C Transactions").click()
    tr = page.locator("[data-testid=log-transactions]")
    tr.get_by_test_id("log-fetch").click()
    page.wait_for_function("() => /\\d+ rows/.test(document.querySelector('[data-testid=log-meta]').innerText)")
    row0 = tr.locator(".log-row[data-row='0']").inner_text()
    assert "0x34 0x1F 0x41" in row0 and "Read" in row0 and row0.rstrip().endswith("0x5"), row0
    # Error Count
    page.locator(".run-page", has_text="Error Count").click()
    ec = page.locator("[data-testid=log-errorCount]")
    ec.get_by_test_id("log-fetch").click()
    page.wait_for_function("() => /\\d+ rows/.test(document.querySelector('[data-testid=log-meta]').innerText)")
    assert "SER DECODING ERROR" in ec.locator(".log-row[data-row='0']").inner_text()
    # Temperature: table + chart (limits from the row's config), auto fetch every second
    page.locator(".run-page", has_text="Temperature").click()
    tp = page.locator("[data-testid=log-temperature]")
    assert "No temperature readings" in tp.get_by_test_id("temp-chart").inner_text()
    n = len(commands())
    tp.locator("input[aria-label='Enable auto fetch']").check()
    page.wait_for_selector("[data-testid=temp-chart] svg path")
    page.wait_for_timeout(2300)
    tp.locator("input[aria-label='Enable auto fetch']").uncheck()
    assert len(commands()) - n >= 2, ("auto fetch", len(commands()) - n)
    chart = tp.get_by_test_id("temp-chart")
    assert chart.locator("[data-series]").count() == 2 and "IMAGER_TEMP max 105" in chart.inner_text(), chart.inner_text()
    chart.locator("svg").hover(position={"x": 300, "y": 100})
    page.wait_for_selector(".chart-tip")
    assert "PMIC_TEMP" in page.locator(".chart-tip").inner_text()
    imager = tp.locator(".log-row", has_text="IMAGER_TEMP").first.inner_text()
    assert "-40" in imager and "105" in imager, imager
    page.screenshot(path=f"{OUT}/run_worker_temperature.png")
    # a backend error is shown on the tab
    set_mode("error")
    tp.get_by_test_id("log-fetch").click()
    page.wait_for_function("() => /Catalog Error/.test(document.querySelector('[data-testid=log-meta]').innerText)")
    set_mode("ok")
    page.locator(".run-page", has_text="Configuration").click()
    assert page.locator("fieldset.run-locked").count() == 1
    if page.locator(".backend-log").count() == 0:
        page.locator(".bottom-tabs .tab", has_text="Backend").click()
    logtext = page.locator(".backend-log").inner_text()
    for t in ["Connect all – Capture_Camera: connected", "Start logging – Capture_Camera: Done", "Set pulse configuration – Capture_Camera › Front: valid configuration",
              "Get voltage – Capture_Camera › Front: status 200", "Send I2C file – Capture_Camera › Front: completed · Response 0x2C (44)",
              "Power disable – Capture_Camera › Front: power disabled sucessfully", "I2C transaction – Capture_Camera › Front: done"]:
        assert t in logtext, (t, logtext)
    # live image: start as on a fresh PC, before the backend has written any image (Linux stand-in file)
    if os.name != "nt":
        stale = os.path.join(os.environ.get("VS_SHM_DIR", "/dev/shm"), "Local_SharedImageMemory")
        if os.path.exists(stale):
            os.remove(stale)
    # Frame Analysis Worker: camera model tab (all its channels) and the worker node (its channel)
    node("Capture_Camera")
    page.locator(".run-page", has_text="Frame Analysis Worker").click()
    fe = page.get_by_test_id("frame-errors")
    assert fe.get_by_label("Auto fetch interval in seconds").input_value() == "20"
    n = len(commands())
    fe.get_by_test_id("frame-errors-fetch").click()
    page.wait_for_function("() => /3 errors · 1 channel/.test(document.querySelector('[data-testid=frame-errors-meta]')?.innerText ?? '')", timeout=10000)
    assert commands()[n:] == [{"subject": "vision.errorInfo.frameErrorMonitoring", "payload": {"cameraModel": "Capture_Camera", "channel": "Front", "option": "500"}}], commands()[n:]
    # tiles (default): one per channel, the errors by type and the latest entries, newest first
    tile = fe.locator(".ftile[data-channel='Front']")
    assert tile.get_attribute("data-state") == "errors", tile.get_attribute("data-state")
    assert tile.get_by_test_id("ftile-state").inner_text().strip().endswith("3 errors"), tile.get_by_test_id("ftile-state").inner_text()
    assert sorted(tile.locator(".ftile-types li").evaluate_all("els => els.map(e => e.dataset.type)")) == ["CRC Error", "Frame Drop", "Line Count Error"]
    latest = tile.locator(".ftile-latest li").all_inner_texts()
    assert len(latest) == 3 and "Line Count Error: 28" in latest[0] and "CRC Error: 26" in latest[2], latest
    page.screenshot(path=f"{OUT}/run_camera_frame_error_tiles.png")
    fe.get_by_role("button", name="Table", exact=True).click()
    assert fe.get_attribute("data-view") == "table"
    cells = fe.locator(".log-row:not(.log-head) .log-cell").all_inner_texts()
    assert cells[1] == "Line Count Error: 28 ocurrencies in the last second" and cells[2] == "Front", cells[:6]   # newest first
    assert cells[4] == "Frame Drop: 27 ocurrencies in the last second" and cells[7] == "CRC Error: 26 ocurrencies in the last second", cells
    assert re.match(r"2026-07-30 \d\d:34:35\.465", cells[0]), cells[0]
    page.wait_for_selector(".backend-log :text('Frame errors – Capture_Camera › Front: 3 error(s)')")
    page.screenshot(path=f"{OUT}/run_camera_frame_errors.png")
    fe.get_by_role("button", name="Tiles", exact=True).click()
    fe.get_by_test_id("frame-errors-clear").click()
    assert "Not fetched yet" in fe.get_by_test_id("frame-errors-meta").inner_text()
    assert fe.locator(".ftile[data-channel='Front']").get_attribute("data-state") == "none"
    # auto fetch every 1 s
    fe.get_by_label("Auto fetch interval in seconds").fill("1")
    n = len(commands())
    fe.get_by_label("Enable auto fetch").check()
    page.wait_for_timeout(2600)
    fe.get_by_label("Enable auto fetch").uncheck()
    auto = [c for c in commands()[n:] if c["subject"] == "vision.errorInfo.frameErrorMonitoring"]
    assert len(auto) >= 2, auto
    page.locator(".run-page", has_text="Status").click()   # camera models keep the page shown
    node("Frame Analysis Worker")
    assert [t.strip() for t in page.locator(".run-page").all_inner_texts()] == ["Frame Analysis Worker", "Configuration"]
    n = len(commands())
    page.get_by_test_id("frame-errors-fetch").click()
    page.wait_for_function("() => /3 errors · 1 channel/.test(document.querySelector('[data-testid=frame-errors-meta]')?.innerText ?? '')", timeout=10000)
    assert commands()[n:] == [{"subject": "vision.errorInfo.frameErrorMonitoring", "payload": {"cameraModel": "Capture_Camera", "channel": "Front", "option": "500"}}], commands()[n:]
    assert page.locator(".ftile").count() == 1 and page.locator(".stiles-grid.single .ftile[data-state='errors']").count() == 1, "the worker node: its channel only"
    page.locator(".run-page", has_text="Configuration").click()
    assert page.locator("fieldset.run-locked").count() == 1
    page.locator(".run-page", has_text="Frame Analysis Worker").click()

    # Reaction FuSa: the project's rules on a channel (vision.channel.fusaCheck)
    assert page.locator(".tree-row", has_text="Reaction FuSa").count() == 1, "CaptureMode camera model only"
    node("Reaction FuSa")
    assert [t.strip() for t in page.locator(".run-page").all_inner_texts()] == ["Reaction FuSa", "Configuration"]
    fu = page.get_by_test_id("fusa")
    assert fu.get_by_label("Reaction rule").locator("option").all_inner_texts() == ["Decoder Test", "Fail_Check"]
    assert fu.get_by_label("Channel").locator("option").all_inner_texts() == ["Front"]
    assert fu.locator("#fusa-name").input_value() == "Decoder Test" and fu.locator("#fusa-e-source-worker").input_value() == "FM Worker"
    assert fu.locator("#fusa-t-trigger-data-for-i2c-trigger-").input_value() == "0x38,0x3A,0xBE,[0x00,0x00]\n0x38,0x36,0xC6,[0x1F,0xF8]"
    assert fu.get_by_test_id("fusa-verdict").get_attribute("aria-label") == "Not checked"
    fu.get_by_test_id("fusa-check").click()
    page.wait_for_function("() => /passed/.test(document.querySelector('[data-testid=fusa-status]').value)", timeout=10000)
    assert commands()[-1] == {"subject": "vision.channel.fusaCheck", "payload": {"reaction_analyzer_config": FUSA_RULES[0], "channelName": "Front", "cameraModel": "Capture_Camera"}}, commands()[-1]
    assert fu.get_by_test_id("fusa-time").input_value() == "22" and "data 0xDE, 0xBA" in fu.get_by_test_id("fusa-status").input_value()
    assert fu.get_by_test_id("fusa-verdict").get_attribute("aria-label") == "Passed"
    page.wait_for_selector(".backend-log :text('Check FuSa – Decoder Test on Capture_Camera › Front: passed in 22 ms')")
    page.screenshot(path=f"{OUT}/run_fusa.png")
    fu.get_by_label("Reaction rule").select_option(label="Fail_Check")
    assert fu.get_by_test_id("fusa-verdict").get_attribute("aria-label") == "Not checked"
    fu.get_by_test_id("fusa-check").click()
    page.wait_for_function("() => /failed/.test(document.querySelector('[data-testid=fusa-status]').value)", timeout=10000)
    assert fu.get_by_test_id("fusa-verdict").get_attribute("aria-label") == "Failed" and fu.get_by_test_id("fusa-time").input_value() == "37"
    page.locator(".run-page", has_text="Configuration").click()
    assert page.locator(".fusa-row:not(.head)").count() == 2 and "from the project" in page.locator(".fusa-card-title").inner_text()
    page.locator(".run-page", has_text="Reaction FuSa").click()

    # virtual channel: Configuration · Image Display · Embedded Line Info · Frame Analysis
    node("VC0 – Front")
    assert [t.strip() for t in page.locator(".run-page").all_inner_texts()] == ["Image Display", "Embedded Line Info", "Frame Analysis", "Configuration"]
    # selecting the virtual channel switches the backend's image display to it…
    page.wait_for_function("() => (document.querySelector('[data-testid=live-state]')?.innerText ?? '') === 'Live'", timeout=15000)
    # as the CTP's own UI: cameraModel, the VC's name; then (Single streaming mode) a refresh
    show = {"subject": "vision.show.imageDisplay", "payload": {"cameraModel": "Capture_Camera", "channelName": "Front", "virtualChannel": "Front"}}
    refresh = {"subject": "vision.image.refresh", "payload": {"cameraModel": "Capture_Camera", "channelName": "Front"}}
    page.wait_for_function("() => /Refreshed/.test(document.querySelector('[data-testid=image-message]')?.innerText ?? '')", timeout=15000)
    sent = commands()
    assert show in sent and refresh in sent and sent.index(refresh) > sent.index(show), sent[-4:]
    # …and the live image comes from the shared memory, sized by the tester configuration (debayer 1632 × 1290)
    page.wait_for_timeout(2000)
    assert page.get_by_test_id("live-state").inner_text() == "Live", page.get_by_test_id("live-state").inner_text()   # no fps figure
    assert re.match(r"image changed \d", page.get_by_test_id("live-changed").inner_text()), page.get_by_test_id("live-changed").inner_text()
    vb = page.locator(".viewer-box").bounding_box()
    page.locator(".viewer-box").hover(position={"x": vb["width"] / 2, "y": vb["height"] * 0.7})
    m = re.search(r"(\d+) × (\d+) px.*x (\d+), y (\d+) · RGB \((\d+), (\d+), (\d+)\)", page.get_by_test_id("viewer-status").inner_text())
    assert m, page.get_by_test_id("viewer-status").inner_text()
    w, h, x, y, r, g, bl = map(int, m.groups())
    assert (w, h) == (1632, 1290) and (r, g, bl) == (x * 255 // w, y * 255 // h, 128), m.group(0)
    page.screenshot(path=f"{OUT}/run_vc_live.png")

    # pop out the image: right-click the virtual channel › Pop out image → a window of its own
    vc_row = page.locator(".tree-row", has_text="VC0 – Front").first
    vc_row.click(button="right")
    with page.expect_popup() as pop:
        page.locator(".menu-item", has_text="Pop out image").click()
    pp = pop.value
    pp.wait_for_load_state()
    pp.set_viewport_size({"width": 1000, "height": 760})
    assert pp.get_by_test_id("popout-title").inner_text() == "Capture_Camera › Front › VC0 (Front)", pp.get_by_test_id("popout-title").inner_text()
    pp.wait_for_function("() => (document.querySelector('[data-testid=live-state]')?.innerText ?? '') === 'Live'", timeout=15000)
    assert pp.get_by_test_id("popout-refresh").count() == 1, "Single streaming mode: Refresh Image"
    n = len(commands())
    pp.get_by_test_id("popout-refresh").click()
    pp.wait_for_function("() => /Refreshed/.test(document.querySelector('[data-testid=popout-message]')?.innerText ?? '')", timeout=15000)
    assert commands()[n:] == [refresh], commands()[n:]
    page.wait_for_selector(".backend-log :text('Refresh Image (pop-out) – Capture_Camera › Front › VC0 (Front)')")
    pp.screenshot(path=f"{OUT}/run_vc_popout.png")
    # its camera model and its own channel keep it open; another channel closes it
    node("Capture_Camera")
    node("SI0 – Front")
    page.wait_for_timeout(500)
    assert not pp.is_closed(), "the camera model / channel of the pop-out keeps it open"
    page.locator(".tree-row", has_text="SI0 – Front").nth(1).click()        # Pass_Camera's channel
    for _ in range(50):                      # (it may close before a wait for the event starts)
        if pp.is_closed():
            break
        page.wait_for_timeout(100)
    assert pp.is_closed(), "another channel closes the pop-out"
    node("VC0 – Front")
    page.wait_for_function("() => (document.querySelector('[data-testid=live-state]')?.innerText ?? '') === 'Live'", timeout=15000)
    page.wait_for_timeout(1000)            # Show Image + Refresh of the re-selected VC

    page.get_by_label("Show the live image").uncheck()      # back to the saved images
    grabs = os.path.join(RECORD, "grabs")
    page.get_by_label("Folder the backend saves the images in").fill(grabs)
    n = len(commands())
    page.get_by_test_id("save-image").click()
    page.wait_for_function("() => /320 × 240 px/.test(document.querySelector('[data-testid=viewer-status]').innerText)", timeout=10000)
    assert commands()[n]["subject"] == "vision.channel.frameGrab" and commands()[n]["payload"] == {
        "cameraModels": "Capture_Camera", "channelName": "Front", "type": "Image", "path": grabs}, commands()[n]
    # pixel value under the pointer (move again until the view has been fitted to the new image)
    vb = page.locator(".viewer-box").bounding_box()       # the fitted image is centred in the box
    for i in range(20):
        page.locator(".viewer-box").hover(position={"x": vb["width"] / 2 + i % 2, "y": vb["height"] / 2})
        if "RGB (" in page.get_by_test_id("viewer-status").inner_text():
            break
        page.wait_for_timeout(150)
    assert "RGB (" in page.get_by_test_id("viewer-status").inner_text(), page.get_by_test_id("viewer-status").inner_text()
    n = len(commands())
    page.locator(".btn", has_text="Save Raw").click()
    page.wait_for_function("() => /\\.bin/.test(document.querySelector('[data-testid=saved-files]')?.innerText ?? '')")
    assert commands()[n]["payload"]["type"] == "Raw_BigEndian"
    # Save Multiple: # of images × the format, one after the other
    n = len(commands())
    page.get_by_label("Number of images").fill("2"); page.get_by_label("Format of Save Multiple").select_option("BMP + RAW")
    page.get_by_test_id("save-multiple").click()
    page.wait_for_function("() => /Saved 4 file/.test(document.querySelector('[data-testid=image-message]').innerText)", timeout=10000)
    assert [c["payload"]["type"] for c in commands()[n:]] == ["Image", "Raw_BigEndian"] * 2, commands()[n:]
    assert len(glob.glob(os.path.join(grabs, "*.bmp"))) == 3 and len(glob.glob(os.path.join(grabs, "*.bin"))) == 3
    n = len(commands())
    page.get_by_test_id("show-image").click()
    for _ in range(50):
        if len(commands()) >= n + 2: break
        page.wait_for_timeout(100)
    assert commands()[n:n + 2] == [show, refresh], commands()[n:]
    page.wait_for_function("() => document.querySelector('[data-testid=refresh-image]')?.getAttribute('aria-busy') !== 'true'")
    assert page.get_by_test_id("refresh-image").is_enabled(), "Refresh Image: the Front channel streams in Single mode"
    page.get_by_test_id("refresh-image").click()
    page.wait_for_function("() => /Refreshed/.test(document.querySelector('[data-testid=image-message]').innerText)")
    assert commands()[-1] == refresh, commands()[-1]
    page.screenshot(path=f"{OUT}/run_vc_image.png")
    # Embedded Line Info: tables from the reply; Save Lines with position and # of lines
    page.locator(".run-page", has_text="Embedded Line Info").click()
    page.get_by_test_id("get-el").click()
    page.wait_for_selector("[data-testid=el-table] .log-row:has-text('Frame Counter')")
    assert "Exposure, long" in page.get_by_test_id("el-table").inner_text()
    page.get_by_role("tab", name="Bitwise Monitoring").click()
    assert page.locator("[data-testid=bitwise-table] .log-row.bad").count() == 1, "the row with errors is marked"
    page.get_by_label("Line position").fill("3"); page.get_by_label("Number of lines").fill("2")
    page.get_by_test_id("save-lines").click()
    page.wait_for_function("() => /Saved/.test(document.querySelector('[data-testid=el-response]').innerText)")
    page.get_by_role("tab", name="EL Information").click()
    page.wait_for_selector("[data-testid=el-table] .log-row:has-text('Temp')")
    assert commands()[-1] == {"subject": "vision.image.saveEL", "payload": {"cameraModel": "Capture_Camera", "channelName": "Front",
                                                                          "line_position": 3, "number_of _frame": 2}}, commands()[-1]
    # Frame Analysis: FPS, Frame Counter, Width, Height from the measurement log
    page.locator(".run-page", has_text="Frame Analysis").click()
    page.wait_for_function("() => /points of Front VC0/.test(document.querySelector('[data-testid=frames-meta]').innerText)", timeout=25000)
    # one query per signal: device = Channel Name (and the camera model: Pass_Camera has a Front too), units = FrameRate / FPGACounter / Width / Height, LIMIT 500
    qs = sorted(c["payload"]["query"] for c in commands() if c["subject"] == "vision.measurements.query_measurements" and "Frame_Measurement" in c["payload"]["query"])
    for units in ("FrameRate", "FPGACounter", "Width", "Height"):
        want = f"SELECT * FROM measurement_data WHERE device = 'Front' AND starts_with(measurement_type, 'Capture_Camera_Front_') AND record = 'Frame_Measurement' AND units = '{units}' ORDER BY timestamp DESC LIMIT 500;"
        assert want in qs, (want, qs[-4:])
    assert page.locator(".mini-chart").count() == 4
    page.locator(".mini-chart").first.locator("svg").hover(position={"x": 400, "y": 80})
    assert page.get_by_test_id("cursor-Width").inner_text() == "1,280 px"
    page.locator("input[aria-label='Show Width']").uncheck()
    assert page.locator(".mini-chart").count() == 3
    page.locator("input[aria-label='Show Width']").check()
    page.screenshot(path=f"{OUT}/run_vc_frames.png")
    # the backend refuses a command → state unchanged, its message shown
    set_mode("error")
    node("Pass_Camera")
    assert [t.strip() for t in page.locator(".run-page").all_inner_texts()] == ["Status", "Frame Analysis Worker", "Configuration"], "no Pulse in PassthroughMode"
    # Fault Injection (PassthroughMode): the project's faults; embedded line one at a time, I2C several together
    set_mode("ok")
    page.locator(".tree-row", has_text="Embedded Line Injection").first.click()
    el = page.get_by_test_id("el-fault")
    el.wait_for()
    assert EL_FAULTS[0]["faultName"] in el.inner_text() and el.get_by_test_id("fault-state").inner_text().strip() == "No fault enabled"
    el.get_by_test_id("fault-enable").click()
    page.wait_for_selector("[data-testid=el-fault] [data-testid=fault-result]:has-text('Enabled')")
    sent = commands()[-1]
    assert sent["subject"] == "vision.faultInjection.setEmbeddedLineFault" and sent["payload"]["cameraModel"] == "Pass_Camera", sent
    assert sent["payload"]["enableFault"] is True and sent["payload"]["fault"] == {k: EL_FAULTS[0][k] for k in sent["payload"]["fault"]}, sent
    assert list(sent["payload"]["fault"])[:5] == ["faultName", "description", "virtualChannel", "mode", "faultValues"], sent
    assert "1 EL fault enabled" in el.get_by_test_id("fault-state").inner_text()
    page.screenshot(path=f"{OUT}/run_fault_el.png")
    el.get_by_test_id("fault-disable").click()
    page.wait_for_selector("[data-testid=el-fault] [data-testid=fault-result]:has-text('Disabled')")
    assert commands()[-1]["payload"]["enableFault"] is False
    page.locator(".tree-row", has_text="I2C Injection").first.click()
    ii = page.get_by_test_id("i2c-fault")
    ii.wait_for()
    assert ii.get_by_test_id("fault-enable").is_disabled(), "nothing ticked yet"
    ii.get_by_role("button", name="Select all").click()
    assert ii.locator(".fi-cards .fi-card").count() == 2
    ii.get_by_test_id("fault-enable").click()
    page.wait_for_selector("[data-testid=i2c-fault] [data-testid=fault-result]:has-text('Enabled')")
    assert commands()[-1] == {"subject": "vision.faultInjection.setI2CFault",
                              "payload": {"cameraModel": "Pass_Camera", "fault": I2C_FAULTS, "enableFault": True}}, commands()[-1]
    assert "2 I2C faults enabled" in ii.get_by_test_id("fault-state").inner_text()
    page.screenshot(path=f"{OUT}/run_fault_i2c.png")
    set_mode("error")
    ii.get_by_test_id("fault-disable").click()
    page.wait_for_selector("[data-testid=i2c-fault] [data-testid=fault-result]:has-text('fault injection not available')")
    assert "2 I2C faults enabled" in ii.get_by_test_id("fault-state").inner_text(), "a refused Disable keeps the state"
    node("Pass_Camera")
    page.locator("[data-testid=camera-status] .btn", has_text="Connect All").click()
    page.wait_for_selector(".toast:has-text('camera not found')")
    assert page.locator("[data-testid=badge-connected]:not(.on)").count() == 1
    set_mode("ok")
    # structural edits are refused: Delete key, Ctrl+D, Ctrl+Z, right-click menu
    rows = page.locator(".tree-row").count()
    node("Capture_Camera")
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

    # ---- Open bench › Cockpit: channel picker → vision.channel.selection, one live tile per channel
    page.get_by_test_id("bench-view").get_by_role("radio", name="Cockpit").click()
    pk = page.get_by_test_id("channel-picker")
    pk.wait_for()
    pk.get_by_role("button", name="Cancel").click()                  # nothing chosen: Classic stays, nothing is sent
    pk.wait_for(state="detached")
    assert page.get_by_test_id("cockpit").count() == 0
    assert not [c for c in commands() if c["subject"] == "vision.channel.selection"]
    page.get_by_test_id("bench-view").get_by_role("radio", name="Cockpit").click()
    pk.wait_for()
    pk.get_by_role("button", name="Clear").click()
    assert pk.get_by_test_id("picker-ok").is_disabled(), "nothing chosen"
    pk.get_by_test_id("pick-Capture_Camera/Front").click()
    assert pk.get_by_test_id("picker-layout").inner_text() == "1 channel"
    pk.get_by_test_id("pick-Pass_Camera/Front").click()
    assert pk.get_by_test_id("picker-layout").inner_text() == "2 side by side" and pk.get_by_test_id("picker-count").inner_text() == "2"
    assert pk.get_by_test_id("picker-one-live").count() == 1, "one live image for now (one shared memory)"
    assert "vision.channel.selection" in pk.get_by_label("Requests that will be sent").inner_text()
    n = len(commands())
    pk.get_by_test_id("picker-ok").click()
    page.wait_for_selector("[data-testid=channel-picker]", state="detached")
    sel = sorted((c["payload"] for c in commands()[n:] if c["subject"] == "vision.channel.selection"), key=lambda p: p["cameraModel"])
    assert sel == [{"cameraModel": "Capture_Camera", "channels": ["Front"]}, {"cameraModel": "Pass_Camera", "channels": ["Front"]}], sel
    wall = page.get_by_test_id("wall")
    assert wall.locator(".wall-tile").count() == 2 and wall.get_by_test_id("wall-empty").count() == 0
    # the backend writes one shared memory (the existing name): it is switched to the first channel
    # (vision.show.imageDisplay), whose tile shows it live; the other tile says why it has no image
    page.wait_for_function("() => [...document.querySelectorAll('.backend-entry')].some(e => e.innerText.includes('Show image – Capture_Camera › Front'))", timeout=10000)
    assert any(c["subject"] == "vision.show.imageDisplay" and c["payload"]["cameraModel"] == "Capture_Camera" for c in commands()[n:]), commands()[n:]
    try:
        page.wait_for_function("() => document.querySelectorAll('[data-testid=wall] canvas.tile-canvas:not(.hidden)').length === 1", timeout=15000)
    except Exception:
        page.screenshot(path=f"{OUT}/open_bench_cockpit_failed.png")
        raise AssertionError(f"the first wall tile shows no image: {wall.inner_text()!r}")
    assert page.get_by_test_id("tile-Capture_Camera/Front").locator("canvas.tile-canvas:not(.hidden)").count() == 1
    assert page.get_by_test_id("tile-Pass_Camera/Front").get_by_test_id("show-live").count() == 1
    assert page.get_by_test_id("tile-Capture_Camera/Front").get_by_test_id("show-live").count() == 0
    page.screenshot(path=f"{OUT}/open_bench_cockpit.png")
    # no Configure / Open bench tabs while running: the configuration cannot change
    assert page.get_by_test_id("workspaces").count() == 0 and page.locator("fieldset.run-locked").count() == 0
    # the inspector controls the clicked tile's channel
    page.get_by_test_id("tile-Pass_Camera/Front").locator(".tile-hit").click(position={"x": 40, "y": 60})
    insp = page.get_by_test_id("inspector")
    assert "PASS_CAMERA" in insp.inner_text().upper()      # the kicker is styled in capitals
    assert insp.get_by_test_id("insp-frame-info").count() == 0     # frame info is on the tile, not repeated here
    insp.get_by_test_id("power-switch").click()
    page.wait_for_function("() => (document.querySelector('[data-testid=insp-power-response]')?.innerText ?? '').includes('power enabled')")
    assert commands()[-1] == {"subject": "vision.channel.powerEnable", "payload": {"cameraModel": "Pass_Camera", "channelName": "Front"}}, commands()[-1]
    # I2C from the side panel: Read then Write (vision.channel.sendI2C)
    i2c = insp.get_by_test_id("insp-i2c")
    i2c.locator("input[aria-label='Slave address (hex)']").fill("5e")
    i2c.locator("[aria-label='Input data']").fill("0xAC 0x03")
    i2c.locator("input[aria-label='Number of bytes to read']").fill("2")
    i2c.get_by_test_id("insp-i2c-send").click()
    page.wait_for_function("() => (document.querySelector('[data-testid=insp-i2c-response]')?.innerText ?? '').includes('0x37 (55)')")
    c = commands()[-1]
    assert c["subject"] == "vision.channel.sendI2C" and c["payload"]["cameraModel"] == "Pass_Camera", c
    assert c["payload"]["i2c"][0]["operation"] == "Read" and c["payload"]["i2c"][0]["number_of_bits_to_read"] == 2, c
    i2c.get_by_role("radio", name="Write").click()
    assert i2c.locator("input[aria-label='Number of bytes to read']").count() == 0
    i2c.locator("[aria-label='Input data']").fill("0x10 0x01")
    i2c.get_by_test_id("insp-i2c-send").click()
    page.wait_for_function("() => (document.querySelector('[data-testid=insp-i2c-response]')?.innerText ?? '').includes('Completed')")
    c = commands()[-1]
    assert c["subject"] == "vision.channel.sendI2C" and c["payload"]["i2c"][0]["operation"] == "Write" and c["payload"]["i2c"][0]["data"] == "1001", c
    page.screenshot(path=f"{OUT}/open_bench_inspector.png")
    # Show live here: the backend's one shared memory switches to this channel
    n = len(commands())
    page.get_by_test_id("tile-Pass_Camera/Front").get_by_test_id("show-live").click()
    page.wait_for_function("() => [...document.querySelectorAll('.backend-entry')].some(e => e.innerText.includes('Show image – Pass_Camera'))", timeout=10000)
    assert any(c["subject"] == "vision.show.imageDisplay" and c["payload"]["cameraModel"] == "Pass_Camera" for c in commands()[n:]), commands()[n:]
    page.wait_for_selector("[data-testid='tile-Capture_Camera/Front'] [data-testid=show-live]")
    # the viewer: double-click a tile; overlays, analysis, Save Image, back to the wall
    page.get_by_test_id("tile-Capture_Camera/Front").locator(".tile-hit").dblclick(position={"x": 40, "y": 60})
    cv = page.get_by_test_id("channel-viewer")
    cv.wait_for()
    page.wait_for_function("() => [...document.querySelectorAll('.backend-entry')].some(e => e.innerText.includes('Show image – Capture_Camera'))", timeout=10000)
    page.wait_for_function("() => !!document.querySelector('[data-testid=viewer-metrics]') && !document.querySelector('[data-testid=viewer-metrics]').innerText.includes('—')", timeout=15000)
    cv.get_by_test_id("overlay-clipping").click()
    assert cv.get_by_test_id("overlay-clipping").get_attribute("aria-pressed") == "true"
    cv.get_by_test_id("overlay-clipping").click()
    page.screenshot(path=f"{OUT}/open_bench_viewer.png")
    cv.get_by_test_id("viewer-save-image").click()
    page.wait_for_function("() => [...document.querySelectorAll('.backend-entry')].some(e => /Save image/i.test(e.innerText))", timeout=10000)
    cv.get_by_test_id("viewer-back").click()
    page.wait_for_selector("[data-testid=wall]")
    # Open viewer from the side panel too
    page.get_by_test_id("tile-Capture_Camera/Front").locator(".tile-hit").click(position={"x": 40, "y": 60})
    page.get_by_test_id("inspector").get_by_test_id("open-viewer").click()
    page.get_by_test_id("channel-viewer").wait_for()
    page.get_by_test_id("viewer-back").click()
    page.wait_for_selector("[data-testid=wall]")
    # Classic and back: the channels are chosen, so it does not ask again
    page.get_by_test_id("bench-view").get_by_role("radio", name="Classic").click()
    page.get_by_test_id("bench-view").get_by_role("radio", name="Cockpit").click()
    page.wait_for_selector("[data-testid=wall]")
    assert pk.count() == 0
    # one channel less: the camera model left without channels is told so ([])
    page.get_by_test_id("show-channels").first.click()
    pk.wait_for()
    pk.get_by_test_id("pick-Pass_Camera/Front").click()
    n = len(commands())
    pk.get_by_test_id("picker-ok").click()
    page.wait_for_selector("[data-testid=channel-picker]", state="detached")
    sel = [c["payload"] for c in commands()[n:] if c["subject"] == "vision.channel.selection"]
    assert sel == [{"cameraModel": "Capture_Camera", "channels": ["Front"]}, {"cameraModel": "Pass_Camera", "channels": []}], sel
    assert page.get_by_test_id("wall").locator(".wall-tile").count() == 1
    # one channel: the whole screen, live from the existing shared memory
    assert "wall-1" in page.get_by_test_id("wall").get_attribute("class")
    page.wait_for_selector("[data-testid='tile-Capture_Camera/Front'] canvas.tile-canvas:not(.hidden)", timeout=15000)
    # the frame-info strip (state, size, bit rate, drops) stays in sight under the image, fps on top
    page.wait_for_selector("[data-testid='tile-Capture_Camera/Front'] .tile-foot :text('drop')", timeout=15000)
    assert page.evaluate("""() => {
        const t = document.querySelector("[data-testid='tile-Capture_Camera/Front']");
        const f = t.querySelector('.tile-foot').getBoundingClientRect(), r = t.getBoundingClientRect();
        if (f.height < 10 || f.bottom > r.bottom + 1) return false;
        const c = t.querySelector('canvas.tile-canvas').getBoundingClientRect();
        return c.bottom <= f.top + 1;
    }"""), "frame-info strip hidden on the one-channel wall"
    assert page.locator("[data-testid='tile-Capture_Camera/Front'] .tile-tag.fps").count() == 1
    page.screenshot(path=f"{OUT}/open_bench_cockpit_one.png")
    # All controls → Classic, on that channel's Status page
    page.get_by_test_id("inspector").get_by_role("button", name="All controls").click()
    page.wait_for_selector("[data-testid=channel-status]")
    assert page.get_by_test_id("bench-view").get_by_role("radio", name="Classic").get_attribute("aria-checked") == "true"
    node("Capture_Camera")                      # where the checks below expect to be

    # ---- Open bench › Sequence: open a sequence, problems first, then run it with operator checks
    page.evaluate("delete window.showOpenFilePicker; delete window.showSaveFilePicker")
    bv = page.get_by_test_id("bench-view")
    bv.get_by_role("radio", name="Sequence").click()
    sp = page.get_by_test_id("sequence-page")
    sp.get_by_text("Run a test sequence on this bench").wait_for()
    seq_dir = os.path.join(BENCH, "configurations", "sequence_configuration")      # [app] sequence_dir
    os.makedirs(seq_dir, exist_ok=True)
    def seq_file(folder, name, steps, cleanup=()):
        path = os.path.join(folder, name)
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"schemaVersion": 1, "sequenceId": "E2E_SEQ", "title": "E2E smoke", "version": "1.0.0", "tester": "Backend_Bench",
                       "onStepFail": "continue", "variables": {"cam": "Capture_Camera", "ch": "Front"},
                       "steps": list(steps), "cleanup": list(cleanup)}, f)
        return path
    dlg = page.locator(".open-dialog")
    CH = {"cameraModel": "${cam}", "channel": "${ch}"}
    # a file with a mistake: the problems are listed and Run is not offered
    # (from another folder, with Browse…)
    bad = seq_file(os.path.dirname(RECORD.rstrip("/\\")), "bad.sequence.json", [{"id": "a", "feature": "FrameAnalysis", "params": {"cameraModel": "${cam}", "channel": "Rear"}}])
    sp.get_by_test_id("seq-open").click()
    with page.expect_file_chooser() as fc:
        dlg.get_by_role("button", name="Browse…").click()
    fc.value.set_files(bad)
    sp.get_by_test_id("seq-problems").get_by_text("Channel “Rear” is not in camera model Capture_Camera").wait_for()
    assert sp.get_by_test_id("seq-run").count() == 0
    PASS = {"cameraModel": "Pass_Camera"}
    EL_FAULT, I2C_FAULT = EL_FAULTS[0]["faultName"], I2C_FAULTS[0]["faultName"]
    seq_file(seq_dir, "smoke.sequence.json", [
        {"id": "rec", "title": "Logging on", "feature": "Logging", "params": {"cameraModel": CH["cameraModel"], "action": "start"}},
        {"id": "on", "title": "Camera power on", "feature": "HardwareControl", "params": {**CH, "action": "powerOn"}},
        {"id": "vi", "title": "Voltage and current", "feature": "HardwareControl", "requirementId": "REQ-PWR-01",
         "params": {**CH, "action": "measurePower"}, "expected": {"voltage": {"min": 11.5, "max": 12.5}}},
        {"id": "stream", "title": "Stream 1.5 s", "feature": "FrameAnalysis", "params": {**CH, "durationMs": 1500},
         "expected": {"fps": {"min": 29, "max": 31}, "drops": {"max": 0}, "width": 1920}},
        {"id": "i2c", "title": "Read sensor ID", "feature": "I2CTransaction",
         "params": {**CH, "operation": "Read", "slave": "5E", "data": "AC03", "count": 1}, "expected": {"response": "0x37"}},
        {"id": "look", "title": "Image looks right", "feature": "ImageVisualization", "params": CH,
         "uiView": {"prompt": "Is the image sharp?", "timeoutMs": 30000}},
        {"id": "late", "title": "Nobody answers", "feature": "OperatorPrompt", "params": {"message": "Press nothing"}, "uiView": {"timeoutMs": 1500}},
        {"id": "snap", "title": "Snap image", "feature": "SnapImage", "params": {**CH, "format": "BMP"}},
        {"id": "mon", "title": "Monitoring on", "feature": "I2CMonitoring", "params": {"cameraModel": CH["cameraModel"], "action": "start"}},
        {"id": "log", "title": "Counters stay low", "feature": "I2CMonitoring", "params": {**CH, "action": "check", "log": "errorCount", "durationMs": 1500},
         "expected": {"failed": 0, "rows": {"min": 1}}},
        {"id": "since", "title": "Counters since the start", "feature": "I2CMonitoring", "params": {**CH, "action": "check", "log": "errorCount", "window": "start"},
         "expected": {"rows": {"min": 1}}},
        {"id": "el", "title": "Embedded line", "feature": "EmbeddedLine", "params": {**CH, "item": "Exposure, long"},
         "expected": {"data": "01F4", "value": {"min": 400, "max": 600}, "bitErrors": 1}},
        {"id": "fusa", "title": "Decoder reaction", "feature": "FusaCheck", "params": {**CH, "rule": "Decoder Test"}, "expected": {"timeMs": {"max": 30}}},
        {"id": "fusa2", "title": "Failing reaction", "feature": "FusaCheck", "params": {**CH, "rule": "Fail_Check"}},
        {"id": "f1", "title": "I2C fault on", "feature": "FaultInjection", "params": {**PASS, "type": "i2c", "fault": I2C_FAULT, "action": "enable"}},
        {"id": "f2", "title": "I2C fault off", "feature": "FaultInjection", "params": {**PASS, "type": "i2c", "fault": I2C_FAULT, "action": "disable"}},
        {"id": "f3", "title": "Embedded line fault on", "feature": "FaultInjection", "params": {**PASS, "type": "embeddedLine", "fault": EL_FAULT, "action": "enable"}},
    ], [{"id": "off", "title": "Camera power off", "feature": "HardwareControl", "params": {**CH, "action": "powerOff"}}])
    sp.get_by_test_id("seq-open").click()
    dlg.locator(".open-row", has_text="smoke.sequence.json").dblclick()
    page.wait_for_selector("[data-testid=seq-problems]", state="detached")
    assert sp.get_by_test_id("seq-steps").locator("[data-status=pending]").count() == 18
    n = len(commands())
    sp.get_by_test_id("seq-run").click()
    # while it runs: the view switch and Stop wait for it
    sp.get_by_test_id("seq-abort").wait_for()
    assert bv.get_attribute("aria-disabled") == "true"
    assert page.locator(".tb", has_text="Stop").is_disabled()
    # the operator check shows the live image; P answers Pass
    pr = sp.get_by_test_id("seq-prompt")
    pr.get_by_text("Is the image sharp?").wait_for(timeout=30000)
    page.wait_for_selector("[data-testid=seq-prompt] canvas.tile-canvas:not(.hidden)", timeout=15000)
    page.screenshot(path=f"{OUT}/sequence_prompt.png")
    page.keyboard.press("p")
    pr.get_by_text("Press nothing").wait_for()
    sp.get_by_test_id("seq-verdict").wait_for(timeout=30000)
    auto = f"auto-off:Pass_Camera:embeddedLine:{EL_FAULT}"        # the fault the sequence left on is switched off by itself
    stop_mon, stop_log = "auto-stop:monitoring:Capture_Camera:Front", "auto-stop:logging:Capture_Camera"   # and so are monitoring and logging
    status = {k: sp.get_by_test_id(f"seq-step-{k}").get_attribute("data-status") for k in
              ["rec", "on", "vi", "stream", "i2c", "look", "late", "snap", "mon", "log", "since", "el", "fusa", "fusa2", "f1", "f2", "f3", "off", auto, stop_mon, stop_log]}
    assert {k: v for k, v in status.items() if v != "passed"} == {"vi": "failed", "late": "skipped", "fusa2": "failed"}, status
    assert "Failed" in sp.get_by_test_id("seq-verdict").inner_text()
    assert sp.get_by_test_id("seq-counts").inner_text() == "14 passed · 2 failed · 1 skipped", sp.get_by_test_id("seq-counts").inner_text()
    subjects = [c["subject"] for c in commands()[n:]]
    for want in ["vision.channel.powerEnable", "vision.channel.getVoltage", "vision.channel.getCurrent", "vision.channel.sendI2C",
                 "vision.show.imageDisplay", "vision.channel.frameGrab", "vision.channel.powerDisable", "vision.channel.i2cCheck",
                 "vision.measurements.query_measurements", "vision.image.getELInfo", "vision.channel.fusaCheck"]:
        assert want in subjects, (want, subjects)
    assert subjects[-4:] == ["vision.channel.powerDisable", "vision.faultInjection.setEmbeddedLineFault", "vision.channel.i2cCheck", "vision.logging.startStop"], subjects
    rec = [c["payload"] for c in commands()[n:] if c["subject"] in ("vision.channel.i2cCheck", "vision.logging.startStop")]
    assert rec == [{"cameraModel": "Capture_Camera", "Action": "start"}, {"cameraModel": "Capture_Camera", "channel": "Front", "state": True},
                   {"cameraModel": "Capture_Camera", "channel": "Front", "state": False}, {"cameraModel": "Capture_Camera", "Action": "stop"}], rec
    faults = [c["payload"] for c in commands()[n:] if c["subject"].startswith("vision.faultInjection.")]
    assert [f["enableFault"] for f in faults] == [True, False, True, False], faults
    assert faults[0]["cameraModel"] == "Pass_Camera" and faults[0]["fault"][0]["faultName"] == I2C_FAULT and faults[-1]["fault"]["faultName"] == EL_FAULT, faults
    # the failed step explains itself
    sp.get_by_test_id("seq-step-vi").click()
    assert "voltage 9.73 V not 11.5 … 12.5 V" in sp.get_by_test_id("seq-message").inner_text()
    assert "NOK" in sp.get_by_test_id("seq-measurements").inner_text()
    sp.get_by_test_id("seq-step-stream").click()
    assert "1920" in sp.get_by_test_id("seq-measurements").inner_text()
    page.screenshot(path=f"{OUT}/sequence_result.png")
    # Save result: a JSON file with every step
    with page.expect_download() as dl:
        sp.get_by_test_id("seq-save").click()
    res = json.loads(open(dl.value.path(), encoding="utf-8").read())
    assert res["kind"] == "vision-studio.sequence-result" and res["verdict"] == "failed" and res["tester"] == "Backend_Bench", res
    assert [s["status"] for s in res["steps"]] == list(status.values())
    assert bv.get_attribute("aria-disabled") is None and page.locator(".tb", has_text="Stop").is_enabled()
    # Edit: the sequence editor over the running bench, checked against the running tester; saving updates the view
    sp.get_by_test_id("seq-edit").click()
    ed = page.get_by_test_id("sequence-editor")
    ed.wait_for()
    assert ed.get_by_test_id("se-check").inner_text() == "Ready to run"
    ed.get_by_test_id("se-step-vi").click()
    lim = ed.get_by_test_id("se-limit-voltage")
    lim.get_by_label("Voltage: min").fill("9")
    page.screenshot(path=f"{OUT}/sequence_editor_bench.png")
    ed.get_by_test_id("se-settings").click()
    ed.locator("#se-s-version").fill("1.1.0")
    ed.get_by_test_id("se-save").click()
    page.wait_for_selector(".toast:has-text('E2E_SEQ_v1.1.0.sequence.json')")
    ed.get_by_test_id("se-close").click()
    ed.wait_for(state="detached")
    assert "E2E_SEQ_v1.1.0.sequence.json" in sp.inner_text() and sp.get_by_test_id("seq-verdict").count() == 0, "the edited file is loaded, the old result gone"
    with open(os.path.join(seq_dir, "E2E_SEQ_v1.1.0.sequence.json"), encoding="utf-8") as f:
        assert next(st for st in json.load(f)["steps"] if st["id"] == "vi")["expected"]["voltage"] == {"min": 9, "max": 12.5}
    # Camera flashing: everything in order with progress; then Abort while the firmware is written
    fdir = os.path.join(BENCH, "seq_flash")
    os.makedirs(fdir, exist_ok=True)
    ff = {k: os.path.join(fdir, n) for k, n in {"bootLoader": "boot.txt", "erase": "erase.txt", "firmware": "fw.bin"}.items()}
    for path in ff.values():
        with open(path, "wb") as f:
            f.write(b"x" * 230)
    seq_file(seq_dir, "flash.sequence.json", [
        {"id": "fl", "title": "Flash the camera", "feature": "CameraFlashing", "params": {**CH, **ff}, "expected": {"bytes": 230}}],
        [{"id": "off", "title": "Camera power off", "feature": "HardwareControl", "params": {**CH, "action": "powerOff"}}])
    sp.get_by_test_id("seq-open").click()
    dlg.locator(".open-row", has_text="flash.sequence.json").dblclick()
    sp.get_by_test_id("seq-step-fl").wait_for()
    assert "No step starts logging" in sp.get_by_test_id("seq-problems").inner_text()
    n = len(commands())
    sp.get_by_test_id("seq-run").click()
    # Start warns again: without logging first, Review gets no run folder
    sp.get_by_test_id("seq-log-warn").get_by_text("No step starts logging").wait_for()
    assert len(commands()) == n, "nothing is sent before Run anyway"
    sp.get_by_test_id("seq-run-anyway").click()
    sp.get_by_test_id("seq-flash-progress").wait_for(timeout=15000)
    assert "Writing the firmware" in sp.get_by_test_id("seq-message").inner_text()
    page.screenshot(path=f"{OUT}/sequence_flashing.png")
    assert flash_item_disabled(page), "no second flashing while a sequence runs"
    sp.get_by_test_id("seq-verdict").wait_for(timeout=20000)
    assert sp.get_by_test_id("seq-step-fl").get_attribute("data-status") == "passed", sp.inner_text()
    flash = [(c["subject"].split(".")[-1], os.path.basename(c["payload"].get("filepath", ""))) for c in commands()[n:]]
    assert flash == [("connect", ""), ("sendI2CFile", "boot.txt"), ("sendI2CFile", "erase.txt"), ("flashFW", "fw.bin"), ("powerDisable", "")], flash
    sp.get_by_test_id("seq-step-fl").click()
    assert "firmware written (230 bytes in" in sp.get_by_test_id("seq-message").inner_text()
    n = len(commands())
    sp.get_by_test_id("seq-run").click()
    sp.get_by_test_id("seq-run-anyway").click()
    sp.get_by_test_id("seq-flash-progress").wait_for(timeout=15000)
    sp.get_by_test_id("seq-abort").click()
    sp.get_by_text("Stopping when it is written").wait_for(timeout=5000)
    assert not any(c["subject"].endswith("powerDisable") for c in commands()[n:]), "power off in the middle of the firmware"
    sp.get_by_test_id("seq-verdict").wait_for(timeout=20000)
    sp.get_by_test_id("seq-step-fl").click()
    assert sp.get_by_test_id("seq-message").inner_text() == "Aborted after the firmware was written completely", sp.get_by_test_id("seq-message").inner_text()
    assert commands()[-1]["subject"] == "vision.channel.powerDisable"

    # logging paused and monitoring left on: Classic shows both below
    seq_file(seq_dir, "keep.sequence.json", [
        {"id": "rec", "title": "Logging on", "feature": "Logging", "params": {"cameraModel": "${cam}", "action": "start", "atEnd": "keep"}},
        {"id": "pau", "title": "Logging paused", "feature": "Logging", "params": {"cameraModel": "${cam}", "action": "pause"}},
        {"id": "mon", "title": "Monitoring on", "feature": "I2CMonitoring", "params": {"cameraModel": "${cam}", "action": "start", "atEnd": "keep"}}])
    sp.get_by_test_id("seq-open").click()
    dlg.locator(".open-row", has_text="keep.sequence.json").dblclick()
    sp.get_by_test_id("seq-step-pau").wait_for()
    n = len(commands())
    sp.get_by_test_id("seq-run").click()
    sp.get_by_test_id("seq-verdict").wait_for(timeout=20000)
    assert [c["subject"] for c in commands()[n:]] == ["vision.logging.startStop", "vision.logging.pauseResume", "vision.channel.i2cCheck"], commands()[n:]

    # the Cockpit follows what the sequence did: power off, the shown channel is the live one
    bv.get_by_role("radio", name="Cockpit").click()
    page.get_by_test_id("tile-Capture_Camera/Front").locator(".tile-hit").click(position={"x": 40, "y": 60})
    assert page.get_by_test_id("inspector").get_by_test_id("power-switch").get_attribute("aria-checked") == "false"
    assert page.get_by_test_id("tile-Capture_Camera/Front").get_by_test_id("show-live").count() == 0
    bv.get_by_role("radio", name="Classic").click()
    node("Capture_Camera")
    page.wait_for_selector("[data-testid=badge-logging].warn")
    page.wait_for_selector("[data-testid=badge-monitoring].on")
    page.locator(".btn", has_text="Stop Continuous Monitoring").click()
    page.wait_for_selector("[data-testid=badge-monitoring]:not(.on)")
    page.locator(".btn", has_text="Stop Logging").click()
    page.wait_for_selector("[data-testid=badge-logging]:not(.on):not(.warn)")

    # Stop returns to editing, after telling the backend: vision.stop {}
    page.locator(".tb", has_text="Stop").click()
    page.wait_for_selector(".tb:has-text('Start')")
    assert commands()[-1] == {"subject": "vision.stop", "payload": {}}, commands()[-1]
    assert page.locator(".status-run").count() == 0
    assert "Stopped" in last_entry(page).inner_text()
    assert page.locator(".run-pages").count() == 0 and page.locator("fieldset.run-locked").count() == 0
    assert field_input("Device Resource").is_enabled(), "editable again after Stop"

    # the tester edits its own I2C checking config; the project file is not changed
    proj = os.path.join(BENCH, "configurations", "project_configuration")
    proj_before = {f: open(os.path.join(proj, f), "rb").read() for f in os.listdir(proj)}
    node("I2C Worker")
    page.locator(".editor select").first.select_option("Monitoring & Checking")
    cfg = page.get_by_test_id("i2c-checking-config")
    assert "edit here to change it for this tester only" in cfg.inner_text() or "add monitors here" in cfg.inner_text(), cfg.inner_text()
    cfg.locator(".tab", has_text="Temperature").click()
    cfg.get_by_role("button", name="Add Sensor").first.click()
    page.wait_for_timeout(200)
    assert "saved in the tester file, the project is not changed" in page.get_by_test_id("i2c-checking-source").inner_text()
    page.keyboard.press("Control+s")
    page.wait_for_timeout(800)
    with open(TESTER, encoding="utf-8") as f:
        w = json.load(f)["cameraTester"]["testModes"][0]["cameraModels"][0]["channelConfiguration"][0]["i2cWorker"]
    assert w["i2cWorkerMode"] == "Monitoring & Checking" and len(w["i2cCheckingConfig"]["temperature_monitor"]) >= 1, w
    assert {f: open(os.path.join(proj, f), "rb").read() for f in os.listdir(proj)} == proj_before, "project files unchanged"
    if page.get_by_test_id("i2c-checking-reset").count():
        page.get_by_test_id("i2c-checking-reset").click()
    page.locator(".editor select").first.select_option("Monitoring")
    page.keyboard.press("Control+s")
    page.wait_for_timeout(500)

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
    stays_in_classic(page)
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

    # backend health: vision.healthCheck {} at start-up (and every 5 minutes); a click checks now
    set_mode("ok")
    health = page.get_by_test_id("health")
    health.click()
    page.wait_for_function("() => /Backend (healthy|running)/.test(document.querySelector('[data-testid=health]').innerText)", timeout=10000)
    with open(os.path.join(RECORD, "health.jsonl"), encoding="utf-8") as f:
        checks = [json.loads(l) for l in f if l.strip()]
    assert len(checks) >= 2 and all(c == {"subject": "vision.healthCheck", "payload": {}} for c in checks), checks
    assert "application_active" in health.get_attribute("title") or "Backend running" in health.get_attribute("title"), health.get_attribute("title")

    # Camera Flashing: only after Start; a modal window (File menu); camera models and channels of the tester
    def flash_item():
        page.click("#file-menu-btn")
        return page.locator(".menu-item", has_text="Camera Flashing")
    assert page.locator(".tb", has_text="Camera Flashing").count() == 0, "no toolbar button: it is in the File menu"
    assert flash_item().is_disabled(), "Camera Flashing before Start"
    page.keyboard.press("Escape")
    n_health = len(open(os.path.join(RECORD, "health.jsonl"), encoding="utf-8").readlines())
    started_at = time.time()
    start_btn(page).click()
    page.wait_for_selector(".tb:has-text('Stop')")
    stays_in_classic(page)
    item = flash_item()
    assert item.is_enabled()
    item.click()
    dlg = page.get_by_role("dialog", name="Camera Flashing")
    dlg.wait_for()
    assert page.locator(".flash-backdrop").count() == 1
    assert dlg.get_by_role("button", name="Initialize SERDES").is_disabled(), "no camera model / channel yet"
    cams = dlg.locator("#flash-cam option").all_inner_texts()
    assert "Capture_Camera" in cams, cams
    dlg.locator("#flash-cam").select_option("Capture_Camera")
    chans = dlg.locator("#flash-ch option").all_inner_texts()
    assert "Front" in chans, chans
    dlg.locator("#flash-ch").select_option("Front")
    dlg.get_by_role("button", name="Initialize SERDES").click()
    page.wait_for_selector("[data-testid=flash-led-serdes].led-ok")
    assert commands()[-1] == {"subject": "vision.channel.connect", "payload": {"cameraModels": "Capture_Camera", "channelNames": ["Front"]}}, commands()[-1]
    fdir = os.path.join(RECORD, "flash")
    os.makedirs(fdir, exist_ok=True)
    files = {"boot": os.path.join(fdir, "boot_loader.txt"), "erase": os.path.join(fdir, "erase_flash.txt"), "firmware": os.path.join(fdir, "camera_fw.bin")}
    for k, f in files.items():
        with open(f, "wb") as fh:
            fh.write(b"\x00" * 230 if k == "firmware" else b"0x6C 0x00 0x01\n")
    # .txt for the scripts, .bin for the firmware
    dlg.locator("#flash-boot").fill(files["firmware"])
    assert dlg.get_by_role("button", name="Flash Boot Loader", exact=True).is_disabled() and "Choose a .txt file" in dlg.inner_text()
    for k in files:
        dlg.locator(f"#flash-{k}").fill(files[k])
    dlg.get_by_role("button", name="Flash Boot Loader", exact=True).click()
    page.wait_for_selector("[data-testid=flash-led-boot].led-ok")
    assert commands()[-1] == {"subject": "vision.channel.sendI2CFile", "payload": {"cameraModel": "Capture_Camera", "channelName": "Front", "filepath": files["boot"]}}, commands()[-1]
    assert "completed · Response 0x2C (44)" in dlg.get_by_test_id("flash-log").inner_text()
    dlg.get_by_role("button", name="Erase Flash", exact=True).click()
    page.wait_for_selector("[data-testid=flash-led-erase].led-ok")
    assert commands()[-1]["payload"]["filepath"] == files["erase"]
    dlg.get_by_role("button", name="Flash Firmware", exact=True).click()
    page.wait_for_selector("[data-testid=flash-led-firmware].led-ok", timeout=15000)
    assert commands()[-1] == {"subject": "vision.channel.flashFW", "payload": {"cameraModel": "Capture_Camera", "channelName": "Front", "filepath": files["firmware"]}}, commands()[-1]
    assert "230 of 230 bytes (100 %)" in dlg.get_by_test_id("flash-progress-text").inner_text(), dlg.get_by_test_id("flash-progress-text").inner_text()
    assert dlg.get_by_role("progressbar").get_attribute("aria-valuenow") == "100"
    assert "Firmware flashed: 230 bytes written" in dlg.get_by_test_id("flash-log").inner_text()
    page.screenshot(path=f"{OUT}/camera_flashing.png")
    page.keyboard.press("Escape")
    dlg.wait_for(state="detached")
    assert page.locator(".flash-backdrop").count() == 0
    # health is checked once more 20 s after Start was sent
    while len(open(os.path.join(RECORD, "health.jsonl"), encoding="utf-8").readlines()) == n_health and time.time() - started_at < 30:
        page.wait_for_timeout(500)
    waited = time.time() - started_at
    assert len(open(os.path.join(RECORD, "health.jsonl"), encoding="utf-8").readlines()) == n_health + 1 and 19 <= waited < 30, waited
    page.wait_for_selector(".backend-log :text('Health check: Backend healthy')")
    page.locator(".tb", has_text="Stop").click()
    page.wait_for_selector(".tb:has-text('Start')")

    # running, then another configuration is opened → stopped
    set_mode("ok")
    start_and_run(page)
    open_sample(page)
    assert page.locator(".status-run").count() == 0 and start_btn(page).is_disabled()
    b.close()

print("requests sent:", len(requests()))
print("console errors:", errors)
assert not errors
print("backend e2e ok")
