/**
 * Platform abstraction: the same UI runs in a browser and inside Tauri (desktop).
 *  - Desktop: native open/save dialogs + direct file writes (plugin-dialog / plugin-fs).
 *  - Web:     File System Access API where available (Chrome/Edge – real "Save"),
 *             otherwise <input type=file> for opening and a download for saving.
 */
import { decodeLiveFrame, type LiveFrame } from "./core/vision";
import { popoutUrl, type PopoutInfo, type PopoutMessage } from "./core/popout";
import { appName } from "./branding";
import type { ChipData, RegisterDbFile } from "./core/i2cAssistant";

export const isDesktop: boolean = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
export const platformName = isDesktop ? "Desktop" : "Web";

/**
 * Web mode: keep api/presence open while this tab is. The program counts its open tabs this way
 * and exits when the last one has been closed for 10 s ([web] exit_when_closed). Static hosting
 * or the dev server answer 404: the EventSource closes and nothing more happens.
 */
export function announceTab(): void {
  if (isDesktop || typeof EventSource === "undefined") return;
  try { new EventSource("api/presence"); } catch { /* no live connection: nothing to announce */ }
}

export interface OpenResult { text: string; name: string; handle: unknown }
export interface SaveResult { name: string; handle: unknown; downloaded?: boolean }

const JSON_FILTER = { name: "Configuration JSON", extensions: ["json"] };
const baseName = (p: string) => p.split(/[\\/]/).pop() || p;

/* eslint-disable @typescript-eslint/no-explicit-any */
const w = (typeof window !== "undefined" ? window : {}) as any;
const fsAccess = (): boolean => {
  try {
    return typeof w.showOpenFilePicker === "function" && window.self === window.top;
  } catch {
    return false;
  }
};

function pickWithInput(): Promise<OpenResult | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.style.display = "none";
    input.onchange = async () => {
      const f = input.files?.[0];
      input.remove();
      resolve(f ? { text: await f.text(), name: f.name, handle: null } : null);
    };
    input.oncancel = () => { input.remove(); resolve(null); };
    document.body.appendChild(input);
    input.click();
  });
}

export async function openFile(): Promise<OpenResult | null> {
  if (isDesktop) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const { readTextFile } = await import("@tauri-apps/plugin-fs");
    const path = await open({ multiple: false, directory: false, filters: [JSON_FILTER] });
    if (!path || Array.isArray(path)) return null;
    return { text: await readTextFile(path as string), name: baseName(path as string), handle: path };
  }
  if (fsAccess()) {
    try {
      const [h] = await w.showOpenFilePicker({ types: [{ description: "Configuration JSON", accept: { "application/json": [".json"] } }] });
      const f = await h.getFile();
      return { text: await f.text(), name: f.name, handle: h };
    } catch (e: any) {
      if (e?.name === "AbortError") return null;
    }
  }
  return pickWithInput();
}

/** Hosted-artifact viewers expose a `downloads` capability (plain downloads are sandboxed there). */
const hostDownloads: Promise<any | null> = (async () => {
  const c = w.claude;
  if (!c || typeof c.use !== "function") return null;
  try {
    return await Promise.race([c.use("downloads"), new Promise((r) => setTimeout(() => r(null), 10000))]);
  } catch {
    return null;
  }
})();

function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Save `text`. With a handle it overwrites in place; otherwise it asks where (Save As). */
export async function saveFile(text: string, suggestedName: string, handle: unknown, forceAsk = false): Promise<SaveResult | null> {
  if (isDesktop) {
    let path = !forceAsk && typeof handle === "string" ? handle : null;
    if (!path) {
      const { save } = await import("@tauri-apps/plugin-dialog");
      path = await save({ defaultPath: suggestedName, filters: [JSON_FILTER] });
      if (!path) return null;
      if (!/\.[^\\/]+$/.test(path)) path += ".json";
    }
    const { writeTextFile } = await import("@tauri-apps/plugin-fs");
    await writeTextFile(path, text);
    return { name: baseName(path), handle: path };
  }
  if (fsAccess()) {
    try {
      let h = !forceAsk && handle && typeof (handle as any).createWritable === "function" ? handle : null;
      if (!h) h = await w.showSaveFilePicker({ suggestedName, types: [{ description: "Configuration JSON", accept: { "application/json": [".json"] } }] });
      const ws = await (h as any).createWritable();
      await ws.write(text);
      await ws.close();
      return { name: (h as any).name ?? suggestedName, handle: h };
    } catch (e: any) {
      if (e?.name === "AbortError") return null;
      // fall through to download (e.g. permissions blocked)
    }
  }
  const dl = await hostDownloads;
  if (dl) {
    try {
      await dl.save({ filename: suggestedName.endsWith(".json") ? suggestedName : `${suggestedName}.json`, data: text });
      return { name: suggestedName, handle: null, downloaded: true };
    } catch (e: any) {
      if (e?.code === "declined" || e?.code === "rate_limited") return null;
      // otherwise fall back to a plain download
    }
  }
  download(text, suggestedName);
  return { name: suggestedName, handle: null, downloaded: true };
}

