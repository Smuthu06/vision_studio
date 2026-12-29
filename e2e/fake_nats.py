"""A small NATS server for the tests: enough of the NATS client protocol for request/reply
(INFO, CONNECT, PING/PONG, SUB/UNSUB, PUB/HPUB → MSG/HMSG), plus a built-in vision backend
that answers on vision.loadTesterConfig and the Run mode commands, and publishes frame
information (vision.frameInfo.<cameraModel>.<channel>, 30 times a second) for connected channels.

Command replies use the formats of the specification, including its malformed ones
(connect: {"code":200,{"data":{…}}}; logging: no opening brace). Every command is appended to
<record>/commands.jsonl as {"subject": …, "payload": …}.

    python e2e/fake_nats.py --port 14222 --record <dir> [--mode-file <file>]

The backend's behaviour is read from --mode-file before every request (default "ok"):
    ok        reply {"status": "ok", ...} with a summary of the tester configuration
    error     reply {"status": "error", "message": ...}
    text      reply with plain text (not JSON)
    silent    no reply (the client times out)
    none      no responder (NATS 503 status, "no responders")
In mode "error" the commands are refused too (connect: code 500; pulse configuration: invalid).
Each received payload is written to <record>/request_<n>.json.

Start logging (vision.logging.startStop, Action start) makes a new run folder under --log-root and
writes the measurement log there as DuckDB files split by size (e2e/fake_duckdb_log.py); the reply's
data carries the folder as "logFolder". Stop logging (or vision.stop) closes the files.
"""
import argparse, asyncio, json, os, time

SUBJECT = "vision.loadTesterConfig"
COMMANDS = {"vision.channel.connect", "vision.logging.startStop", "vision.logging.pauseResume", "vision.channel.i2cCheck",
            "vision.start.pulse", "vision.stop.pulse", "vision.set.pulse.configuration",
            "vision.channel.getFirstFrame", "vision.channel.getVoltage", "vision.channel.getCurrent",
            "vision.channel.sendI2CFile", "vision.channel.sendI2C", "vision.channel.powerEnable", "vision.channel.powerDisable",
            "vision.measurements.query_measurements", "vision.channel.frameGrab", "vision.image.refresh", "vision.show.imageDisplay",
            "vision.image.getELInfo", "vision.image.saveEL", "vision.healthCheck", "vision.stop", "vision.close",
            "vision.channel.flashFW", "vision.errorInfo.frameErrorMonitoring", "vision.channel.fusaCheck",
            "vision.faultInjection.setEmbeddedLineFault", "vision.faultInjection.setI2CFault",
            "vision.channel.selection",
            "vision.channel.frameInfo", "vision.frameInfoAll", "vision.i2cMonitorAll"}
ap = argparse.ArgumentParser()
ap.add_argument("--port", type=int, default=14222)
ap.add_argument("--record", required=True)
ap.add_argument("--mode-file")
ap.add_argument("--topic", default="vision", help="first word of every subject, like VisionStudio.ini [Topic Name] topic")
ap.add_argument("--log-root", help="where Start logging makes its run folders (default <record>/log/test; the real backend: c:\\log\\test)")
ap.add_argument("--log-split-kb", type=int, default=4096, help="a run's next DuckDB file starts at this size (KB)")
ap.add_argument("--log-vcs", default="", help="<camera model>/<channel>=<n>: this channel logs n virtual channels")
args = ap.parse_args()
os.makedirs(args.record, exist_ok=True)

subs = []          # (writer, subject, sid)
count = 0
streaming = {}     # (cameraModel, channel) -> {"counter": n, "vcs": [...]}


def matches(pattern: str, subject: str) -> bool:
    p, s = pattern.split("."), subject.split(".")
    for i, tok in enumerate(p):
        if tok == ">":
            return len(s) > i
        if i >= len(s) or (tok != "*" and tok != s[i]):
            return False
    return len(p) == len(s)


def mode() -> str:
    try:
        with open(args.mode_file, encoding="utf-8") as f:
            return f.read().strip() or "ok"
    except (TypeError, OSError):
        return "ok"


async def deliver(subject: str, payload: bytes, headers: bytes | None = None):
    for w, pat, sid in list(subs):
        if not matches(pat, subject) or w.is_closing():
            continue
        if headers is None:
            w.write(f"MSG {subject} {sid} {len(payload)}\r\n".encode() + payload + b"\r\n")
        else:
            w.write(f"HMSG {subject} {sid} {len(headers)} {len(headers) + len(payload)}\r\n".encode() + headers + payload + b"\r\n")
        try:
            await w.drain()
        except ConnectionError:
            pass


