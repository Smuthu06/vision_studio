import { describe, expect, it } from "vitest";
import {
  MAX_WALL_CHANNELS, parseWallKey, restoreWall, selectionRequests, toggleWall, wallKey, wallLayout, wallStorageKey,
} from "../core/channelWall";
import { REQUEST_SUBJECTS, selectionPayload, TOPIC } from "../core/vision";

describe("camera wall", () => {
  it("splits the screen by the number of channels", () => {
    expect(wallLayout(0)).toMatchObject({ cols: 1, slots: 1 });
    expect(wallLayout(1)).toMatchObject({ cols: 1, slots: 1 });
    expect(wallLayout(2)).toMatchObject({ cols: 2, slots: 2 });
    // 3 channels: 2 × 2 with one empty tile
    expect(wallLayout(3)).toMatchObject({ cols: 2, slots: 4 });
    expect(wallLayout(4)).toMatchObject({ cols: 2, slots: 4 });
  });

  it("keys channels by camera model and channel", () => {
    expect(wallKey({ cameraModel: "SVS", channel: "front" })).toBe("SVS/front");
    expect(parseWallKey("SVS/front")).toEqual({ cameraModel: "SVS", channel: "front" });
    expect(parseWallKey("SVS/a/b")).toEqual({ cameraModel: "SVS", channel: "a/b" });
    expect(parseWallKey("/front")).toBeNull();
    expect(parseWallKey("SVS/")).toBeNull();
  });

  it("allows at most 4 channels", () => {
    expect(MAX_WALL_CHANNELS).toBe(4);
    let s: string[] = [];
    for (const k of ["a/1", "a/2", "b/1", "b/2"]) s = toggleWall(s, k).selection;
    expect(s).toEqual(["a/1", "a/2", "b/1", "b/2"]);
    const more = toggleWall(s, "c/1");
    expect(more.full).toBe(true);
    expect(more.selection).toEqual(s);
    expect(toggleWall(s, "a/2")).toEqual({ selection: ["a/1", "b/1", "b/2"], full: false });
  });

  it("restores a saved choice the tester still has", () => {
    const have = ["SVS/front", "SVS/rear", "SVS/left", "Polaris/CH0", "Polaris/CH1"];
    expect(restoreWall(["SVS/rear", "gone/x", "SVS/rear", "Polaris/CH1"], have)).toEqual(["SVS/rear", "Polaris/CH1"]);
    expect(restoreWall(["gone/x"], have)).toEqual(have.slice(0, 4));
    expect(restoreWall("not a list", have)).toEqual(have.slice(0, 4));
    expect(restoreWall(["SVS/front", "SVS/rear", "SVS/left", "Polaris/CH0", "Polaris/CH1"], have)).toHaveLength(4);
  });

  it("sends one request per camera model, and [] for one that dropped out", () => {
    expect(selectionRequests([], ["SVS/front", "Polaris/CH0", "SVS/rear"])).toEqual([
      { cameraModel: "SVS", channels: ["front", "rear"] },
      { cameraModel: "Polaris", channels: ["CH0"] },
    ]);
    expect(selectionRequests(["SVS/front", "Polaris/CH0"], ["SVS/rear"])).toEqual([
      { cameraModel: "SVS", channels: ["rear"] },
      { cameraModel: "Polaris", channels: [] },
    ]);
    expect(selectionRequests(["SVS/front"], [])).toEqual([{ cameraModel: "SVS", channels: [] }]);
  });

  it("uses the agreed subject and payload", () => {
    expect(TOPIC.channelSelection).toBe("vision.channel.selection");
    expect(REQUEST_SUBJECTS).toContain("vision.channel.selection");
    expect(selectionPayload("sample", ["front", "rear"])).toEqual({ cameraModel: "sample", channels: ["front", "rear"] });
    expect(wallStorageKey("Bench_A")).toBe("vision-studio.wall.Bench_A");
  });
});

describe("image sizes of a virtual channel (camera wall tiles, Image Display)", () => {
  it("are found behind a camera model that has a Reaction FuSa node", async () => {
    const { readFileSync } = await import("node:fs");
    const { documentFromText, walk } = await import("../core/model");
    const { exportNodeJson } = await import("../core/ctpTester");
    const { defaultCatalog } = await import("../core/catalog");
    const { vcImageSizes } = await import("../core/vision");
    const doc = documentFromText(readFileSync("e2e/fixtures/backend/Backend_Bench_v1.0.0.json", "utf8"));
    // the first camera model gets a Reaction FuSa child after its channels, as Start adds one from the project
    const cams = [...walk(doc.root)].filter((n) => n.type === "testerCamera");
    cams[0].children.push({ id: "fusa-test", type: "testerFusa", params: {}, children: [] });
    const vcs = [...walk(doc.root)].filter((n) => n.type === "testerVc");
    expect(vcs).toHaveLength(2);
    // the second camera model's VC: the search walks past the FuSa node of the first one
    expect(vcImageSizes(exportNodeJson(doc.root, vcs[1], defaultCatalog()))).toEqual([[1632, 1290], [1824, 1536]]);
  });
});