export async function setWindowTitle(title: string) {
  document.title = title;
  if (isDesktop) {
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().setTitle(title);
    } catch { /* ignore */ }
  }
}

/** Ask before closing with unsaved changes. Returns an unsubscribe function. */
export function guardClose(isDirty: () => boolean, confirm: () => Promise<boolean>): () => void {
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (isDirty()) { e.preventDefault(); e.returnValue = ""; }
  };
  window.addEventListener("beforeunload", onBeforeUnload);
  let unlisten: (() => void) | null = null;
  let disposed = false;
  if (isDesktop) {
    import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
      const win = getCurrentWindow();
      const un = await win.onCloseRequested(async (event) => {
        if (isDirty()) {
          event.preventDefault();
          if (await confirm()) await win.destroy();
        }
      });
      if (disposed) un(); else unlisten = un;
    }).catch(() => undefined);
  }
  return () => {
    disposed = true;
    window.removeEventListener("beforeunload", onBeforeUnload);
    unlisten?.();
  };
}

export const storage = {
  get(key: string): string | null {
    try { return window.localStorage.getItem(key); } catch { return null; }
  },
  set(key: string, value: string) {
    try { window.localStorage.setItem(key, value); } catch { /* storage unavailable */ }
  },
  remove(key: string) {
    try { window.localStorage.removeItem(key); } catch { /* ignore */ }
  },
};

// ---------------------------------------------------------------------------
// assistant_kb.json – the bench's own Assistant entries ([app] assistant_kb), read-only
// ---------------------------------------------------------------------------
export interface AssistantKbFile { path: string | null; text: string | null; error: string | null }

export async function loadAssistantKb(): Promise<AssistantKbFile> {
  try {
    if (isDesktop) {
      const { invoke } = await import("@tauri-apps/api/core");
      return await invoke<AssistantKbFile>("assistant_kb_load");
    }
    const r = await fetch("api/assistant-kb", { cache: "no-store" });
    if (r.ok && (r.headers.get("content-type") ?? "").includes("application/json")) return await r.json();
  } catch (e) {
    return { path: null, text: null, error: `Could not read the Assistant file: ${String(e)}` };
  }
  return { path: null, text: null, error: null };   // static hosting: built-in answers only
}

// ---------------------------------------------------------------------------
// i2c_registers.sqlite – the I2C Assistant's register database ([app] register_db), read-only
// ---------------------------------------------------------------------------
/** The chips in the database; missing: true when there is no file. */
export async function loadRegisterDb(): Promise<RegisterDbFile> {
  try {
    if (isDesktop) {
      const { invoke } = await import("@tauri-apps/api/core");
      return await invoke<RegisterDbFile>("register_db_load");
    }
    const r = await fetch("api/i2c-db", { cache: "no-store" });
    if (r.ok && (r.headers.get("content-type") ?? "").includes("application/json")) return await r.json();
  } catch (e) {
    return { path: null, devices: [], error: `Could not read the register database: ${String(e)}`, missing: false };
  }
  return { path: null, devices: [], error: null, missing: true };
}
/** One chip's registers. Throws with the reason. */
export async function loadChip(device: string): Promise<ChipData> {
  if (isDesktop) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<ChipData>("register_db_load", { device });
  }
  const r = await fetch(`api/i2c-db/${encodeURIComponent(device)}`, { cache: "no-store" });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error ?? `HTTP ${r.status}`);
  return j;
}

// ---------------------------------------------------------------------------
// ui_config.json – the Settings lists
//   desktop: read/written by the native app next to VisionStudio.exe
//   server:  web mode – the exe serves /api/ui-config; only its own PC may save
//   browser: no backend (dev server, static hosting) – kept in this browser
// ---------------------------------------------------------------------------
export type UiConfigBackend = "desktop" | "server" | "browser";

export interface UiConfigState {
  backend: UiConfigBackend;
  path: string | null;
  text: string | null;
  modified: number | null;
  canSave: boolean;
  error: string | null;
}

