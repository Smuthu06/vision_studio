"""Full regression on Windows and Linux.

Type check, schema validator check, unit tests, Rust tests, clippy (warnings fail), a fresh build,
then every Playwright suite against the real binary in web mode, each in its own bench folder:

    <bench>/<binary> + <binary name>.ini, <bench>/configurations/…   (the portable folder layout)
    <bench>/configurations/{project,tester,i2c}_configuration, fpga_bitfile, datalogger_configuration

Usage (from anywhere):
    python e2e/run_all.py                    build, then test
    python e2e/run_all.py --no-build         test the last build (src-tauri/target/release)
    python e2e/run_all.py --bin <exe>        test this binary, e.g. release/VisionStudio/VisionStudio.exe
    python e2e/run_all.py --only tester,large_tree      only these browser suites (skips the checks)
    suites: flow (flow + settings on the static web build), project_folder, bench_settings, tester, large_tree, backend, review, review_models, topic

Needs: node + npm packages, cargo, python with `playwright` (+ `playwright install chromium`) and
`jsonschema`, and `duckdb` (the fake backend writes its log with it); on Linux without a display also xvfb-run.
"""
from __future__ import annotations

import argparse, json, os, shutil, signal, socket, subprocess, sys, tempfile, time, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WIN = os.name == "nt"
EXE = ".exe" if WIN else ""

ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
ap.add_argument("--no-build", action="store_true", help="use the last build")
ap.add_argument("--bin", help="binary to test (default: src-tauri/target/release/vision-studio)")
ap.add_argument("--only", help="comma-separated browser suites; skips type check, unit tests, Rust")
ap.add_argument("--keep", action="store_true", help="keep the bench folders (screenshots are always kept)")
ap.add_argument("--work", help="work folder (default: a new temp folder)")
args = ap.parse_args()

# resolved: on Windows %TEMP% can be an 8.3 short name (RUNNER~1) that the app would show in long form
if args.work: Path(args.work).mkdir(parents=True, exist_ok=True)
WORK = Path(tempfile.mkdtemp(prefix="vs-regression-", dir=args.work)).resolve()
SHOTS = WORK / "shots"; SHOTS.mkdir()
# children: UTF-8 everywhere (Windows consoles and open() default to the ANSI code page)
ENV = {**os.environ, "SHOTS": str(SHOTS), "PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8"}
PROCS: list[subprocess.Popen] = []


def step(title: str) -> None:
    print(f"\n== {title}", flush=True)


def tool(name: str) -> str:
    """npx / npm are .cmd scripts on Windows: resolve them so no shell is needed."""
    found = shutil.which(name)
    if not found: sys.exit(f"'{name}' not found on PATH")
    return found


def run(*cmd: str | Path, cwd: Path = ROOT, log: Path | None = None) -> None:
    cmd = [str(c) for c in cmd]
    if log:
        with open(log, "w", encoding="utf-8") as f:
            r = subprocess.run(cmd, cwd=cwd, env=ENV, stdout=f, stderr=subprocess.STDOUT)
        if r.returncode:
            print(log.read_text(encoding="utf-8", errors="replace")[-4000:])
    else:
        r = subprocess.run(cmd, cwd=cwd, env=ENV)
    if r.returncode:
        sys.exit(f"FAILED ({r.returncode}): {' '.join(cmd)}")


def py(script: str, *a: str | Path) -> None:
    run(sys.executable, ROOT / script, *a)


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start(cmd: list[str], cwd: Path, log: Path) -> subprocess.Popen:
    f = open(log, "w", encoding="utf-8")
    kw = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if WIN else {"start_new_session": True}
    p = subprocess.Popen(cmd, cwd=cwd, env=ENV, stdout=f, stderr=subprocess.STDOUT, **kw)
    PROCS.append(p)
    return p


def stop_all() -> None:
    for p in PROCS:
        if p.poll() is not None: continue
        try:
            if WIN: subprocess.run(["taskkill", "/F", "/T", "/PID", str(p.pid)], capture_output=True)
            else: os.killpg(p.pid, signal.SIGTERM)
            p.wait(10)
        except Exception:
            p.kill()


def wait_http(url: str, p: subprocess.Popen, log: Path) -> None:
    for _ in range(120):
        if p.poll() is not None: break
        try:
            with urllib.request.urlopen(url, timeout=2): return
        except Exception:
            time.sleep(0.25)
    print(log.read_text(encoding="utf-8", errors="replace"))
    sys.exit(f"server did not start: {url}")


def binary() -> Path:
    if args.bin: return Path(args.bin).resolve()
    return ROOT / "src-tauri" / "target" / "release" / f"vision-studio{EXE}"


