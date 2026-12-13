import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildKb, checkEntry, didYouMean, distance, fill, search, stem, suggestions, terms, type KbFile } from "../core/assistant";
import builtin from "../core/assistantKb.json";
import { DEFS } from "../core/model";
import { CAMERA_PAGES, CHANNEL_PAGES, EL_FAULT_PAGES, FRAME_WORKER_PAGES, FUSA_PAGES, I2C_FAULT_PAGES, VC_PAGES, WORKER_PAGES } from "../ui/RunPanels";

const TYPES = Object.keys(DEFS);
const kb = buildKb(builtin as KbFile, undefined, TYPES);
const top = (q: string, ctx?: Parameters<typeof search>[2]) => search(kb, q, ctx)[0]?.entry.id;

describe("assistant knowledge base (built in)", () => {
  it("loads without warnings, ids unique", () => {
    expect(kb.warnings).toEqual([]);
    const ids = (builtin as KbFile).entries.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(kb.entries.length).toBeGreaterThanOrEqual(40);
  });

  it("opens only pages the node has in Run mode", () => {
    const pages: Record<string, readonly string[]> = {
      testerCamera: CAMERA_PAGES, testerChannel: CHANNEL_PAGES, i2cWorker: WORKER_PAGES, testerVc: VC_PAGES,
      frameAnalysisWorker: FRAME_WORKER_PAGES, testerFusa: FUSA_PAGES, testerElFault: EL_FAULT_PAGES, testerI2cFault: I2C_FAULT_PAGES,
    };
    for (const e of kb.entries) for (const s of e.steps) {
      if (!s.go?.page) continue;
      expect(s.go.node, `${e.id}: a page needs a node`).toBeTruthy();
      expect(pages[s.go.node!], `${e.id}: ${s.go.node} has no Run pages`).toBeTruthy();
      expect(pages[s.go.node!], `${e.id}: ${s.go.node} has no page ${s.go.page}`).toContain(s.go.page);
    }
  });

  it("highlights labels that exist in the UI", () => {
    const ui = ["App.tsx", "ui/RunPanels.tsx", "ui/VcPanels.tsx", "ui/FusaPanels.tsx", "ui/LogPanels.tsx", "ui/FaultPanels.tsx"]
      .map((f) => readFileSync(`src/${f}`, "utf8").replace(/\r\n/g, "\n")).join("\n");
    for (const e of kb.entries) for (const s of e.steps) {
      const h = s.go?.highlight;
      if (h) expect(ui.includes(`"${h}"`) || ui.includes(`>${h}<`) || ui.includes(`${h}\n`), `${e.id}: no control "${h}"`).toBe(true);
    }
  });

  it("every Run-mode answer says how to get to Run mode", () => {
    for (const e of kb.entries.filter((x) => x.when === "run" && x.steps.some((s) => s.go?.page)))
      expect(e.steps.some((s) => /Start/.test(s.text)), e.id).toBe(true);
  });
});

