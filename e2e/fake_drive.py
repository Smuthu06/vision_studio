"""A stand-in for the Google Drive API v3 and Google's token endpoint, for the Config Manager e2e.

Implements what src-tauri/src/drive.rs uses: JWT-bearer sign-in, files.get / list (q = '<id>' in
parents and trashed = false, paged 3 at a time so paging is exercised), folder create, resumable
upload (create and update), alt=media download, export (text/csv) and trash. The JWT's RS256
signature is checked against the service account's public key.

Usage: python e2e/fake_drive.py <port> <public key PEM> [<client_email> [<camera config sheet .xlsx>]]
With the .xlsx: Google Sheet SHARED_SHEET (shared with the service account, export as .xlsx) and
/spreadsheets/d/PUBLIC_SHEET/export?format=xlsx (an "Anyone with the link" sheet); any other public
id answers with a sign-in page, as Google does.
GET /_state returns every item (for the test's checks).
"""
import base64
import itertools
import json
import re
import sys
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding

PORT = int(sys.argv[1])
PUBLIC = serialization.load_pem_public_key(open(sys.argv[2], "rb").read())
EMAIL = sys.argv[3] if len(sys.argv) > 3 else "vision@ctp.iam.gserviceaccount.com"
TOKEN = "tok-" + str(int(time.time()))
FOLDER = "application/vnd.google-apps.folder"
SHEET = "application/vnd.google-apps.spreadsheet"
PAGE = 3
lock = threading.Lock()
ids = itertools.count(1)
items = {"ROOT": {"id": "ROOT", "name": "Configuration", "mimeType": FOLDER, "parents": ["SHARED"], "trashed": False, "content": b""}}
sessions = {}
XLSX = open(sys.argv[4], "rb").read() if len(sys.argv) > 4 else b""
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
SHARED_SHEET = "1SharedSheetForTheConfigManager0001"
PUBLIC_SHEET = "1PublicSheetAnyoneWithTheLink000002"
if XLSX:
    items[SHARED_SHEET] = {"id": SHARED_SHEET, "name": "Camera_Config_Sheet", "mimeType": SHEET, "parents": ["OTHER"], "trashed": False, "content": XLSX}


def now():
    return time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())


