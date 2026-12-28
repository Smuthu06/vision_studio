"""Generates the user manuals and the documentation videos from the program you built.

    python tools/docs/make_docs.py                       # the exe in release\\<name>\\, everything
    python tools/docs/make_docs.py --exe D:\\CTP\\CTP_UI.exe
    python tools/docs/make_docs.py --skip-video          # manuals only
    python tools/docs/make_docs.py --skip-manual --videos sequence   # one video only
    python tools/docs/make_docs.py --langs en de         # some languages

What it does:
  1. starts the fake backend (e2e/fake_nats.py, with the INI's NATS topic) and YOUR exe in web mode
     on a temporary bench (tools/docs/bench: sample projects, testers, bit files, I2C files);
     the exe reads branding.ini from its own folder, so the screenshots show your name and logo;
  2. takes the manual's screenshots from it (docs/user manual/source/screenshots.py);
  3. builds the manuals (HTML + PDF, 5 languages) with your name, exe name and topic in the text
     (docs/user manual/source/build.py);
  4. records the videos, each one MP4 with 5 subtitle tracks + a player page with a language menu:
     getting started (tools/docs/getting_started.py): create a project and a tester, Start, run;
     test sequences (tools/docs/sequence_video.py): write a sequence, run it, fix a limit, save the result;
  5. puts everything in the exe's manual\\ folder (what Help > User manual and Help > Getting
     started video and Help > Test sequence video open). A rebuild with build-windows.bat keeps a generated manual folder.

Needs: Python 3.10+, the packages in tools/docs/requirements.txt (+ `python -m playwright install
chromium` – or none: your installed Chrome or Edge is used, see VS_BROWSER in docs/user manual/source/pw_browser.py), and
`npm install` once (fonts). Windows: tools\\make_docs.bat does all of it.
"""
from __future__ import annotations

import argparse
import configparser
import datetime
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
VIDEOS = {"getting_started": "getting_started.py", "sequence": "sequence_video.py"}   # name: script (tools/docs)
ROOT = HERE.parents[1]
MANUAL_SRC = ROOT / "docs" / "user manual" / "source"
LANGS = ["en", "zh-CN", "de", "pt-BR", "es-MX"]
WIN = os.name == "nt"


def say(msg: str) -> None:
    print(f"\n== {msg}", flush=True)


def has_sound(video: Path) -> bool:
    import imageio_ffmpeg
    r = subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-i", str(video)], capture_output=True, text=True, encoding="utf-8", errors="replace")
    return "Audio:" in r.stderr


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait_http(url: str, proc: subprocess.Popen, log: Path, timeout: float = 60) -> None:
    end = time.time() + timeout
    while time.time() < end:
        if proc.poll() is not None:
            raise SystemExit(f"{proc.args[0]} stopped (exit {proc.returncode}). Its log:\n{log.read_text(errors='replace')[-3000:]}")
        try:
            urllib.request.urlopen(url, timeout=2)
            return
        except Exception:
            time.sleep(0.4)
    raise SystemExit(f"no answer from {url} after {timeout:.0f} s. Log:\n{log.read_text(errors='replace')[-3000:]}")


def find_exe(arg: str | None) -> Path:
    if arg:
        p = Path(arg).resolve()
        if not p.is_file():
            raise SystemExit(f"--exe {p}: not found")
        return p
    cands = [p for p in (ROOT / "release").glob("*/*.exe")] if WIN else []
    cands += [p for p in (ROOT / "release").glob("*/*") if not WIN and p.is_file() and os.access(p, os.X_OK) and p.suffix == ""]
    cands = sorted(cands, key=lambda p: p.stat().st_mtime, reverse=True)
    if not cands:
        raise SystemExit("No program found in release\\. Build it first (build-windows.bat) or pass --exe <path>.")
    return cands[0]


def read_ini(path: Path) -> configparser.ConfigParser:
    c = configparser.ConfigParser(inline_comment_prefixes=(";", "#"), strict=False, interpolation=None)
    if path.is_file():
        c.read(path, encoding="utf-8-sig")
    return c


def branding_of(exe: Path) -> dict:
    """[branding] of branding.ini next to the exe (what the program shows), with defaults."""
    b = {"name": "Vision Studio", "subtitle": "Camera Configuration Editor", "icon": None}
    ini = read_ini(exe.parent / "branding.ini")
    if ini.has_section("branding"):
        sec = ini["branding"]
        b["name"] = sec.get("name", "").strip().strip('"') or b["name"]
        if "subtitle" in sec:
            b["subtitle"] = sec.get("subtitle", "").strip().strip('"')
        icon = sec.get("icon", "").strip().strip('"')
        if icon:
            p = Path(icon) if Path(icon).is_absolute() else exe.parent / icon
            b["icon"] = p if p.is_file() else None
            if not p.is_file():
                print(f"  branding.ini icon {p} not found – the manual keeps the built-in logo")
    return b


