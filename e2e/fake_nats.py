"""A small NATS server for the tests: enough of the NATS client protocol for request/reply
(INFO, CONNECT, PING/PONG, SUB/UNSUB, PUB/HPUB → MSG/HMSG), plus a built-in vision backend
that answers on vision.loadTesterConfig.

    python e2e/fake_nats.py --port 14222 --record <dir> [--mode-file <file>]

The backend's behaviour is read from --mode-file before every request (default "ok"):
    ok        reply {"status": "ok", ...} with a summary of the tester configuration
    error     reply {"status": "error", "message": ...}
    text      reply with plain text (not JSON)
    silent    no reply (the client times out)
    none      no responder (NATS 503 status, "no responders")
Each received payload is written to <record>/request_<n>.json.
"""
import argparse, asyncio, json, os

SUBJECT = "vision.loadTesterConfig"
ap = argparse.ArgumentParser()
ap.add_argument("--port", type=int, default=14222)
ap.add_argument("--record", required=True)
ap.add_argument("--mode-file")
args = ap.parse_args()
os.makedirs(args.record, exist_ok=True)

subs = []          # (writer, subject, sid)
count = 0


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
        if not matches(pat, subject):
            continue
        if headers is None:
            w.write(f"MSG {subject} {sid} {len(payload)}\r\n".encode() + payload + b"\r\n")
        else:
            w.write(f"HMSG {subject} {sid} {len(headers)} {len(headers) + len(payload)}\r\n".encode() + headers + payload + b"\r\n")
        await w.drain()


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
        except Exception as e:  # not a tester configuration
            body = {"status": "error", "message": f"invalid tester configuration: {e}"}
        await deliver(reply, json.dumps(body).encode())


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
    async with server:
        await server.serve_forever()

asyncio.run(main())
