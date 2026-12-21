/** Right pane: breadcrumb, validation banner and the editor registered for the selected node type. */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  autoGpioRoutes, childOptions, defOf, EMBEDDED_INFO_TABLE, EMBEDDED_LINE_TABLE, FRAME_OUTPUT_TABLE, GPIO_TABLE,
  nodeLabel, nodeSummary, type ChildOption, type IconName, type CNode, type Issue, type NodeType, type TreeIndex,
} from "../core/model";
import { delPath, isEmpty, isRequired, kindOf, RANK, setPath, SERIAL_CHANNEL_MAX, type FieldSpec, type Json, type TableSpec } from "../core/schema";
import type { Recipe } from "../state/store";
import { cascadeHardware, cascadeTesterCamera, resolveSpec, type Catalog } from "../core/catalog";
import { bitFileDeviceMode, featureEnabled, fieldsInMode, findChild, optionRecord, walk } from "../core/model";
import { FEATURE_EMC } from "../core/schema";
import { i2cCheckingMonitoring, multipleDisplayOn, testerFusaRules, testerPassFaults } from "../core/ctpTester";
import { FusaPage, FusaRulesSection, type FusaState } from "./FusaPanels";
import { ElFaultPage, FaultListSection, I2cFaultPage, type FaultRunState } from "./FaultPanels";
import {
  CAMERA_PAGES, CHANNEL_PAGES, EL_FAULT_PAGES, FRAME_WORKER_PAGES, FUSA_PAGES, I2C_FAULT_PAGES, VC_PAGES, WORKER_PAGES, CameraPulse, CameraStatus, ChannelI2c, ChannelStatus, LockedConfig, RunPages,
  type CameraRun, type ChannelRun, type LiveFrames, type PulseRun, type RunCommand, type RunPage,
} from "./RunPanels";
import { DEFS } from "../core/model";
import { sensorLimits, type LogKind } from "../core/measurements";
import { FrameErrorsPage, I2cLogPage, type FrameErrorState, type LogTabState } from "./LogPanels";
import { ElInfoPage, FrameAnalysisPage, ImageDisplayPage, type VcRun } from "./VcPanels";

/** Table spec with its catalog-backed columns turned into dropdowns. */
const resolvedTable = (t: TableSpec, c: Catalog): TableSpec =>
  t.columns.some((x) => x.source) ? { ...t, columns: t.columns.map((x) => resolveSpec(x, c, {})) } : t;
import { DataTable, FieldForm, rowsRecipe } from "./fields";
import type { TileChannel, TileTarget } from "./StreamingTiles";
import { Icon, NodeIcon } from "./icons";

export interface FocusRequest { issue: Issue; nonce: number }

export interface EditorProps {
  node: CNode;
  idx: TreeIndex;
  issues: Issue[];                 // issues of this node only
  mutate: (id: string, recipe: Recipe, key?: string) => void;
  onNodeMenu: (node: CNode, x: number, y: number) => void;
  onSelect: (id: string) => void;
  focus: FocusRequest | null;
  toast: (t: string, k?: "info" | "success" | "error") => void;
  detailsOpen: boolean;            // the Details pane documents inputs → keep the form free of helper text
  catalog: Catalog;                // Settings lists behind the dropdowns
  /** Run mode (after Start): configuration locked; camera models and channels get a Status page */
  run?: RunEditor;
}

