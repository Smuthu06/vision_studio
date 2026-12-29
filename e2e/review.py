"""End-to-end: Review – run folders made at Start logging, run.json written by Vision Studio, the
backend's DuckDB log (split into several files by size) opened read-only.

Runs against the real binary in web mode, with e2e/fake_nats.py as NATS server + backend; the fake
writes its log under <log root> (--log-root), the INI's [logging] root names the same folder.

Usage: python e2e/review.py <url> <bench> <log root> <record dir> <mode file> <screenshots>
"""
import glob, json, os, re, shutil, sys, time
from playwright.sync_api import sync_playwright

URL, BENCH, ROOT, RECORD, MODE_FILE, OUT = sys.argv[1:7]
errors = []


def set_mode(m):
    with open(MODE_FILE, "w", encoding="utf-8") as f:
        f.write(m)


def run_folders():
    return sorted(d for d in glob.glob(os.path.join(ROOT, "*")) if os.path.isdir(d))


def run_json(folder):
    with open(os.path.join(folder, "run.json"), encoding="utf-8") as f:
        return json.load(f)


def wait_for(what, check, timeout=20.0):
    """Polls check() until it is true (slow runners write and rename later)."""
    end = time.time() + timeout
    while True:
        try:
            v = check()
            if v:
                return v
        except (OSError, ValueError, KeyError):
            pass
        if time.time() > end:
            raise AssertionError(f"timed out waiting for {what}")
        time.sleep(0.25)


def log_files(folder):
    return sorted(os.path.basename(p) for p in glob.glob(os.path.join(folder, "*.duckdb")) if not p.endswith("sequence_results.duckdb"))


