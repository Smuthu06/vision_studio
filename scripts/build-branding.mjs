#!/usr/bin/env node
/**
 * Build-time branding: the program's file name and its embedded icon, from config/branding.ini.
 *
 *   [branding]
 *   name     = ACME Camera Lab      → product name (exe properties, installer, window title default)
 *   icon     = logo.png             → also the exe icon when [build] exe_icon is empty (PNG / ICO)
 *   [build]
 *   exe_name = ACMEStudio           → release\ACMEStudio\ACMEStudio.exe (+ ACMEStudio.ini)
 *   exe_icon = logo.png             → icon embedded in the exe (taskbar, Explorer, desktop shortcut)
 *
 * Writes into src-tauri/target/branding/:
 *   tauri.branding.json   config merged into the build:  npx tauri build --config <this file>
 *   icons/                the generated icon set (when an icon is configured)
 *   branding.cmd          set "EXE_NAME=…" / "PRODUCT_NAME=…" / "BRAND_CONF=…"  (build-windows.bat)
 *   branding.env          the same as KEY='value' lines (sh: . branding.env)
 *
 * Usage: node scripts/build-branding.mjs [path/to/branding.ini]
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULTS = { name: "Vision Studio", exeName: "VisionStudio" };
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Same value rules as the program: strip quotes, drop " ; comment" / " # comment". */
function cleanValue(raw) {
  let v = raw.trim();
  const q = v[0];
  if ((q === '"' || q === "'") && v.indexOf(q, 1) > 0) return v.slice(1, v.indexOf(q, 1));
  const m = v.match(/\s[;#]/);
  if (m) v = v.slice(0, m.index);
  return v.trim();
}

/** { branding: {...}, build: {...} } with lower-case keys. */
export function parseIni(text) {
  const out = {};
  let section = "";
  for (const line0 of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = line0.trim();
    if (!line || line.startsWith(";") || line.startsWith("#")) continue;
    const s = line.match(/^\[([^\]]+)\]/);
    if (s) { section = s[1].trim().toLowerCase(); continue; }
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    (out[section] ??= {})[line.slice(0, eq).trim().toLowerCase()] = cleanValue(line.slice(eq + 1));
  }
  return out;
}

const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
/** A Windows file name without extension: letters, digits, space, - _ . ( ); no leading/trailing space or dot. */
export function checkExeName(v) {
  const n = v.replace(/\.exe$/i, "");
  if (!n) return { ok: false, why: "is empty" };
  if (n.length > 64) return { ok: false, why: "is longer than 64 characters" };
  if (!/^[A-Za-z0-9 _.()-]+$/.test(n)) return { ok: false, why: "may only use letters, digits, spaces and - _ . ( )" };
  if (/^[ .]|[ .]$/.test(n)) return { ok: false, why: "must not start or end with a space or dot" };
  if (WIN_RESERVED.test(n)) return { ok: false, why: "is a reserved Windows name" };
  return { ok: true, name: n };
}

/**
 * Resolve the build branding from the INI text. `dir` = the INI's folder (relative icon paths).
 * Returns { name, exeName, icon: absolute path | null, warnings: [], errors: [] }.
 */
export function resolveBuildBranding(text, dir) {
  const ini = parseIni(text);
  const b = ini.branding ?? {};
  const k = ini.build ?? {};
  const r = { name: DEFAULTS.name, exeName: DEFAULTS.exeName, icon: null, warnings: [], errors: [] };
  if (b.name) {
    const n = b.name.replace(/[\u0000-\u001f]/g, "").trim();
    if (n && n.length <= 60) r.name = n; else r.warnings.push(`[branding] name '${b.name}' ignored (1 to 60 characters)`);
  }
  if (k.exe_name) {
    const c = checkExeName(k.exe_name);
    if (c.ok) r.exeName = c.name; else r.errors.push(`[build] exe_name '${k.exe_name}' ${c.why}`);
  }
  const abs = (p) => (isAbsolute(p) ? p : resolve(dir, p));
  if (k.exe_icon) {
    const p = abs(k.exe_icon);
    const ext = extname(p).toLowerCase();
    if (![".png", ".svg", ".ico"].includes(ext)) r.errors.push(`[build] exe_icon '${k.exe_icon}': use a square .png (512 x 512 or larger), .svg or .ico`);
    else if (!existsSync(p)) r.errors.push(`[build] exe_icon '${k.exe_icon}' not found (looked for ${p})`);
    else r.icon = p;
  } else if (b.icon) {
    // no exe_icon: the application icon, when it is a format the exe can use
    const p = abs(b.icon);
    const ext = extname(p).toLowerCase();
    if ([".png", ".svg", ".ico"].includes(ext) && existsSync(p)) r.icon = p;
    else r.warnings.push(`[branding] icon '${b.icon}' cannot be the exe icon (PNG, SVG or ICO next to branding.ini needed); the exe keeps the built-in icon – set [build] exe_icon`);
  }
  return r;
}

const BUILT_IN_ICONS = ["icons/32x32.png", "icons/128x128.png", "icons/128x128@2x.png", "icons/icon.icns", "icons/icon.ico"];

/** Generate the icon set and the Tauri config override; returns the paths written. */
export function writeBuildBranding(r, outDir) {
  const tauriDir = join(ROOT, "src-tauri");
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  let icons = BUILT_IN_ICONS;
  if (r.icon) {
    const iconDir = join(outDir, "icons");
    mkdirSync(iconDir, { recursive: true });
    if (extname(r.icon).toLowerCase() === ".ico") {
      // an .ico is the Windows icon as it is; the other platforms keep the built-in images
      copyFileSync(r.icon, join(iconDir, "icon.ico"));
      icons = [...BUILT_IN_ICONS.filter((i) => !i.endsWith(".ico")), relative(tauriDir, join(iconDir, "icon.ico"))];
    } else {
      // the Tauri CLI's own entry script through node: no shell, so paths with spaces are safe
      const cli = join(ROOT, "node_modules", "@tauri-apps", "cli", "tauri.js");
      try {
        execFileSync(process.execPath, [cli, "icon", r.icon, "--output", iconDir], { cwd: ROOT, stdio: "pipe" });
      } catch (e) {
        throw new Error(`tauri icon could not use ${r.icon}:\n${String(e.stderr ?? "")}${String(e.stdout ?? "")}`.trim());
      }
      icons = ["32x32.png", "128x128.png", "128x128@2x.png", "icon.icns", "icon.ico"].map((f) => relative(tauriDir, join(iconDir, f)));
      for (const f of icons) if (!existsSync(join(tauriDir, f))) throw new Error(`tauri icon did not produce ${f}`);
    }
  }
  const conf = { productName: r.name, bundle: { icon: icons.map((p) => p.split("\\").join("/")) } };
  const confPath = join(outDir, "tauri.branding.json");
  writeFileSync(confPath, JSON.stringify(conf, null, 2) + "\n");
  const vars = { EXE_NAME: r.exeName, PRODUCT_NAME: r.name, BRAND_CONF: confPath, BRAND_ICON: r.icon ?? "" };
  // cmd: "set" lines; % and ^ are not allowed in names / paths we accept, quotes keep spaces
  writeFileSync(join(outDir, "branding.cmd"), Object.entries(vars).map(([k, v]) => `set "${k}=${v}"`).join("\r\n") + "\r\n");
  // sh: single-quoted, so names with spaces can be sourced ( . branding.env )
  const sq = (v) => `'${String(v).split("'").join("'\\''")}'`;
  writeFileSync(join(outDir, "branding.env"), Object.entries(vars).map(([k, v]) => `${k}=${sq(v)}`).join("\n") + "\n");
  return { confPath, conf };
}

function main() {
  const iniPath = resolve(process.argv[2] ?? join(ROOT, "config", "branding.ini"));
  const text = existsSync(iniPath) ? readFileSync(iniPath, "utf8") : "";
  if (!text) console.warn(`branding: ${iniPath} not found – building with the built-in name and icon`);
  const r = resolveBuildBranding(text, dirname(iniPath));
  for (const w of r.warnings) console.warn(`branding: warning: ${w}`);
  if (r.errors.length) {
    for (const e of r.errors) console.error(`branding: error: ${e}`);
    console.error(`branding: fix ${iniPath} and build again`);
    process.exit(1);
  }
  if (r.icon && statSync(r.icon).size > 10 * 1024 * 1024) { console.error(`branding: error: ${r.icon} is larger than 10 MB`); process.exit(1); }
  const out = join(ROOT, "src-tauri", "target", "branding");
  let conf;
  try {
    ({ conf } = writeBuildBranding(r, out));
  } catch (e) {
    console.error(`branding: error: ${e.message}`);
    process.exit(1);
  }
  console.log(`branding: ${r.exeName}.exe · product name "${r.name}" · icon ${r.icon ?? "built-in"}`);
  console.log(`branding: wrote ${relative(ROOT, out)} (icons: ${conf.bundle.icon.length})`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