def summary(payload: bytes) -> dict:
    t = json.loads(payload)["cameraTester"]
    cams = [c for m in t["testModes"] for c in m["cameraModels"]]
    return {
        "status": "ok", "message": "Tester configuration loaded",
        "applicationName": t["applicationName"], "version": t["version"],
        "testModes": [m["mode"] for m in t["testModes"]], "cameraModels": len(cams),
        "channels": sum(len(c["channelConfiguration"]) for c in cams),
        "versions": {"backend": "fake-backend 1.0", "bitfile": "NI1487 v10.0.0"},
    }


async def backend(payload: bytes, reply: str | None):
    global count
    count += 1
    print(f"request {count}: {len(payload)} bytes, reply to {reply}, mode {mode()}", flush=True)
    with open(os.path.join(args.record, f"request_{count}.json"), "wb") as f:
        f.write(payload)
    m = mode()
    if not reply or m == "silent":
        return
    if m == "none":
        await deliver(reply, b"", b"NATS/1.0 503\r\n\r\n")
    elif m == "error":
        await deliver(reply, json.dumps({"status": "error", "message": "Bit file not found on the bench PC"}).encode())
    elif m == "text":
        await deliver(reply, b"loaded")
    else:
        try:
            body = summary(payload)
            known.clear()
            known.update(frame_counts(payload))
            image_sizes.clear()
            VC_NAMES.clear()
            image_sizes.update(vc_image_sizes(payload))
            streaming.clear()
            LOADED[:] = [True]
        except Exception as e:  # not a tester configuration
            body = {"status": "error", "message": f"invalid tester configuration: {e}"}
        await deliver(reply, json.dumps(body).encode())


def frame_counts(payload: bytes) -> dict:
    """VCs per (cameraModel, channel) of a tester configuration."""
    out = {}
    t = json.loads(payload)["cameraTester"]
    for m in t["testModes"]:
        for c in m["cameraModels"]:
            for ch in c.get("channelConfiguration", []):
                side = ch.get("input", ch)
                vcs = side.get("vcConfiguration") or ch.get("vcConfiguration") or [{}]
                out[(c.get("name", ""), side.get("channelName", ""))] = list(range(len(vcs)))
    return out


known = {}         # from the last tester configuration
image_sizes = {}   # (cameraModel, channel, vc number) → (width, height), from the last tester configuration
VC_NAMES = {}      # (cameraModel, channel, vc name) → vc number


def vc_image_sizes(payload: bytes) -> dict:
    """Image size per virtual channel, as Vision Studio picks it: debayer output, else the "Image" frame output."""
    out = {}
    t = json.loads(payload)["cameraTester"]
    for m in t["testModes"]:
        for c in m["cameraModels"]:
            for ch in c.get("channelConfiguration", []):
                side = ch.get("input", ch)
                for n, vc in enumerate(side.get("vcConfiguration") or ch.get("vcConfiguration") or []):
                    size = (vc.get("debayerConfiguration") or {}).get("imageSize") or {}
                    outs = (vc.get("frameInfo") or {}).get("frameOutput") or []
                    img = next((o for o in outs if str(o.get("name", "")).lower() == "image"), outs[0] if outs else {})
                    w, h = size.get("width") or img.get("xSize"), size.get("height") or img.get("ySize")
                    if w and h:
                        num = int(str(vc.get("virtualChannel", n)).upper().lstrip("VC") or n)
                        out[(c.get("name", ""), side.get("channelName", ""), num)] = (int(w), int(h))
                        VC_NAMES[(c.get("name", ""), side.get("channelName", ""), str(vc.get("name", "")))] = num
    return out


# ---- live image: the backend's shared memory (Windows: named file mapping; elsewhere a file in
# $VS_SHM_DIR or /dev/shm), 32-bit pixels 0xAARRGGBB (bytes B, G, R, A), no header.
LIVE = {"name": os.environ.get("VS_SHM_NAME", "Local\\SharedImageMemory"), "base": None, "w": 0, "h": 0, "mm": None, "tick": 0}