export type PagedType = "testerCamera" | "testerChannel" | "i2cWorker" | "testerVc" | "frameAnalysisWorker" | "testerFusa" | "testerElFault" | "testerI2cFault";
export interface RunEditor {
  /** The page shown for camera models / channels / I2C workers (kept while moving between nodes of a type). */
  page: (type: PagedType) => RunPage;
  onPage: (type: PagedType, p: RunPage) => void;
  /** I2C worker log tabs: state per worker and tab, and the fetch. */
  log: (workerId: string, kind: LogKind) => LogTabState;
  onLog: (workerId: string, kind: LogKind, patch: Partial<LogTabState>) => void;
  fetchLog: (worker: CNode, kind: LogKind, manual?: boolean) => Promise<void>;
  /** Virtual channel pages: state per VC node, Frame Analysis fetch, CSV of the EL table. */
  vc: (id: string) => VcRun;
  onVc: (id: string, patch: Partial<VcRun>) => void;
  fetchFrames: (vc: CNode, manual?: boolean) => Promise<void>;
  saveElCsv: (vc: CNode) => void;
  /** Frame Analysis Worker: frame errors per camera model / worker node, and the fetch. */
  frameErrors: (id: string) => FrameErrorState;
  onFrameErrors: (id: string, patch: Partial<FrameErrorState>) => void;
  fetchFrameErrors: (node: CNode, manual?: boolean) => Promise<void>;
  /** Reaction FuSa: the check state per node, the check, and the node's rules and channels. */
  fusa: (id: string) => FusaState;
  onFusa: (id: string, patch: Partial<FusaState>) => void;
  checkFusa: (node: CNode) => void;
  fusaOf: (node: CNode) => { rules: Json[]; channels: string[]; subject: string };
  /** Fault Injection (PassthroughMode): the run state per node, Enable / Disable, the node's faults. */
  fault: (id: string) => FaultRunState;
  onFault: (id: string, patch: Partial<FaultRunState>) => void;
  setFault: (node: CNode, enable: boolean) => void;
  faultsOf: (node: CNode) => { faults: Json[]; subject: string };
  /** Image sizes of a virtual channel (tester configuration) for the live image. */
  vcSizes: (vc: CNode) => Array<[number, number]>;
  camera: (id: string) => CameraRun;
  channel: (id: string) => ChannelRun;
  /** Live frame information of a camera model (by its node id). */
  live: (cameraId: string) => LiveFrames;
  now: number;
  onChannel: (id: string, patch: Partial<ChannelRun>) => void;
  onPulse: (cameraId: string, patch: Partial<PulseRun>) => void;
  onCommand: (node: CNode, cmd: RunCommand) => void;
  busy: (node: CNode, cmd: RunCommand) => boolean;
  i2cFiles: string[] | null;
  i2cDir: string | undefined;
}

/** Registry: node type → custom section renderer (falls back to the generic tables). */
type SectionRenderer = (p: EditorProps & { rowsFor: RowsFor }) => ReactNode;
type RowsFor = (path: (string | number)[]) => (fn: (rows: Json[]) => void, opts?: { key?: string; create?: boolean }) => void;

const SECTION_REGISTRY: Partial<Record<NodeType, SectionRenderer>> = {
  hwPassthrough: (p) => <PassthroughSection {...p} />,
  vc: (p) => <VirtualChannelSection {...p} />,
  i2cWorker: (p) => <I2cCheckingSection {...p} />,
  testerFusa: (p) => {
    const cam = p.idx.ancestor(p.node, "testerCamera");
    return <FusaRulesSection rules={cam ? testerFusaRules(cam, p.catalog) : []} fromProject={!!p.catalog.ctx?.project?.root} />;
  },
  testerElFault: (p) => {
    const cam = p.idx.ancestor(p.node, "testerCamera");
    return <FaultListSection kind="el" faults={cam ? testerPassFaults(cam, p.catalog).embeddedLine : []} fromProject={!!p.catalog.ctx?.project?.root} />;
  },
  testerI2cFault: (p) => {
    const cam = p.idx.ancestor(p.node, "testerCamera");
    return <FaultListSection kind="i2c" faults={cam ? testerPassFaults(cam, p.catalog).i2c : []} fromProject={!!p.catalog.ctx?.project?.root} />;
  },
};