export class UiConfigConflict extends Error {
  constructor(message: string, public current: UiConfigState) { super(message); }
}

const BROWSER_KEY = "vision-studio.catalog";

interface FileDto { path: string; text: string | null; modified: number | null; canSave: boolean; error: string | null }
interface SaveErrorDto { kind: string; message: string; current?: FileDto | null }
const fromDto = (backend: UiConfigBackend, f: FileDto): UiConfigState =>
  ({ backend, path: f.path, text: f.text ?? null, modified: f.modified ?? null, canSave: !!f.canSave, error: f.error ?? null });

export async function loadUiConfig(): Promise<UiConfigState> {
  if (isDesktop) {
    const { invoke } = await import("@tauri-apps/api/core");
    return fromDto("desktop", await invoke<FileDto>("ui_config_load"));
  }
  try {
    const r = await fetch("api/ui-config", { cache: "no-store" });
    if (r.ok && (r.headers.get("content-type") ?? "").includes("application/json")) {
      const f = await r.json();
      if (f && typeof f.path === "string") return fromDto("server", f);
    }
  } catch { /* no backend */ }
  return { backend: "browser", path: null, text: storage.get(BROWSER_KEY), modified: null, canSave: true, error: null };
}

/** Save the lists. Throws UiConfigConflict when the file changed since `state` was loaded. */
export async function saveUiConfig(state: UiConfigState, text: string): Promise<UiConfigState> {
  if (state.backend === "browser") {
    storage.set(BROWSER_KEY, text);
    return { ...state, text };
  }
  if (state.backend === "desktop") {
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      return fromDto("desktop", await invoke<FileDto>("ui_config_save", { text, baseModified: state.modified }));
    } catch (e) {
      const err = e as SaveErrorDto;
      if (err?.kind === "conflict" && err.current) throw new UiConfigConflict(err.message, fromDto("desktop", err.current));
      throw new Error(err?.message ?? String(e));
    }
  }
  const r = await fetch("api/ui-config", {
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-Vision-Studio": "1" },
    body: JSON.stringify({ text, baseModified: state.modified }),
  });
  const body = await r.json().catch(() => null);
  if (r.ok) return fromDto("server", body);
  if (r.status === 409 && body?.current) throw new UiConfigConflict(body.message, fromDto("server", { ...body.current, canSave: state.canSave }));
  throw new Error(body?.message ?? `Saving failed (HTTP ${r.status})`);
}

// ---------------------------------------------------------------------------
// Bench folders (INI [app] *_dir):
//   sequence: test sequences (sequence editor)
//   project / tester: configurations – File › Save writes <name>_v<version>.json there
//   bitfile / datalogger: listed for the tester's Bit File / Datalogger dropdowns
//   desktop: the native app reads and writes them; server: web mode (local API);
//   browser: no backend (dev server, static hosting) – Save downloads the file
// ---------------------------------------------------------------------------
export type FolderKind = "project" | "tester" | "sequence" | "bitfile" | "datalogger" | "i2c";
export interface ProjectEntry { name: string; modified: number | null; size: number }
export interface ProjectListing {
  backend: "desktop" | "server";
  kind: FolderKind;
  dir: string;
  files: ProjectEntry[];
  canSave: boolean;
  error: string | null;
}
/** Handle of a document that lives in a configuration folder. */
export interface ProjectHandle { project: string; kind?: FolderKind }
export const isProjectHandle = (h: unknown): h is ProjectHandle =>
  !!h && typeof h === "object" && typeof (h as ProjectHandle).project === "string";

export class ProjectFileError extends Error {
  constructor(public kind: string, message: string) { super(message); }
}
const toError = (e: unknown) => {
  const x = e as { kind?: string; message?: string };
  return new ProjectFileError(x?.kind ?? "io", x?.message ?? String(e));
};

/** A bench folder, or null when there is no backend (plain browser). */
export async function listFolder(kind: FolderKind): Promise<ProjectListing | null> {
  if (isDesktop) {
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      return { backend: "desktop", kind, ...(await invoke<Omit<ProjectListing, "backend" | "kind">>("files_list", { kind })) };
    } catch (e) { throw toError(e); }
  }
  try {
    const r = await fetch(`api/files/${kind}`, { cache: "no-store" });
    if (r.ok && (r.headers.get("content-type") ?? "").includes("application/json")) {
      const l = await r.json();
      if (l && typeof l.dir === "string" && Array.isArray(l.files)) return { backend: "server", kind, ...l };
    }
  } catch { /* no backend */ }
  return null;
}
export const listProjects = () => listFolder("project");