def live_frame(w: int, h: int, vc: int, ch_index: int = 0) -> bytearray:
    """R = x gradient, G = y gradient, B = 128 + 40 × VC + 50 × channel index: every pixel below row 40 is predictable."""
    blue = (128 + 40 * vc + 50 * ch_index) & 255
    tpl = bytearray(w * 4)
    for x in range(w):
        tpl[4 * x:4 * x + 4] = bytes((blue, 0, x * 255 // w, 255))
    out = bytearray(w * h * 4)
    for y in range(h):
        row = bytearray(tpl)
        row[1::4] = bytes([y * 255 // h]) * w
        out[y * w * 4:(y + 1) * w * 4] = row
    return out


MAPS = {}   # Windows: shared memory name → mmap


def publish_named(name: str, data: bytes):
    """Writes one frame to the shared memory `name` (Windows mapping, else a file in $VS_SHM_DIR or /dev/shm)."""
    if os.name == "nt":
        import mmap
        mm = MAPS.get(name)
        if mm is None or len(mm) != len(data):
            if mm is not None:
                mm.close()
            mm = MAPS[name] = mmap.mmap(-1, len(data), tagname=name)
        mm.seek(0)
        mm.write(data)
    else:
        path = os.path.join(os.environ.get("VS_SHM_DIR", "/dev/shm"), name.replace("\\", "_"))
        with open(path + ".tmp", "wb") as f:
            f.write(data)
        os.replace(path + ".tmp", path)


def live_publish(data: bytes):
    publish_named(LIVE["name"], data)


# ---- camera wall (vision.channel.selection): one shared memory per chosen channel, named
# <shared memory>_<cameraModel>_<channel>, same layout; each gets its own test pattern.
WALL = {}   # (cameraModel, channel) → {"name", "base", "w", "h"}
SELECTIONS = []   # every selection received, for the tests


def select_channels(cam: str, channels: list):
    for key in [k for k in WALL if k[0] == cam]:
        del WALL[key]
    chans = list(dict.fromkeys(k[1] for k in image_sizes if k[0] == cam))
    for ch in channels:
        w, h = image_sizes.get((cam, ch, 0), (640, 480))
        base = live_frame(w, h, 0, chans.index(ch) if ch in chans else 0)
        WALL[(cam, ch)] = {"name": f"{LIVE['name']}_{cam}_{ch}", "base": base, "w": w, "h": h}
        publish_named(WALL[(cam, ch)]["name"], base)


def show_image(cam: str, ch: str, vc: int):
    w, h = image_sizes.get((cam, ch, vc), (640, 480))
    chans = list(dict.fromkeys(k[1] for k in image_sizes if k[0] == cam))      # the camera's channels, in tester order
    LIVE.update(base=live_frame(w, h, vc, chans.index(ch) if ch in chans else 0), w=w, h=h)
    live_publish(LIVE["base"])


def with_bar(base: bytes, w: int, h: int, tick: int) -> bytearray:
    frame = bytearray(base)
    x0 = (tick * 16) % max(1, w - 24)
    bar = b"\xff" * (24 * 4)
    for y in range(min(40, h)):
        frame[(y * w + x0) * 4:(y * w + x0 + 24) * 4] = bar
    return frame


async def animate_live():
    """A white bar moving along the top 40 rows, 10 times a second, so the live view visibly moves."""
    while True:
        await asyncio.sleep(0.1)
        LIVE["tick"] += 1
        targets = list(WALL.values())
        if LIVE["base"] is not None:
            targets.append({"name": LIVE["name"], "base": LIVE["base"], "w": LIVE["w"], "h": LIVE["h"]})
        for t in targets:
            try:
                publish_named(t["name"], with_bar(t["base"], t["w"], t["h"], LIVE["tick"]))
            except OSError:
                pass


def logical(subject: str) -> str | None:
    """xyz.channel.connect → vision.channel.connect when --topic xyz; None for anything else."""
    return "vision." + subject[len(args.topic) + 1:] if subject.startswith(args.topic + ".") else None


async def command(subject: str, payload: bytes, reply: str | None, wire: str | None = None):
    # recorded as sent; the health check (at start-up and every 5 minutes) in a file of its own
    log_name = "health.jsonl" if subject == "vision.healthCheck" else "commands.jsonl"
    with open(os.path.join(args.record, log_name), "a", encoding="utf-8") as f:
        f.write(json.dumps({"subject": wire or subject, "payload": json.loads(payload or b"null")}) + "\n")
    print(f"command {subject}: {payload.decode(errors='replace')[:200]}", flush=True)
    m = mode()
    if not reply or m == "silent":
        return
    if m == "none":
        await deliver(reply, b"", b"NATS/1.0 503\r\n\r\n")
        return
    p = json.loads(payload)
    bad = m == "error"
    if subject == "vision.channel.connect":
        names = p.get("channelNames", [])
        if bad:
            body = json.dumps({"code": 500, "data": {"status": "camera not found"}})
        else:
            for n in names:
                streaming[(p.get("cameraModels", ""), n)] = {"counter": 0, "t0": time.monotonic(),
                                                             "vcs": known.get((p.get("cameraModels", ""), n), [0])}
            data = {"cameraModels": p.get("cameraModels"), "channelNames": names, "status": "connected",
                    "first frame": [round(123.94 + 0.09 * i, 2) for i in range(len(names))]}
            body = '{"code":200,{"data":' + json.dumps(data) + "}}"   # malformed, as in the specification
    elif subject in ("vision.channel.getFirstFrame", "vision.channel.getVoltage", "vision.channel.getCurrent"):
        key, value = {"vision.channel.getFirstFrame": ("first frame", 123.9), "vision.channel.getVoltage": ("voltage", 9.73),
                      "vision.channel.getCurrent": ("current", 0.73)}[subject]
        data = {"cameraModel": p.get("cameraModel"), "channelName": p.get("channelName")}
        body = json.dumps({"code": 500, "data": {**data, "status": "no power supply"}} if bad else {"code": 200, "data": {**data, key: value}})
    elif subject == "vision.channel.sendI2CFile":
        found = os.path.isfile(p.get("filepath", ""))
        # as specified for the Camera Flashing window: {"completed":true,"Response":[44]}
        body = json.dumps({"completed": True, "Response": [44]} if found and not bad
                          else {"completed": False, "Response": [], "message": "I2C NACK" if bad else "file not found"})
    elif subject == "vision.channel.fusaCheck":
        rule = p.get("reaction_analyzer_config") or {}
        failed = "fail" in str(rule.get("faultName", "")).lower()
        body = json.dumps({"code": 500, "message": "worker not running"} if bad else
                          {"fusa_time": 37 if failed else 22, "status": "failed" if failed else "passed", "data": "DEBA", "code": 200})
    elif subject in ("vision.faultInjection.setEmbeddedLineFault", "vision.faultInjection.setI2CFault"):
        body = json.dumps({"error": "fault injection not available"} if bad else {})
    elif subject == "vision.errorInfo.frameErrorMonitoring":
        ch = p.get("channel", "")
        n = 3 if ch == "Front" else 1
        rows = [{"timeStamp": f"2026-07-30T11:34:{33 + i:02d}.465Z", "Error": ["CRC Error:", "Frame Drop:", "Line Count Error"][i % 3],
                 "Message": f"{26 + i} ocurrencies in the last second"} for i in range(n)]
        body = json.dumps({"Reply Data": rows, "channel": ch, "cameraModel": p.get("cameraModel")})
    elif subject == "vision.channel.frameInfo":
        key = (p.get("cameraModel", ""), p.get("channelName", ""))
        if bad:
            body = json.dumps({"code": 500, "message": "frame worker not running"})
        elif key not in known:
            body = json.dumps({"code": 404, "message": f"unknown camera model / channel {key[0]}/{key[1]}"})
        else:
            body = json.dumps(frame_info(*key))
    elif subject == "vision.frameInfoAll":
        body = json.dumps({"code": 500, "message": "frame worker not running"} if bad else [frame_info(*k) for k in known])
    elif subject == "vision.i2cMonitorAll":
        stamp = time.strftime("%d-%m-%Y:%H:%M")
        body = json.dumps({"code": 500, "message": "I2C worker not running"} if bad else [
            {"i2c_cm": {"I2C Checking": [
                {"measurement_type": f"{ch}_Sensor Temperature", "measurement_value": round(35.6 + 0.4 * i, 1), "status": "Passed", "metadata": "{}"},
                {"measurement_type": f"{ch}_Supply Voltage", "measurement_value": 1.8, "status": "Passed", "metadata": "{}"}],
                "timestamp": stamp}, "cameraModel": cam, "channelName": ch}
            for i, (cam, ch) in enumerate(known)])
    elif subject == "vision.healthCheck":
        body = json.dumps({"application_active": not bad, "timestamp": time.strftime("%d-%m-%Y %H:%M:%S"), "healthy": not bad and bool(LOADED), "version": "2.4.0 (build 118)"})
    elif subject == "vision.stop":
        LOADED.clear()
        for cam in list(RUN_LOGS):          # Stop of the bench ends logging too
            await logging_command("vision.logging.startStop", {"cameraModel": cam, "Action": "stop"})
        body = json.dumps({"status": 500, "data": {"status": "not running"}} if bad else {"status": 200, "data": {"status": "stopped"}})
    elif subject == "vision.close":
        body = json.dumps({"status": 200, "data": {"status": "closed"}})
    elif subject == "vision.channel.flashFW":
        found = os.path.isfile(p.get("filepath", ""))
        if bad or not found:
            body = json.dumps({"status": "error", "message": "firmware file not found" if not bad else "flash failed"})
        else:
            body = json.dumps({"Camera Info": {"cameraModel": p.get("cameraModel"), "channelName": p.get("channelName")},
                               "Path": p.get("filepath"), "status": "flashing started"})
            asyncio.get_running_loop().create_task(flash_progress(os.path.getsize(p["filepath"])))
    elif subject == "vision.measurements.query_measurements":
        import re
        q = p.get("query", "")
        dev = re.search(r"device\s*=\s*'((?:[^']|'')*)'", q)
        rec = re.search(r"record\s*=\s*'((?:[^']|'')*)'", q)
        units = re.search(r"units\s*=\s*'((?:[^']|'')*)'", q)
        lim = re.search(r"LIMIT\s+(\d+)", q, re.I)
        if bad or not (dev and rec) or p.get("return_data") is not True:
            body = json.dumps({"status": "error", "message": "Binder Error: query not understood" if not bad else "Catalog Error: Table measurement_data does not exist"})
        else:
            pre = re.search(r"starts_with\(measurement_type,\s*'((?:[^']|'')*)'\)", q)
            body = json.dumps(log_rows(dev.group(1).replace("''", "'"), rec.group(1).replace("''", "'"), int(lim.group(1)) if lim else None,
                                       units.group(1).replace("''", "'") if units else None, pre.group(1).replace("''", "'") if pre else ""))
    elif subject == "vision.channel.selection":
        cam, chans = p.get("cameraModel", ""), [str(c) for c in p.get("channels", [])]
        SELECTIONS.append({"cameraModel": cam, "channels": chans})
        if bad:
            body = json.dumps({"status": "error", "message": "selection refused by the fake backend"})
        else:
            select_channels(cam, chans)
            body = json.dumps({"status": 200, "data": {"cameraModel": cam, "channels": chans, "status": "selection applied"}})
    elif subject == "vision.channel.frameGrab":
        if bad:
            body = json.dumps({"status": 500, "data": {"status": "no frame received"}})
        else:
            path = grab(p)
            body = json.dumps({"status": 200, "data": {"cameraModel": p.get("cameraModels"), "data": [{"channel": p.get("channelName"), "": path}]}})
    elif subject == "vision.show.imageDisplay":
        cam = p.get("cameraModel", p.get("cameraModels", ""))
        name = str(p.get("virtualChannel", ""))
        num = VC_NAMES.get((cam, p.get("channelName", ""), name))      # the VC's name (CTP UI), or vc0 / VC0
        if num is None:
            digits = name.lower().lstrip("vc")
            num = int(digits) if digits.isdigit() else 0
        if not bad:
            show_image(cam, p.get("channelName", ""), num)
        body = json.dumps({"status": 500, "data": {"status": "no such virtual channel"}} if bad
                          else {"status": 200, "data": {"status": "image display switched", "virtualChannel": p.get("virtualChannel")}})
    elif subject == "vision.image.refresh":
        path = grab({**p, "type": "Image", "path": os.path.join(args.record, "refresh")})
        body = json.dumps({"status": 500, "data": {"status": "no frame received"}} if bad else {"status": 200, "data": {"image": path}})
    elif subject in ("vision.image.getELInfo", "vision.image.saveEL"):
        if bad:
            body = json.dumps({"code": 500, "response": {"message": "no embedded line"}})
        elif subject == "vision.image.getELInfo":
            body = json.dumps({"code": 200, "response": {"channelName": p.get("channelName"), "cameraModel": p.get("cameraModels"),
                "EL_Response": [{"Name": "Frame Counter", "EL Data": "25", "Calculated Value": "A"},
                                {"Name": "Exposure, long", "EL Data": "0x01F4", "Calculated Value": "500 us"}],
                "EL Raw": [[2, 0]] + [[0, 0]] * 80 + [[7, 8]],
                "Bitwise Monitoring": [{"Name": "Ci", "Hex Value": "AD", "Binary Value": "00-0-01111", "Errors": ["fr"]},
                                       {"Name": "Status", "Hex Value": "00", "Binary Value": "00000000", "Errors": []}]}})
        else:
            body = json.dumps({"code": 200, "response": {"channelName": p.get("channelName"), "cameraModel": p.get("cameraModel"),
                "EL_Response": [{"Name": "Temp", "EL Data": "0A0D"}], "EL Raw": [[0, 4]]}})
    elif subject in ("vision.channel.powerEnable", "vision.channel.powerDisable"):
        what = "enabled" if subject.endswith("Enable") else "disabled"
        body = json.dumps({"code": 500, "data": {"response": "no power supply"}} if bad
                          else {"code": 200, "data": {"response": f"power {what} sucessfully"}})
    elif subject == "vision.channel.sendI2C":
        out = []
        for t in p.get("i2c", []):
            n = int(t.get("number_of_bits_to_read") or 0) if t.get("operation") == "Read" else 0
            out.append({"mode": str(t.get("operation", "")).lower(), "mask": "", "expectation": "", "response": [55 + i for i in range(n)], "name": t.get("name", "")})
        body = json.dumps({"status": "error", "message": "I2C NACK"} if bad else {"response": out})
    elif subject.startswith("vision.logging."):
        status = "Failed" if bad else "Done"
        code = 500 if bad else 200
        extra = "" if bad else await logging_command(subject, p)
        body = f'"status": {code},\n  "data": {{\n    "cameraModel": {json.dumps(p.get("cameraModel"))},\n    "status": "{status}"{extra}\n  }}\n}}'
    elif subject == "vision.set.pulse.configuration":
        c = p.get("Pulse Configuration Cluster", {})
        ok = not bad and c.get("T_High_0.1us", 0) > 0 and c.get("T_Low_0.1us", 0) > 0 and len(c.get("GPIO_Settings", {}).get("Output_Enable", [])) == 12
        body = json.dumps({"Valid Config": ok})
    else:  # i2cCheck, start / stop pulse
        body = json.dumps({"status": "error", "message": "channel not connected"} if bad else {"status": "ok"})
    await deliver(reply, body.encode())


RUN_LOGS = {}      # camera model → fake_duckdb_log.RunLog while logging is on


async def logging_command(subject: str, p: dict) -> str:
    """Start logging: a new run folder with DuckDB files; its path goes into the reply as "logFolder". Stop ends the files."""
    from fake_duckdb_log import RunLog
    cam, action = str(p.get("cameraModel") or ""), str(p.get("Action") or "").lower()
    loop = asyncio.get_running_loop()
    if action in ("start", "stop") and cam in RUN_LOGS:
        old = RUN_LOGS.pop(cam)
        if await loop.run_in_executor(None, old.remove, cam):
            await loop.run_in_executor(None, old.stop)
            print(f"logging stopped: {old.folder} ({len(old.files)} file(s))", flush=True)
    if action == "start":
        root = args.log_root or os.path.join(args.record, "log", "test")
        name, _, n = args.log_vcs.partition("=")
        chans = [(cam, ch, list(range(int(n))) if f"{cam}/{ch}" == name else vcs or [0]) for (c, ch), vcs in known.items() if c == cam] or [(cam or "Log", "CH0", [0])]
        run = next(iter(RUN_LOGS.values()), None)     # another camera model logs: this one goes into the same files
        if run:
            await loop.run_in_executor(None, run.add, chans)
        else:
            run = RunLog(root, cam or "Log", chans, args.log_split_kb * 1024, mode=mode)
        RUN_LOGS[cam] = run
        print(f"logging started: {cam} in {run.folder}", flush=True)
        return f',\n    "logFolder": {json.dumps(run.folder)}'
    if action in ("pause", "resume") and cam in RUN_LOGS:
        RUN_LOGS[cam].pause(action == "pause")
    return ""


LOADED = []        # a tester was loaded (healthCheck "healthy"); cleared by vision.stop


async def flash_progress(total: int):
    """vision.cameraflash.progress every 0.3 s in 5 steps, then vision.cameraflash.complete."""
    await asyncio.sleep(0.3)
    for i in range(1, 6):
        written = total * i // 5
        await deliver(f"{args.topic}.cameraflash.progress", json.dumps({"number_of_bytes _written": written,
            "error_status": {"status": False, "code": 0, "source": ""}, "total_byte": total, "read_response": [45, 78]}).encode())
        await asyncio.sleep(0.3)
    await deliver(f"{args.topic}.cameraflash.complete", json.dumps({"completed?": True, "bytes_written": total}).encode())


STARTED = time.time()
REGISTERS = [("FRAME_COUNTER", "0x6D 0x81 0xC0", "0x33", "Passed", 109, [129, 192]),
             ("DES GMSL2 LINK LOCK STATUS", "0x51 0x0 0x13", "0xDA", "Passed", 81, [0, 19]),
             ("SER VDD OV ERR Link A", "0x81 0x0 0x9", "0x35", "Failed", 129, [0, 9])]
COUNTERS = [("SER DECODING ERROR", "0x81 0x0 0x1B", "0x0"), ("DES CRC ERROR", "0x51 0x0 0x22", "0x2")]
SENSORS = [("PMIC_TEMP", 41.0, None), ("IMAGER_TEMP", 55.0, {"Min Limit": -40, "Max Limit": 105, "Description": "IMAGER_TEMP"})]


GRABS = {"n": 0}


def write_bmp(path: str, w: int = 320, h: int = 240, seed: int = 0):
    """A 24-bit BMP test pattern: colour gradient, a white grid and a moving bar."""
    import struct
    row = (w * 3 + 3) & ~3
    data = bytearray()
    for y in range(h - 1, -1, -1):                       # BMP rows are bottom-up
        line = bytearray()
        for x in range(w):
            grid = x % 40 == 0 or y % 40 == 0
            bar = (x + seed * 16) % w < 12
            r, g, b = (255, 255, 255) if grid else (255, 220, 0) if bar else (x * 255 // w, y * 255 // h, 160)
            line += bytes((b, g, r))
        data += line + b"\0" * (row - w * 3)
    head = struct.pack("<2sIHHI", b"BM", 54 + len(data), 0, 0, 54) + struct.pack("<IiiHHIIiiII", 40, w, h, 1, 24, 0, len(data), 2835, 2835, 0, 0)
    with open(path, "wb") as f:
        f.write(head + data)


def grab(p: dict) -> str:
    folder = p.get("path") or "."
    os.makedirs(folder, exist_ok=True)
    GRABS["n"] += 1
    cam, ch = p.get("cameraModels", ""), p.get("channelName", "")
    if p.get("type") == "Raw_BigEndian":
        path = os.path.join(folder, f"{cam}-{ch} ({GRABS['n']}).bin")
        with open(path, "wb") as f:
            f.write(bytes(range(256)) * 8)
    else:
        path = os.path.join(folder, f"{cam}-{ch} ({GRABS['n']}).bmp")
        write_bmp(path, seed=GRABS["n"])
    return path


def log_rows(device: str, record: str, limit, units: str | None = None, prefix: str = ""):
    """
    Newest first: one cycle per second since the fake started (at least 120 cycles). Like the real log, a query by
    channel alone brings the rows of every camera model with a channel of that name; the second model's
    temperatures are 100 °C higher and its frame rate is 15, so a mix-up shows.
    """
    models = [c for (c, ch) in known if ch == device and f"{c}_{device}_".startswith(prefix)] or ([] if prefix else ["Log"])
    cams = [c for (c, ch) in known if ch == device]
    parts = [model_rows(m, device, record, limit, units, cams.index(m) if m in cams else 0) for m in models]
    rows = sorted((r for p in parts for r in p), key=lambda r: r["timestamp"], reverse=True) if len(parts) > 1 else [r for p in parts for r in p]
    for i, r in enumerate(rows):
        r["row_counter"] = 2000000 - i
    return rows[:limit] if limit else rows


def model_rows(model: str, device: str, record: str, limit, units: str | None, nth: int):
    import math
    now = time.time()
    cycles = max(120, int(now - STARTED))
    rows = []
    for c in range(cycles):
        t = now - c
        ts = time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(t)) + f".{int((t % 1) * 1e6):06d}"
        base = {"uuid": "", "timestamp": ts, "socket_id": 0, "dut_id": device, "device": device, "serial_number": "",
                "attachments": "", "record": record, "measurement_template": "", "units": ""}
        if record == "I2C_RegisterMonitor":
            for name, cmd, resp, status, slave, regs in REGISTERS:
                rows.append({**base, "measurement_type": f"{model}_{device}_{name.replace(' ', '_')}_None", "measurement_value": int(resp, 16),
                             "status": status, "metadata": json.dumps({"command": cmd, "response": resp, "config": {
                                 "Mode": "Read", "Slave Address": slave, "Register(s)": regs, "Mask": 0, "Expectation": 0,
                                 "Error String": name, "Link Options": "None", "Bit Mode": "16-Bit", "Read Bytes": 1}})})
        elif record == "I2C_Error_Count":
            for name, cmd, resp in COUNTERS:
                rows.append({**base, "measurement_type": f"{model}_{device}_{name.replace(' ', '_')}_None", "measurement_value": int(resp, 16) + (cycles - c) // 30,
                             "status": "Passed", "metadata": {"command": cmd, "response": resp, "config": {"Error Description": name}}})
        elif record == "I2C_Temperature":
            for name, base_t, conf in SENSORS:
                v = round(base_t + 3 * math.sin((t - STARTED) / 20) + 100 * nth, 2)
                meta = {"command": "0x35 0x10", "response": hex(int(v))}
                if conf:
                    meta["config"] = conf
                rows.append({**base, "measurement_type": f"{model}_{device}_{name}", "measurement_value": v, "units": "C",
                             "status": "Passed", "metadata": json.dumps(meta)})
        elif record == "Frame_Measurement":
            fps = round((29.9 if not nth else 15) + 0.2 * math.sin((t - STARTED) / 7), 2)
            meta = json.dumps({"Height": 960, "Width": 1280, "FPS": fps, "VC": 0, "Frame Counter": cycles - c, "EL Frame Counter": cycles - c,
                               "timestamp": c, "timestamp_rel": ts, "Width Error": False, "Height Error": False, "FPS Error": False, "log?": False})
            for sig, val, unit in (("FPS", fps, "FrameRate"), ("Height", 960, "Height"), ("Width", 1280, "Width"),
                                   ("Frame Counter", cycles - c, "FPGACounter"), ("EL Frame Counter", cycles - c, "ELCounter")):
                if units is None or unit == units:
                    rows.append({**base, "measurement_type": f"{model}_{device}_{sig}", "measurement_value": val,
                                 "units": unit, "status": "Passed", "metadata": meta})
        elif record == "I2C_Transaction":
            meta = {"slave address": 52, "registers": [31, 65], "read data": 5 + c % 3, "mode": "Read",
                    "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(t)) + f".{int((t % 1) * 1e6):06d}Z",
                    "raw_data": [{"Start Flag": True, "End Flag": False, "Data": 582, "Data Lenght": 12, "Event": 1, "Error": 0, "timestamp": 11}]}
            rows.append({**base, "measurement_type": f"{model}_{device}_I2C_Transaction", "measurement_value": 0.0,
                         "status": "Skipped", "metadata": json.dumps(json.dumps(meta))})  # double-encoded
        if limit and len(rows) >= limit:
            break
    return rows[:limit] if limit else rows


def frame_info(cam: str, ch: str) -> dict:
    """The latest frame information of a channel: counting once it is connected, all zero before."""
    st = streaming.get((cam, ch))
    vcs = st["vcs"] if st else known.get((cam, ch), [0])
    n = st["counter"] if st else 0
    return {"cameraModel": cam, "channel": ch, "FrameInfo": [
        {"vc": vc, "fps": round(29.9 + (n % 5) * 0.03, 2) if st else 0, "frameCounter": n,
         "imageWidth": image_sizes.get((cam, ch, vc), (1920, 1563))[0] if st else 0,
         "imageHeight": image_sizes.get((cam, ch, vc), (1920, 1563))[1] if st else 0,
         "FrameDropCounter": 0, "BitRate": 1.0789 if st else 0} for vc in vcs]}


async def publish_frames():
    """Frame information for every connected channel, 30 times a second."""
    while True:
        await asyncio.sleep(1 / 30)
        for (cam, ch), st in list(streaming.items()):
            # from the time since connect: 30 frames a second also where the timer is coarse (Windows: ~15.6 ms)
            st["counter"] = max(st["counter"] + 1, int((time.monotonic() - st.get("t0", time.monotonic())) * 30))
            if mode() == "drops":   # mode file "drops": every channel loses a frame every 10th tick
                st["drops"] = st.get("drops", 0) + (1 if st["counter"] % 10 == 0 else 0)
            msg = {"cameraModel": cam, "channel": ch, "FrameInfo": [
                {"vc": vc, "fps": round(29.9 + (st["counter"] % 5) * 0.03, 2), "frameCounter": st["counter"], "imageWidth": 1920,
                 "imageHeight": 1563, "FrameDropCounter": st.get("drops", 0), "BitRate": 1.0789} for vc in st["vcs"]]}
            await deliver(f"{args.topic}.frameInfo.{cam}.{ch}", json.dumps(msg).encode())


async def client(reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
    info = {"server_id": "FAKE", "server_name": "fake-nats", "version": "2.10.0", "proto": 1, "headers": True,
            "max_payload": 64 * 1024 * 1024, "host": "127.0.0.1", "port": args.port}
    writer.write(f"INFO {json.dumps(info)}\r\n".encode())
    await writer.drain()
    print(f"client connected from {writer.get_extra_info('peername')}", flush=True)
    try:
        while True:
            line = (await reader.readline()).decode().rstrip("\r\n")
            if not line:
                if reader.at_eof():
                    break
                continue
            op, *rest = line.split(" ")
            op = op.upper()
            if op == "PING":
                writer.write(b"PONG\r\n"); await writer.drain()
            elif op in ("PONG", "CONNECT"):
                pass
            elif op == "SUB":
                subs.append((writer, rest[0], rest[-1]))
                print(f"SUB {rest[0]}", flush=True)
            elif op == "UNSUB":
                subs[:] = [s for s in subs if not (s[0] is writer and s[2] == rest[0])]
            elif op in ("PUB", "HPUB"):
                if op == "PUB":
                    subject, reply, size = (rest[0], rest[1], int(rest[2])) if len(rest) == 3 else (rest[0], None, int(rest[1]))
                    hdr = 0
                else:
                    subject, reply, hdr, size = (rest[0], rest[1], int(rest[2]), int(rest[3])) if len(rest) == 4 else (rest[0], None, int(rest[1]), int(rest[2]))
                data = await reader.readexactly(size + 2)
                payload = data[hdr:size]
                name = logical(subject)
                if name == SUBJECT:
                    await backend(payload, reply)
                elif name in COMMANDS:
                    await command(name, payload, reply, subject)
                else:
                    await deliver(subject, payload)
    except (ConnectionError, asyncio.IncompleteReadError):
        pass
    finally:
        subs[:] = [s for s in subs if s[0] is not writer]
        writer.close()


async def main():
    server = await asyncio.start_server(client, "127.0.0.1", args.port)
    print(f"fake NATS on 127.0.0.1:{args.port}", flush=True)
    asyncio.get_running_loop().create_task(publish_frames())
    asyncio.get_running_loop().create_task(animate_live())
    async with server:
        await server.serve_forever()

asyncio.run(main())