export function Editor(props: EditorProps) {
  const { node, idx, issues, mutate, onSelect, focus } = props;
  const def = defOf(node);
  const path = idx.path(node);
  const rowsFor: RowsFor = (p) => (fn, opts) => mutate(node.id, rowsRecipe(p, fn, !!opts?.create), opts?.key ? `${node.id}:${opts.key}` : undefined);

  // focus a field / cell after a problem was activated
  useEffect(() => {
    if (!focus || focus.issue.nodeId !== node.id) return;
    const i = focus.issue;
    if (i.table !== undefined && i.row !== undefined)
      window.dispatchEvent(new CustomEvent("cce:select-row", { detail: { tableId: i.table, row: i.row } }));
    const t = setTimeout(() => {
      const id = i.table !== undefined && i.row !== undefined ? `c-${i.table}-${i.row}-${i.column ?? defOf(node).tables?.[0]?.columns[0].key}` : i.field ? `f-${node.id}-${i.field}` : null;
      let el = id ? document.getElementById(id) : null;
      if (!el && i.table !== undefined && i.row !== undefined) el = document.querySelector(`[id^="c-${CSS.escape(i.table)}-${i.row}-"]`);
      if (el) { el.scrollIntoView({ block: "center", behavior: "smooth" }); (el as HTMLElement).focus({ preventScroll: true }); }
    }, 140);
    return () => clearTimeout(t);
  }, [focus, node]);

  const onField = (spec: FieldSpec, value: Json) =>
    mutate(node.id, (params) => {
      if (!isRequired(spec) && kindOf(spec) === "str" && isEmpty(value)) delPath(params, spec.key);
      else setPath(params, spec.key, value);
      // hardware: a new manufacturer / model narrows the model and IC lists
      if ((node.type === "hwCapture" || node.type === "hwPassthrough") && (spec.key === "manufacture" || spec.key === "model"))
        cascadeHardware(params, props.catalog);
      // tester camera: another project camera model / manufacturer narrows the device lists
      if (node.type === "testerCamera" && (spec.key === "cameraModel" || spec.key === "manufacturer"))
        cascadeTesterCamera(params, props.catalog, idx.ancestor(node, "testerMode")?.params.mode);
      // a bit file is built for one IO density: FPGA_8IN_… → 8in, FPGA_4IN4OUT_… → 4in/4out
      if (node.type === "testerCamera" && spec.key === "fpgaBitFile") {
        const dm = bitFileDeviceMode(String(params.fpgaBitFile ?? ""));
        if (dm) params.deviceMode = dm;
      }
    }, `${node.id}:${spec.key}`);
  const rec = optionRecord(node, idx);
  const on = (feature: string) => featureEnabled(idx, feature, props.catalog);
  const visible = fieldsInMode(def.fields ?? [], node, idx).filter((f) => !f.requiresFeature && (!f.showIf || on(f.showIf)));
  const plainFields = visible.filter((f) => !f.group);
  const groups = [...new Set(visible.filter((f) => f.group).map((f) => f.group!))];

  const custom = SECTION_REGISTRY[node.type];
  const opts = childOptions(node, idx, props.catalog);

  return (
    <div className="editor">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        {path.map((n, i) => (
          <span key={n.id} className="crumb-wrap">
            {i > 0 && <Icon name="chevronRight" size={13} className="crumb-sep" />}
            <button className={`crumb ${i === path.length - 1 ? "current" : ""}`} onClick={() => onSelect(n.id)}>
              {i === path.length - 1 && <NodeIcon name={defOf(n).icon} size={15} />}{nodeLabel(n)}
            </button>
          </span>
        ))}
      </nav>
      <div className="editor-scroll" key={node.id}>
        <header className="editor-head compact">
          <NodeIcon name={def.icon} size={26} />
          <h2>{nodeLabel(node)}</h2>
          {nodeLabel(node) !== def.title && <span className="type-pill">{def.title}</span>}
        </header>
        {!props.detailsOpen && <p className="muted editor-desc">{def.description}</p>}
        {(() => {
          const config = <>
        <Banner issues={issues} />

        {plainFields.length > 0 && (
          <section className="card">
            <h3 className="card-title">Parameters</h3>
            <FieldForm nodeId={node.id} fields={plainFields.map((f) => resolveSpec(f, props.catalog, rec))}
              params={node.params} issues={issues} onChange={onField} showHelp={!props.detailsOpen} />
          </section>
        )}
        {groups.map((g) => (
          <section className="card" key={g}>
            <h3 className="card-title">{g}</h3>
            <FieldForm nodeId={node.id} fields={visible.filter((f) => f.group === g).map((f) => resolveSpec(f, props.catalog, rec))}
              params={node.params} issues={issues} onChange={onField} showHelp={!props.detailsOpen} />
          </section>
        ))}
        {[...new Set((def.fields ?? []).map((f) => f.requiresFeature).filter((f): f is string => !!f))].map((feature) => (
          <FeatureSection key={feature} feature={feature} on={on(feature)} idx={idx} onSelect={onSelect}>
            <FieldForm nodeId={node.id} fields={def.fields!.filter((f) => f.requiresFeature === feature).map((f) => resolveSpec(f, props.catalog, rec))}
              params={node.params} issues={issues} onChange={onField} showHelp={!props.detailsOpen} disabled={!on(feature)} />
          </FeatureSection>
        ))}

        {custom ? custom({ ...props, rowsFor }) : def.tables && (
          def.tableLayout === "tabs"
            ? <TabbedTables node={node} tables={def.tables.map((t) => resolvedTable(t, props.catalog))} issues={issues} rowsFor={rowsFor} focus={focus} />
            : def.tables.map((t) => (
              <section key={t.key} className="card card-flush">
                <DataTable spec={resolvedTable(t, props.catalog)} rows={node.params[t.key]} tableId={t.key} issues={issues} onRows={rowsFor([t.key])} />
              </section>
            ))
        )}

        {node.children.length > 0 && !def.fields && !def.tables && (
          <section className="card">
            <h3 className="card-title">Contents</h3>
            <div className="child-list">
              {node.children.map((c) => (
                <button key={c.id} className="child-item" onClick={() => onSelect(c.id)}>
                  <NodeIcon name={defOf(c).icon} size={28} />
                  <span className="child-text"><b>{nodeLabel(c)}</b><span className="muted small">{nodeSummary(c) || defOf(c).title}</span></span>
                  <Icon name="chevronRight" className="muted" />
                </button>
              ))}
              {(node.unknown ?? []).map((u, i) => (
                <div key={`u${i}`} className="child-item static"><Icon name="info" /><span className="child-text"><b>{Object.keys(u).join(", ")}</b><span className="muted small">Unrecognised entry – preserved on save</span></span></div>
              ))}
            </div>
          </section>
        )}

        {node.children.length === 0 && opts.some((o) => o.enabled) && <NextHint node={node} opts={opts} onNodeMenu={props.onNodeMenu} />}
          </>;
          const run = props.run;
          if (!run) return config;
          const paged = node.type === "testerCamera" || node.type === "testerChannel" || node.type === "i2cWorker" || node.type === "testerVc"
            || node.type === "frameAnalysisWorker" || node.type === "testerFusa" || node.type === "testerElFault" || node.type === "testerI2cFault";
          if (!paged) return <LockedConfig>{config}</LockedConfig>;
          if (node.type === "testerElFault" || node.type === "testerI2cFault") {
            const el = node.type === "testerElFault";
            const pages = el ? EL_FAULT_PAGES : I2C_FAULT_PAGES;
            const page = pages.includes(run.page(node.type)) ? run.page(node.type) : pages.find((p) => p !== "config") ?? pages[0];
            const { faults, subject } = run.faultsOf(node);
            const common = { faults, subject, state: run.fault(node.id), onState: (p: Partial<FaultRunState>) => run.onFault(node.id, p),
              onEnable: (on: boolean) => run.setFault(node, on) };
            return <>
              <RunPages pages={pages} page={page} onPage={(p) => run.onPage(node.type as PagedType, p)} />
              {page === "config" ? <LockedConfig>{config}</LockedConfig>
                : el ? <ElFaultPage key={node.id} {...common} /> : <I2cFaultPage key={node.id} {...common} />}
            </>;
          }
          if (node.type === "testerFusa") {
            const page = FUSA_PAGES.includes(run.page("testerFusa")) ? run.page("testerFusa") : "fusa";
            const { rules, channels, subject } = run.fusaOf(node);
            return <>
              <RunPages pages={FUSA_PAGES} page={page} onPage={(p) => run.onPage("testerFusa", p)} />
              {page === "config" ? <LockedConfig>{config}</LockedConfig>
                : <FusaPage key={node.id} rules={rules} channels={channels} state={run.fusa(node.id)} subject={subject}
                    onState={(p) => run.onFusa(node.id, p)} onCheck={() => run.checkFusa(node)} />}
            </>;
          }
          if (node.type === "frameAnalysisWorker") {
            const page = FRAME_WORKER_PAGES.includes(run.page("frameAnalysisWorker")) ? run.page("frameAnalysisWorker") : "frameErrors";
            const ch = idx.ancestor(node, "testerChannel");
            return <>
              <RunPages pages={FRAME_WORKER_PAGES} page={page} onPage={(p) => run.onPage("frameAnalysisWorker", p)} />
              {page === "config" ? <LockedConfig>{config}</LockedConfig>
                : <FrameErrorsPage key={node.id} scope={`channel ${String(ch?.params.channelName ?? "")}`} state={run.frameErrors(node.id)}
                    channels={ch ? [{ name: String(ch.params.channelName ?? ""), label: nodeLabel(ch) }] : undefined}
                    onState={(p) => run.onFrameErrors(node.id, p)} onFetch={(manual) => run.fetchFrameErrors(node, manual)} />}
            </>;
          }
          if (node.type === "testerVc") {
            const page = VC_PAGES.includes(run.page("testerVc")) ? run.page("testerVc") : "image";
            const cmd = { onCommand: (c: RunCommand) => run.onCommand(node, c), busy: (c: RunCommand) => run.busy(node, c) };
            const ch = idx.ancestor(node, "testerChannel");
            const vcNo = Number(node.params.virtualChannel);
            return <>
              <RunPages pages={VC_PAGES} page={page} onPage={(p) => run.onPage("testerVc", p)} />
              {page === "config" ? <LockedConfig>{config}</LockedConfig>
                : page === "image" ? <ImageDisplayPage key={node.id} state={run.vc(node.id)} onState={(p) => run.onVc(node.id, p)} cmd={cmd}
                    multipleDisplay={multipleDisplayOn(node, idx, props.catalog)} liveSizes={multipleDisplayOn(node, idx, props.catalog) ? null : run.vcSizes(node)}
                    streamingMode={String(ch?.params.streamingMode ?? "")} />
                : page === "el" ? <ElInfoPage state={run.vc(node.id)} onState={(p) => run.onVc(node.id, p)} cmd={cmd} onCsv={() => run.saveElCsv(node)} />
                : <FrameAnalysisPage key={node.id} state={run.vc(node.id)} onState={(p) => run.onVc(node.id, p)} device={String(ch?.params.channelName ?? "")}
                    vc={Number.isFinite(vcNo) ? vcNo : null} onFetch={(manual) => run.fetchFrames(node, manual)} />}
            </>;
          }
          if (node.type === "i2cWorker") {
            const page = WORKER_PAGES.includes(run.page("i2cWorker")) ? run.page("i2cWorker") : "registers";
            const kind = page as LogKind;
            const { config: checking } = i2cCheckingMonitoring(node, idx, props.catalog);
            return <>
              <RunPages pages={WORKER_PAGES} page={page} onPage={(p) => run.onPage("i2cWorker", p)} />
              {page === "config" ? <LockedConfig>{config}</LockedConfig>
                : <I2cLogPage key={`${node.id}:${kind}`} kind={kind} state={run.log(node.id, kind)} sensors={sensorLimits(checking)}
                    onState={(p) => run.onLog(node.id, kind, p)} onFetch={(manual) => run.fetchLog(node, kind, manual)} />}
            </>;
          }
          const type = node.type as "testerCamera" | "testerChannel";
          // PassthroughMode camera models have no Pulse page
          const passCam = type === "testerCamera" && /^passthrough/i.test(String(idx.ancestor(node, "testerMode")?.params.mode ?? ""));
          const pages = type === "testerCamera" ? CAMERA_PAGES.filter((p) => !(passCam && p === "pulse")) : CHANNEL_PAGES;
          const page = pages.includes(run.page(type)) ? run.page(type) : "status";
          const cmd = { onCommand: (c: RunCommand) => run.onCommand(node, c), busy: (c: RunCommand) => run.busy(node, c) };
          const camera = (type === "testerCamera" ? node : idx.ancestor(node, "testerCamera")) ?? undefined;
          const live = run.live(camera?.id ?? "");
          // the tiles' buttons: a channel's Status, its first VC's Image Display, the camera model's Frame errors
          const openTile = (target: TileTarget, ch: TileChannel) => {
            if (target === "image" && ch.vcs[0]) { onSelect(ch.vcs[0].id); run.onPage("testerVc", "image"); }
            else if (target === "frameErrors" && camera) { onSelect(camera.id); run.onPage("testerCamera", "frameErrors"); }
            else { onSelect(ch.node.id); run.onPage("testerChannel", "status"); }
          };
          return <>
            <RunPages pages={pages} page={page} onPage={(p) => run.onPage(type, p)} />
            {page === "config" ? <LockedConfig>{config}</LockedConfig>
              : type === "testerCamera" && page === "frameErrors"
                ? <FrameErrorsPage key={node.id} scope={`all channels of ${String(node.params.name ?? "")}`} state={run.frameErrors(node.id)}
                    channels={[...walk(node)].filter((c) => c.type === "testerChannel").map((c) => ({ name: String(c.params.channelName ?? ""), label: nodeLabel(c) }))}
                    onState={(p) => run.onFrameErrors(node.id, p)} onFetch={(manual) => run.fetchFrameErrors(node, manual)} />
              : type === "testerCamera"
                ? page === "pulse"
                  ? <CameraPulse node={node} state={run.camera(node.id)} onPulse={(p) => run.onPulse(node.id, p)} cmd={cmd} />
                  : <CameraStatus node={node} state={run.camera(node.id)} live={live} now={run.now} cmd={cmd}
                      onOpen={openTile} onConnect={(ch) => run.onCommand(ch.node, "connect")} />
                : page === "i2c"
                  ? <ChannelI2c state={run.channel(node.id)} onState={(p) => run.onChannel(node.id, p)} cmd={cmd} />
                  : <ChannelStatus node={node} camera={camera} state={run.channel(node.id)} live={live} now={run.now}
                      i2cFiles={run.i2cFiles} i2cDir={run.i2cDir} onState={(p) => run.onChannel(node.id, p)} cmd={cmd} onOpen={openTile} />}
          </>;
        })()}
      </div>
    </div>
  );
}