export async function readProject(listing: ProjectListing, name: string): Promise<string> {
  if (listing.backend === "desktop") {
    const { invoke } = await import("@tauri-apps/api/core");
    try { return await invoke<string>("file_read", { kind: listing.kind, name }); } catch (e) { throw toError(e); }
  }
  const r = await fetch(`api/files/${listing.kind}/${encodeURIComponent(name)}`, { cache: "no-store" });
  if (r.ok) return r.text();
  throw toError(await r.json().catch(() => ({ message: `HTTP ${r.status}` })));
}

/** Save into the folder. Throws ProjectFileError kind "exists" unless `overwrite`. */
export async function saveProject(listing: ProjectListing, name: string, text: string, overwrite: boolean): Promise<{ name: string; path: string }> {
  if (listing.backend === "desktop") {
    const { invoke } = await import("@tauri-apps/api/core");
    try { return await invoke("file_save", { kind: listing.kind, name, text, overwrite }); } catch (e) { throw toError(e); }
  }
  const r = await fetch(`api/files/${listing.kind}/${encodeURIComponent(name)}${overwrite ? "?overwrite=1" : ""}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-Vision-Studio": "1" },
    body: JSON.stringify({ text }),
  });
  const body = await r.json().catch(() => null);
  if (r.ok) return body;
  throw toError(body ?? { message: `Saving failed (HTTP ${r.status})` });
}

/** No folder to write to (plain browser, or another PC in web mode): download `name`. */
export async function downloadJson(text: string, name: string): Promise<boolean> {
  const dl = await hostDownloads;
  if (dl) {
    try {
      await dl.save({ filename: name, data: text });
      return true;
    } catch (e: any) {
      if (e?.code === "declined" || e?.code === "rate_limited") return false;
    }
  }
  download(text, name);
  return true;
}

/** Desktop: pick a JSON file anywhere, starting in the project folder. */
export async function browseFile(startDir?: string): Promise<OpenResult | null> {
  if (isDesktop) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const { readTextFile } = await import("@tauri-apps/plugin-fs");
    const path = await open({ multiple: false, directory: false, filters: [JSON_FILTER], defaultPath: startDir });
    if (!path || Array.isArray(path)) return null;
    return { text: await readTextFile(path as string), name: baseName(path as string), handle: path };
  }
  return openFile();
}

/**
 * Desktop: choose a file and return its full path (the backend opens it, nothing is read here).
 * A browser can't tell a page a file's path: null there – the path is typed instead.
 */
export const canPickPath = isDesktop;
export async function pickFilePath(name: string, extensions: string[], startPath?: string): Promise<string | null> {
  if (!isDesktop) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const dir = startPath?.replace(/[\\/][^\\/]*$/, "") || undefined;
  const path = await open({ multiple: false, directory: false, filters: [{ name, extensions }], defaultPath: dir });
  return !path || Array.isArray(path) ? null : String(path);
}

// ---------------------------------------------------------------------------------- NATS
/** Topic the Start button sends the tester configuration on. */
export const NATS_LOAD_TESTER = "vision.loadTesterConfig";

/** topic: first token of every subject on the wire (INI [Topic Name] topic, default "vision") */
export interface NatsInfo { url: string; timeoutMs: number; topic?: string }
export interface NatsReply { subject: string; payload: string; elapsedMs: number; server: string }
/** kind: connect | timeout | noResponders | request | subject | forbidden | unavailable */
export interface NatsFailure { kind: string; message: string; server?: string }
export type NatsResult = { ok: true; reply: NatsReply } | { ok: false; failure: NatsFailure };

/** The NATS server from the INI, or null without a backend (plain browser). */
export async function natsInfo(): Promise<NatsInfo | null> {
  if (isDesktop) {
    const { invoke } = await import("@tauri-apps/api/core");
    try { return await invoke<NatsInfo>("nats_info"); } catch { return null; }
  }
  try {
    const r = await fetch("api/nats", { cache: "no-store" });
    if (r.ok && (r.headers.get("content-type") ?? "").includes("application/json")) {
      const i = await r.json();
      if (i && typeof i.url === "string") {
        if (typeof i.timeoutMs === "number" && i.timeoutMs > 0) webNatsTimeoutMs = i.timeoutMs;
        return i;
      }
    }
  } catch { /* no backend */ }
  return null;
}

/** NATS request/reply through the Vision Studio backend. Never throws. */
export async function natsRequest(subject: string, payload: string): Promise<NatsResult> {
  const failure = (e: unknown, fallback: string): NatsResult => {
    const x = e as Partial<NatsFailure>;
    return { ok: false, failure: { kind: x?.kind ?? "request", message: x?.message ?? fallback, server: x?.server } };
  };
  if (isDesktop) {
    const { invoke } = await import("@tauri-apps/api/core");
    try { return { ok: true, reply: await invoke<NatsReply>("nats_request", { subject, payload }) }; }
    catch (e) { return failure(e, String(e)); }
  }
  // Web mode: a deadline keeps the page from waiting forever if the program's web server never answers
  // (it used to hold back one of several requests sent at once); read-only requests are sent again once.
  const attempt = async (): Promise<NatsResult | "lost"> => {
    const ctl = new AbortController();
    const timer = window.setTimeout(() => ctl.abort(), webDeadlineMs());
    try {
      const r = await fetch("api/nats/request", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Vision-Studio": "1" },
        body: JSON.stringify({ subject, payload }),
        signal: ctl.signal,
      });
      const body = await r.json().catch(() => null);
      if (r.ok && body && typeof body.payload === "string") return { ok: true, reply: body };
      if (r.status === 404 || !body) return { ok: false, failure: { kind: "unavailable", message: `No ${appName()} backend: start the program (desktop or web mode) to use Start` } };
      return failure(body, `HTTP ${r.status}`);
    } catch (e) {
      if (ctl.signal.aborted) return "lost";
      return { ok: false, failure: { kind: "unavailable", message: `No ${appName()} backend: ${(e as Error).message}` } };
    } finally {
      window.clearTimeout(timer);
    }
  };
  let r = await attempt();
  if (r === "lost" && READ_ONLY_SUBJECTS.has(subject)) r = await attempt();
  return r === "lost"
    ? { ok: false, failure: { kind: "timeout", message: `${appName()}'s web server did not answer within ${Math.round(webDeadlineMs() / 1000)} s – try again` } }
    : r;
}

/** The NATS timeout from the INI (web mode; from api/nats). The program may spend it twice (connect,
 * then the request); plus slack for the HTTP round trip. */
let webNatsTimeoutMs = 5000;
const webDeadlineMs = () => 2 * webNatsTimeoutMs + 3000;
/** Requests that only read: safe to send a second time when the first got no HTTP answer at all. */
const READ_ONLY_SUBJECTS = new Set<string>([
  "vision.measurements.query_measurements", "vision.healthCheck", "vision.errorInfo.frameErrorMonitoring", "vision.image.getELInfo",
]);

// --------------------------------------------------------------------------
// Help › User manual
// --------------------------------------------------------------------------
/**
 * Open the user manual of language `code` (see src/core/manuals.ts) in the default browser.
 * Desktop: the native app serves it on a loopback port and starts the default browser.
 * Web: a new tab on /api/manual/<code> (the web mode / dev server serves the manual).
 * Call it straight from the click: browsers allow new tabs only during a user action.
 */
export async function openManual(code: string): Promise<void> {
  if (isDesktop) {
    const { invoke } = await import("@tauri-apps/api/core");
    try { await invoke("manual_open", { code }); } catch (e) { throw toError(e); }
    return;
  }
  const tab = window.open(`api/manual/${encodeURIComponent(code)}`, "_blank");
  if (!tab) throw new Error(`The browser blocked the new tab. Allow pop-ups for ${appName()} and try again.`);
  tab.opener = null;
}

// --------------------------------------------------------------------------
// Help › Info and Help › Support
// --------------------------------------------------------------------------
export interface AppInfo {
  /** the program's version; null without the program (static build) */
  version: string | null;
  /** [help] support_url, "" when not set */
  supportUrl: string;
  /** [help] backend_platforms */
  backendPlatforms: string[];
}
export const DEFAULT_PLATFORMS = ["National Instruments", "Solectrix"];

/** From the program's INI. Never throws. */
/** [nats] monitor_url: does the NATS server run? */
export interface NatsAlive { required: boolean; alive: boolean; url: string; version?: string | null; error?: string }

/** Asked by the loading screen. null: no program behind the page (static build), so nothing to ask. */
export async function natsAlive(): Promise<NatsAlive | null> {
  if (isDesktop) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<NatsAlive>("nats_alive");
  }
  try {
    const r = await fetch("api/nats-alive", { cache: "no-store" });
    return r.ok && (r.headers.get("content-type") ?? "").includes("json") ? await r.json() as NatsAlive : null;
  } catch { return null; }
}