def icon_png(icon: Path | None, work: Path) -> Path | None:
    """The logo as PNG for the manual's cover (PNG/ICO/JPG/GIF/WebP; SVG keeps the built-in logo)."""
    if not icon:
        return None
    if icon.suffix.lower() == ".svg":
        print("  an SVG logo is shown by the program; the manual's cover keeps the built-in logo (use a PNG for both)")
        return None
    from PIL import Image
    out = work / "logo.png"
    im = Image.open(icon)
    if icon.suffix.lower() == ".ico":   # the largest size in the .ico
        sizes = sorted(im.info.get("sizes", [im.size]), key=lambda s: s[0] * s[1])
        im.size = sizes[-1] if sizes else im.size
    im.convert("RGBA").save(out)
    return out


def write_bench(work: Path, topic: str, nats_port: int, web_port: int) -> Path:
    bench = work / "bench"
    shutil.copytree(HERE / "bench", bench)
    shutil.copy2(ROOT / "config" / "ui_config.json", bench / "ui_config.json")
    (bench / "grabs").mkdir()
    (bench / "configurations" / "sequence_configuration").mkdir(exist_ok=True)
    ini = bench / "make_docs.ini"
    ini.write_text(f"""[app]
mode = web
ui_config = ui_config.json
project_dir = configurations/project_configuration
tester_dir = configurations/tester_configuration
sequence_dir = configurations/sequence_configuration
bitfile_dir = fpga_bitfile
datalogger_dir = datalogger_configuration
i2c_dir = configurations/i2c_configuration
manual_dir = manual

[nats]
url = nats://127.0.0.1:{nats_port}
timeout_ms = 5000

[Topic Name]
topic = {topic}

[web]
host = 127.0.0.1
port = {web_port}
open_browser = false
""", encoding="utf-8")
    return ini


def start(cmd: list, log: Path, env: dict, gui: bool = False) -> subprocess.Popen:
    flags = subprocess.CREATE_NEW_PROCESS_GROUP if WIN else 0
    if gui and not WIN and not os.environ.get("DISPLAY") and not os.environ.get("WAYLAND_DISPLAY"):
        if not shutil.which("xvfb-run"):
            raise SystemExit("Linux without a display: install xvfb (the program needs a display even in web mode)")
        cmd = ["xvfb-run", "-a", *cmd]
    return subprocess.Popen([str(c) for c in cmd], stdout=open(log, "wb"), stderr=subprocess.STDOUT, env=env, creationflags=flags)


def run(cmd: list, env: dict | None = None) -> None:
    print("  $", " ".join(f'"{c}"' if " " in str(c) else str(c) for c in cmd), flush=True)
    r = subprocess.run([str(c) for c in cmd], env=env)
    if r.returncode:
        raise SystemExit(f"failed (exit {r.returncode}): {cmd[1] if len(cmd) > 1 else cmd[0]}")


def check_deps(video: bool) -> None:
    missing = []
    for mod, pkg in [("playwright", "playwright"), ("markdown", "markdown"), ("pypdf", "pypdf"), ("PIL", "Pillow")] + \
            ([("imageio_ffmpeg", "imageio-ffmpeg")] + ([("sherpa_onnx", "sherpa-onnx")] if os.environ.get("VS_VOICE", "") not in ("off", "windows") else []) if video else []):
        try:
            __import__(mod)
        except ImportError:
            missing.append(pkg)
    if missing:
        raise SystemExit(f"Missing Python packages: {' '.join(missing)}\n  python -m pip install -r tools/docs/requirements.txt\n"
                         f"  (browser: your Chrome or Edge, or python -m playwright install chromium)")
    if not (ROOT / "node_modules" / "@fontsource" / "inter").is_dir():
        raise SystemExit("The manual's fonts are missing: run `npm install` once in the repository folder.")