/** Inputs that only apply when a project mode enables `feature` (e.g. EMCfeature). */
function FeatureSection({ feature, on, idx, onSelect, children }: {
  feature: string; on: boolean; idx: TreeIndex; onSelect: (id: string) => void; children: ReactNode;
}) {
  const modes = findChild(idx.root, "modes");
  const title = feature === FEATURE_EMC ? "EMC parameters" : `${feature} parameters`;
  return (
    <section className={`card feature-card ${on ? "is-on" : "is-off"}`}>
      <div className="card-title-row">
        <h3 className="card-title">{title}</h3>
        <span className={`feature-pill ${on ? "on" : ""}`}>
          <Icon name={on ? "check" : "info"} size={13} />{on ? `${feature} enabled` : `${feature} off`}
        </span>
      </div>
      {!on && (
        <p className="feature-hint muted">
          These inputs are used only when a project mode enables <b>{feature}</b>. Their current values are kept in the file but not checked.{" "}
          {modes
            ? <button className="link" onClick={() => onSelect((modes.children[0] ?? modes).id)}>Enable it in Project Modes</button>
            : <>Add Project Modes to the project first (right-click the project).</>}
        </p>
      )}
      {children}
    </section>
  );
}

/** Banner for findings that are not attached to a visible input (cross-node checks).
 *  Field and cell problems are shown inline, so they only get a one-line count here. */