export async function quitApp(): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("app_quit");
}

export async function appInfo(): Promise<AppInfo> {
  let j: Partial<AppInfo> | null = null;
  try {
    if (isDesktop) {
      const { invoke } = await import("@tauri-apps/api/core");
      j = await invoke<AppInfo>("app_info");
    } else {
      const r = await fetch("api/app-info", { cache: "no-store" });
      if (r.ok && (r.headers.get("content-type") ?? "").includes("json")) j = await r.json();
    }
  } catch { /* no program behind the page */ }
  const list = Array.isArray(j?.backendPlatforms) ? j.backendPlatforms.filter((x) => typeof x === "string" && x) : [];
  return { version: typeof j?.version === "string" ? j.version : null,
    supportUrl: typeof j?.supportUrl === "string" && /^https?:\/\//.test(j.supportUrl) ? j.supportUrl : "",
    backendPlatforms: list.length ? list : DEFAULT_PLATFORMS };
}

/** Opens the support form in the default browser; call it straight from the click (pop-up rules). */
export async function openSupport(url: string): Promise<void> {
  if (isDesktop) {
    const { invoke } = await import("@tauri-apps/api/core");
    try { await invoke("support_open"); } catch (e) { throw toError(e); }
    return;
  }
  const tab = window.open(url, "_blank");
  if (!tab) throw new Error(`The browser blocked the new tab. Allow pop-ups for ${appName()} and try again.`);
  tab.opener = null;
}