def b64d(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def meta(it):
    out = {k: it[k] for k in ("id", "name", "mimeType", "parents")}
    out["modifiedTime"] = it.get("modifiedTime", now())
    out["webViewLink"] = f"https://drive.google.com/fake/{it['id']}"
    out["trashed"] = it["trashed"]
    if it["mimeType"] != FOLDER:
        out["size"] = str(len(it["content"]))
    return out


def trashed(it):
    """Trashed itself or inside a trashed folder."""
    while it:
        if it["trashed"]:
            return True
        it = items.get(it["parents"][0]) if it["parents"] else None
    return False


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body=b"", ctype="application/json", headers=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def err(self, code, msg):
        self.send(code, {"error": {"code": code, "message": msg}})

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(n) if n else b""

    def authed(self):
        if self.headers.get("Authorization") != f"Bearer {TOKEN}":
            self.err(401, "Request had invalid authentication credentials.")
            return False
        return True

    def route(self, method):
        u = urllib.parse.urlparse(self.path)
        q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        p = u.path
        if p == "/_state" and method == "GET":
            with lock:
                return self.send(200, [dict(meta(i), content=i["content"].decode("utf-8", "replace") if i["mimeType"] != FOLDER else None, gone=trashed(i)) for i in items.values()])
        if p == "/token" and method == "POST":
            f = {k: v[0] for k, v in urllib.parse.parse_qs(self.body().decode()).items()}
            if f.get("grant_type") != "urn:ietf:params:oauth:grant-type:jwt-bearer":
                return self.send(400, {"error": "unsupported_grant_type"})
            try:
                h, c, s = f["assertion"].split(".")
                PUBLIC.verify(b64d(s), f"{h}.{c}".encode(), padding.PKCS1v15(), hashes.SHA256())
                claims = json.loads(b64d(c))
                assert json.loads(b64d(h))["alg"] == "RS256"
                assert claims["iss"] == EMAIL and "auth/drive" in claims["scope"] and claims["exp"] > time.time()
                assert claims["aud"] == f"http://127.0.0.1:{PORT}/token"
            except Exception as e:  # noqa: BLE001
                return self.send(400, {"error": "invalid_grant", "error_description": f"Invalid JWT: {e}"})
            return self.send(200, {"access_token": TOKEN, "expires_in": 3599, "token_type": "Bearer"})
        m = re.fullmatch(r"/spreadsheets/d/([\w-]+)/export", p)
        if m and method == "GET":
            if m.group(1) == PUBLIC_SHEET and q.get("format") == "xlsx" and XLSX:
                return self.send(200, XLSX, XLSX_MIME)
            return self.send(200, b"<html><body>Sign in - Google Accounts</body></html>", "text/html")
        if not self.authed():
            return
        if "supportsAllDrives" not in q and not p.startswith("/upload/session/") and not p.endswith("/export"):
            return self.err(400, "supportsAllDrives missing (Shared drive items would not be found)")
        with lock:
            m = re.fullmatch(r"/upload/session/(\w+)", p)
            if m and method == "PUT":
                s = sessions.pop(m.group(1), None)
                if not s:
                    return self.err(404, "upload session expired")
                data = self.body()
                if s.get("update"):
                    it = items[s["update"]]
                    it["content"] = data
                    it["modifiedTime"] = now()
                    return self.send(200, meta(it))
                md = s["meta"]
                parent = md["parents"][0]
                if parent not in items or trashed(items[parent]):
                    return self.err(404, f"File not found: {parent}.")
                fid = f"F{next(ids)}"
                items[fid] = {"id": fid, "name": md["name"], "mimeType": md.get("mimeType") or s["ctype"], "parents": [parent], "trashed": False, "content": data, "modifiedTime": now()}
                return self.send(200, meta(items[fid]))
            if p == "/upload/drive/v3/files" and method == "POST" and q.get("uploadType") == "resumable":
                sid = f"S{next(ids)}"
                sessions[sid] = {"meta": json.loads(self.body() or b"{}"), "ctype": self.headers.get("X-Upload-Content-Type", "application/octet-stream")}
                return self.send(200, b"", headers={"Location": f"http://127.0.0.1:{PORT}/upload/session/{sid}"})
            m = re.fullmatch(r"/upload/drive/v3/files/(\w+)", p)
            if m and method == "PATCH" and q.get("uploadType") == "resumable":
                if m.group(1) not in items:
                    return self.err(404, "File not found")
                sid = f"S{next(ids)}"
                sessions[sid] = {"update": m.group(1)}
                return self.send(200, b"", headers={"Location": f"http://127.0.0.1:{PORT}/upload/session/{sid}"})
            if p == "/drive/v3/files" and method == "GET":
                mq = re.fullmatch(r"'(.+)' in parents and trashed = false", q.get("q", ""))
                if not mq or q.get("corpora") != "allDrives" or q.get("includeItemsFromAllDrives") != "true":
                    return self.err(400, f"unexpected query {q}")
                parent = mq.group(1).replace("\\'", "'")
                kids = sorted((i for i in items.values() if parent in i["parents"] and not i["trashed"]), key=lambda i: (i["mimeType"] != FOLDER, i["name"]))
                start = int(q.get("pageToken") or 0)
                page = kids[start:start + PAGE]
                out = {"files": [meta(i) for i in page]}
                if start + PAGE < len(kids):
                    out["nextPageToken"] = str(start + PAGE)
                return self.send(200, out)
            if p == "/drive/v3/files" and method == "POST":
                md = json.loads(self.body())
                parent = md["parents"][0]
                if parent not in items:
                    return self.err(404, f"File not found: {parent}.")
                fid = f"D{next(ids)}"
                items[fid] = {"id": fid, "name": md["name"], "mimeType": md["mimeType"], "parents": [parent], "trashed": False, "content": b"", "modifiedTime": now()}
                return self.send(200, meta(items[fid]))
            m = re.fullmatch(r"/drive/v3/files/(\w+)(/export)?", p)
            if m:
                it = items.get(m.group(1))
                if not it or (method != "PATCH" and trashed(it)):
                    return self.err(404, f"File not found: {m.group(1)}.")
                if m.group(2):
                    if it["mimeType"] != SHEET:
                        return self.err(400, "Export only supports Docs Editors files.")
                    if q.get("mimeType") == XLSX_MIME and it["content"][:2] == b"PK":
                        return self.send(200, it["content"], XLSX_MIME)
                    if q.get("mimeType") != "text/csv":
                        return self.err(400, "unsupported export type")
                    return self.send(200, it["content"], "text/csv")
                if method == "GET" and q.get("alt") == "media":
                    if it["mimeType"] in (FOLDER, SHEET):
                        return self.err(403, "Only files with binary content can be downloaded.")
                    return self.send(200, it["content"], "application/octet-stream")
                if method == "GET":
                    return self.send(200, meta(it))
                if method == "PATCH":
                    md = json.loads(self.body() or b"{}")
                    if "trashed" in md:
                        it["trashed"] = bool(md["trashed"])
                    return self.send(200, meta(it))
        return self.err(404, f"no route {method} {p}")

    def do_GET(self):
        self.route("GET")

    def do_POST(self):
        self.route("POST")

    def do_PUT(self):
        self.route("PUT")

    def do_PATCH(self):
        self.route("PATCH")


ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
