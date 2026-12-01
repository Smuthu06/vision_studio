import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { MANUALS, manualFor } from "../core/manuals";

const repo = path.resolve(__dirname, "../..");

describe("user manuals (Help › User manual)", () => {
  it("has a PDF in docs/user manual for every language", () => {
    for (const m of MANUALS) expect(fs.existsSync(path.join(repo, "docs/user manual", m.file)), m.file).toBe(true);
  });

  it("matches the native app's list (src-tauri/src/manual.rs)", () => {
    const rs = fs.readFileSync(path.join(repo, "src-tauri/src/manual.rs"), "utf8");
    const start = rs.indexOf("pub const MANUALS");
    const block = rs.slice(start, rs.indexOf("];", start));
    const native = [...block.matchAll(/\("([^"]+)", "([^"]+)"\)/g)].map((m) => [m[1], m[2]]);
    expect(native).toEqual(MANUALS.map((m) => [m.code, m.file]));
  });

  it("finds manuals by language code only", () => {
    expect(manualFor("de")?.file).toBe("Vision_Studio_Benutzerhandbuch_DE.pdf");
    expect(manualFor("../etc/passwd")).toBeUndefined();
    expect(manualFor("Vision_Studio_User_Manual_EN.pdf")).toBeUndefined();
  });
});