// --------------------------------------------------------------------------
// Run mode: live frame information (NATS subscriptions)
// --------------------------------------------------------------------------
export interface NatsMsg { subject: string; payload: string }
/** What a subscription reports: subscribed, a problem (it keeps trying) or a batch of messages. */
export type NatsSubEvent =
  | { type: "listening" }
  | { type: "error"; message: string }
  | { type: "messages"; messages: NatsMsg[] };

let subSeq = 0;

/**
 * Subscribe to `subject` (vision.frameInfo.<cameraModel>.<channel|*>). The program batches the
 * messages: the latest per subject, at most every 100 ms. Returns the function that ends it.
 */
export function natsSubscribe(subject: string, on: (e: NatsSubEvent) => void): () => void {
  if (isDesktop) {
    const id = ++subSeq;
    let stopped = false;
    let unlisten: (() => void) | null = null;
    void (async () => {
      const [{ listen }, { invoke }] = await Promise.all([import("@tauri-apps/api/event"), import("@tauri-apps/api/core")]);
      const un = await listen<{ id: number } & NatsSubEvent>("nats-sub", (ev) => { if (ev.payload.id === id) on(ev.payload); });
      if (stopped) return un();
      unlisten = un;
      await invoke("nats_subscribe", { id, subject });
      if (stopped) await invoke("nats_unsubscribe", { id });
    })().catch((e) => on({ type: "error", message: toError(e).message }));
    return () => {
      if (stopped) return;
      stopped = true;
      unlisten?.();
      void import("@tauri-apps/api/core").then(({ invoke }) => invoke("nats_unsubscribe", { id })).catch(() => undefined);
    };
  }
  if (typeof EventSource === "undefined") {
    on({ type: "error", message: "live data needs a browser with EventSource" });
    return () => undefined;
  }
  const es = new EventSource(`api/nats/subscribe?subject=${encodeURIComponent(subject)}`);
  es.onmessage = (m) => {
    try { on(JSON.parse(m.data) as NatsSubEvent); } catch { /* not ours */ }
  };
  es.onerror = () => on({ type: "error", message: es.readyState === EventSource.CLOSED
    ? `no live data: this page has no ${appName()} program behind it`
    : `the live connection to ${appName()} was interrupted – reconnecting…` });
  return () => es.close();
}

// --------------------------------------------------------------------------
// Run mode › virtual channel: images the backend saved, CSV export
// --------------------------------------------------------------------------
/**
 * An image file on this PC (saved by the vision backend) as an object URL for <img>.
 * Desktop: read with the fs plugin; web: GET api/image?path=… (this PC only).
 */
