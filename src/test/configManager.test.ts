import { describe, expect, it } from "vitest";
import { VERSION_RE, nameProblem, nextVersion } from "../ui/ConfigManager";

describe("Config Manager form checks (same rules as the program)", () => {
  it("versions", () => {
    for (const v of ["1.0.0", "10.2.33", "1.0.0-rc1"]) expect(VERSION_RE.test(v), v).toBe(true);
    for (const v of ["1.0", "v1.0.0", "01.0.0", "1.0.0-", "a.b.c", ""]) expect(VERSION_RE.test(v), v).toBe(false);
    expect(nextVersion([])).toBe("1.0.0");
    expect(nextVersion(["1.0.0", "1.0.9", "0.9.0"])).toBe("1.0.10");
    expect(nextVersion(["2.0.0-rc1", "1.4.2"])).toBe("2.0.1");
  });
  it("folder names", () => {
    expect(nameProblem("Host Name", " CHE7-L24413 ")).toBeNull();
    expect(nameProblem("Host Name", "")).toMatch(/required/);
    expect(nameProblem("Host Name", "a/b")).toMatch(/may not contain/);
    expect(nameProblem("Host Name", "x.")).toMatch(/dot/);
    expect(nameProblem("Project Code", "Users")).toMatch(/Users/);
  });
});
