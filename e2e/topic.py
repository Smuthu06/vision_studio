"""NATS topic prefix: VisionStudio.ini [Topic Name] topic = lab7 → every subject starts with lab7.

The fake backend (e2e/fake_nats.py --topic lab7) answers only lab7.* and publishes the frame
information on lab7.frameInfo.<camera model>.<channel>.

Usage: python e2e/topic.py <url> <bench> <record dir> <screenshots dir>
"""
import json
import os
import sys

from playwright.sync_api import sync_playwright

URL, BENCH, RECORD, OUT = sys.argv[1:5]
TOPIC = "lab7"
errors = []


def commands():
    try:
        with open(os.path.join(RECORD, "commands.jsonl"), encoding="utf-8") as f:
            return [json.loads(l) for l in f if l.strip()]
    except FileNotFoundError:
        return []


with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 900})
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL)
    page.wait_for_selector("[data-testid=start-screen]")
    # Help > Info: the backend's own version; no support form in the INI yet, no banner of its own
    page.locator("#help-menu-btn").click()
    assert page.locator(".menu-item", has_text="Support").is_disabled()
    page.locator(".menu-item", has_text="Info").click()
    page.locator("[data-testid=about-backend][data-state=ok]").wait_for(timeout=15000)
    assert page.get_by_test_id("about-backend").inner_text() == "2.4.0 (build 118)"
    page.wait_for_timeout(300)
    page.screenshot(path=f"{OUT}/about.png")
    page.get_by_test_id("about").get_by_role("button", name="Close").click()
    info = page.evaluate("async () => (await fetch('api/nats')).json()")
    assert info.get("topic") == TOPIC, info

    page.locator(".start-card[data-kind=tester] .start-file", has_text="Backend_Bench_v1.0.0.json").click()
    page.wait_for_selector(".tree-row")
    assert f"{TOPIC}.loadTesterConfig" in page.locator(".tb", has_text="Start").get_attribute("title")
    page.locator(".tb", has_text="Start").click()
    page.wait_for_selector(".status-run.run-running", timeout=30000)      # the backend answered on lab7.loadTesterConfig
    assert os.path.exists(os.path.join(RECORD, "request_1.json")), "the tester configuration arrived"
    tab = page.locator(".bottom-tabs .tab", has_text="Backend")
    if "on" not in (tab.get_attribute("class") or "") and page.locator(".backend-entry").count() == 0:
        tab.click()
    page.wait_for_selector(f".backend-entry .be-meta code:has-text('{TOPIC}.loadTesterConfig')", state="attached")

    # subscription on lab7.frameInfo.Capture_Camera.*, a command on lab7.channel.connect
    page.locator(".tree-row", has_text="Capture_Camera").first.click()
    cs = page.locator("[data-testid=camera-status]")
    page.wait_for_selector("[data-testid=live-state].live-listening")
    assert f"{TOPIC}.frameInfo.Capture_Camera.*" in cs.locator("[data-testid=live-state]").inner_text()
    cs.locator(".btn", has_text="Connect All").click()
    page.wait_for_selector("[data-testid=badge-connected].on")
    assert commands()[-1]["subject"] == f"{TOPIC}.channel.connect", commands()[-1]
    # frames published on lab7.frameInfo.… reach the page
    page.wait_for_selector("[data-testid=frame-tiles] .stile[data-state=streaming]", timeout=10000)
    page.wait_for_selector(f".backend-entry .be-meta code:has-text('{TOPIC}.channel.connect')", state="attached")

    # selecting a virtual channel: lab7.show.imageDisplay
    page.locator(".tree-row", has_text="VC0 – Front").first.click()
    page.wait_for_timeout(800)
    subjects = [c["subject"] for c in commands()]
    assert f"{TOPIC}.show.imageDisplay" in subjects, subjects
    assert all(s.startswith(f"{TOPIC}.") for s in subjects), subjects
    page.screenshot(path=f"{OUT}/topic_prefix.png")

    # Sequence view and editor: request names with the prefix of the INI, as they are sent
    page.get_by_test_id("bench-view").get_by_role("radio", name="Sequence").click()
    page.get_by_test_id("seq-new").click()
    ed = page.get_by_test_id("sequence-editor")
    ed.get_by_test_id("se-step-snap").click()
    assert ed.locator(".se-subjects").inner_text() == f"{TOPIC}.channel.frameGrab", ed.locator(".se-subjects").inner_text()
    ed.locator("#se-timeout").fill("1000")
    assert "probably too short" in ed.get_by_test_id("se-problems").inner_text()
    ed.locator("#se-timeout").fill("")
    ed.get_by_test_id("se-step-stream").click()
    assert ed.locator(".se-subjects").inner_text().startswith(f"{TOPIC}.frameInfo."), ed.locator(".se-subjects").inner_text()
    ed.get_by_test_id("se-save").click()
    page.wait_for_selector(".se-title:has-text('.sequence.json')")
    ed.get_by_test_id("se-close").click()
    sp = page.get_by_test_id("sequence-page")
    sp.get_by_test_id("seq-step-snap").click()
    sp.get_by_text("Step definition").click()
    text = sp.get_by_test_id("seq-detail").inner_text()
    assert f"{TOPIC}.channel.frameGrab" in text and "vision." not in text, text
    b.close()

assert not errors, errors
print(f"topic prefix ok: {sorted(set(c['subject'] for c in commands()))}")