function Banner({ issues }: { issues: Issue[] }) {
  const [open, setOpen] = useState(false);
  const nodeLevel = issues.filter((i) => i.field === undefined && (i.table === undefined || i.row === undefined));
  const inline = issues.length - nodeLevel.length;
  if (!issues.length) return null;
  if (!nodeLevel.length) {
    const errs = issues.filter((i) => i.severity === "error").length;
    return (
      <div className={`banner-mini ${errs ? "sev-error" : "sev-warning"}`} role="status">
        <Icon name={errs ? "error" : "alert"} size={14} />
        {inline} input{inline > 1 ? "s" : ""} need{inline > 1 ? "" : "s"} attention – marked below
      </div>
    );
  }
  const sev = nodeLevel.some((i) => i.severity === "error") ? "error" : "warning";
  const list = [...nodeLevel].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1));
  const shown = open ? list : list.slice(0, 3);
  return (
    <div className={`banner banner-${sev}`} role="status">
      <Icon name={sev === "error" ? "error" : "alert"} size={16} />
      <div className="banner-body">
        <ul>{shown.map((i, n) => <li key={n} className={`li-${i.severity}`}>{i.message}</li>)}</ul>
        {list.length > 3 && <button className="link" onClick={() => setOpen(!open)}>{open ? "Show less" : `Show all ${list.length}`}</button>}
        {inline > 0 && <span className="muted small">{inline} more marked on the inputs below.</span>}
      </div>
    </div>
  );
}

