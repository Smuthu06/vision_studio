"""Runs the sample Robot suites against the fake backend (e2e/fake_nats.py): no bench needed.

    python tests/robot/run_against_fake.py                      all suites, report in tests/robot/results/
    python tests/robot/run_against_fake.py --include smoke      any robot option is passed on
    python tests/robot/run_against_fake.py --topic acme         a topic other than vision, as [Topic Name] topic

The fake backend listens on a free port; the suites get a configuration file with its port and topic
(-v CONFIG_INI) and -v FAKE_MODE_FILE.
"""
from __future__ import annotations

import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
FAKE = HERE.parents[1] / "e2e" / "fake_nats.py"


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def main() -> int:
    argv = sys.argv[1:]
    topic = "vision"
    if "--topic" in argv:
        i = argv.index("--topic")
        topic = argv[i + 1]
        del argv[i:i + 2]
    work = Path(tempfile.mkdtemp(prefix="vision_robot_"))
    port, mode_file = free_port(), work / "mode.txt"
    mode_file.write_text("ok")
    env = {**os.environ, "VS_SHM_DIR": str(work)}
    log = open(work / "fake_nats.log", "w")
    fake = subprocess.Popen([sys.executable, str(FAKE), "--port", str(port), "--record", str(work / "record"),
                             "--mode-file", str(mode_file), "--topic", topic], stdout=log, stderr=subprocess.STDOUT, env=env)
    try:
        for _ in range(100):
            with socket.socket() as s:
                if s.connect_ex(("127.0.0.1", port)) == 0:
                    break
            if fake.poll() is not None:
                print(open(work / "fake_nats.log").read())
                return 1
            time.sleep(0.1)
        out = HERE / "results"
        ini = work / "vision_backend.ini"   # like tests/robot/vision_backend.ini, for the fake's port and topic
        ini.write_text(f"[nats]\nurl = nats://127.0.0.1:{port}\ntimeout_ms = 10000\n\n[Topic Name]\ntopic = {topic}\n")
        cmd = [sys.executable, "-m", "robot", "--outputdir", str(out), "--name", "Vision Backend",
               "-v", f"CONFIG_INI:{ini}", "-v", f"FAKE_MODE_FILE:{mode_file}",
               *argv, str(HERE / "tests")]
        print("fake backend:", f"nats://127.0.0.1:{port}", "topic", topic, "log", work / "fake_nats.log", flush=True)
        return subprocess.call(cmd)
    finally:
        fake.terminate()
        fake.wait(5)
        log.close()


if __name__ == "__main__":
    sys.exit(main())
