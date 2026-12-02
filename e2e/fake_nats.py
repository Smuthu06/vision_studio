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
"""
import argparse, asyncio, json, os

SUBJECT = "vision.loadTesterConfig"
COMMANDS = {"vision.channel.connect", "vision.logging.startStop", "vision.logging.pauseResume", "vision.channel.i2cCheck",
            "vision.start.pulse", "vision.stop.pulse", "vision.set.pulse.configuration",
            "vision.channel.getFirstFrame", "vision.channel.getvoltage", "vision.channel.getCurrent",
            "vision.channel.sendI2CFile", "vision.channel.sendI2C", "vision.channel.powerEnable", "vision.channel.powerDisable"}
ap = argparse.ArgumentParser()
ap.add_argument("--port", type=int, default=14222)
ap.add_argument("--record", required=True)
ap.add_argument("--mode-file")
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
            streaming.clear()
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


async def command(subject: str, payload: bytes, reply: str | None):
    with open(os.path.join(args.record, "commands.jsonl"), "a", encoding="utf-8") as f:
        f.write(json.dumps({"subject": subject, "payload": json.loads(payload or b"null")}) + "\n")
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
                streaming[(p.get("cameraModels", ""), n)] = {"counter": 0, "vcs": known.get((p.get("cameraModels", ""), n), [0])}
            data = {"cameraModels": p.get("cameraModels"), "channelNames": names, "status": "connected",
                    "first frame": [round(123.94 + 0.09 * i, 2) for i in range(len(names))]}
            body = '{"code":200,{"data":' + json.dumps(data) + "}}"   # malformed, as in the specification
    elif subject in ("vision.channel.getFirstFrame", "vision.channel.getvoltage", "vision.channel.getCurrent"):
        key, value = {"vision.channel.getFirstFrame": ("first frame", 123.9), "vision.channel.getvoltage": ("voltage", 9.73),
                      "vision.channel.getCurrent": ("current", 0.73)}[subject]
        data = {"cameraModel": p.get("cameraModel"), "channelName": p.get("channelName")}
        body = json.dumps({"code": 500, "data": {**data, "status": "no power supply"}} if bad else {"code": 200, "data": {**data, key: value}})
    elif subject == "vision.channel.sendI2CFile":
        found = os.path.isfile(p.get("filepath", ""))
        code, status = (500, "Failed") if bad else (200, "Done") if found else (404, "file not found")
        body = json.dumps({"code": code, "data": {"cameraModel": p.get("cameraModel"), "channelName": p.get("channelName"), "status": status}})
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
        body = f'"status": {code},\n  "data": {{\n    "cameraModel": {json.dumps(p.get("cameraModel"))},\n    "status": "{status}"\n  }}\n}}'
    elif subject == "vision.set.pulse.configuration":
        c = p.get("Pulse Configuration Cluster", {})
        ok = not bad and c.get("T_High_0.1us", 0) > 0 and c.get("T_Low_0.1us", 0) > 0 and len(c.get("GPIO_Settings", {}).get("Output_Enable", [])) == 12
        body = json.dumps({"Valid Config": ok})
    else:  # i2cCheck, start / stop pulse
        body = json.dumps({"status": "error", "message": "channel not connected"} if bad else {"status": "ok"})
    await deliver(reply, body.encode())


async def publish_frames():
    """Frame information for every connected channel, 30 times a second."""
    while True:
        await asyncio.sleep(1 / 30)
        for (cam, ch), st in list(streaming.items()):
            st["counter"] += 1
            msg = {"cameraModel": cam, "channel": ch, "FrameInfo": [
                {"vc": vc, "fps": round(29.9 + (st["counter"] % 5) * 0.03, 2), "frameCounter": st["counter"], "imageWidth": 1920,
                 "imageHeight": 1563, "FrameDropCounter": 0, "BitRate": 1.0789} for vc in st["vcs"]]}
            await deliver(f"vision.frameInfo.{cam}.{ch}", json.dumps(msg).encode())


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
                if subject == SUBJECT:
                    await backend(payload, reply)
                elif subject in COMMANDS:
                    await command(subject, payload, reply)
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
    async with server:
        await server.serve_forever()

asyncio.run(main())