/** Read-only guidance for empty nodes. Adding itself happens in the node's right-click menu. */
function NextHint({ node, opts, onNodeMenu }: { node: CNode; opts: ChildOption[]; onNodeMenu: (n: CNode, x: number, y: number) => void }) {
  return (
    <div className="hint-line" onContextMenu={(e) => { e.preventDefault(); onNodeMenu(node, e.clientX, e.clientY); }}>
      <Icon name="mouse" size={15} />
      <span>Next: right-click <b>{nodeLabel(node)}</b> in the tree to add</span>
      {opts.filter((o) => o.enabled).map((o) => (
        <span key={o.label} className="hint-chip" title={o.description}><NodeIcon name={o.icon} size={13} />{o.label.replace(/^Add /, "")}</span>
      ))}
    </div>
  );
}

function TabbedTables({ node, tables, issues, rowsFor, focus }: {
  node: CNode; tables: TableSpec[]; issues: Issue[]; rowsFor: RowsFor; focus: FocusRequest | null;
}) {
  const [tab, setTab] = useState(0);
  useEffect(() => {
    if (focus?.issue.nodeId === node.id && focus.issue.table) {
      const i = tables.findIndex((t) => t.key === focus.issue.table);
      if (i >= 0) setTab(i);
    }
  }, [focus, node.id, tables]);
  const t = tables[Math.min(tab, tables.length - 1)];
  return (
    <section className="card card-flush">
      <div className="tabs" role="tablist">
        {tables.map((s, i) => {
          const mine = issues.filter((x) => x.table === s.key);
          const sev = mine.reduce<string>((a, x) => (RANK[x.severity] > RANK[a] ? x.severity : a), "none");
          return (
            <button key={s.key} role="tab" aria-selected={i === tab} className={`tab ${i === tab ? "active" : ""}`} onClick={() => setTab(i)}>
              {s.icon && <NodeIcon name={s.icon as IconName} size={16} />}{s.title}<span className="count">{(node.params[s.key] ?? []).length}</span>
              {sev !== "none" && <span className={`dot dot-${sev}`} />}
            </button>
          );
        })}
      </div>
      <DataTable key={t.key} spec={t} rows={node.params[t.key]} tableId={t.key} issues={issues} onRows={rowsFor([t.key])} hideTitle />
    </section>
  );
}

