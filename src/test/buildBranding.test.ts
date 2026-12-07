import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error - plain .mjs build script, no type declarations
import { checkExeName, parseIni, resolveBuildBranding } from "../../scripts/build-branding.mjs";

describe("build branding (config/branding.ini > [build])", () => {
  it("config/branding.ini is valid (whatever name and icon it is set to)", () => {
    const r = resolveBuildBranding(readFileSync("config/branding.ini", "utf8"), "config");
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.name).toBeTruthy();
    expect(checkExeName(r.exeName).ok).toBe(true);
  });

  it("without values: VisionStudio.exe, Vision Studio, the built-in icon", () => {
    const r = resolveBuildBranding("[branding]\nname =\nicon =\n[build]\nexe_name =\nexe_icon =\n", tmpdir());
    expect(r).toMatchObject({ name: "Vision Studio", exeName: "VisionStudio", icon: null, errors: [], warnings: [] });
  });

  it("reads exe_name and exe_icon; falls back to the [branding] icon", () => {
    const d = mkdtempSync(join(tmpdir(), "vs-bb-"));
    writeFileSync(join(d, "logo.png"), "x");
    writeFileSync(join(d, "app.ico"), "x");
    const a = resolveBuildBranding("﻿[branding]\r\nname = \"ACME Camera Lab\"\r\nicon = logo.png\r\n[build]\r\nexe_name = ACME Studio.exe ; file\r\n", d);
    expect(a).toMatchObject({ name: "ACME Camera Lab", exeName: "ACME Studio", icon: join(d, "logo.png"), errors: [] });
    const b = resolveBuildBranding("[branding]\nicon = logo.png\n[build]\nexe_icon = app.ico\n", d);
    expect(b.icon).toBe(join(d, "app.ico"));
    const c = resolveBuildBranding("[branding]\nicon = logo.jpg\n", d);
    expect(c.icon).toBeNull();
    expect(c.warnings[0]).toContain("cannot be the exe icon");
  });

  it("refuses bad names and icons", () => {
    expect(checkExeName("con").ok).toBe(false);
    expect(checkExeName("a/b").ok).toBe(false);
    expect(checkExeName("name.").ok).toBe(false);
    expect(checkExeName("Vision Studio (Lab 2)")).toEqual({ ok: true, name: "Vision Studio (Lab 2)" });
    const r = resolveBuildBranding("[build]\nexe_name = x:y\nexe_icon = missing.png\n", tmpdir());
    expect(r.errors).toHaveLength(2);
    expect(resolveBuildBranding("[build]\nexe_icon = logo.bmp\n", tmpdir()).errors[0]).toContain(".png");
    expect(parseIni("[A]\nK = v # c\n")).toEqual({ a: { k: "v" } });
  });
});