def main() -> None:
    ap = argparse.ArgumentParser(description="User manuals and getting-started video from your program.")
    ap.add_argument("--exe", help="the program (default: the newest in release\\)")
    ap.add_argument("--out", type=Path, help="output folder (default: <exe folder>\\manual)")
    ap.add_argument("--langs", nargs="+", default=LANGS, choices=LANGS)
    ap.add_argument("--skip-video", action="store_true")
    ap.add_argument("--videos", nargs="+", default=list(VIDEOS), choices=list(VIDEOS), help="which videos to record (default: all)")
    ap.add_argument("--skip-manual", action="store_true")
    ap.add_argument("--skip-pdf", action="store_true", help="HTML manuals only")
    ap.add_argument("--keep", action="store_true", help="keep the temporary bench and screenshots")
    ap.add_argument("--voice", choices=["female", "male", "windows", "off"], help="who speaks in the videos (default: female, a natural voice; see voice.py)")
    ap.add_argument("--no-voice", action="store_true", help="videos with subtitles only (the same as --voice off)")
    a = ap.parse_args()
    if a.voice or a.no_voice:
        os.environ["VS_VOICE"] = "off" if a.no_voice else a.voice
    check_deps(not a.skip_video)

    exe = find_exe(a.exe)
    stem = exe.stem if exe.stem != "vision-studio" else "VisionStudio"
    ini = read_ini(exe.with_suffix(".ini")) if exe.with_suffix(".ini").is_file() else read_ini(exe.parent / "vision-studio.ini")
    topic = (ini.get("Topic Name", "topic", fallback="vision") or "vision").strip() or "vision"
    brand = branding_of(exe)
    out = (a.out or exe.parent / "manual").resolve()
    work = Path(tempfile.mkdtemp(prefix="make_docs_"))
    print(f"program : {exe}\nname    : {brand['name']} – {brand['subtitle'] or '(no subtitle)'}\nlogo    : {brand['icon'] or 'built-in'}"
          f"\nexe/INI : {stem}.exe / {stem}.ini\ntopic   : {topic}\noutput  : {out}\nwork    : {work}")

    nats_port, web_port = free_port(), free_port()
    bench_ini = write_bench(work, topic, nats_port, web_port)
    env = dict(os.environ, VS_SHM_DIR=str(work / "shm"), PYTHONUTF8="1", NO_PROXY="127.0.0.1,localhost")
    (work / "shm").mkdir()
    mode = work / "mode"
    mode.write_text("ok")
    procs = []
    try:
        say("starting the fake backend and the program")
        nats_log = work / "fake_nats.log"
        procs.append(start([sys.executable, ROOT / "e2e" / "fake_nats.py", "--port", nats_port, "--record", work / "rec",
                            "--mode-file", mode, "--topic", topic], nats_log, env))
        app_log = work / "program.log"
        procs.append(start([exe, "--config", bench_ini, "--mode", "web", "--port", web_port, "--no-browser", "--keep-running"], app_log, env, gui=True))
        url = f"http://127.0.0.1:{web_port}/"
        wait_http(url, procs[-1], app_log)
        print("  ", url)

        shots = work / "shots"
        shots.mkdir()
        if not a.skip_manual:
            say("screenshots for the manual")
            run([sys.executable, MANUAL_SRC / "screenshots.py", url, shots, work / "grabs"], env)

        video_dir = out / "video"
        if not a.skip_video:
            for v in a.videos:   # in this order: the sequence video uses the bench as the getting-started video left it
                say(f"{v} video")
                run([sys.executable, HERE / VIDEOS[v], url, work / "video", brand["name"], *a.langs], env)

        say("installing into " + str(out))
        out.mkdir(parents=True, exist_ok=True)
        if not a.skip_video:   # before the manuals: a problem there must not lose the recordings
            video_dir.mkdir(parents=True, exist_ok=True)
            for f in (work / "video").iterdir():
                if f.is_file():
                    shutil.copy2(f, video_dir / f.name)
        if not a.skip_manual:
            logo = icon_png(brand["icon"], work)
            build = [sys.executable, MANUAL_SRC / "build.py", *a.langs, "--images", shots, "--out", out / "pdf", "--html-out", out,
                     "--name", brand["name"], "--subtitle", brand["subtitle"], "--exe", stem, "--topic", topic, "--native-shots"]
            if logo:
                build += ["--icon", logo]
            have = [v for v in VIDEOS if (not a.skip_video and v in a.videos) or (video_dir / f"{v}.html").is_file()]
            if have:
                build += ["--video", *have]
            if a.skip_pdf:
                build.append("--html")
            # images missing from this run (e.g. a language subset) come from the repository's set
            for f in (MANUAL_SRC / "images").glob("*.png"):
                if not (shots / f.name).exists():
                    shutil.copy2(f, shots / f.name)
            say("building the manuals")
            run(build, env)
        (out / "GENERATED.txt").write_text(
            f"Generated by tools/docs/make_docs.py on {datetime.datetime.now():%Y-%m-%d %H:%M}\n"
            f"from {exe}\nname {brand['name']}, exe {stem}, topic {topic}\n"
            "build-windows.bat keeps this folder; run tools\\make_docs.bat again after changing the program.\n", encoding="utf-8")
        say("done")
        for f in sorted(out.rglob("*")):
            if f.is_file() and f.suffix in (".html", ".pdf", ".mp4") and "images" not in f.parts:
                print("  ", f.relative_to(out))
        voice = "off" if a.no_voice else (a.voice or os.environ.get("VS_VOICE", "")).strip().lower()
        if not a.skip_video and voice not in ("off", "0", "no"):
            silent = [v for v in VIDEOS if v in a.videos and not has_sound(video_dir / f"{v}.mp4")]
            if silent:
                print(f"\nWARNING: no sound in {', '.join(silent)}: the lines \"voice: …\" above say why.\n"
                      "  Try the voices alone: python tools/docs/voice.py    Then: make_docs.py --skip-manual")
    finally:
        for p in reversed(procs):
            if p.poll() is None:
                p.terminate()
                try:
                    p.wait(10)
                except subprocess.TimeoutExpired:
                    p.kill()
        if a.keep:
            print(f"\nkept: {work}")
        else:
            shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