def bench(name: str, fixtures: bool = False, ini_edit=None) -> Path:
    """A portable folder: the binary and its INI (the shipped template) at the root, configurations/ beside them."""
    b = WORK / name
    app = b
    app.mkdir(parents=True)
    (b / "configurations" / "project_configuration").mkdir(parents=True, exist_ok=True)
    if fixtures: shutil.copytree(ROOT / "e2e" / "fixtures" / "bench", b, dirs_exist_ok=True)
    exe = binary()
    shutil.copy2(exe, app / exe.name)
    ini = (ROOT / "config" / "vision-studio.ini").read_text(encoding="utf-8")
    if ini_edit: ini = ini_edit(ini)
    ini = ini.replace("\n;monitor_url = http://localhost:8222/varz\n", "\nmonitor_url =\n")   # no NATS check, except in splash()
    (app / f"{exe.stem}.ini").write_text(ini, encoding="utf-8")
    return b


def serve(b: Path, keep_running: bool = True, proc: list | None = None) -> str:
    """Start the binary of bench `b` in web mode; returns its URL (and the process in `proc`).
    keep_running: don't exit when the last browser tab closes (the suites open and close browsers)."""
    port = free_port()
    app = b
    cmd = [str(app / binary().name), "--mode", "web", "--port", str(port), "--no-browser", *(["--keep-running"] if keep_running else [])]
    if not WIN and not os.environ.get("DISPLAY") and not os.environ.get("WAYLAND_DISPLAY"):
        cmd = [tool("xvfb-run"), "-a", *cmd]  # GTK needs a display even in web mode
    log = b / "vision-studio.log"
    p = start(cmd, app, log)
    url = f"http://127.0.0.1:{port}/"
    wait_http(url + "api/files/project", p, log)
    if proc is not None:
        proc.append(p)
    return url


# ---------------------------------------------------------------------------------- suites
def static_web() -> None:
    step("static web build: flow, settings")
    port = free_port()
    log = WORK / "http.log"
    p = start([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "-d", str(ROOT / "dist")], ROOT, log)
    url = f"http://127.0.0.1:{port}/"
    wait_http(url, p, log)
    py("e2e/flow.py", url, SHOTS)
    py("e2e/settings.py", url, SHOTS)


def project_folder() -> None:
    step("project folder (binary)")
    b = bench("project")
    py("e2e/project_folder.py", serve(b), b / "configurations" / "project_configuration")


def bench_settings() -> None:
    step("bench settings (binary)")
    b = bench("settings")
    py("e2e/bench_settings.py", serve(b), b / "ui_config.json")


def tester() -> None:
    step("tester (binary)")
    b = bench("tester", fixtures=True)
    py("e2e/tester.py", serve(b), b)


def large_tree() -> None:
    step("large tree (binary, ~1300 rows)")
    b = bench("large", fixtures=True)
    run(tool("npx"), "vite-node", "perf/perf.ts", "--write", b, log=WORK / "perf-write.log")
    py("e2e/large_tree.py", serve(b))


def fake_nats(port: int, rec: Path, log: Path, *extra: str) -> subprocess.Popen:
    nats = start([sys.executable, str(ROOT / "e2e" / "fake_nats.py"), "--port", str(port), "--record", str(rec), *extra], ROOT, log)
    for _ in range(80):
        if "fake NATS on" in log.read_text(encoding="utf-8", errors="replace") or nats.poll() is not None: break
        time.sleep(0.25)
    if "fake NATS on" not in log.read_text(encoding="utf-8", errors="replace"):
        print(log.read_text(encoding="utf-8", errors="replace"))
        sys.exit("FAILED: the fake NATS server did not start")
    return nats


def topic() -> None:
    step("NATS topic prefix from the INI ([Topic Name] topic = lab7)")
    port = free_port()
    edit = lambda ini: ini.replace("url = nats://127.0.0.1:4222", f"url = nats://127.0.0.1:{port}").replace("topic = vision", "topic = lab7")
    b = bench("topic", fixtures=True, ini_edit=edit)
    tdir = b / "configurations" / "tester_configuration"
    tdir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / "e2e" / "fixtures" / "backend" / "Backend_Bench_v1.0.0.json", tdir)
    rec = WORK / "nats-topic"
    fake_nats(port, rec, WORK / "fake-nats-topic.log", "--topic", "lab7")
    py("e2e/topic.py", serve(b), b, rec, SHOTS)