with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 900})
    page.add_init_script("try { if (!sessionStorage.getItem('e2e')) { localStorage.setItem('vision-studio.autoMeasure', 'off'); sessionStorage.setItem('e2e', '1') } } catch (e) {}")
    page.on("console", lambda m: m.type == "error" and "502" not in m.text and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL)
    page.wait_for_selector("[data-testid=start-screen]")
    review, btn = page.get_by_test_id("review"), page.get_by_test_id("review-btn")

    # ---- Review needs no Start: nothing logged yet
    btn.click()
    review.wait_for()
    review.get_by_text("does not exist yet").wait_for()
    assert page.get_by_test_id("review-root").input_value() == os.path.abspath(ROOT) or os.path.samefile(page.get_by_test_id("review-root").input_value(), ROOT)
    page.screenshot(path=f"{OUT}/review_empty.png")
    btn.click()
    page.wait_for_selector("[data-testid=start-screen]")

    # ---- a manual session: Start, Start logging (a run folder + run.json), drops, Stop logging
    page.locator(".start-card[data-kind=tester] .start-file", has_text="Backend_Bench_v1.0.0.json").click()
    page.wait_for_selector(".tree-row:has-text('Backend_Bench')")
    set_mode("ok")
    page.locator(".tb", has_text="Start").click()
    page.wait_for_selector(".tb:has-text('Stop')", timeout=30000)
    page.wait_for_selector("[data-testid=channel-picker]", timeout=10000)
    page.get_by_test_id("channel-picker").get_by_role("button", name="Not now").click()
    page.get_by_test_id("bench-view").get_by_role("radio", name="Classic").click()
    page.locator(".tree-row", has_text="Capture_Camera").first.click()
    cs = page.get_by_test_id("camera-status")
    cs.locator(".btn", has_text="Start Logging").click()
    page.wait_for_selector("[data-testid=badge-logging].on")
    folder = wait_for("a run folder with run.json", lambda: next((d for d in run_folders() if os.path.isfile(os.path.join(d, "run.json"))), None))
    r = run_json(folder)
    assert r["status"] == "in_progress" and r["mode"] == "manual" and r["cameraModel"] == "Capture_Camera", r
    assert r["tester"]["name"] == "Backend_Bench" and r["tester"]["snapshot"]["cameraTester"]["applicationName"] == "Backend_Bench", r["tester"]
    assert r["channels"] == ["Front"] and r["versions"]["visionStudio"] and r["versions"]["backend"].get("backend") == "fake-backend 1.0", r["versions"]
    assert r["operator"], "the user signed in to this PC"
    assert re.fullmatch(r"\d\d_\d\d_\d\d_\d\d_\d\d_\d\d", os.path.basename(folder)), folder   # %d_%m_%y_%H_%M_%S
    assert all(re.fullmatch(r"Capture_Camera_\d\d_\d\d_\d\d_\d\d_\d\d_\d\d\.duckdb", n) for n in log_files(folder)), log_files(folder)
    wait_for("a second log file (split by size)", lambda: len(log_files(folder)) >= 2, 30)

    # while the backend writes: In progress, only the files can be looked at
    btn.click()
    row = review.get_by_test_id(f"review-run-{os.path.basename(folder)}")
    row.wait_for()
    assert row.get_attribute("data-state") == "recording", row.get_attribute("data-state")
    row.click()
    assert "still writing" in review.get_by_test_id("review-banner").inner_text()
    assert review.get_by_test_id("review-tab-overview").is_disabled()
    review.get_by_test_id("review-files").wait_for()
    assert review.get_by_test_id("review-files").locator("[data-state=locked]").count() >= 1, review.get_by_test_id("review-files").inner_text()
    page.screenshot(path=f"{OUT}/review_in_progress.png")
    btn.click()

    set_mode("drops")              # the fake skips frame counter values: Review shows dropped frames
    time.sleep(1.5)
    set_mode("ok")
    time.sleep(1.0)
    cs.locator(".btn", has_text="Stop Logging").click()
    page.wait_for_selector("[data-testid=badge-logging]:not(.on)")
    r = wait_for("run.json finished", lambda: (lambda x: x if x["status"] == "finished" else None)(run_json(folder)))
    assert r["endedAt"] and r["verdict"] is None and r["logFiles"] == log_files(folder), (r, log_files(folder))
    assert not os.path.exists(os.path.join(folder, "run.json.tmp"))

    # ---- Review: the finished run, its result in the list, every tab
    btn.click()
    review.get_by_test_id("review-refresh").click()
    row = review.get_by_test_id(f"review-run-{os.path.basename(folder)}")
    page.wait_for_function("(el) => el.dataset.state === 'finished'", arg=row.element_handle(), timeout=15000)
    summary = row.get_by_test_id("review-run-summary")
    page.wait_for_function("(el) => /dropped/.test(el.textContent)", arg=summary.element_handle(), timeout=20000)
    assert "Manual" in row.inner_text() and "Capture_Camera" in row.inner_text()
    dropped = int(summary.inner_text().split(" dropped")[0].split("· ")[-1])
    assert dropped > 0, summary.inner_text()
    row.click()
    det = review.get_by_test_id("review-detail")
    det.get_by_test_id("review-channels").wait_for(timeout=20000)
    front = det.get_by_test_id("review-ch-Front")
    assert int(front.locator("[data-field=fpga-drops]").inner_text()) > 0 and int(front.locator("[data-field=el-drops]").inner_text()) > 0, front.inner_text()
    assert "1280 × 960" in front.inner_text(), front.inner_text()
    facts = det.get_by_test_id("review-facts").inner_text()
    assert "Backend_Bench" in facts and "Manual session" in facts and "fake-backend 1.0" in facts, facts
    page.screenshot(path=f"{OUT}/review_overview.png")
    det.get_by_test_id("review-tab-frames").click()
    det.get_by_test_id("review-frame-chart").locator("polyline").first.wait_for(timeout=20000)
    det.get_by_test_id("review-drops").wait_for()
    # zoom: drag across the chart, then back to the whole run
    box = det.get_by_test_id("review-frame-chart").bounding_box()
    page.mouse.move(box["x"] + box["width"] * 0.3, box["y"] + box["height"] / 2)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] * 0.6, box["y"] + box["height"] / 2, steps=5)
    page.mouse.up()
    det.get_by_test_id("review-unzoom").click()
    page.screenshot(path=f"{OUT}/review_frames.png")
    det.get_by_test_id("review-tab-i2c").click()
    tbl = det.get_by_test_id("review-i2c-table")
    tbl.locator("tbody tr").first.wait_for(timeout=20000)
    assert "FRAME_COUNTER_None" in tbl.inner_text() and tbl.locator("tr.bad").count() >= 1, tbl.inner_text()   # SER_VDD_OV_ERR failed
    det.get_by_test_id("review-i2c-I2C_Transaction").click()
    page.wait_for_function("() => /slave/.test(document.querySelector('[data-testid=review-i2c-table]')?.textContent || '')")
    page.wait_for_function("() => /108/.test(document.querySelector('[data-testid=review-i2c-table] tbody')?.textContent || '')", timeout=10000)  # double-encoded metadata
    det.get_by_test_id("review-i2c-I2C_Temperature").click()
    det.get_by_test_id("review-temp-chart").wait_for(timeout=20000)
    det.get_by_test_id("review-tab-errors").click()
    det.get_by_test_id("review-frame-errors").wait_for(timeout=20000)
    assert "frame counter jumped" in det.get_by_test_id("review-log-errors").inner_text()
    det.get_by_test_id("review-tab-files").click()
    files = det.get_by_test_id("review-files")
    files.locator("[data-state=ok]").first.wait_for(timeout=20000)
    assert files.locator("[data-state=ok]").count() == len(log_files(folder)) + 1, files.inner_text()    # the log files and run.json
    page.screenshot(path=f"{OUT}/review_files.png")
    btn.click()

    # ---- a sequence: Start logging first, an operator decision; run.json gets the verdict, sequence_results.duckdb the steps
    seq_dir = os.path.join(BENCH, "configurations", "sequence_configuration")
    os.makedirs(seq_dir, exist_ok=True)
    with open(os.path.join(seq_dir, "review.sequence.json"), "w", encoding="utf-8") as f:
        json.dump({"schemaVersion": 1, "sequenceId": "REVIEW_SEQ", "title": "Review smoke", "version": "2.0.0", "tester": "Backend_Bench",
                   "variables": {"cam": "Capture_Camera"},
                   "steps": [{"id": "log", "title": "Start logging", "feature": "Logging", "params": {"cameraModel": "${cam}", "action": "start"}},
                             {"id": "wait", "title": "Let it log", "feature": "Wait", "params": {"ms": 1500}},
                             {"id": "ask", "title": "Looks right", "feature": "OperatorPrompt", "params": {"message": "Does it look right?"}}],
                   "cleanup": []}, f)
    before = set(run_folders())
    page.get_by_test_id("bench-view").get_by_role("radio", name="Sequence").click()
    sp = page.get_by_test_id("sequence-page")
    sp.get_by_test_id("seq-open").click()
    page.locator(".open-dialog .open-row", has_text="review.sequence.json").dblclick()
    sp.get_by_test_id("seq-step-ask").wait_for()
    assert sp.get_by_test_id("seq-problems").count() == 0, "logging starts it: no warning"
    sp.get_by_test_id("seq-run").click()
    sp.get_by_test_id("seq-prompt").get_by_text("Does it look right?").wait_for(timeout=20000)
    page.keyboard.press("p")
    sp.get_by_test_id("seq-verdict").wait_for(timeout=20000)
    sfolder = wait_for("the sequence's run folder", lambda: next(iter(set(run_folders()) - before), None))
    r = wait_for("the sequence's verdict in run.json", lambda: (lambda x: x if x["status"] == "finished" and x["verdict"] else None)(run_json(sfolder)))
    assert r["mode"] == "sequence" and r["verdict"] == "passed" and r["sequence"]["sequenceId"] == "REVIEW_SEQ" and r["sequence"]["version"] == "2.0.0", r
    assert r["sequence"]["file"] == "review.sequence.json" and "gitCommit" in r["sequence"], r["sequence"]
    wait_for("sequence_results.duckdb", lambda: os.path.isfile(os.path.join(sfolder, "sequence_results.duckdb")))
    btn.click()
    review.get_by_test_id("review-refresh").click()
    srow = review.get_by_test_id(f"review-run-{os.path.basename(sfolder)}")
    srow.wait_for()
    assert "Sequence Review smoke" in srow.inner_text() and "Passed" in srow.inner_text(), srow.inner_text()
    srow.click()
    det = review.get_by_test_id("review-detail")
    assert det.get_by_test_id("review-verdict").inner_text() == "Passed"
    det.get_by_test_id("review-tab-sequence").click()
    steps = det.get_by_test_id("review-steps")
    steps.wait_for(timeout=20000)
    # the three steps and the cleanup step that stops the logging the sequence started
    assert steps.locator("tbody tr").count() == 4 and steps.locator("[data-step='auto-stop:logging:Capture_Camera']").count() == 1, steps.inner_text()
    assert "passed" in steps.locator("[data-step=ask]").inner_text(), steps.inner_text()
    assert "pass" in det.get_by_test_id("review-decisions").inner_text() and "Does it look right?" in det.get_by_test_id("review-decisions").inner_text()
    page.screenshot(path=f"{OUT}/review_sequence.png")
    btn.click()

    # ---- a run whose Vision Studio stopped before Stop logging: Incomplete; a damaged and a missing file are flagged, the rest opens
    crashed = os.path.join(ROOT, "01_01_27_00_00_00")
    shutil.copytree(folder, crashed)
    rj = run_json(crashed)
    rj.update({"status": "in_progress", "endedAt": None, "startedAt": "2027-01-01 00:00:00.000", "logFiles": log_files(crashed) + ["Capture_Camera_01_01_27_00_09_00.duckdb"]})
    with open(os.path.join(crashed, "run.json"), "w", encoding="utf-8") as f:
        json.dump(rj, f)
    with open(os.path.join(crashed, "Capture_Camera_01_01_27_00_05_00.duckdb"), "wb") as f:
        f.write(b"this is not a database" * 100)
    btn.click()
    review.get_by_test_id("review-refresh").click()
    crow = review.get_by_test_id("review-run-01_01_27_00_00_00")
    crow.wait_for()
    assert crow.get_attribute("data-state") == "incomplete", crow.get_attribute("data-state")
    assert review.get_by_test_id("review-runs").locator("li").first.inner_text().startswith("2027-01-01"), "newest first"
    crow.click()
    det = review.get_by_test_id("review-detail")
    assert "never ended" in det.get_by_test_id("review-banner").inner_text()
    det.get_by_test_id("review-channels").wait_for(timeout=20000)
    det.get_by_test_id("review-tab-files").click()
    files = det.get_by_test_id("review-files")
    files.locator("[data-state=damaged]").wait_for(timeout=20000)
    assert files.locator("[data-state=missing]").count() == 1, files.inner_text()
    # search and filter
    review.get_by_role("searchbox").fill("REVIEW")
    assert review.get_by_test_id("review-runs").locator("li").count() == 1
    review.get_by_role("searchbox").fill("")
    review.get_by_label("Show").select_option("sequence")
    assert review.get_by_test_id("review-runs").locator("li").count() == 1
    review.get_by_label("Show").select_option("all")
    btn.click()

    b.close()

assert not errors, errors
print("review: ok")