export async function loadImageFile(path: string): Promise<string> {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const type = ({ bmp: "image/bmp", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" } as Record<string, string>)[ext]
    ?? "application/octet-stream";
  if (isDesktop) {
    const { readFile } = await import("@tauri-apps/plugin-fs");
    try {
      const bytes = await readFile(path);
      return URL.createObjectURL(new Blob([bytes], { type }));
    } catch (e) {
      throw new Error(`Can't open ${path} on this PC: ${toError(e).message}`);
    }
  }
  const r = await fetch(`api/image?path=${encodeURIComponent(path)}`, { cache: "no-store" });
  if (!r.ok) throw new Error(r.status === 404 && !(r.headers.get("content-type") ?? "").includes("text/plain")
    ? `This page has no ${appName()} program behind it to read the image` : (await r.text()) || `HTTP ${r.status}`);
  return URL.createObjectURL(await r.blob());
}

/**
 * The current frame of the backend's shared memory (Image Display, every 33 ms). Desktop: the
 * shm_read command; web mode: GET api/shm (only on the PC running Vision Studio). With `target`
 * (camera wall): that channel's own memory, `<shared_memory>_<cameraModel>_<channel>`.
 */
export async function readLiveFrame(sizes: Array<[number, number]>, target?: { cameraModel: string; channel: string }): Promise<LiveFrame> {
  if (isDesktop) {
    const { invoke } = await import("@tauri-apps/api/core");
    let res: unknown;
    try { res = await invoke<unknown>("shm_read", { sizes, cameraModel: target?.cameraModel, channel: target?.channel }); } catch (e) { throw toError(e); }
    // raw bytes arrive as an ArrayBuffer; accept a typed array or a number list as well
    const buf = res instanceof ArrayBuffer ? res
      : ArrayBuffer.isView(res) ? (res.buffer as ArrayBuffer).slice(res.byteOffset, res.byteOffset + res.byteLength)
      : Array.isArray(res) ? new Uint8Array(res as number[]).buffer
      : null;
    if (!buf) throw new Error(`unexpected answer from the shared memory reader (${Object.prototype.toString.call(res)})`);
    return decodeLiveFrame(buf);
  }
  const which = target ? `&camera=${encodeURIComponent(target.cameraModel)}&channel=${encodeURIComponent(target.channel)}` : "";
  const r = await fetch(`api/shm?sizes=${encodeURIComponent(sizes.map(([w, h]) => `${w}x${h}`).join(","))}${which}`, { cache: "no-store" });
  if (!r.ok) throw new Error(r.status === 404 && !(r.headers.get("content-type") ?? "").includes("text/plain")
    ? `This page has no ${appName()} program behind it to read the live image` : (await r.text()) || `HTTP ${r.status}`);
  if ((r.headers.get("content-type") ?? "").includes("application/json")) {   // no frame (yet): {"error": "…"}
    const body = await r.json().catch(() => ({}));
    throw new Error(String(body?.error ?? "no live image"));
  }
  return decodeLiveFrame(await r.arrayBuffer());
}

/** Save a CSV table: desktop asks where (Save As); a browser saves or downloads it. */
export async function saveCsv(text: string, suggestedName: string): Promise<string | null> {
  const name = suggestedName.toLowerCase().endsWith(".csv") ? suggestedName : `${suggestedName}.csv`;
  if (isDesktop) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    let path = await save({ defaultPath: name, filters: [{ name: "CSV", extensions: ["csv"] }] });
    if (!path) return null;
    if (!/\.[^\\/]+$/.test(path)) path += ".csv";
    const { writeTextFile } = await import("@tauri-apps/plugin-fs");
    await writeTextFile(path, text);
    return path;
  }
  if (fsAccess()) {
    try {
      const h = await w.showSaveFilePicker({ suggestedName: name, types: [{ description: "CSV", accept: { "text/csv": [".csv"] } }] });
      const ws = await h.createWritable();
      await ws.write(text);
      await ws.close();
      return h.name ?? name;
    } catch (e: any) {
      if (e?.name === "AbortError") return null;
    }
  }
  const dl = await hostDownloads;
  if (dl) {
    try { await dl.save({ filename: name, data: text }); return name; } catch (e: any) {
      if (e?.code === "declined" || e?.code === "rate_limited") return null;
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return name;
}

// ---------------------------------------------------------------------------------- pop-out image window
const POPOUT_LABEL = "popout";
const POPOUT_EVENT = "vs-popout";
let webPopout: Window | null = null;

/** Opens (or replaces) the pop-out image window of one virtual channel. */
export async function openPopout(info: PopoutInfo): Promise<void> {
  if (isDesktop) {
    const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
    const old = await WebviewWindow.getByLabel(POPOUT_LABEL);
    if (old) await old.destroy().catch(() => undefined);
    const w = new WebviewWindow(POPOUT_LABEL, {
      url: popoutUrl(info, "index.html"), title: `Image – ${info.title}`, width: 1000, height: 780, minWidth: 360, minHeight: 280,
    });
    await new Promise<void>((resolve, reject) => {
      void w.once("tauri://created", () => resolve());
      void w.once("tauri://error", (e) => reject(new Error(String(e.payload))));
    });
    return;
  }
  const url = popoutUrl(info, location.pathname);
  if (webPopout && !webPopout.closed) webPopout.close();
  webPopout = window.open(url, "vs-popout", "popup,width=1000,height=780");
  if (!webPopout) throw new Error("The browser blocked the pop-up window – allow pop-ups for this page");
}

/** Closes the pop-out image window, if open. */
export async function closePopout(): Promise<void> {
  if (isDesktop) {
    const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
    const w = await WebviewWindow.getByLabel(POPOUT_LABEL);
    if (w) await w.destroy().catch(() => undefined);
    return;
  }
  if (webPopout && !webPopout.closed) webPopout.close();
  webPopout = null;
}

/** The pop-out closes itself. */
export async function closeSelf(): Promise<void> {
  if (isDesktop) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().destroy();
    return;
  }
  window.close();
}

/** Messages between the main window and the pop-out (Tauri events / BroadcastChannel). */
export function popoutListen(onMessage: (m: PopoutMessage) => void): () => void {
  if (isDesktop) {
    let off: (() => void) | null = null, gone = false;
    void import("@tauri-apps/api/event").then(({ listen }) => listen<PopoutMessage>(POPOUT_EVENT, (e) => onMessage(e.payload)))
      .then((u) => { if (gone) u(); else off = u; });
    return () => { gone = true; off?.(); };
  }
  if (typeof BroadcastChannel === "undefined") return () => {};
  const bc = new BroadcastChannel(POPOUT_EVENT);
  bc.onmessage = (e) => onMessage(e.data as PopoutMessage);
  return () => bc.close();
}
export async function popoutPost(m: PopoutMessage): Promise<void> {
  if (isDesktop) {
    const { emit } = await import("@tauri-apps/api/event");
    await emit(POPOUT_EVENT, m);
    return;
  }
  if (typeof BroadcastChannel === "undefined") return;
  const bc = new BroadcastChannel(POPOUT_EVENT);
  bc.postMessage(m);
  bc.close();
}

// ---------------------------------------------------------------------------------- Config Manager
/** One Config Manager operation (shared configuration store on Google Drive); throws the store's message. */
export async function cmCall<T = unknown>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  if (isDesktop) {
    const { invoke } = await import("@tauri-apps/api/core");
    try { return await invoke<T>("cm_call", { op, args }); }
    catch (e) { throw new Error(typeof e === "string" ? e : (e as Error)?.message ?? String(e)); }
  }
  let r: Response;
  try {
    r = await fetch(`api/cm/${op}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Vision-Studio": "1" }, body: JSON.stringify(args) });
  } catch (e) {
    throw new Error(`${appName()}'s web server did not answer (${(e as Error).message})`);
  }
  const body = (await r.json().catch(() => null)) as { ok: boolean; value?: T; error?: string } | null;
  if (!body) throw new Error(r.status === 404 ? `This page has no ${appName()} program behind it` : `Unexpected answer (HTTP ${r.status})`);
  if (!body.ok) throw new Error(body.error ?? "Failed");
  return body.value as T;
}

// ---------------------------------------------------------------------------------- Review (run folders)
/**
 * One Review request (src-tauri/src/runs.rs): run.json and sequence results into a run folder,
 * the run list, and read-only queries on a run's DuckDB files. Throws the core's message.
 */
export async function reviewCall<T = unknown>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  if (isDesktop) {
    const { invoke } = await import("@tauri-apps/api/core");
    try { return await invoke<T>("review_call", { op, args }); }
    catch (e) { throw new Error(typeof e === "string" ? e : (e as Error)?.message ?? String(e)); }
  }
  let r: Response;
  try {
    r = await fetch(`api/review/${op}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Vision-Studio": "1" }, body: JSON.stringify(args) });
  } catch (e) {
    throw new Error(`${appName()}'s web server did not answer (${(e as Error).message})`);
  }
  const body = (await r.json().catch(() => null)) as { ok: boolean; value?: T; error?: string } | null;
  if (!body) throw new Error(r.status === 404 ? `This page has no ${appName()} program behind it` : `Unexpected answer (HTTP ${r.status})`);
  if (!body.ok) throw new Error(body.error ?? "Failed");
  return body.value as T;
}