function PassthroughSection({ node, issues, rowsFor, mutate, toast }: EditorProps & { rowsFor: RowsFor }) {
  const [channel, setChannel] = useState(0);
  const auto = () => {
    const added = autoGpioRoutes(JSON.parse(JSON.stringify(node.params)), channel); // dry run for the message
    if (added) mutate(node.id, (params) => { autoGpioRoutes(params, channel); });
    toast(added ? `Added ${added} GPIO route(s) on channel ${channel}` : `GPIO 0–11 are already routed on channel ${channel}`, added ? "success" : "info");
  };
  return (
    <section className="card card-flush">
      <DataTable spec={GPIO_TABLE} rows={node.params.gpioRouting} tableId="gpioRouting" issues={issues} onRows={rowsFor(["gpioRouting"])}
        emptyHint="No GPIO routes yet. Use Auto 1:1 to route GPIO 0–11 straight through, or"
        extraActions={
          <div className="auto-route">
            <select className="inp sel inp-sm" value={channel} onChange={(e) => setChannel(+e.target.value)} title="Serial channel for auto routing">
              {Array.from({ length: SERIAL_CHANNEL_MAX + 1 }, (_, i) => <option key={i} value={i}>Ch {i}</option>)}
            </select>
            <button className="btn btn-sm" onClick={auto} title="Add GPIO n → GPIO n for every pin not yet routed on this channel">
              <Icon name="wand" size={14} />Auto 1:1 (GPIO 0–11)
            </button>
          </div>
        } />
    </section>
  );
}

