"""End-to-end: two camera models in one DuckDB log, both with a channel "Front" (one of them with two VCs).

The live log tabs, a sequence's monitoring check and every Review tab must keep them apart. The log is
synthetic (e2e/fake_duckdb_log.py) in the backend's naming, <camera model>_<channel>_<measurement>.

Usage: python e2e/review_models.py <url> <bench> <log root> <record dir> <mode file> <screenshots>
"""
import copy, glob, json, os, re, sys, time
from playwright.sync_api import sync_playwright

URL, BENCH, ROOT, RECORD, MODE_FILE, OUT = sys.argv[1:7]
errors = []
A, B = "SVC1", "Capture_Camera"


def set_mode(m):
    with open(MODE_FILE, "w", encoding="utf-8") as f:
        f.write(m)


def commands():
    with open(os.path.join(RECORD, "commands.jsonl"), encoding="utf-8") as f:
        return [json.loads(x) for x in f if x.strip()]


def wait_for(what, check, timeout=30.0):
    end = time.time() + timeout
    while True:
        try:
            v = check()
            if v:
                return v
        except (OSError, ValueError, KeyError, IndexError):
            pass
        if time.time() > end:
            raise AssertionError(f"timed out waiting for {what}")
        time.sleep(0.25)


# the tester: SVC1 (Front, Rear) and Capture_Camera (Front, whose log has VC0 and VC1: --log-vcs)
tdir = os.path.join(BENCH, "configurations", "tester_configuration")
with open(os.path.join(tdir, "Backend_Bench_v1.0.0.json"), encoding="utf-8") as f:
    t = json.load(f)
