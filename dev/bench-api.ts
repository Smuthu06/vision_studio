/**
 * The Vision Studio web API for `npm run dev` / `npm run preview` (Node), so the browser UI saves
 * into the configuration folders without building the native app – handy on Linux.
 * Same endpoints and rules as the native web mode (src-tauri/src/web.rs, projects.rs, ui_config.rs):
 *
 *   GET  /api/ui-config                     the Settings lists (ui_config.json)
 *   GET  /api/assistant-kb                  the bench's Assistant entries ([app] assistant_kb): {path, text | null, error}
 *   GET  /api/i2c-db[/<chip>]               the I2C Assistant's chips / one chip's registers ([app] register_db; needs Node 22.13 or later)
 *   PUT  /api/ui-config      {text, baseModified}            → 409 when changed meanwhile
 *   GET  /api/files/<kind>                  folder listing  (project, tester, sequence, bitfile, datalogger, i2c)
 *   GET  /api/files/<kind>/<name>           file text
 *   PUT  /api/files/<kind>/<name>[?overwrite=1]  {text}      project / tester / sequence only, this PC only
 *   GET  /api/nats                          NATS server, timeout ([nats]) and topic prefix ([Topic Name] topic)
 *   POST /api/nats/request   {subject, payload}  request/reply (vision.loadTesterConfig), this PC only
 *   GET  /api/nats/subscribe?subject=vision.frameInfo.<cm>.<ch|*>  server-sent events, this PC only
 *   GET  /api/image?path=<file>             an image the backend saved (bmp/png/jpg/gif/webp), this PC only
 *   GET  /api/shm?sizes=WxH,…               live image (shared memory) as width, height (u32 LE) + RGBA, this PC only;
 *                                           the dev server reads the Linux stand-in file $VS_SHM_DIR or /dev/shm/<name>
 *   GET  /api/manual/<code>                 user manual: <code>.html (+ images/, fonts/), else the PDF;
 *                                           /api/manual/video → video/getting_started.html
 *                                           ([app] manual_dir; falls back to docs/user manual/html)
 *
 * Folders come from the INI ([app] *_dir), resolved against the INI's folder:
 *   VS_INI=/path/to/vision-studio.ini npm run dev     – use that INI
 *   otherwise release/VisionStudio/vision-studio.ini  – the one build-linux.sh created, if any
 *   otherwise config/vision-studio.ini, resolved as if it were in release/VisionStudio/
 * so the dev server and the built app use the same folders (<repo>/configurations/… by default).
 */
import { connect, ErrorCode, type NatsConnection } from "nats";
import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { manualFor } from "../src/core/manuals";
import { REQUEST_SUBJECTS } from "../src/core/vision";

type Kind = "project" | "tester" | "sequence" | "bitfile" | "datalogger" | "i2c";
interface Folder { dir: string; ext: string; writable: boolean }

const DEFAULTS: Record<string, string> = {
  ui_config: "ui_config.json",
  assistant_kb: "assistant_kb.json",
  register_db: "i2c_registers.sqlite",
  project_dir: "configurations/project_configuration",
  tester_dir: "configurations/tester_configuration",
  sequence_dir: "configurations/sequence_configuration",
  bitfile_dir: "configurations/fpga_bitfile",
  datalogger_dir: "configurations/datalogger_configuration",
  i2c_dir: "configurations/i2c_configuration",
  manual_dir: "manual",
};
const MAX_BYTES = 32 * 1024 * 1024;

