/** What a tester configuration offers a sequence: camera models, channels, virtual channels, faults and FuSa rules. */
import type { Catalog } from "./catalog";
import type { CNode } from "./model";
import type { Json } from "./schema";
import type { TesterCameraShape, TesterShape } from "./sequence";
import { isPassthrough, testerFusaRules, testerPassFaults } from "./ctpTester";

/** pass: in a PassthroughMode – only there faults can be injected, and only elsewhere FuSa rules checked (as in Classic). */
const cameraNodes = (root: CNode): Array<{ cam: CNode; pass: boolean }> => {
  const out: Array<{ cam: CNode; pass: boolean }> = [];
  const walk = (n: CNode, pass: boolean) => {
    if (n.type === "testerCamera") out.push({ cam: n, pass });
    else n.children.forEach((k) => walk(k, n.type === "testerMode" ? isPassthrough(n.params.mode) : pass));
  };
  walk(root, false);
  return out;
};
const nameOf = (v: Json) => String(v.faultName ?? "");
const uniq = (l: string[]) => [...new Set(l.filter(Boolean))];

/** The catalog's ctx must hold the tester's project for faults and rules; without it they are left out. */
export function testerShapeOf(root: CNode, catalog: Catalog): TesterShape {
  const cameras = new Map<string, TesterCameraShape>();
  const project = !!catalog.ctx?.project?.root;
  for (const { cam, pass } of cameraNodes(root)) {
    const name = String(cam.params.name ?? "");
    if (!name) continue;
    const c = cameras.get(name) ?? { name, channels: [] };
    cameras.set(name, c);
    for (const ch of cam.children) {
      const chName = String(ch.params.channelName ?? "");
      if (ch.type !== "testerChannel" || !chName || c.channels.some((x) => x.name === chName)) continue;
      c.channels.push({ name: chName, vcs: ch.children.filter((v) => v.type === "testerVc").map((v) => String(v.params.name ?? "")).filter(Boolean) });
    }
    if (project) {
      const f = pass ? testerPassFaults(cam, catalog) : { embeddedLine: [], i2c: [] };
      c.elFaults = uniq([...(c.elFaults ?? []), ...f.embeddedLine.map(nameOf)]);
      c.i2cFaults = uniq([...(c.i2cFaults ?? []), ...f.i2c.map(nameOf)]);
    }
    // without the project file the tester may still carry the rules it was saved with
    const rules = pass ? [] : testerFusaRules(cam, catalog).map(nameOf);
    if (project || rules.length) c.fusaRules = uniq([...(c.fusaRules ?? []), ...rules]);
  }
  return { name: String(root.params.applicationName ?? ""), cameras: [...cameras.values()].filter((c) => c.channels.length) };
}

export function findFault(root: CNode, catalog: Catalog, cameraModel: string, type: "embeddedLine" | "i2c", name: string): Json | undefined {
  for (const { cam, pass } of cameraNodes(root)) {
    if (!pass || String(cam.params.name ?? "") !== cameraModel) continue;
    const f = testerPassFaults(cam, catalog)[type].find((x) => nameOf(x) === name);
    if (f) return f;
  }
  return undefined;
}

export function findFusaRule(root: CNode, catalog: Catalog, cameraModel: string, name: string): Json | undefined {
  for (const { cam, pass } of cameraNodes(root)) {
    if (pass || String(cam.params.name ?? "") !== cameraModel) continue;
    const r = testerFusaRules(cam, catalog).find((x) => nameOf(x) === name);
    if (r) return r;
  }
  return undefined;
}