def backend() -> None:
    step("Start / Stop over NATS (binary + e2e/fake_nats.py)")
    port = free_port()
    edit = lambda ini: ini.replace("url = nats://127.0.0.1:4222", f"url = nats://127.0.0.1:{port}").replace("timeout_ms = 5000", "timeout_ms = 3000")
    b = bench("backend", fixtures=True, ini_edit=edit)
    tdir = b / "configurations" / "tester_configuration"
    tdir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / "e2e" / "fixtures" / "backend" / "Backend_Bench_v1.0.0.json", tdir)
    rec, mode = WORK / "nats-requests", WORK / "nats-mode.txt"
    log = WORK / "fake-nats.log"
    nats = start([sys.executable, str(ROOT / "e2e" / "fake_nats.py"), "--port", str(port), "--record", str(rec), "--mode-file", str(mode)], ROOT, log)
    for _ in range(80):
        if "fake NATS on" in log.read_text(encoding="utf-8", errors="replace") or nats.poll() is not None: break
        time.sleep(0.25)
    if "fake NATS on" not in log.read_text(encoding="utf-8", errors="replace"):
        print(log.read_text(encoding="utf-8", errors="replace"))
        sys.exit("FAILED: the fake NATS server did not start")
    ENV["FAKE_NATS_LOG"] = str(log)
    try:
        url = serve(b)
        py("e2e/backend.py", url, b, rec, mode, SHOTS)
        py("e2e/sequence_editor.py", url, b, SHOTS)
    finally:
        ENV.pop("FAKE_NATS_LOG", None)


def review() -> None:
    step("Review: run folders, run.json, the DuckDB log split by size (binary + e2e/fake_nats.py)")
    port = free_port()
    logs = WORK / "review-logs"
    edit = lambda ini: ini.replace("url = nats://127.0.0.1:4222", f"url = nats://127.0.0.1:{port}").replace(";root = C:\\log\\test", f"root = {logs}")
    b = bench("review", fixtures=True, ini_edit=edit)
    tdir = b / "configurations" / "tester_configuration"
    tdir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / "e2e" / "fixtures" / "backend" / "Backend_Bench_v1.0.0.json", tdir)
    rec, mode = WORK / "nats-review", WORK / "nats-review-mode.txt"
    fake_nats(port, rec, WORK / "fake-nats-review.log", "--mode-file", str(mode), "--log-root", str(logs), "--log-split-kb", "512")
    py("e2e/review.py", serve(b), b, logs, rec, mode, SHOTS)


def review_models() -> None:
    step("Review: two camera models with the same channel name in one log (binary + e2e/fake_nats.py)")
    port = free_port()
    logs = WORK / "review-models-logs"
    b = bench("review_models", fixtures=True, ini_edit=lambda ini: ini.replace("url = nats://127.0.0.1:4222", f"url = nats://127.0.0.1:{port}").replace(";root = C:\\log\\test", f"root = {logs}"))
    tdir = b / "configurations" / "tester_configuration"
    tdir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / "e2e" / "fixtures" / "backend" / "Backend_Bench_v1.0.0.json", tdir)
    rec, mode = WORK / "nats-review-models", WORK / "nats-review-models-mode.txt"
    fake_nats(port, rec, WORK / "fake-nats-review-models.log", "--mode-file", str(mode), "--log-root", str(logs), "--log-split-kb", "4096", "--log-vcs", "Capture_Camera/Front=2")
    py("e2e/review_models.py", serve(b), b, logs, rec, mode, SHOTS)


def assistant() -> None:
    step("Assistant (F2): answers, Show me, the bench's assistant_kb.json")
    port = free_port()
    b = bench("assistant", fixtures=True, ini_edit=lambda ini: ini.replace("url = nats://127.0.0.1:4222", f"url = nats://127.0.0.1:{port}"))
    tdir = b / "configurations" / "tester_configuration"
    tdir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / "e2e" / "fixtures" / "backend" / "Backend_Bench_v1.0.0.json", tdir)
    starter = json.loads((ROOT / "config" / "assistant_kb.json").read_text(encoding="utf-8"))
    starter["entries"] = [starter["_example"], {"id": "pulse", "hidden": True}]
    (b / "assistant_kb.json").write_text(json.dumps(starter), encoding="utf-8")
    fake_nats(port, WORK / "nats-assistant", WORK / "fake-nats-assistant.log")
    py("e2e/assistant.py", serve(b), SHOTS)