function VirtualChannelSection({ node, issues, rowsFor, focus, catalog }: EditorProps & { rowsFor: RowsFor }) {
  const outputs: Json[] = Array.isArray(node.params.frameOutput) ? node.params.frameOutput : [];
  const initial = useMemo(() => Math.max(0, outputs.findIndex((o) => Array.isArray(o?.embeddedLine) && o.embeddedLine.length)), [node.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [outSel, setOutSel] = useState(outputs.length ? initial : -1);
  const [lineSel, setLineSel] = useState(0);

  useEffect(() => { // focus request into nested tables
    const t = focus?.issue.nodeId === node.id ? focus.issue.table : undefined;
    const m = t && /^frameOutput\[(\d+)\]\.embeddedLine(?:\[(\d+)\]\.info)?$/.exec(t);
    if (m) { setOutSel(+m[1]); setLineSel(m[2] !== undefined ? +m[2] : (focus!.issue.row ?? 0)); }
    else if (t === "frameOutput" && focus!.issue.row !== undefined) setOutSel(focus!.issue.row);
  }, [focus, node.id]);

  const out = outSel >= 0 ? outputs[outSel] : undefined;
  const lines: Json[] | undefined = out?.embeddedLine;
  const line = Array.isArray(lines) && lineSel >= 0 ? lines[lineSel] : undefined;
  const linesId = `frameOutput[${outSel}].embeddedLine`;

  return (
    <>
      <section className="card card-flush">
        <DataTable spec={resolvedTable(FRAME_OUTPUT_TABLE, catalog)} rows={outputs} tableId="frameOutput" issues={issues} onRows={rowsFor(["frameOutput"])}
          selected={outSel} onSelect={(r) => { setOutSel(r); setLineSel(0); }} />
      </section>
      <section className="card">
        <div className="card-title-row">
          <h3 className="card-title">Embedded Lines {out ? <span className="muted">— {out.name || `Output ${outSel + 1}`}</span> : null}</h3>
          <span className="muted small">Optional metadata line definitions (typically for the “Header” stream)</span>
        </div>
        <div className="master-detail">
          <DataTable spec={EMBEDDED_LINE_TABLE} rows={lines} tableId={linesId} issues={issues}
            onRows={rowsFor(["frameOutput", outSel, "embeddedLine"])} selected={lineSel} onSelect={setLineSel}
            disabled={!out} disabledHint="Select a frame output above." emptyHint="No embedded lines for this output." />
          <DataTable spec={{ ...EMBEDDED_INFO_TABLE, title: line ? `Line ${line.lineNumber ?? lineSel} Fields` : "Line Fields" }}
            rows={line?.info} tableId={`${linesId}[${lineSel}].info`} issues={issues}
            onRows={rowsFor(["frameOutput", outSel, "embeddedLine", lineSel, "info"])}
            disabled={!line} disabledHint="Select an embedded line to edit its fields." emptyHint="No fields in this line." />
        </div>
      </section>
    </>
  );
}

/**
 * I2C Worker: with "Monitoring & Checking" the worker checks the values against an I2C checking
 * config – the project's I2C Monitoring of the camera model, editable here for this tester. The
 * first edit makes a copy on the worker (params.checkingConfig), saved in the tester file only;
 * the project is never changed. Reset to project drops the copy.
 */
function I2cCheckingSection({ node, idx, catalog, issues, mutate }: EditorProps & { rowsFor: RowsFor }) {
  const [tab, setTab] = useState(0);
  const { checking, cameraModel, projectConfig, config, own } = i2cCheckingMonitoring(node, idx, catalog);
  if (!checking) return null;
  const tables = DEFS.monitoring.tables!;
  const t = tables[Math.min(tab, tables.length - 1)];
  const rowsOf = (c: Json | undefined, key: string): Json[] => (Array.isArray(c?.[key]) ? c![key] : []);
  const differs = own && projectConfig !== undefined && JSON.stringify(config) !== JSON.stringify(projectConfig);
  const edit = (key: string) => (fn: (rows: Json[]) => void, opts?: { key?: string; create?: boolean }) =>
    mutate(node.id, (params: Json) => {
      if (!params.checkingConfig || typeof params.checkingConfig !== "object")
        params.checkingConfig = structuredClone(projectConfig ?? { register_monitor: [], error_count: [], temperature_monitor: [] });
      const c = params.checkingConfig;
      if (!Array.isArray(c[key])) c[key] = [];
      fn(c[key]);
    }, opts?.key ? `${node.id}:checking:${opts.key}` : undefined);
  const reset = () => mutate(node.id, (params: Json) => { delete params.checkingConfig; });
  const who = cameraModel ? `'${cameraModel}'` : "the camera model";
  return (
    <section className="card card-flush" data-testid="i2c-checking-config">
      <div className="card-title-row" style={{ padding: "12px 16px 0" }}>
        <h3 className="card-title">I2C Checking Config</h3>
        <span className="muted" data-testid="i2c-checking-source">
          {own
            ? `${differs ? "Edited for this tester – differs from the project" : projectConfig ? "This tester's copy – same as the project" : "This tester's own monitors"} · saved in the tester file, the project is not changed`
            : projectConfig
              ? `From the project's I2C Monitoring of ${who} · edit here to change it for this tester only`
              : `${who} has no I2C Monitoring in the project · add monitors here for this tester`}
        </span>
        {own && projectConfig !== undefined && (
          <button className="btn btn-sm" onClick={reset} title="Use the project's I2C Monitoring again (drops this tester's copy)" data-testid="i2c-checking-reset">
            <Icon name="undo" size={14} />Reset to project
          </button>
        )}
      </div>
      <div className="tabs" role="tablist">
        {tables.map((s, i) => (
          <button key={s.key} role="tab" aria-selected={i === tab} className={`tab ${i === tab ? "active" : ""}`} onClick={() => setTab(i)}>
            {s.icon && <NodeIcon name={s.icon as IconName} size={16} />}{s.title}<span className="count">{rowsOf(config, s.key).length}</span>
          </button>
        ))}
      </div>
      <DataTable key={t.key} spec={t} rows={rowsOf(config, t.key)} tableId={t.key} issues={own ? issues : []} onRows={edit(t.key)} hideTitle />
    </section>
  );
}