t["cameraTester"]["applicationName"] = t["cameraTester"]["serviceName"] = "Multi_Bench"
mode = t["cameraTester"]["testModes"][0]
cap = mode["cameraModels"][0]
svc = copy.deepcopy(cap)
svc.update(name=A, deviceResource="PXI1Slot3")
svc["channelInfo"].append({"Channel": "SI1", "Name": "Rear"})
rear = copy.deepcopy(svc["channelConfiguration"][0])
rear.update(channel="SI1", channelName="Rear")
svc["channelConfiguration"].append(rear)
mode["cameraModels"] = [svc, cap]
t["cameraTester"]["testModes"] = [mode]
with open(os.path.join(tdir, "Multi_Bench_v1.0.0.json"), "w", encoding="utf-8") as f:
    json.dump(t, f)

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 900})
    page.add_init_script("try { localStorage.setItem('vision-studio.autoMeasure', 'off') } catch (e) {}")
    page.on("console", lambda m: m.type == "error" and "502" not in m.text and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(str(e)))
    set_mode("ok")
    page.goto(URL)
    page.locator(".start-card[data-kind=tester] .start-file", has_text="Multi_Bench_v1.0.0.json").click()
    page.wait_for_selector(".tree-row:has-text('Multi_Bench')")
    page.locator(".tb", has_text="Start").click()
    page.wait_for_selector(".tb:has-text('Stop')", timeout=30000)

    # ---- both camera models log: one run folder, one run.json with both
    def camera(name):
        page.locator(".tree-row", has_text=name).first.click()
        page.wait_for_timeout(200)
        return page.get_by_test_id("camera-status")
    camera(A).locator(".btn", has_text="Start Logging").click()
    page.wait_for_selector("[data-testid=badge-logging].on")
    folder = wait_for("the run folder", lambda: [d for d in glob.glob(os.path.join(ROOT, "*")) if os.path.isfile(os.path.join(d, "run.json"))][0])
    rj = lambda: json.load(open(os.path.join(folder, "run.json"), encoding="utf-8"))
    camera(B).locator(".btn", has_text="Start Logging").click()
    page.wait_for_selector("[data-testid=badge-logging].on")
    r = wait_for("both camera models in run.json", lambda: (lambda x: x if len(x.get("cameras", [])) == 2 else None)(rj()))
    assert [(c["cameraModel"], c["channels"], c["endedAt"]) for c in r["cameras"]] == [(A, ["Front", "Rear"], None), (B, ["Front"], None)], r["cameras"]
    assert len(glob.glob(os.path.join(ROOT, "*"))) == 1, "one folder for both"

    # ---- live tabs: each "Front" shows its own rows (the fake's second camera model is 100 °C warmer, at 15 fps)
    workers = page.locator(".tree-row", has_text="I2C Worker")
    assert workers.count() == 3, workers.count()
    for n, (model, ch, low, high) in enumerate([(A, "Front", 30, 70), (A, "Rear", 30, 70), (B, "Front", 130, 170)]):
        workers.nth(n).click()
        page.locator(".run-page", has_text="Temperature").click()
        tp = page.get_by_test_id("log-temperature")
        tp.get_by_test_id("log-fetch").click()
        page.wait_for_function("() => /\\d+ rows/.test(document.querySelector('[data-testid=log-meta]').innerText)")
        q = [c for c in commands() if c["subject"].endswith("query_measurements")][-1]["payload"]["query"]
        # a channel name that occurs once needs no camera model
        assert (f"starts_with(measurement_type, '{model}_{ch}_')" in q) == (ch == "Front"), q
        rows = [x.split("\n") for x in tp.locator(".log-row").all_inner_texts()[:8]]
        temps = [float(m) for x in rows for m in re.findall(r"(?<![\d.\-:T])\d+\.\d\d?(?!\d)", " ".join(x))]
        assert temps and all(low < v < high for v in temps), (model, ch, temps)
        assert tp.get_by_test_id("temp-chart").locator("[data-series]").count() == 2, "PMIC_TEMP and IMAGER_TEMP, without the camera model in their names"

    # ---- a sequence checks each Front by itself; it logs into the same run
    seq_dir = os.path.join(BENCH, "configurations", "sequence_configuration")
    os.makedirs(seq_dir, exist_ok=True)
    check = lambda i, m, lim: {"id": i, "title": f"Temperature of {m}", "feature": "I2CMonitoring",
                               "params": {"cameraModel": m, "channel": "Front", "action": "check", "log": "temperature", "durationMs": 2500}, "expected": lim}
    with open(os.path.join(seq_dir, "models.sequence.json"), "w", encoding="utf-8") as f:
        json.dump({"schemaVersion": 1, "sequenceId": "MODELS", "title": "Two models", "version": "1.0.0", "tester": "Multi_Bench", "onStepFail": "continue",
                   "steps": [{"id": "log", "title": "Start logging", "feature": "Logging", "params": {"cameraModel": A, "action": "start", "atEnd": "keep"}},
                             check("a", A, {"max": {"max": 70}}), check("b", B, {"min": {"min": 130}}),
                             {"id": "w", "title": "Let it log", "feature": "Wait", "params": {"ms": 6000}}], "cleanup": []}, f)
    page.get_by_test_id("bench-view").get_by_role("radio", name="Sequence").click()
    sp = page.get_by_test_id("sequence-page")
    sp.get_by_test_id("seq-open").click()
    page.locator(".open-dialog .open-row", has_text="models.sequence.json").dblclick()
    sp.get_by_test_id("seq-step-w").wait_for()
    sp.get_by_test_id("seq-run").click()
    page.wait_for_function("() => document.querySelector('[data-testid=seq-step-w]').dataset.status === 'running'", timeout=30000)
    set_mode(f"fault {A} Front")          # only SVC1's Front: low FPS, dropped frames, a CRC counter, a register without an answer
    time.sleep(2.5)
    set_mode("ok")
    sp.get_by_test_id("seq-verdict").wait_for(timeout=30000)
    assert "Passed" in sp.get_by_test_id("seq-verdict").inner_text(), sp.inner_text()
    time.sleep(1.5)
    page.get_by_test_id("bench-view").get_by_role("radio", name="Classic").click()

    # ---- the run ends with the last camera model, not with the first
    camera(A).locator(".btn", has_text="Stop Logging").click()
    page.wait_for_selector("[data-testid=badge-logging]:not(.on)")
    r = wait_for("SVC1 ended in run.json", lambda: (lambda x: x if x["cameras"][0]["endedAt"] else None)(rj()))
    assert r["status"] == "in_progress" and r["cameras"][1]["endedAt"] is None, r
    camera(B).locator(".btn", has_text="Stop Logging").click()
    page.wait_for_selector("[data-testid=badge-logging]:not(.on)")
    r = wait_for("run.json finished", lambda: (lambda x: x if x["status"] == "finished" else None)(rj()))
    assert r["verdict"] == "passed" and r["logFiles"] and all(c["endedAt"] for c in r["cameras"]), r

    # ================================================================ Review
    if page.locator("[title='Hide panel']").count():
        page.locator("[title='Hide panel']").first.click()
    page.get_by_test_id("review-btn").click()
    review = page.get_by_test_id("review")
    review.get_by_test_id("review-refresh").click()
    row = review.get_by_test_id(f"review-run-{os.path.basename(folder)}")
    page.wait_for_function("(el) => /dropped/.test(el.querySelector('[data-testid=review-run-summary]').textContent)", arg=row.element_handle(), timeout=30000)
    assert "SVC1 · Front, Rear" in row.inner_text() and "Capture_Camera · Front" in row.inner_text(), row.inner_text()
    row.click()
    det = review.get_by_test_id("review-detail")
    pick = lambda k: det.get_by_test_id(f"review-pick-{k}").click()
    shot = lambda n: (page.wait_for_timeout(500), page.screenshot(path=f"{OUT}/review_models_{n}.png"))

    # Overview: four streams; only SVC1's Front lost frames
    chans = det.get_by_test_id("review-channels")
    chans.wait_for(timeout=30000)
    names = [x.strip() for x in chans.locator("tbody tr td:first-child").all_inner_texts()]
    assert names == ["Capture_Camera › Front VC0", "Capture_Camera › Front VC1", "SVC1 › Front", "SVC1 › Rear"], names
    drops = {n: int(chans.locator("tbody tr").nth(i).locator("[data-field=fpga-drops]").inner_text()) for i, n in enumerate(names)}
    failed = {n: int(chans.locator("tbody tr").nth(i).locator("[data-field=failed]").inner_text()) for i, n in enumerate(names)}
    assert drops["SVC1 › Front"] > 0 and sum(drops.values()) == drops["SVC1 › Front"], drops
    assert failed["SVC1 › Front"] > 0 and sum(failed.values()) == failed["SVC1 › Front"], failed
    shot("overview")
    pick(B)
    assert chans.locator("tbody tr").count() == 2, "the whole camera model"
    pick(f"{A}-Front")
    assert chans.locator("tbody tr").count() == 1

    # Failures: the choice stays; the list, what was around one, and the way to the chart and back
    det.get_by_test_id("review-tab-failures").click()
    table = det.get_by_test_id("review-failure-table")
    table.locator("tbody tr").first.wait_for(timeout=30000)
    txt = table.inner_text()
    assert "Timeout" in txt and "LINK_STATUS_None" in txt and "FPS" in txt and "DES_CRC_ERROR_None" in txt, txt
    assert set(x.strip() for x in table.locator("tbody tr td:nth-child(2)").all_inner_texts()) == {"SVC1 › Front"}
    det.get_by_label("Measurement").select_option("DES_CRC_ERROR_None")
    page.wait_for_function("() => /DES_CRC_ERROR/.test(document.querySelector('[data-testid=review-context] h3')?.textContent || '')", timeout=20000)
    ctx = det.get_by_test_id("review-context")
    ctx.get_by_test_id("review-context-i2c").wait_for(timeout=20000)
    crc = ctx.locator("[data-name=DES_CRC_ERROR_None]")
    assert "Failed" in crc.locator("[data-field=at]").inner_text() and "−" in crc.locator("[data-field=before]").inner_text(), crc.inner_text()
    assert "Timeout" in ctx.locator("[data-name=LINK_STATUS_None] [data-field=at]").inner_text()
    assert ctx.get_by_test_id("review-context-frames").locator("tbody tr").count() >= 3
    assert "during step “Let it log”" in ctx.inner_text(), ctx.inner_text()
    det.get_by_label("Measurement").select_option("FPS")
    page.wait_for_function("() => /^FPS/.test(document.querySelector('[data-testid=review-context] h3')?.textContent || '')", timeout=20000)
    page.wait_for_function("() => /dropped/.test(document.querySelector('[data-testid=review-context-frames]')?.textContent || '')", timeout=20000)
    n = table.locator("tbody tr").count()
    ctx.get_by_role("button", name="Next failure").click()
    assert table.locator("tbody tr").nth(1).get_attribute("class").endswith("sel") and n > 2
    page.evaluate("() => { for (const e of document.querySelectorAll('*')) if (e.scrollTop) e.scrollTop = 0; }")
    shot("failures")
    assert "frame counter jumped" in det.get_by_test_id("review-log-errors").inner_text()
    assert "SVC1 › Front" in det.get_by_test_id("review-frame-errors").inner_text()

    ctx.get_by_role("button", name="Show in chart").click()
    charts = det.get_by_test_id("review-frame-charts")
    page.wait_for_function("() => document.querySelector('[data-testid=review-frame-charts]')?.dataset.raw === 'true'", timeout=20000)
    assert charts.locator(".review-strip").count() == 1 and charts.locator(".fail").count() >= 1, "SVC1's Front, zoomed to the failure: every sample"
    # click the failed sample: its metadata, and back to the failure
    f = charts.locator(".fail").first.bounding_box()
    page.mouse.click(f["x"] + f["width"] / 2, f["y"] + f["height"] / 2)
    point = det.get_by_test_id("review-point")
    point.locator("[data-field=status]").wait_for(timeout=20000)
    assert point.locator("[data-field=status]").inner_text() == "Failed" and "SVC1_Front_FPS" in point.inner_text(), point.inner_text()
    point.locator("summary").click()
    assert '"FPS Error": true' in point.locator("pre").inner_text()
    shot("point")
    at = re.search(r"\d\d:\d\d:\d\d\.\d{3}", point.inner_text()).group(0)
    point.get_by_role("button", name="Show in Failures").click()
    page.wait_for_function("(t) => document.querySelector('[data-testid=review-failure-table] tr.sel')?.textContent.includes(t)", arg=at, timeout=20000)

    # Frames: one strip per stream, two signals, one chart with all; zoom
    det.get_by_test_id("review-tab-frames").click()
    pick("all")
    page.wait_for_function("() => document.querySelectorAll('[data-testid=review-frame-charts] .review-strip').length === 4", timeout=20000)
    strips = [x.get_attribute("data-strip") for x in charts.locator(".review-strip").all()]
    assert strips == names, strips
    assert charts.locator(".review-strip[data-strip='SVC1 › Front'] .fail").count() > 0
    assert charts.locator(".fail").count() == charts.locator(".review-strip[data-strip='SVC1 › Front'] .fail").count(), "no other stream has failures"
    shot("stacked")
    det.get_by_test_id("review-signal-Frame Counter").click()
    page.wait_for_function("() => document.querySelectorAll('[data-testid=review-frame-charts] .review-strip').length === 8", timeout=20000)
    det.get_by_test_id("review-signal-FPS").click()
    det.get_by_role("radio", name="One chart").click()
    page.wait_for_function("() => document.querySelectorAll('[data-testid=review-frame-charts] polyline').length === 4", timeout=20000)
    assert charts.locator(".review-strip").count() == 1
    shot("one_chart")
    totals = det.get_by_test_id("review-drop-totals").inner_text()
    assert "Capture_Camera › Front VC1" in totals, totals

    # I2C: each Front by itself
    det.get_by_test_id("review-tab-i2c").click()
    tbl = det.get_by_test_id("review-i2c-table")
    pick(f"{B}-Front")
    page.wait_for_function("() => { const c = [...document.querySelectorAll('[data-testid=review-i2c-table] tbody tr td:nth-child(2)')].map((x) => x.textContent); return c.length > 0 && c.every((x) => x === 'Capture_Camera'); }", timeout=20000)
    assert tbl.locator("tr.bad").count() == 0, "SVC1's failing register is not this camera's"
    det.get_by_test_id("review-i2c-I2C_Temperature").click()
    det.get_by_test_id("review-temp-chart").wait_for(timeout=20000)
    assert det.get_by_test_id("review-temp-chart").locator("polyline").count() == 2
    pick("all")
    page.wait_for_function("() => document.querySelectorAll('[data-testid=review-temp-chart] polyline').length === 6", timeout=20000)
    shot("temperature")

    # no failures on the healthy camera
    pick(B)
    det.get_by_test_id("review-tab-failures").click()
    det.get_by_test_id("review-no-failures").wait_for(timeout=20000)

    # Sequence: which camera a step worked on
    det.get_by_test_id("review-tab-sequence").click()
    steps = det.get_by_test_id("review-steps")
    steps.wait_for(timeout=20000)
    ids = lambda: [x.get_attribute("data-step") for x in steps.locator("tbody tr").all()]
    assert ids() == ["b", "w"], ids()
    pick("all")
    assert ids() == ["log", "a", "b", "w"], ids()
    assert [x.strip() for x in steps.locator("[data-field=channel]").all_inner_texts()] == ["SVC1 › all", "SVC1 › Front", "Capture_Camera › Front", ""], steps.inner_text()
    shot("sequence")
    b.close()

assert not errors, errors
print("review with several camera models: ok")