def i2c_assistant() -> None:
    step("I2C Assistant (F2, second tab): chips from the tester, answers, live read")
    port = free_port()
    b = bench("i2c-assistant", fixtures=True, ini_edit=lambda ini: ini.replace("url = nats://127.0.0.1:4222", f"url = nats://127.0.0.1:{port}"))
    tdir = b / "configurations" / "tester_configuration"
    tdir.mkdir(parents=True, exist_ok=True)
    text = (ROOT / "e2e" / "fixtures" / "backend" / "Backend_Bench_v1.0.0.json").read_text(encoding="utf-8")
    (tdir / "Backend_Bench_v1.0.0.json").write_text(text, encoding="utf-8")
    # the chips come from the tester's project, as for Save: a second project with other chips
    chips = lambda t: t.replace("SER_IC_PART_A", "MAX96717").replace("DES_IC_PART_B", "MAX96716A").replace('"sample"', '"serdes"')
    (tdir / "Serdes_Bench_v1.0.0.json").write_text(chips(text.replace("Backend_Bench", "Serdes_Bench")), encoding="utf-8")
    pdir = b / "configurations" / "project_configuration"
    (pdir / "serdes_v1.0.0.json").write_text(chips((pdir / "sample_v1.0.0.json").read_text(encoding="utf-8")), encoding="utf-8")
    fake_nats(port, WORK / "nats-i2c-assistant", WORK / "fake-nats-i2c-assistant.log")
    py("e2e/i2c_assistant.py", serve(b), b, SHOTS)


def web_exit() -> None:
    step("web mode exits when the last browser tab is closed ([web] exit_when_closed)")
    port = free_port()
    b = bench("web_exit", ini_edit=lambda ini: ini.replace("url = nats://127.0.0.1:4222", f"url = nats://127.0.0.1:{port}"))
    rec = WORK / "nats-web-exit"
    fake_nats(port, rec, WORK / "fake-nats-web-exit.log")
    proc: list = []
    url = serve(b, keep_running=False, proc=proc)
    py("e2e/web_exit.py", url)                          # open, reload, a second tab, close all
    t0 = time.time()
    while proc[0].poll() is None and time.time() - t0 < 40:
        time.sleep(0.5)
    if proc[0].poll() is None:
        sys.exit("FAILED: the program still runs 40 s after its last tab was closed\n" + (b / "vision-studio.log").read_text(errors="replace"))
    took = time.time() - t0
    log = (b / "vision-studio.log").read_text(errors="replace")
    assert "the last browser tab was closed" in log, log
    closes = [l for l in (rec / "commands.jsonl").read_text(encoding="utf-8").splitlines() if '"vision.close"' in l] \
        if (rec / "commands.jsonl").exists() else []
    assert closes, "vision.close sent to the backend on exit"
    print(f"web exit e2e ok: exited {took:.0f} s after the last tab closed, vision.close sent")


def splash() -> None:
    step("loading screen: no editor without a NATS server ([nats] monitor_url)")
    port = free_port()
    b = bench("splash", ini_edit=lambda ini: ini.replace(";monitor_url = http://localhost:8222/varz", f"monitor_url = http://127.0.0.1:{port}/varz"))
    py("e2e/splash.py", serve(b), str(port), SHOTS)


def branding() -> None:
    step("branding.ini: application name, subtitle and icon")
    # also the NATS topic prefix and the HTML manuals: Help > User manual must read like this installation
    b = bench("branding", ini_edit=lambda ini: ini.replace("\ntopic = vision", "\ntopic = acme").replace(
        "\nsupport_url =\n", "\nsupport_url = https://docs.google.com/forms/d/e/TEST/viewform\n").replace("National Instruments, Solectrix", "National Instruments, Solectrix, ACME"))
    (b / "branding").mkdir()
    shutil.copy2(ROOT / "src-tauri" / "icons" / "128x128.png", b / "branding" / "logo.png")
    (b / "branding.ini").write_text("[branding]\nname = ACME Camera Lab\nsubtitle = Bench Setup\nicon = branding/logo.png\nbanner = branding/logo.png\n", encoding="utf-8")
    shutil.copytree(ROOT / "docs" / "user manual" / "html", b / "manual")
    py("e2e/branding.py", serve(b), SHOTS)