/** `[app]` keys of an INI file (comments with ; or #); other sections as "<section>.<key>". */
function readIni(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  let section = "";
  for (const raw of fs.readFileSync(file, "utf8").replace(/^﻿/, "").split(/\r?\n/)) {
    const line = raw.replace(/\s[;#].*$/, "").trim();
    if (!line || line.startsWith(";") || line.startsWith("#")) continue;
    const sec = /^\[(.+)\]$/.exec(line);
    if (sec) { section = sec[1].trim().toLowerCase(); continue; }
    const kv = /^([^=]+)=(.*)$/.exec(line);
    if (kv) out[(section === "app" ? "" : `${section}.`) + kv[1].trim().toLowerCase()] = kv[2].trim().replace(/^"(.*)"$/, "$1");
  }
  return out;
}

export function benchConfig(root: string) {
  const envIni = process.env.VS_INI ? path.resolve(process.env.VS_INI) : null;
  const built = path.join(root, "release/VisionStudio/vision-studio.ini");
  const ini = envIni ?? (fs.existsSync(built) ? built : path.join(root, "config/vision-studio.ini"));
  const base = envIni ? path.dirname(envIni) : path.join(root, "release/VisionStudio");
  const app = { ...DEFAULTS, ...(fs.existsSync(ini) ? readIni(ini) : {}) };
  const at = (v: string) => path.resolve(base, v);
  const folders: Record<Kind, Folder> = {
    project: { dir: at(app.project_dir), ext: ".json", writable: true },
    tester: { dir: at(app.tester_dir), ext: ".json", writable: true },
    sequence: { dir: at(app.sequence_dir), ext: ".json", writable: true },
    bitfile: { dir: at(app.bitfile_dir), ext: ".lvbitx", writable: false },
    datalogger: { dir: at(app.datalogger_dir), ext: ".json", writable: false },
    i2c: { dir: at(app.i2c_dir), ext: ".txt", writable: false },
  };
  // the built app has release/VisionStudio/manual; without a build use the repository's PDFs
  const manualDir = fs.existsSync(at(app.manual_dir)) ? at(app.manual_dir) : path.join(root, "docs/user manual/html");
  const topic = app["topic name.topic"] ?? "vision";
  if (!validTopic(topic)) console.warn(`  [Topic Name] topic = ${topic} is invalid (one word of letters, digits, - or _); using vision`);
  const nats = { url: app["nats.url"] || "nats://127.0.0.1:4222", timeoutMs: Number(app["nats.timeout_ms"]) || 5000,
    topic: validTopic(topic) ? topic : "vision" };
  const sharedMemory = app["image.shared_memory"] || "Local\\SharedImageMemory";
  return {
    appInfo: { supportUrl: /^https?:\/\/[A-Za-z0-9]/.test(app["help.support_url"] ?? "") ? app["help.support_url"] : "",
      backendPlatforms: (app["help.backend_platforms"] ?? "").split(",").map((x: string) => x.trim()).filter(Boolean) },
    nats, ini, base, uiConfig: at(app.ui_config), folders, manualDir, sharedMemory,
    // the bench's Assistant entries; without a built app the repository's starter file
    assistantKb: fs.existsSync(at(app.assistant_kb)) ? at(app.assistant_kb) : path.join(root, "config", app.assistant_kb), registerDb: at(app.register_db) };
}

/** The I2C Assistant's register database, as src-tauri/src/register_db.rs. */
async function registerDb(file: string, device: string | null): Promise<unknown> {
  if (!fs.existsSync(file)) return { path: file, devices: [], error: null, missing: true };
  const name = "node:sqlite";                       // not in older Node versions: only an error for this request
  const { DatabaseSync } = await import(/* @vite-ignore */ name) as typeof import("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  type Row = Record<string, string | number | null>;
  const all = (sql: string, ...x: string[]) => db.prepare(sql).all(...x) as Row[];
  const list = (s: unknown) => String(s ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  try {
    if (device === null) return { path: file, error: null, missing: false, devices: all("select d.*,(select count(*) from register r where r.device=d.device and not reserved) n from device d order by device").map((d) => ({
      device: d.device, vendor: d.vendor ?? "", role: d.role ?? "", document: d.document ?? "", status: d.status ?? "", regAddrBits: d.reg_addr_bits ?? 8,
      i2cWrite: list(d.i2c_write_addresses), i2c7bit: list(d.i2c_7bit_addresses), selectedBy: d.address_selected_by ?? "", registers: d.n })) };
    const fields = new Map<string, unknown[]>();
    for (const f of all("select * from field where device=? order by space,addr,msb desc", device)) {
      const k = `${f.space} ${f.addr}`;
      if (!fields.has(k)) fields.set(k, []);
      fields.get(k)!.push({ msb: f.msb, lsb: f.lsb, name: f.name ?? "", type: f.type, def: f.default_value, description: f.description ?? "", decode: f.decode ?? "", reserved: f.reserved === 1, review: f.review ?? "" });
    }
    const steps = all("select * from recipe_step where recipe_id in (select id from recipe where device=?) order by recipe_id,step", device);
    return {
      device,
      registers: all("select * from register where device=? order by space<>'main',space,addr", device).map((r) => ({ space: r.space, addr: r.addr, hex: r.addr_hex, name: r.name ?? "", reset: r.reset_hex, page: r.page,
        reserved: r.reserved === 1, block: r.block ?? "", portPaged: r.port_paged === 1, description: r.description ?? "", review: r.review ?? "", fields: fields.get(`${r.space} ${r.addr}`) ?? [] })),
      recipes: all("select * from recipe where device=? order by id", device).map((r) => ({ name: r.name, when: r.used_when ?? "", conditions: r.conditions ?? "", page: r.page, status: r.status ?? "",
        steps: steps.filter((s) => s.recipe_id === r.id).map((s) => ({ addr: s.addr_hex, value: s.value_hex, mask: s.mask_hex, note: s.note ?? "" })) })),
      rules: all("select text,page from rule where device=? order by rowid", device),
    };
  } finally { db.close(); }
}

const validName = (name: string, ext: string) =>
  name.length > ext.length && name.length <= 200 && name.toLowerCase().endsWith(ext) && !name.startsWith(".")
  && !name.endsWith(" ") && !/[/\\:*?"<>|\u0000-\u001f]/.test(name);

const mtime = (p: string) => { try { return Math.floor(fs.statSync(p).mtimeMs); } catch { return null; } };

function isLocal(req: IncomingMessage): boolean {
  const peer = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  const peerLocal = peer === "::1" || peer.startsWith("127.");
  const host = (req.headers.host ?? "").replace(/^\[([^\]]*)\].*$/, "$1").replace(/:\d+$/, "").toLowerCase();
  return peerLocal && ["localhost", "127.0.0.1", "::1"].includes(host);
}

function send(res: ServerResponse, status: number, body: unknown, type = "application/json") {
  res.statusCode = status;
  res.setHeader("Content-Type", type);
  res.setHeader("Cache-Control", "no-store");
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => { size += c.length; if (size > MAX_BYTES + 1024) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function writeAtomic(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, text.endsWith("\n") ? text : text + "\n");
  fs.renameSync(tmp, file);
}

function jsonError(text: string): string | null {
  try { JSON.parse(text); return null; } catch (e) { return (e as Error).message; }
}

/** Topic prefix rules of src-tauri/src/nats.rs: the editor writes "vision.…", the wire uses the INI's topic. */
const validTopic = (t: string) => /^[A-Za-z0-9_-]{1,64}$/.test(t);
const toWire = (topic: string, s: string) => (s.startsWith("vision.") ? `${topic}.${s.slice(7)}` : s);
const fromWire = (topic: string, s: string) => (s.startsWith(`${topic}.`) ? `vision.${s.slice(topic.length + 1)}` : s);
type NatsCfg = { url: string; timeoutMs: number; topic: string };

/** Same behaviour as the program's NATS client (src-tauri/src/nats.rs). */
let natsConn: NatsConnection | null = null;
async function natsRequest(n: NatsCfg, logical: string, payload: string) {
  const server = n.url;
  if (!REQUEST_SUBJECTS.includes(logical)) return { ok: false as const, failure: { kind: "subject", message: `subject '${logical}' is not allowed`, server } };
  const subject = toWire(n.topic, logical);
  try {
    if (!natsConn || natsConn.isClosed()) natsConn = await connect({ servers: n.url.split(","), timeout: n.timeoutMs, name: "Vision Studio (dev)" });
  } catch (e) {
    return { ok: false as const, failure: { kind: "connect", message: `can't connect to the NATS server at ${server}: ${(e as Error).message}`, server } };
  }
  const t0 = Date.now();
  try {
    const m = await natsConn.request(subject, new TextEncoder().encode(payload), { timeout: n.timeoutMs });
    return { ok: true as const, reply: { subject, payload: new TextDecoder().decode(m.data), elapsedMs: Date.now() - t0, server } };
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === ErrorCode.NoResponders) return { ok: false as const, failure: { kind: "noResponders", message: `nothing is listening on ${subject} – is the vision backend running?`, server } };
    if (code === ErrorCode.Timeout) return { ok: false as const, failure: { kind: "timeout", message: `no reply on ${subject} within ${n.timeoutMs} ms`, server } };
    natsConn = null;
    return { ok: false as const, failure: { kind: "request", message: `request on ${subject} failed: ${(e as Error).message}`, server } };
  }
}

/** Same rule as subscription_allowed in src-tauri/src/nats.rs. */
const subscriptionAllowed = (s: string) => {
  if (s === "vision.cameraflash.*") return true;
  const t = s.split(".");
  return t.length === 4 && t[0] === "vision" && t[1] === "frameInfo" && t.slice(2).every((x) => x && !/[\s>]/.test(x)) && !t[2].includes("*");
};

/** Frame info as server-sent events: latest message per subject, at most every 100 ms (like nats.rs). */
async function natsSubscribe(n: NatsCfg, logical: string, res: ServerResponse) {
  const subject = toWire(n.topic, logical);
  res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache", Connection: "close" });
  const emit = (e: object) => res.write(`data: ${JSON.stringify(e)}\n\n`);
  let closed = false;
  res.on("close", () => { closed = true; });
  while (!closed) {
    try {
      if (!natsConn || natsConn.isClosed()) natsConn = await connect({ servers: n.url.split(","), timeout: n.timeoutMs, name: "Vision Studio (dev)" });
      const sub = natsConn.subscribe(subject);
      emit({ type: "listening" });
      const latest = new Map<string, string>();
      const timer = setInterval(() => {
        if (closed) { sub.unsubscribe(); clearInterval(timer); return; }
        if (latest.size) {
          emit({ type: "messages", messages: [...latest].map(([subject, payload]) => ({ subject, payload })) });
          latest.clear();
        }
      }, 100);
      for await (const m of sub) latest.set(fromWire(n.topic, m.subject), new TextDecoder().decode(m.data));
      clearInterval(timer);
      if (closed) return;
      emit({ type: "error", message: "the connection to the NATS server was closed" });
    } catch (e) {
      natsConn = null;
      if (closed) return;
      emit({ type: "error", message: `can't connect to the NATS server at ${n.url}: ${(e as Error).message}` });
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

export function benchApi(root: string): Plugin {
  const cfg = benchConfig(root);
  const fileDto = (canSave: boolean) => {
    const p = cfg.uiConfig;
    let text: string | null = null, error: string | null = null;
    try { text = fs.readFileSync(p, "utf8").replace(/^﻿/, ""); } catch (e: any) { if (e.code !== "ENOENT") error = `Could not read ${p}: ${e.message}`; }
    if (text !== null) { const j = jsonError(text); if (j) error = `${path.basename(p)} is not valid JSON: ${j}`; }
    return { path: p, text, modified: mtime(p), canSave, error };
  };

  const handler = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = new URL(req.url ?? "/", "http://x");
    const p = url.pathname.replace(/^.*?(\/api\/)/, "/api/");
    if (!p.startsWith("/api/")) return next();
    const local = isLocal(req);
    const marked = !!req.headers["x-vision-studio"];
    try {
      if (p === "/api/assistant-kb") {
        const f = cfg.assistantKb;
        let text: string | null = null, error: string | null = null;
        try { text = fs.readFileSync(f, "utf8").replace(/^\uFEFF/, ""); }
        catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") error = `Cannot read ${f}: ${(e as Error).message}`; }
        return send(res, 200, { path: f, text, error });
      }
      if (p === "/api/i2c-db" || p.startsWith("/api/i2c-db/")) {
        try { return send(res, 200, await registerDb(cfg.registerDb, p.length > 12 ? decodeURIComponent(p.slice(12)) : null)); }
        catch (e) { return send(res, 500, { error: `Cannot read ${cfg.registerDb}: ${(e as Error).message}` }); }
      }
      if (p === "/api/ui-config") {
        if (req.method === "GET" || req.method === "HEAD") return send(res, 200, fileDto(local));
        if (req.method !== "PUT") return send(res, 405, { kind: "invalid", message: "Method not allowed" });
        if (!local || !marked) return send(res, 403, { kind: "forbidden", message: "Settings can only be saved on the PC running Vision Studio" });
        const body = JSON.parse(await readBody(req));
        if (typeof body?.text !== "string") return send(res, 400, { kind: "invalid", message: "Malformed request" });
        const bad = jsonError(body.text);
        if (bad) return send(res, 400, { kind: "invalid", message: `Not valid JSON: ${bad}` });
        const now = mtime(cfg.uiConfig);
        if (now !== null && body.baseModified !== now)
          return send(res, 409, { kind: "conflict", message: `${path.basename(cfg.uiConfig)} was changed by someone else after you opened it`, current: fileDto(local) });
        writeAtomic(cfg.uiConfig, body.text);
        return send(res, 200, fileDto(local));
      }
      if (p === "/api/nats") return send(res, 200, cfg.nats);
      if (p === "/api/app-info") return send(res, 200, cfg.appInfo);
      if (p.startsWith("/api/manual/")) {
        if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed", "text/plain");
        const rest = decodeURIComponent(p.slice("/api/manual/".length));
        // Help › Getting started: the video made by tools/docs/make_docs.py
        if (rest === "video") {
          if (!fs.existsSync(path.join(cfg.manualDir, "video", "getting_started.html")))
            return send(res, 404, `<!DOCTYPE html><meta charset="utf-8"><title>Not found</title><p style="font-family:sans-serif">The getting-started video is not in ${cfg.manualDir}/video yet. Make it with tools/docs/make_docs.py.`);
          res.writeHead(302, { Location: "video/getting_started.html" });
          return res.end();
        }
        const asset = rest.match(/^(images|fonts|video)\/([A-Za-z0-9_-][A-Za-z0-9._-]*\.(jpg|png|woff2|mp4|vtt|html))$/);
        if (asset) {
          const f = path.join(cfg.manualDir, asset[1], asset[2]);
          if (!fs.existsSync(f)) return send(res, 404, "Not found", "text/plain");
          const types: Record<string, string> = { jpg: "image/jpeg", png: "image/png", woff2: "font/woff2", mp4: "video/mp4", vtt: "text/vtt; charset=utf-8", html: "text/html; charset=utf-8" };
          return send(res, 200, fs.readFileSync(f), types[asset[3]]);
        }
        const manual = manualFor(rest);
        // the HTML manual as built (the program fills in its name, logo and topic; the dev server keeps the defaults)
        const html = manual && path.join(cfg.manualDir, `${manual.code}.html`);
        if (html && fs.existsSync(html)) return send(res, 200, req.method === "HEAD" ? Buffer.alloc(0) : fs.readFileSync(html), "text/html; charset=utf-8");
        const pdfDir = fs.existsSync(path.join(cfg.manualDir, manual?.file ?? "-")) ? cfg.manualDir : path.join(root, "docs/user manual");
        const file = manual && path.join(pdfDir, manual.file);
        if (!manual || !file || !fs.existsSync(file))
          return send(res, 404, `<!DOCTYPE html><meta charset="utf-8"><title>User manual not found</title><p style="font-family:sans-serif">`
            + (manual ? `The user manual ${manual.file} is not installed. Expected it in ${cfg.manualDir} ([app] manual_dir in the INI file).` : "There is no user manual for this language.")
            + "</p>", "text/html; charset=utf-8");
        res.setHeader("Content-Disposition", `inline; filename="${manual.file}"`);
        return send(res, 200, req.method === "HEAD" ? Buffer.alloc(0) : fs.readFileSync(file), "application/pdf");
      }
      if (p === "/api/image") {
        const file = new URL(req.url ?? "", "http://x").searchParams.get("path") ?? "";
        const mime: Record<string, string> = { ".bmp": "image/bmp", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
        const type = mime[path.extname(file).toLowerCase()];
        if (req.method !== "GET") return send(res, 405, "Method not allowed", "text/plain");
        if (!local) return send(res, 403, "Images are shown only on the PC running Vision Studio", "text/plain");
        if (!type) return send(res, 400, `not an image file: ${file}`, "text/plain");
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, `${file} was not found on this PC`, "text/plain");
        res.setHeader("Cache-Control", "no-store");
        return send(res, 200, fs.readFileSync(file), type);
      }
      if (p === "/api/shm") {
        if (req.method !== "GET") return send(res, 405, "Method not allowed", "text/plain");
        if (!local) return send(res, 403, "The live image is shown only on the PC running Vision Studio", "text/plain");
        const sizes = (new URL(req.url ?? "", "http://x").searchParams.get("sizes") ?? "").split(",")
          .map((s) => s.trim().split(/x/i).map(Number)).filter(([w, h]) => Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0);
        const file = path.join(process.env.VS_SHM_DIR || "/dev/shm", cfg.sharedMemory.replace(/\\/g, "_"));
        if (process.platform === "win32") return send(res, 200, { error: "The dev server can't read Windows shared memory – use the Vision Studio program" });
        if (!fs.existsSync(file)) return send(res, 200, { error: `the shared memory ${cfg.sharedMemory} does not exist yet – the backend has not written an image` });
        const bytes = fs.readFileSync(file);
        const need = ([w, h]: number[]) => w * h * 4;
        const pick = sizes.find((s) => need(s) <= bytes.length && bytes.length - need(s) < 4096) ?? sizes.find((s) => need(s) <= bytes.length);
        if (!pick) return send(res, 200, { error: sizes.length ? `the shared memory holds ${bytes.length} bytes, but ${sizes[0][0]} × ${sizes[0][1]} pixels need ${need(sizes[0])} bytes – check the image size in the tester configuration`
          : "the tester configuration has no image width and height for this virtual channel" });
        const [w, h] = pick;
        const out = Buffer.alloc(8 + w * h * 4);
        out.writeUInt32LE(w, 0); out.writeUInt32LE(h, 4);
        for (let i = 0; i < w * h * 4; i += 4) { out[8 + i] = bytes[i + 2]; out[9 + i] = bytes[i + 1]; out[10 + i] = bytes[i]; out[11 + i] = 255; }
        res.setHeader("Cache-Control", "no-store");
        return send(res, 200, out, "application/octet-stream");
      }
      if (p === "/api/nats/subscribe") {
        const subject = new URL(req.url ?? "", "http://x").searchParams.get("subject") ?? "";
        if (req.method !== "GET") return send(res, 405, { kind: "request", message: "Method not allowed" });
        if (!local) return send(res, 403, { kind: "forbidden", message: "Live data is shown only on the PC running Vision Studio" });
        if (!subscriptionAllowed(subject)) return send(res, 400, { kind: "subject", message: `subject '${subject}' is not allowed` });
        return void natsSubscribe(cfg.nats, subject, res);
      }
      if (p === "/api/nats/request") {
        if (req.method !== "POST") return send(res, 405, { kind: "request", message: "Method not allowed" });
        if (!local || !marked) return send(res, 403, { kind: "forbidden", message: "Start works only on the PC running Vision Studio" });
        const body = JSON.parse(await readBody(req));
        const r = await natsRequest(cfg.nats, body?.subject, String(body?.payload ?? ""));
        return send(res, 200, r.ok ? r.reply : r.failure);   // a failure is {kind, message}, as the program answers
      }
      const m = /^\/api\/files\/([a-z0-9]+)(?:\/(.*))?$/.exec(p);
      if (!m) return send(res, 404, { kind: "notFound", message: "Not found" });
      const folder = cfg.folders[m[1] as Kind];
      if (!folder) return send(res, 404, { kind: "invalid", message: `Unknown folder '${m[1]}'` });
      if (m[2] === undefined) {
        if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { kind: "invalid", message: "Method not allowed" });
        let files: Array<{ name: string; modified: number | null; size: number }> = [];
        let error: string | null = null;
        try {
          files = fs.readdirSync(folder.dir, { withFileTypes: true })
            .filter((e) => e.isFile() && validName(e.name, folder.ext))
            .map((e) => { const f = path.join(folder.dir, e.name); return { name: e.name, modified: mtime(f), size: fs.statSync(f).size }; })
            .sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0) || a.name.localeCompare(b.name));
        } catch (e: any) { if (e.code !== "ENOENT") error = `Could not read ${folder.dir}: ${e.message}`; }
        return send(res, 200, { dir: folder.dir, files, canSave: local && folder.writable, error });
      }
      let name: string;
      try { name = decodeURIComponent(m[2]); } catch { return send(res, 400, { kind: "invalid", message: "Malformed file name" }); }
      if (!validName(name, folder.ext)) return send(res, 400, { kind: "invalid", message: `'${name}' is not a valid file name` });
      const file = path.join(folder.dir, name);
      if (req.method === "GET" || req.method === "HEAD") {
        if (!fs.existsSync(file)) return send(res, 404, { kind: "notFound", message: `${name} is no longer in ${folder.dir}` });
        return send(res, 200, fs.readFileSync(file, "utf8").replace(/^﻿/, ""), "application/json; charset=utf-8");
      }
      if (req.method !== "PUT") return send(res, 405, { kind: "invalid", message: "Method not allowed" });
      if (!local || !marked) return send(res, 403, { kind: "forbidden", message: "Configurations can only be saved on the PC running Vision Studio" });
      if (!folder.writable) return send(res, 403, { kind: "forbidden", message: `${folder.dir} is read-only for Vision Studio` });
      const body = JSON.parse(await readBody(req));
      if (typeof body?.text !== "string") return send(res, 400, { kind: "invalid", message: "Malformed request" });
      const bad = jsonError(body.text);
      if (bad) return send(res, 400, { kind: "invalid", message: `Not valid JSON: ${bad}` });
      if (url.searchParams.get("overwrite") !== "1" && fs.existsSync(file))
        return send(res, 409, { kind: "exists", message: `${name} already exists in ${folder.dir}` });
      writeAtomic(file, body.text);
      return send(res, 200, { name, path: file, modified: mtime(file) });
    } catch (e) {
      return send(res, 500, { kind: "io", message: (e as Error).message });
    }
  };

  const announce = () => {
    console.log(`\n  Vision Studio bench API (INI: ${path.relative(root, cfg.ini) || cfg.ini})`);
    for (const [k, f] of Object.entries(cfg.folders)) console.log(`    ${k.padEnd(10)} ${f.dir}${f.writable ? "" : "  (read only)"}`);
    console.log(`    ui_config  ${cfg.uiConfig}`);
    console.log(`    manuals    ${cfg.manualDir}`);
    console.log(`    NATS       ${cfg.nats.url} (timeout ${cfg.nats.timeoutMs} ms), topics ${cfg.nats.topic}.*\n`);
  };
  return {
    name: "vision-studio-bench-api",
    configureServer(server) { announce(); server.middlewares.use((req, res, next) => void handler(req, res, next)); },
    configurePreviewServer(server) { announce(); server.middlewares.use((req, res, next) => void handler(req, res, next)); },
  };
}