describe("assistant search", () => {
  it.each([
    ["how do I read a register", "read-register"],
    ["read register", "read-register"],
    ["how to get 1st frame time", "first-frame-time"],
    ["first frame", "first-frame-time"],
    ["frist frame tiem", "first-frame-time"],
    ["write register", "write-register"],
    ["write i2c value", "write-register"],
    ["camera voltage", "voltage-current"],
    ["current consumption", "voltage-current"],
    ["power off the camera", "camera-power"],
    ["flash firmware", "camera-flashing"],
    ["update camera firmware", "camera-flashing"],
    ["what is the fps", "frame-rate"],
    ["save an image", "save-image"],
    ["backend no reply", "backend-no-reply"],
    ["change endpoint name", "topic-prefix"],
    ["camera temperature", "temperature"],
    ["create tester", "new-tester"],
    ["new project", "new-project"],
    ["image is black", "no-image"],
    ["crc errors", "frame-errors"],
    ["pulse", "pulse"],
    ["fusa time", "fusa"],
    ["inject a fault", "fault-injection"],
    ["excel sheet", "convert-sheet"],
    ["keyboard shortcuts", "shortcuts"],
    ["send i2c script", "send-i2c-file"],
    ["embedded line", "embedded-line"],
    ["start logging", "logging"],
    ["connect camera", "connect-channels"],
    ["workers not active", "health-status"],
    ["cannot edit", "locked-editing"],
  ])("“%s” → %s", (q, id) => {
    expect(top(q)).toBe(id);
  });

  it("finds nothing for unrelated words, and suggests spellings", () => {
    expect(search(kb, "banana smoothie")).toEqual([]);
    expect(search(kb, "the a of")).toEqual([]);
    expect(didYouMean(kb, "volatge")).toContain("voltage");
  });

  it("prefers answers for the selected node when the question is vague", () => {
    const onChannel = search(kb, "execute", { running: true, doc: "tester", node: "testerChannel" }).map((h) => h.entry);
    expect(onChannel[0].nodes).toContain("testerChannel");
  });

  it("suggests answers for what the user is doing", () => {
    expect(suggestions(kb, { running: true, doc: "tester", node: "testerChannel" }).map((e) => e.id)).toContain("first-frame-time");
    expect(suggestions(kb, { running: false, doc: null }).map((e) => e.id)).toContain("what-is");
  });
});

describe("assistant text helpers", () => {
  it("stems, splits and measures", () => {
    expect(stem("registers")).toBe("register");
    expect(stem("reading")).toBe("read");
    expect(stem("1st")).toBe("1st");
    expect(terms("How do I read the 1st-frame time?")).toEqual(["read", "1st", "frame", "time"]);
    expect(distance("volatge", "voltage")).toBe(1);
    expect(distance("frist", "first")).toBe(1);
    expect(distance("abc", "xyz", 1)).toBe(2);
  });

  it("fills the topic and the program name", () => {
    expect(fill("sent on %s.channel.connect by {app}", "acme", "ACME Lab")).toBe("sent on acme.channel.connect by ACME Lab");
    expect(fill("100 %s of it", "acme", "x")).toBe("100 %s of it");
  });
});

describe("the bench's own knowledge base", () => {
  const custom = {
    entries: [
      { id: "bench-a-init", title: "Initialize bench A cameras", category: "Our bench", summary: "After every power cycle.",
        keywords: ["bench a"], steps: ["Send bench_a_init.txt", { text: "Connect", go: { node: "testerChannel", page: "status" } }] },
      { id: "read-register", title: "Read a register on our bench", category: "Our bench", steps: ["Use the I2C Transaction page."] },
      { id: "pulse", hidden: true },
      { id: "broken", title: "No steps" },
      { id: "bad-node", title: "x", steps: [{ text: "x", go: { node: "nope" } }] },
    ],
    synonyms: [["blob", "image"]],
  };
  const mine = buildKb(builtin as KbFile, custom, TYPES);

  it("adds, replaces and hides entries; reports bad ones", () => {
    expect(mine.entries.find((e) => e.id === "bench-a-init")?.source).toBe("custom");
    expect(mine.entries.find((e) => e.id === "read-register")?.title).toBe("Read a register on our bench");
    expect(mine.entries.some((e) => e.id === "pulse")).toBe(false);
    expect(mine.warnings.join("\n")).toMatch(/broken: no steps/);
    expect(mine.warnings.join("\n")).toMatch(/bad-node: unknown node type "nope"/);
    expect(search(mine, "init bench a")[0].entry.id).toBe("bench-a-init");
    expect(search(mine, "save blob")[0].entry.id).toBe("save-image");
  });

  it("the example in config/assistant_kb.json is valid", () => {
    const file = JSON.parse(readFileSync("config/assistant_kb.json", "utf8"));
    expect(file.entries).toEqual([]);
    expect(typeof checkEntry(file._example, TYPES)).toBe("object");
    expect(buildKb(builtin as KbFile, { entries: [file._example] }, TYPES).warnings).toEqual([]);
  });

  it("reports a file without entries", () => {
    expect(buildKb(builtin as KbFile, { foo: 1 }, TYPES).warnings).toContain('custom knowledge base: no "entries" list');
  });
});