def config_manager() -> None:
    step("Config Manager: shared store on (fake) Google Drive")
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
    pub = WORK / "drive-public.pem"
    pub.write_bytes(key.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo))
    port = free_port()
    email = "vision-cm@ctp-test.iam.gserviceaccount.com"
    # non-default I2C and FPGA bit file folders: Import must use the folders set in the INI
    edit = lambda ini: ini.replace("i2c_dir = configurations/i2c_configuration", "i2c_dir = site_data/i2c").replace(
        "bitfile_dir = configurations/fpga_bitfile", "bitfile_dir = site_data/fpga") + (f"\n[config_manager]\ncredentials = keys/service-account.json\nroot_folder_id = ROOT\n"
                              f"api_base = http://127.0.0.1:{port}\ntoken_url = http://127.0.0.1:{port}/token\n")
    b = bench("cm", fixtures=True, ini_edit=edit)
    (b / "keys").mkdir()
    (b / "keys" / "service-account.json").write_text(json.dumps({"type": "service_account", "client_email": email, "private_key": pem,
                                                                  "token_uri": "https://oauth2.googleapis.com/token"}), encoding="utf-8")
    tdir = b / "configurations" / "tester_configuration"
    tdir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / "e2e" / "fixtures" / "backend" / "Backend_Bench_v1.0.0.json", tdir)
    shutil.move(str(b / "configurations" / "i2c_configuration"), str(b / "site_data" / "i2c"))
    shutil.move(str(b / "configurations" / "fpga_bitfile"), str(b / "site_data" / "fpga"))
    log = WORK / "fake-drive.log"
    sheet = ROOT / "e2e" / "fixtures" / "sheet" / "Camera_Config_Sheet.xlsx"
    drive = start([sys.executable, str(ROOT / "e2e" / "fake_drive.py"), str(port), str(pub), email, str(sheet)], ROOT, log)
    wait_http(f"http://127.0.0.1:{port}/_state", drive, log)
    ENV["VISION_STUDIO_SHEETS_BASE"] = f"http://127.0.0.1:{port}"   # public sheet export → the fake
    url = serve(b)
    py("e2e/config_manager.py", url, b, f"http://127.0.0.1:{port}", SHOTS)
    step("Convert Sheet to Project: .xlsx file, Google Sheets link (Drive API and public link)")
    py("e2e/sheet_import.py", url, str(ROOT / "e2e" / "fixtures" / "sheet"), SHOTS)
    # not set up: a bench without [config_manager]
    py("e2e/config_manager.py", serve(bench("cm-none")), "-", "-", SHOTS)


def robot_suites():
    """The Robot Framework library (tests/robot) against the fake backend: unit tests, then every sample suite
    (with topic acme, as [Topic Name] topic would set it)."""
    step("robot framework library")
    run(sys.executable, "-m", "unittest", "discover", "-s", "tests/robot", "-q")
    run(sys.executable, "tests/robot/run_against_fake.py", "--topic", "acme", "--outputdir", WORK / "robot",
        "--consolecolors", "off", "--dotted")


SUITES = {"flow": static_web, "project_folder": project_folder, "bench_settings": bench_settings,
          "tester": tester, "large_tree": large_tree, "backend": backend, "review": review, "review_models": review_models, "topic": topic, "splash": splash, "branding": branding, "assistant": assistant, "i2c_assistant": i2c_assistant, "web_exit": web_exit, "cm": config_manager,
          "robot": robot_suites}


def main() -> None:
    print(f"work folder: {WORK}")
    only = [s.strip() for s in args.only.split(",")] if args.only else None
    if only:
        bad = [s for s in only if s not in SUITES]
        if bad: sys.exit(f"unknown suite(s) {bad}; choose from {list(SUITES)}")
    else:
        npx = tool("npx")
        step("type check"); run(npx, "tsc", "-b")
        step("schema validator up to date"); run("node", "scripts/gen-tester-validator.mjs", "--check")
        step("unit tests"); run(npx, "vitest", "run")
        step("rust tests"); run("cargo", "test", "--release", "--quiet", cwd=ROOT / "src-tauri")
        step("clippy"); run("cargo", "clippy", "--release", "--quiet", "--", "-D", "warnings", cwd=ROOT / "src-tauri")
    if not args.no_build and not args.bin:
        step("build binary"); run(tool("npx"), "tauri", "build", "--no-bundle", log=WORK / "build.log")
    elif not (ROOT / "dist" / "index.html").exists() and (not only or "flow" in only):
        step("web build"); run(tool("npx"), "vite", "build", log=WORK / "vite.log")
    if not binary().exists(): sys.exit(f"binary not found: {binary()}")
    print(f"binary: {binary()}")
    for name, fn in SUITES.items():
        if not only or name in only: fn()
    step("all passed")
    print(f"screenshots: {SHOTS}")


if __name__ == "__main__":
    try:
        main()
    finally:
        stop_all()
        if not args.keep:  # keep the screenshots, drop the bench copies (a binary each)
            time.sleep(0.5)  # Windows: let killed processes release their files
            for d in WORK.iterdir():
                if d != SHOTS: shutil.rmtree(d, ignore_errors=True) if d.is_dir() else d.unlink(missing_ok=True)
