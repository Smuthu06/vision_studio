import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { benchApi } from "./dev/bench-api";

/** Help › Info: the front end's build, e.g. 2026.12.29.1530 (03f4e5b). No commit when built from a ZIP download. */
function frontendBuild(): string {
  const root = fileURLToPath(new URL(".", import.meta.url));
  const d = new Date(), two = (n: number) => String(n).padStart(2, "0");
  let commit = "";
  if (existsSync(`${root}.git`)) {
    try { commit = execFileSync("git", ["rev-parse", "--short=7", "HEAD"], { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); }
    catch { /* no git on this PC */ }
  }
  return `${d.getFullYear()}.${two(d.getMonth() + 1)}.${two(d.getDate())}.${two(d.getHours())}${two(d.getMinutes())}${commit ? ` (${commit})` : ""}`;
}

// `vite build --mode single` produces one self-contained index.html (easy to host / share).
// `npm run dev` / `npm run preview` also serve the Vision Studio web API (dev/bench-api.ts), so
// the browser UI saves into the configuration folders without the native app.
export default defineConfig(({ mode }) => ({
  plugins: [react(), benchApi(fileURLToPath(new URL(".", import.meta.url))), ...(mode === "single" ? [viteSingleFile()] : [])],
  define: {
    __FRONTEND_BUILD__: JSON.stringify(frontendBuild()),
    __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8")).version),
  },
  base: "./",
  clearScreen: false,
  server: { port: 1420, strictPort: true },          // fixed port for `tauri dev`
  envPrefix: ["VITE_", "TAURI_"],
  build: {
    outDir: mode === "single" ? "dist-single" : "dist",
    target: "es2021",
    sourcemap: false,
  },
  test: { environment: "node" },
}));
