import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { computeSteps, type BuildStep } from "./core/guide";
import {
  canDelete, childOptions, defOf, docKind, documentFromJson, documentFromText, documentToJson, documentToText, LoadError,
  newDocument, newTesterDocument, nextFreeChannel, nodeLabel, nodeToJson, TreeIndex, validateTree, walk, type ChildOption, type CNode, type Issue,
  DEFS, type NodeType,
} from "./core/model";
import { RANK, type Json, type Severity } from "./core/schema";
import { parseLoose } from "./core/vision";
import {
  browseFile, downloadJson, guardClose, isDesktop, isProjectHandle, listFolder, loadUiConfig, platformName, ProjectFileError,
  readProject, saveProject, saveUiConfig, setWindowTitle, storage, type FolderKind, type ProjectEntry, type ProjectListing,
  UiConfigConflict, type UiConfigState, NATS_LOAD_TESTER, reviewCall, natsInfo, natsRequest, natsSubscribe, type NatsInfo, openManual, loadImageFile, saveCsv,
  openPopout, closePopout, popoutListen, popoutPost, loadAssistantKb, appInfo, openSupport, DEFAULT_PLATFORMS, type AppInfo,
} from "./platform";
import { addFrames, channelState, type TileState } from "./core/streamTiles";
import { buildKb, type AssistContext, type AssistGo, type Kb, type KbFile } from "./core/assistant";
import builtinKb from "./core/assistantKb.json";
import { Assistant, type KbSource } from "./ui/Assistant";
import type { LiveRead } from "./ui/I2cAssistant";
import { MANUALS } from "./core/manuals";
import { initialState, useAppStore, type Action, type Recipe } from "./state/store";
import { StartScreen } from "./ui/StartScreen";
import { readReply, type BackendEntry } from "./ui/BackendLog";
import {
  COMMAND_TITLE, NOT_YET, i2cPath, newCameraRun, newChannelRun, noLive, type CameraRun, type ChannelRun, type LiveFrames, type PulseRun,
  type RunCommand, type RunPage,
} from "./ui/RunPanels";
import { FRAME_SIGNALS, LOG_TITLE, QUERY_TOPIC, buildQuery, frameQuery, logModel, parseQueryReply, queryPayload, type LogKind } from "./core/measurements";
import { DEFAULT_FOLDER, newVcRun, type VcRun } from "./ui/VcPanels";
import { newLogTab, type LogTabState } from "./ui/LogPanels";
import type { PagedType } from "./ui/Editor";
import {
  TOPIC, channelPayload, connectPayload, firstFrames, i2cResponseText, replyNumber, sendI2cFilePayload, sendI2cPayload, frameInfoSubject, i2cCheckPayload, loggingPayload, parseFrameInfo, pulseConfigPayload,
  pulsePayload, readCommandReply, subjectToken, type CommandReply,
  frameGrabPayload, imagePayload, refreshPayload, showImagePayload, readElInfo, replyImage, replyPaths, saveElPayload, toCsv, type GrabType,
  vcImageSizes, refreshAllowed, wireSubject, selectionPayload,
} from "./core/vision";
import { restoreWall, selectionRequests, wallKey, wallStorageKey } from "./core/channelWall";
import { SequencePage, type SequenceBench, type SequenceFile } from "./ui/SequencePage";
import { ReviewPage } from "./ui/ReviewPage";
import { addRunCamera, backendVersions, endRunCamera, finishRunFile, logFolderOf, sequenceResults, startRunFile, type Decision, type RunFile, type RunSequenceInfo } from "./core/runFile";
import type { RunResult } from "./core/sequenceEngine";
import { NewSequenceDialog, SequenceEditor, type SequenceEditorHandle } from "./ui/SequenceEditor";
import type { TesterShape } from "./core/sequence";
import { docFromText, docToText, isSequenceText, newSequence, sequenceFileName, type SeqDoc } from "./core/sequenceDoc";
import { findFault, findFusaRule, testerShapeOf } from "./core/testerShape";
import { ChannelPicker, type PickerModel } from "./ui/ChannelPicker";
import { Cockpit, type WallChannel } from "./ui/Cockpit";
import { Editor, type FocusRequest } from "./ui/Editor";
import { AboutDialog } from "./ui/AboutDialog";
import { AppLogo, Icon } from "./ui/icons";
import { appName, useBranding } from "./branding";
import { splashReady } from "./splash";
import { Menu, OverlayProvider, useOverlay, type MenuItem, type MenuState } from "./ui/overlays";
import { BottomPanel, BuildGuide, type BottomTab } from "./ui/Panels";
import { Tree } from "./ui/Tree";
import { DetailsPane, parseInputId, type ActiveInput } from "./ui/DetailsPane";
import sample from "./assets/sample.json";
import { applyRenames, catalogUsage, defaultCatalog, normalizeCatalog, usageKey, type Catalog, type Rename, type SettingsSection, type TesterContext } from "./core/catalog";
import { SettingsWindow } from "./ui/Settings";
import { OpenDialog } from "./ui/OpenDialog";
import { PickProjectDialog } from "./ui/PickProjectDialog";
import { FlashDialog, type FlashCamera } from "./ui/FlashDialog";
import { ConfigManagerDialog } from "./ui/ConfigManager";
import { SheetImportDialog } from "./ui/SheetImportDialog";
import { frameErrorPayload, mergeFrameErrors, parseFrameErrors, type FrameErrorRow } from "./core/frameErrors";
import { newFrameErrors, type FrameErrorState } from "./ui/LogPanels";
import { popoutStaysOpen, type PopoutInfo, type PopoutMessage } from "./core/popout";
import { FLASH_SUBJECT, HEALTH_AFTER_START_MS, HEALTH_EVERY_MS, HEALTH_TEXT, noHealth, parseHealth, type Health } from "./core/flash";
import { configFileName } from "./core/filename";
import { i2cBytes } from "./core/sequenceEngine";
import { cameraChips, exportNodeJson, multipleDisplayOn, syncTesterFusa, testerFusaRules, testerPassFaults } from "./core/ctpTester";
import { elFaultPayload, i2cFaultPayload, parseFaultReply } from "./core/faultInjection";
import { newFaultRun, type FaultRunState } from "./ui/FaultPanels";
import { fusaPayload, parseFusaReply } from "./core/fusa";
import { newFusa, type FusaState } from "./ui/FusaPanels";

/** Without a backend (plain browser) the built-in sample stands in for the project folder. */
const SAMPLE_NAME = configFileName(documentFromJson(sample).root);
const KIND_LABEL: Record<"project" | "tester", string> = { project: "project", tester: "tester" };

const DRAFT_KEY = "vision-studio.draft";
/** Document changes refused in Run mode (opening / closing another configuration ends the run instead). */
/** one editor per opened document (saving keeps it) */
const seqKeys = new WeakMap<SeqDoc, number>();
let seqKeyCount = 0;
const seqEditKey = (d: SeqDoc) => { if (!seqKeys.has(d)) seqKeys.set(d, ++seqKeyCount); return seqKeys.get(d); };
const LOCKED_ACTIONS = new Set<Action["type"]>(["mutate", "mutateDoc", "add", "delete", "duplicate", "undo", "redo"]);
const CATALOG_KEY = "vision-studio.catalog";

function loadCatalog(): Catalog {
  const raw = storage.get(CATALOG_KEY);
  if (!raw) return defaultCatalog();
  try { return normalizeCatalog(JSON.parse(raw)).catalog; } catch { return defaultCatalog(); }
}
const isMac = typeof navigator !== "undefined" && /Mac|iP(hone|ad)/.test(navigator.platform);
const MOD = isMac ? "⌘" : "Ctrl+";

interface Draft { time: number; fileName: string | null; json: unknown }

export default function App() {
  return <OverlayProvider><Studio /></OverlayProvider>;
}

function Studio() {
  const brand = useBranding();
  const { confirm, toast } = useOverlay();
  const { state, dispatch: storeDispatch, mutate: storeMutate } = useAppStore(() => initialState()); // nothing open until the user chooses
  // Run mode (after Start): the configuration is locked – document changes are refused with a notice
  const lockedRef = useRef(false);
  const lockedNotice = useRef<() => void>(() => {});
  const dispatch = useCallback((a: Action) => {
    if (lockedRef.current && LOCKED_ACTIONS.has(a.type)) { lockedNotice.current(); return; }
    storeDispatch(a);
  }, [storeDispatch]);
  const mutate = useCallback((id: string, recipe: Recipe, key?: string) => {
    if (lockedRef.current) { lockedNotice.current(); return; }
    storeMutate(id, recipe, key);
  }, [storeMutate]);
  const hasDoc = state.open;
  const root = state.doc.root;
  const kind = docKind(root);
  const idx = useMemo(() => new TreeIndex(root), [root]);
  const [baseCatalog, setCatalog] = useState<Catalog>(loadCatalog);
  const [testerCtx, setTesterCtx] = useState<TesterContext | null>(null);
  // the lists behind the dropdowns: Settings lists + (tester) the referenced project and bench folders
  const catalog = useMemo<Catalog>(() => (kind === "tester" && testerCtx ? { ...baseCatalog, ctx: testerCtx } : baseCatalog), [baseCatalog, kind, testerCtx]);
  const [settingsAt, setSettingsAt] = useState<SettingsSection | null>(null);
  const [uiFile, setUiFile] = useState<UiConfigState | null>(null);   // where the lists live (ui_config.json)
  const [folders, setFolders] = useState<Partial<Record<FolderKind, ProjectListing | null>>>({}); // null = plain browser
  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  const projects = folders[kind] ?? null;                                  // where Save writes the open document
  const [openList, setOpenList] = useState<ProjectListing | null>(null); // File › Open dialog
  const [pickProject, setPickProject] = useState<{ dir: string | null; files: ProjectEntry[]; error?: string | null } | null>(null);
  const issues = useMemo(() => validateTree(root, idx, catalog), [root, idx, catalog]);
  const steps = useMemo(() => computeSteps(root, issues, idx), [root, issues, idx]);
  const selected = idx.get(state.selectedId) ?? root;
  // JSON preview: written only when the document or the selection changed
  const previewDoc = state.doc;
  const previewNode = selected;
  const wholeDoc = useCallback(() => documentToText(previewDoc, catalog), [previewDoc, catalog]);
  const docJson = useCallback((n: CNode) => JSON.stringify(n === previewDoc.root ? documentToJson(previewDoc, catalog)
    : docKind(previewDoc.root) === "tester" ? exportNodeJson(previewDoc.root, n, catalog) : nodeToJson(n), null, 2), [previewDoc, catalog]);

  const [theme, setTheme] = useState<string>(() => storage.get("vision-studio.theme")
    ?? (window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark"));
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [bottomTab, setBottomTab] = useState<BottomTab | null>(null);
  const [bottomH, setBottomH] = useState(230);
  const [guideOpen, setGuideOpen] = useState(true);
  const [sidebarW, setSidebarW] = useState(310);
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  const [revealAll, setRevealAll] = useState(false);              // show every issue (after Validate / Save / opening a file)
  const [touched, setTouched] = useState<Set<string>>(new Set()); // inputs the user has edited or left
  const [dragOver, setDragOver] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState<boolean>(() => {
    const v = storage.get("vision-studio.details");
    return v === null ? window.innerWidth >= 1200 : v === "open";
  });
  const [detailsW, setDetailsW] = useState(() => Number(storage.get("vision-studio.detailsWidth")) || 360);
  const [activeInput, setActiveInput] = useState<ActiveInput | null>(null);
  const [draftOffer, setDraftOffer] = useState<Draft | null>(() => {
    try {
      const d = JSON.parse(storage.get(DRAFT_KEY) ?? "null") as Draft | null;
      return d && d.json ? d : null;
    } catch { return null; }
  });
  const stateRef = useRef(state);
  stateRef.current = state;
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const baseCatalogRef = useRef(baseCatalog);
  baseCatalogRef.current = baseCatalog;

  // ---- gentle validation: only show what the user has touched, until they validate/save ---------
  const visibleIssues = useMemo(() => {
    if (revealAll) return issues;
    const touchedNodes = new Set([...touched].map((k) => k.split(":")[1]));
    const required = (i: Issue) => / is required$/.test(i.message);
    return issues.filter((i) => {
      if (i.field !== undefined && i.table === undefined)
        return touched.has(`f:${i.nodeId}:${i.field}`) || (touchedNodes.has(i.nodeId) && !required(i));
      if (i.table !== undefined && i.row !== undefined) {
        if (i.column && touched.has(`c:${i.nodeId}:${i.table}:${i.row}:${i.column}`)) return true;
        return !required(i) && [...touched].some((k) => k.startsWith(`c:${i.nodeId}:${i.table}:${i.row}:`));
      }
      return false; // node-level / cross-node findings wait for Validate
    });
  }, [issues, revealAll, touched]);
  const markTouched = (id: string) => {
    const a = parseInputId(id, selected.id);
    if (!a) return;
    const key = a.kind === "field" ? `f:${selected.id}:${a.key}` : `c:${selected.id}:${a.tableId}:${a.row}:${a.column}`;
    setTouched((t) => (t.has(key) ? t : new Set(t).add(key)));
  };
  const resetValidationView = (reveal: boolean) => { setRevealAll(reveal); setTouched(new Set()); };

  // ---- derived issue maps ------------------------------------------------
  const { subtreeSev, ownCount, byNode } = useMemo(() => {
    const byNode = new Map<string, Issue[]>();
    for (const i of visibleIssues) { const l = byNode.get(i.nodeId); if (l) l.push(i); else byNode.set(i.nodeId, [i]); }
    const ownCount = new Map<string, { count: number; sev: Severity }>();
    byNode.forEach((list, id) => ownCount.set(id, { count: list.length, sev: list.some((i) => i.severity === "error") ? "error" : "warning" }));
    const subtreeSev = new Map<string, Severity>();
    const visit = (n: CNode): Severity | null => {
      let w: Severity | null = ownCount.get(n.id)?.sev ?? null;
      for (const c of n.children) { const cw = visit(c); if (RANK[cw ?? "none"] > RANK[w ?? "none"]) w = cw; }
      if (w) subtreeSev.set(n.id, w);
      return w;
    };
    visit(root);
    return { subtreeSev, ownCount, byNode };
  }, [visibleIssues, root]);
  const guideSteps = useMemo(() => (revealAll ? steps : steps.map((s) => (s.status === "attention" ? { ...s, status: "todo" as const } : s))), [steps, revealAll]);
  const guideComplete = steps.every((s) => s.status === "done" || s.status === "optional");
  const wasComplete = useRef(guideComplete);
  useEffect(() => { // fold the guide away once everything is done, giving the tree the space
    if (guideComplete && !wasComplete.current) setGuideOpen(false);
    if (!guideComplete && wasComplete.current) setGuideOpen(true);
    wasComplete.current = guideComplete;
  }, [guideComplete]);
  const nErr = issues.filter((i) => i.severity === "error").length;
  const nWarn = issues.length - nErr;

  // ---- effects -------------------------------------------------------------
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    storage.set("vision-studio.theme", theme);
  }, [theme]);

  useEffect(() => { storage.set("vision-studio.details", detailsOpen ? "open" : "closed"); }, [detailsOpen]);
  useEffect(() => {
    const on = (e: Event) => setSettingsAt(((e as CustomEvent).detail?.section as SettingsSection) ?? "features");
    window.addEventListener("cce:open-settings", on);
    return () => window.removeEventListener("cce:open-settings", on);
  }, []);

  const fileName = (f: UiConfigState | null) => (f?.path ? f.path.split(/[\\/]/).pop()! : "ui_config.json");

  /** Use a loaded ui_config.json; returns false when it could not be used. */
  const adoptUiFile = (f: UiConfigState, announce = false): boolean => {
    setUiFile(f);
    if (f.error) { toast(`${f.error} – using the built-in lists; fix the file or Apply new settings to replace it.`, "error"); return false; }
    if (!f.text) return true;
    try {
      const { catalog: c, warnings } = normalizeCatalog(JSON.parse(f.text));
      setCatalog(c);
      if (warnings.length) toast(`${fileName(f)}: ${warnings.length} entr${warnings.length > 1 ? "ies" : "y"} ignored – ${warnings[0]}`, "info");
      else if (announce) toast(`Reloaded ${fileName(f)}`, "success");
      return true;
    } catch (e) {
      toast(`${fileName(f)} could not be read: ${(e as Error).message}`, "error");
      return false;
    }
  };

  const reloadUiConfig = async (announce = true) => {
    try {
      let f = await loadUiConfig();
      // first start next to the exe: create the file from the current lists so it can be found and shared
      if (!f.text && !f.error && f.backend !== "browser" && f.canSave) {
        try { f = await saveUiConfig(f, JSON.stringify(baseCatalogRef.current, null, 2) + "\n"); } catch { /* read-only folder: keep defaults */ }
      }
      adoptUiFile(f, announce);
    } catch (e) {
      toast(`Could not load the dropdown lists: ${(e as Error).message}`, "error");
    }
  };
  const uiConfigStarted = useRef(false); // React StrictMode runs effects twice in dev: create the file once
  useEffect(() => {
    if (uiConfigStarted.current) return;
    uiConfigStarted.current = true;
    void reloadUiConfig(false);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Apply edited settings: save ui_config.json, then update the dropdowns (and, if wanted, renamed values). */
  const applySettings = async (next: Catalog, renames: Rename[]) => {
    const use = catalogUsage(root);
    const used = renames.map((r) => ({ r, n: use.get(usageKey(r.source, r.from, r.manufacturer ?? "", r.model ?? "")) ?? 0 })).filter((x) => x.n > 0);
    let doRename = false;
    if (used.length) {
      const answer = await confirm({
        title: "Update the open configuration?",
        confirmLabel: "Update values", cancelLabel: "Keep old values",
        message: (<>
          <p style={{ marginTop: 0 }}>You renamed values that this configuration uses:</p>
          <ul className="rename-list">{used.map(({ r, n }, i) => <li key={i}><code>{r.from}</code> → <code>{r.to}</code> <span className="muted">({n}×)</span></li>)}</ul>
          <p style={{ marginBottom: 0 }}>Update them to the new names? Keeping them flags the old values for review.</p>
        </>),
      });
      doRename = answer === "confirm";
    }

    const text = JSON.stringify(next, null, 2) + "\n";
    const base: UiConfigState = uiFile ?? { backend: "browser", path: null, text: null, modified: null, canSave: true, error: null };
    let saved: UiConfigState;
    try {
      saved = await saveUiConfig(base, text);
    } catch (e) {
      if (!(e instanceof UiConfigConflict)) { toast(`Settings not saved: ${(e as Error).message}`, "error"); return; }
      const answer = await confirm({
        title: `${fileName(base)} was changed`,
        message: <>Someone else saved <code>{base.path}</code> after you opened Settings. Replace their lists with yours, or load their version and discard your changes?</>,
        confirmLabel: "Replace with mine", extraLabel: "Load their version", cancelLabel: "Back to Settings", danger: true,
      });
      if (answer === "extra") { adoptUiFile(e.current, true); setSettingsAt(null); return; }
      if (answer !== "confirm") { setUiFile(e.current); return; }
      try { saved = await saveUiConfig(e.current, text); } catch (e2) { toast(`Settings not saved: ${(e2 as Error).message}`, "error"); return; }
    }
    setUiFile(saved);
    setCatalog(next);
    let updated = 0;
    if (doRename) {
      dispatch({ type: "mutateDoc", recipe: (r) => { applyRenames(r, renames); } });
      updated = used.reduce((a, x) => a + x.n, 0);
    }
    setSettingsAt(null);
    const where = saved.backend === "browser" ? "in this browser" : `to ${fileName(saved)}`;
    toast(`Settings saved ${where}${updated ? ` – ${updated} value(s) updated in this configuration` : ""}`, "success");
  };
  useEffect(() => { storage.set("vision-studio.detailsWidth", String(detailsW)); }, [detailsW]);
  useEffect(() => { setActiveInput(null); }, [state.selectedId]);

  useEffect(() => {
    setWindowTitle(state.open ? `${state.dirty ? "● " : ""}${state.fileName ?? "Untitled"} — ${brand.name}` : brand.name);
  }, [state.dirty, state.fileName, state.open, brand.name]);

  useEffect(() => { // autosave a recovery draft (never blocks the UI)
    if (!state.dirty || !state.open) return;
    const t = setTimeout(() => storage.set(DRAFT_KEY, JSON.stringify({ time: Date.now(), fileName: state.fileName, json: documentToJson(state.doc, catalogRef.current) })), 600);
    return () => clearTimeout(t);
  }, [state.doc, state.dirty, state.fileName]);

  const askDiscard = useCallback(async (): Promise<boolean> => {
    if (!stateRef.current.dirty) return true;
    const r = await confirm({
      title: "Unsaved changes", message: `Save changes to “${stateRef.current.fileName ?? "Untitled"}” before continuing?`,
      confirmLabel: "Save", extraLabel: "Don't save",
    });
    if (r === "extra") return true;
    if (r === "confirm") return save();
    return false;
  }, [confirm]); // eslint-disable-line react-hooks/exhaustive-deps

  /** the running tester, for the sequence editor */
  const testerShapeRef = useRef<TesterShape | null>(null);
  const seqRunningRef = useRef(false);
  // ---- sequence editor: lies over the application; the open project or tester stays behind it
  const seqHandle = useRef<SequenceEditorHandle | null>(null);
  const [seqEdit, setSeqEdit] = useState<{ doc: SeqDoc; name: string | null; own: boolean; testerFile: string | null; tester: TesterShape | null; testerFiles: string[]; forBench: boolean } | null>(null);
  const seqEditRef = useRef(seqEdit);
  seqEditRef.current = seqEdit;
  useEffect(() => guardClose(() => stateRef.current.dirty || !!seqHandle.current?.dirty() || seqRunningRef.current,
    async () => (!seqRunningRef.current || (await confirm({ title: "A sequence is running", confirmLabel: "Close anyway", danger: true,
      message: "Closing stops it without its cleanup steps. A camera whose firmware is being written may not work afterwards." })) === "confirm")
      && (!seqHandle.current || await seqHandle.current.askClose()) && await askDiscard()), [askDiscard, confirm]);

  // ---- tree / structure actions -------------------------------------------
  const expand = (id: string) => setCollapsed((s) => { if (!s.has(id)) return s; const n = new Set(s); n.delete(id); return n; });
  const toggle = (id: string, open?: boolean) => setCollapsed((s) => {
    const n = new Set(s);
    const willOpen = open ?? n.has(id);
    if (willOpen) n.delete(id); else n.add(id);
    return n;
  });
  const select = (id: string) => { dispatch({ type: "select", id }); setMenu(null); };

  const addChild = (parent: CNode, opt: ChildOption) => {
    if (lockedRef.current) return lockedNotice.current();
    if (!opt.enabled) return;
    const node = opt.create();
    dispatch({ type: "add", parentId: parent.id, node });
    expand(parent.id);
  };

  const deleteNode = async (node: CNode) => {
    if (lockedRef.current) return lockedNotice.current();
    if (!canDelete(node, idx)) { toast(`${defOf(node).title} cannot be deleted`, "info"); return; }
    const n = [...walk(node)].length - 1;
    const r = await confirm({ title: "Delete node", danger: true, confirmLabel: "Delete",
      message: <>Delete <b>{nodeLabel(node)}</b>{n ? ` and its ${n} child node${n > 1 ? "s" : ""}` : ""}? You can undo this with {MOD}Z.</> });
    if (r === "confirm") dispatch({ type: "delete", id: node.id });
  };

  const duplicate = (node: CNode) => {
    if (lockedRef.current) return lockedNotice.current();
    if (!defOf(node).duplicable) return;
    if (node.type === "testerChannel") {
      const sib = (idx.parentOf(node)?.children ?? []).filter((s) => s.type === "testerChannel");
      const family = String(node.params.channel ?? "").slice(0, 2);
      if (!nextFreeChannel(node.params.channel, sib.map((s) => s.params.channel)))
        return toast(`Can't duplicate: all ${family} channels of this camera model are in use`, "error");
    }
    dispatch({ type: "duplicate", id: node.id });
  };

  const openContext = (node: CNode, x: number, y: number) => {
    const items: MenuItem[] = [{ kind: "header", label: nodeLabel(node), nodeIcon: defOf(node).icon }];
    if (lockedRef.current) { // Run mode: nothing to add, duplicate or delete
      if (node.type === "testerVc") {
        const multi = multipleDisplayOn(node, idx, catalog);
        items.push({ label: "Pop out image", icon: "image", disabled: multi,
          hint: multi ? "Multiple Display is on: the backend shows the images in its own windows" : "Show this virtual channel's live image in a window of its own",
          onSelect: () => void popOut(node) });
        items.push({ kind: "separator" });
      }
      items.push({ label: "Locked while running – Stop to edit", icon: "lock", disabled: true, onSelect: () => {} });
      setMenu({ x, y, items, minWidth: 260 });
      return;
    }
    const opts = childOptions(node, idx, catalog);
    for (const o of opts) items.push({ label: o.label, nodeIcon: o.icon, hint: o.enabled ? o.description : o.reason, disabled: !o.enabled, onSelect: () => addChild(node, o) });
    if (opts.length) items.push({ kind: "separator" });
    const parent = idx.parentOf(node);
    if (!opts.length && parent) {
      const popts = childOptions(parent, idx, catalog).filter((o) => o.type === node.type || o.enabled);
      if (popts.length) {
        items.push({ kind: "header", label: `Add to ${nodeLabel(parent)}`, nodeIcon: defOf(parent).icon });
        for (const o of popts) items.push({ label: o.label, nodeIcon: o.icon, hint: o.enabled ? o.description : o.reason, disabled: !o.enabled, onSelect: () => addChild(parent, o) });
        items.push({ kind: "separator" });
      }
    }
    if (defOf(node).duplicable) items.push({ label: "Duplicate", icon: "copy", shortcut: `${MOD}D`, onSelect: () => duplicate(node) });
    items.push({ label: "Delete", icon: "trash", shortcut: "Del", danger: true, disabled: !canDelete(node, idx), onSelect: () => deleteNode(node) });
    if (node.children.length) {
      items.push({ kind: "separator" });
      const ids = [...walk(node)].filter((n) => n.children.length).map((n) => n.id);
      items.push({ label: "Expand all below", icon: "expand", onSelect: () => setCollapsed((s) => { const n = new Set(s); ids.forEach((i) => n.delete(i)); return n; }) });
      items.push({ label: "Collapse all below", icon: "collapse", onSelect: () => setCollapsed((s) => new Set([...s, ...ids])) });
    }
    setMenu({ x, y, items, minWidth: 260 });
  };

  /** Select a node, reveal it in the tree and open its right-click menu next to its row. */
  const openMenuFor = (node: CNode) => {
    select(node.id);
    idx.path(node).forEach((n) => expand(n.id));
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(`.tree-row[data-id="${node.id}"]`);
      row?.scrollIntoView({ block: "nearest" });
      const r = row?.querySelector(".tree-label")?.getBoundingClientRect() ?? row?.getBoundingClientRect();
      openContext(node, r ? r.left + 8 : 240, r ? r.bottom + 2 : 160);
    }));
  };


  // ---- issues / guide -------------------------------------------------------
  const gotoIssue = (i: Issue) => {
    select(i.nodeId);
    idx.path(idx.get(i.nodeId)!).forEach((n) => expand(n.id));
    setFocus({ issue: i, nonce: Date.now() });
  };

  const runStep = (s: BuildStep) => {
    if (s.id === "validate") { validate(); return; }
    const a = s.action;
    if (!a) return;
    if (a.kind === "select") { select(a.nodeId); return; }
    const parent = idx.get(a.parentId);
    if (!parent) return;
    openMenuFor(parent); // adding always happens through the node's right-click menu
  };

  const validate = () => {
    setRevealAll(true);
    setBottomTab("problems");
    if (nErr) {
      toast(`Validation found ${nErr} error(s) and ${nWarn} warning(s)`, "error");
      const first = issues.find((i) => i.severity === "error");
      if (first) gotoIssue(first);
    } else toast(nWarn ? `Configuration is valid – ${nWarn} warning(s)` : "Configuration is valid ✓", "success");
  };

  // ---- Start / Stop: send the tester configuration to the vision backend (NATS) ------------------
  const [run, setRun] = useState<"idle" | "starting" | "running" | "stopping">("idle");
  const [backendLog, setBackendLog] = useState<BackendEntry[]>([]);
  const [nats, setNats] = useState<NatsInfo | null>(null);
  useEffect(() => { void natsInfo().then(setNats); }, []);
  const logId = useRef(0);
  const log = (e: Omit<BackendEntry, "id" | "at">) =>
    setBackendLog((l) => [...l.slice(-49), { ...e, subject: e.subject && wireSubject(e.subject, nats?.topic), id: ++logId.current, at: Date.now() }]);
  const canRun = hasDoc && kind === "tester";
  // another configuration opened / closed: the backend no longer runs this one
  // (layout effect: the new configuration never shows as running, not even for one frame)
  const runDoc = useRef(root.id);
  useLayoutEffect(() => {
    if (runDoc.current === root.id) return;
    runDoc.current = root.id;
    setRun((r) => {
      if (r !== "idle") log({ level: "info", title: "Stopped – another configuration was opened" });
      return "idle";
    });
  }, [root.id]);

  const startHealthTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(startHealthTimer.current), []);
  const start = async () => {
    if (!canRun || run !== "idle") return;
    setRun("starting");
    const doc = stateRef.current.doc;
    const cat = await readyCatalog(doc.root);     // the project + bench folders, also right after opening
    // The tester is self-contained: without its project file (or a Settings entry it names) the values
    // saved in the tester are sent. A tester that has no saved values for them gets errors below.
    const proj = cat.ctx?.project;
    const offline = !proj?.root && !!doc.root.params.project;
    const errList = validateTree(doc.root, new TreeIndex(doc.root), cat).filter((i) => i.severity === "error");
    if (errList.length) {
      setRun("idle");
      setRevealAll(true);
      setBottomTab("problems");
      gotoIssue(errList[0]);
      toast(`Fix the ${errList.length} error(s) before starting`, "error");
      return;
    }
    const payload = documentToText(doc, cat);  // the complete tester JSON, exactly as Save writes it
    setBottomTab("backend");
    if (offline)
      log({ level: "info", title: `Project ${doc.root.params.project} not found (${proj?.error ?? "not loaded"}) – sending the project values saved in the tester` });
    log({ level: "info", title: `Start: sending ${targetName} to the vision backend`, subject: NATS_LOAD_TESTER, server: nats?.url });
    // the backend initializes its workers after Start: ask how it is 20 s after sending
    window.clearTimeout(startHealthTimer.current);
    startHealthTimer.current = window.setTimeout(() => void checkHealth(true), HEALTH_AFTER_START_MS);
    const r = await natsRequest(NATS_LOAD_TESTER, payload);
    if (!r.ok) {
      setRun("idle");
      log({ level: "error", title: `Not started: ${r.failure.message}`, subject: NATS_LOAD_TESTER, server: r.failure.server });
      toast(`Not started: ${r.failure.message}`, "error");
      return;
    }
    const reply = readReply(r.reply.payload);
    const replyJson = parseLoose(r.reply.payload);
    const sent = parseLoose(payload) as { cameraTester?: { applicationName?: unknown } } | undefined;
    benchStart.current = {
      tester: { name: String(sent?.cameraTester?.applicationName ?? doc.root.params.applicationName ?? targetName), file: targetName, snapshot: sent ?? null },
      project: doc.root.params.project ? { name: String(doc.root.params.project), file: String(doc.root.params.project),
        snapshot: proj?.root ? nodeToJson(proj.root as CNode) : null } : null,
      backend: backendVersions(replyJson && typeof replyJson === "object" ? replyJson as Record<string, unknown> : null),
    };
    log({ level: reply.accepted ? "ok" : "error", title: `Backend: ${reply.message}`, subject: r.reply.subject,
      server: r.reply.server, elapsedMs: r.reply.elapsedMs, body: reply.pretty });
    setRun(reply.accepted ? "running" : "idle");
    toast(`${reply.accepted ? "Started" : "Not started"} – backend: ${reply.message}`, reply.accepted ? "success" : "error");
    if (reply.accepted) onStarted();
  };
  /** Stop: vision.stop {} to the backend, then back to editing (also when the backend doesn't answer). */
  const stop = async () => {
    if (run !== "running") return;
    setRun("stopping");
    setBottomTab("backend");
    const reply = await command("Stop", TOPIC.stop, {});
    await endAllRuns("Stop (the bench stopped, and the backend's logging with it)");
    setRun("idle");
    log({ level: "info", title: reply?.ok ? "Stopped" : `Stopped in ${appName()} – the backend did not confirm` });
    if (reply?.ok) toast(`Stopped – backend: ${reply.message}`, "success");
  };

  // ---- backend health: vision.healthCheck {} at start-up, every 5 minutes and on request ---------
  const [health, setHealth] = useState<Health>(noHealth);
  const healthRef = useRef(health);
  healthRef.current = health;
  const checkHealth = async (manual = false) => {
    if (healthRef.current.level === "checking") return;
    const before = healthRef.current;
    setHealth({ ...before, level: "checking", message: HEALTH_TEXT.checking });
    const r = await natsRequest(TOPIC.healthCheck, "{}");
    const h: Health = r.ok ? parseHealth(r.reply.payload, Date.now())
      : { ...noHealth(), level: "unreachable", checkedAt: Date.now(), message: `${HEALTH_TEXT.unreachable}: ${r.failure.message}` };
    setHealth(h);
    // the Backend tab gets manual checks and changes, not every 5-minute check
    if (manual || h.level !== before.level) {
      const ok = h.level === "healthy";
      log({ level: ok ? "ok" : h.level === "unreachable" || h.level === "stopped" ? "error" : "info", title: `Health check: ${h.message}`,
        subject: TOPIC.healthCheck, server: r.ok ? r.reply.server : r.failure.server, elapsedMs: r.ok ? r.reply.elapsedMs : undefined,
        body: r.ok ? `Request\n{}\n\nReply\n${r.reply.payload}` : undefined });
    }
  };
  useEffect(() => {
    if (!nats) return;
    void checkHealth();
    const t = window.setInterval(() => void checkHealth(), HEALTH_EVERY_MS);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nats]);

  // ---- Run mode: pages of camera models and channels, commands to the vision backend -------------
  const runMode = run === "running";

  // ---- Assistant (F2): the built-in answers + the bench's assistant_kb.json ([app] assistant_kb)
  const [assistOpen, setAssistOpen] = useState(false);
  const [assist, setAssist] = useState<{ kb: Kb; source: KbSource }>(() => {
    const kb = buildKb(builtinKb as KbFile, undefined, Object.keys(DEFS));
    return { kb, source: { path: null, custom: 0, warnings: kb.warnings } };
  });
  useEffect(() => {
    void loadAssistantKb().then((f) => {
      let custom: unknown;
      const warnings: string[] = f.error ? [f.error] : [];
      if (f.text) {
        try { custom = JSON.parse(f.text); } catch (e) { warnings.push(`${f.path}: not valid JSON (${(e as Error).message})`); }
      }
      const kb = buildKb(builtinKb as KbFile, custom, Object.keys(DEFS));
      const n = custom && Array.isArray((custom as KbFile).entries) ? (custom as KbFile).entries.filter((e) => !(e as { hidden?: boolean }).hidden).length : 0;
      setAssist({ kb, source: { path: f.path, custom: n, warnings: [...warnings, ...kb.warnings] } });
    });
  }, []);
  lockedRef.current = runMode;
  lockedNotice.current = () => toast("The configuration is locked while running – Stop to edit it", "info");
  const [runPages, setRunPages] = useState<Record<PagedType, RunPage>>({ testerCamera: "status", testerChannel: "status", i2cWorker: "registers", testerVc: "image", frameAnalysisWorker: "frameErrors", testerFusa: "fusa", testerElFault: "elFault", testerI2cFault: "i2cFault" });
  const [frameErrs, setFrameErrs] = useState<Record<string, FrameErrorState>>({});
  const [fusas, setFusas] = useState<Record<string, FusaState>>({});
  const [faultRuns, setFaultRuns] = useState<Record<string, FaultRunState>>({});
  const [logs, setLogs] = useState<Record<string, LogTabState>>({});
  const [vcRuns, setVcRuns] = useState<Record<string, VcRun>>({});
  const [cameraRuns, setCameraRuns] = useState<Record<string, CameraRun>>({});
  const [channelRuns, setChannelRuns] = useState<Record<string, ChannelRun>>({});
  const [live, setLive] = useState<Record<string, LiveFrames>>({});
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (run === "running") {
      setCameraRuns({}); setChannelRuns({}); setLive({}); setBusy(new Set()); setLogs({}); setFrameErrs({}); setFusas({}); setFaultRuns({});
      setVcRuns((m) => { Object.values(m).forEach((v) => v.imageUrl?.startsWith("blob:") && URL.revokeObjectURL(v.imageUrl)); return {}; });
      setRunPages({ testerCamera: "status", testerChannel: "status", i2cWorker: "registers", testerVc: "image", frameAnalysisWorker: "frameErrors", testerFusa: "fusa", testerElFault: "elFault", testerI2cFault: "i2cFault" });
    }
  }, [run]);
  const cameraRun = (id: string) => cameraRuns[id] ?? newCameraRun();
  const channelRun = (id: string) => channelRuns[id] ?? newChannelRun();
  const onChannel = (id: string, patch: Partial<ChannelRun>) => setChannelRuns((m) => ({ ...m, [id]: { ...(m[id] ?? newChannelRun()), ...patch } }));
  const onCamera = (id: string, patch: Partial<CameraRun>) => setCameraRuns((m) => ({ ...m, [id]: { ...(m[id] ?? newCameraRun()), ...patch } }));
  const onPulse = (id: string, patch: Partial<PulseRun>) =>
    setCameraRuns((m) => { const c = m[id] ?? newCameraRun(); return { ...m, [id]: { ...c, pulse: { ...c.pulse, ...patch } } }; });

  // camera models of the running tester: live frame information on vision.frameInfo.<name>.*
  const testerCams = useMemo(() => {
    const out: CNode[] = [];
    const walk = (n: CNode) => { if (n.type === "testerCamera") out.push(n); else n.children.forEach(walk); };
    walk(root);
    return out;
  }, [root]);
  // Camera Flashing: the camera models of the open tester and their channels
  const [flashOpen, setFlashOpen] = useState(false);
  const [cmOpen, setCmOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const flashOpenRef = useRef(false);
  flashOpenRef.current = flashOpen || cmOpen || sheetOpen;
  const flashCameras = useMemo<FlashCamera[]>(() => testerCams.map((cam) => {
    const channels: string[] = [];
    const walk = (n: CNode) => { if (n.type === "testerChannel") channels.push(String(n.params.channelName ?? "")); else n.children.forEach(walk); };
    cam.children.forEach(walk);
    return { name: String(cam.params.name ?? ""), channels: channels.filter(Boolean) };
  }).filter((c) => c.name), [testerCams]);
  const camKey = testerCams.map((c) => `${c.id}=${String(c.params.name ?? "")}`).join("|");
  useEffect(() => {
    if (!runMode) return;
    const stops = testerCams.map((cam) => {
      const name = String(cam.params.name ?? "");
      const subject = frameInfoSubject(name);
      const shown = wireSubject(subject, nats?.topic);      // as on the wire: <topic>.frameInfo.<name>.*
      const patch = (p: Partial<LiveFrames>) => setLive((m) => ({ ...m, [cam.id]: { ...(m[cam.id] ?? noLive(shown)), ...p } }));
      if (!subjectToken(name)) {
        patch({ state: "error", message: `Camera Model Name '${name}' can't be part of a NATS subject (no spaces, dots, * or >)` });
        return () => undefined;
      }
      patch({ state: "connecting", subject: shown });
      return natsSubscribe(subject, (e) => {
        if (e.type === "listening") patch({ state: "listening", message: undefined });
        else if (e.type === "error") patch({ state: "error", message: e.message });
        else {
          const at = Date.now();
          setLive((m) => {
            const cur = m[cam.id] ?? noLive(shown);
            const channels = { ...cur.channels };
            for (const msg of e.messages) {
              const f = parseFrameInfo(msg.payload, msg.subject);
              if (f && f.channel) channels[f.channel] = addFrames(channels[f.channel], f.frames, at);   // + history for the tiles
            }
            return { ...m, [cam.id]: { ...cur, state: "listening", message: undefined, channels } };
          });
        }
      });
    });
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { stops.forEach((s) => s()); clearInterval(tick); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runMode, camKey, nats?.topic]);

  // Run mode: a dot on each channel in the tree, the state of its Streaming status tile
  const runDots = useMemo(() => {
    if (!runMode) return undefined;
    const m = new Map<string, TileState>();
    for (const cam of testerCams) {
      const chans = live[cam.id]?.channels ?? {};
      const visit = (n: CNode) => {
        if (n.type === "testerChannel") m.set(n.id, channelState(chans[String(n.params.channelName ?? "")], now));
        else n.children.forEach(visit);
      };
      cam.children.forEach(visit);
    }
    return m;
  }, [runMode, testerCams, live, now]);

  // ---- Review: run.json in the backend's run folder ------------------------------------------------
  // The backend makes a new run folder at each Start logging and names it in its reply; Vision Studio
  // writes run.json there ("in_progress"), and again at Stop logging (or Stop) with the end, the log files
  // and, for a sequence, its verdict. The core writes it (temporary file + rename) and adds the operator,
  // its version and the sequence's git commit.
  const benchStart = useRef<{ tester: RunFile["tester"]; project: RunFile["project"]; backend: Record<string, unknown> } | null>(null);
  /** the folder a camera model logs into, while its logging is on */
  const activeRuns = useRef(new Map<string, string>());
  /** run.json by folder, as last written: several camera models can log into one folder */
  const runFiles = useRef(new Map<string, RunFile>());
  /** the sequence that runs, and the run folders it logged into */
  const seqRun = useRef<{ info: RunSequenceInfo; folders: Set<string> } | null>(null);
  const writeRun = async (folder: string, file: RunFile) => {
    runFiles.current.set(folder, file);        // before the request: a second camera model may start meanwhile
    try {
      const r = await reviewCall<{ path: string; run: RunFile }>("writeRun", { folder, run: file });
      // what the core added (operator, versions, git commit) goes into the next write too
      const now = runFiles.current.get(folder);
      if (r.run && now) runFiles.current.set(folder, { ...now, operator: r.run.operator, versions: r.run.versions,
        ...(now.sequence && r.run.sequence ? { sequence: { ...now.sequence, gitCommit: r.run.sequence.gitCommit } } : {}) });
    } catch (e) {
      log({ level: "error", title: `run.json not written in ${folder}: ${(e as Error).message}` });
    }
  };
  const finishRun = async (cm: string, reason?: string) => {
    const folder = activeRuns.current.get(cm);
    if (!folder) return;
    activeRuns.current.delete(cm);
    const { file, last } = endRunCamera(runFiles.current.get(folder)!, cm, Date.now());
    if (!last) {
      await writeRun(folder, file);
      log({ level: "ok", title: `Logging ${cm} ended – ${folder} goes on with the other camera model(s)` });
      return;
    }
    runFiles.current.set(folder, file);
    const logFiles = await reviewCall<string[]>("logFiles", { folder }).catch(() => undefined);
    await writeRun(folder, finishRunFile(runFiles.current.get(folder)!, Date.now(), { logFiles, endReason: reason }));
    log({ level: "ok", title: `Run finished – run.json in ${folder}` });
  };
  const endAllRuns = async (reason: string) => { for (const cm of [...activeRuns.current.keys()]) await finishRun(cm, reason); };
  const onLogging = async (p: Record<string, unknown>, reply: CommandReply) => {
    const cm = String(p.cameraModel ?? "");
    const action = String(p.Action ?? "");
    if (action === "stop") { await finishRun(cm); return; }
    if (action !== "start") return;
    await finishRun(cm, "Start logging again (a new run folder)");
    const folder = logFolderOf(reply);
    if (!folder) {
      log({ level: "info", title: `Logging ${cm}: the backend named no run folder (logFolder), so no run.json was written and Review will not list this run` });
      return;
    }
    const bs = benchStart.current;
    const sr = seqRun.current;
    const channels = testerShapeRef.current?.cameras.find((c) => c.name === cm)?.channels.map((c) => c.name) ?? [];
    const sameRun = runFiles.current.get(folder);
    activeRuns.current.set(cm, folder);
    sr?.folders.add(folder);
    if (sameRun) {
      await writeRun(folder, addRunCamera(sameRun, cm, channels, Date.now()));
      log({ level: "ok", title: `Logging ${cm} into ${folder} – added to its run.json` });
      return;
    }
    const file = startRunFile({
      at: Date.now(), cameraModel: cm, channels,
      mode: sr ? "sequence" : "manual", tester: bs?.tester ?? { name: targetName, snapshot: null }, project: bs?.project ?? null,
      sequence: sr?.info ?? null, backend: bs?.backend ?? {},
    });
    await writeRun(folder, file);
    log({ level: "ok", title: `Logging ${cm} into ${folder} – run.json written (in progress)` });
  };
  const loggingRef = useRef(onLogging);
  loggingRef.current = onLogging;
  const onSequenceStart = (seq: { sequenceId: string; title: string; version: string }, file: SequenceFile | null) => {
    seqRun.current = { folders: new Set(), info: { sequenceId: seq.sequenceId, title: seq.title, version: seq.version, file: file?.name,
      dir: file?.own ? foldersRef.current.sequence?.dir : undefined } };
  };
  const onSequenceEnd = async (res: RunResult, decisions: Decision[]) => {
    const sr = seqRun.current;
    seqRun.current = null;
    if (!sr) return;
    for (const folder of sr.folders) {
      const commit = runFiles.current.get(folder)?.sequence?.gitCommit;
      try {
        await reviewCall("writeSequenceResults", { folder, results: sequenceResults(res, decisions, { file: sr.info.file, gitCommit: commit }) });
      } catch (e) { log({ level: "error", title: `sequence_results.duckdb not written in ${folder}: ${(e as Error).message}` }); }
      // logging may go on (atEnd keep): the verdict is written now, Stop logging ends the run
      const f = runFiles.current.get(folder);
      if (f) await writeRun(folder, { ...f, verdict: res.verdict, ...(f.sequence ? { sequence: { ...f.sequence, verdict: res.verdict } } : {}) });
    }
  };

  const busyKey = (node: CNode, cmd: RunCommand) => `${node.id}:${cmd}`;
  /** Sends one command and logs request and reply. Returns the reply, or null when it didn't get one. */
  /** quiet: a background poll – successes are not logged and failures show no toast (they are logged). */
  /** quiet: log failures only; toastErrors: also show a notification for a failure (sequences check results themselves) */
  const command = async (title: string, subject: string, payload: unknown, quiet = false, toastErrors = !quiet): Promise<CommandReply | null> => {
    const text = JSON.stringify(payload);
    const r = await natsRequest(subject, text);
    if (!r.ok) {
      log({ level: "error", title: `${title}: ${r.failure.message}`, subject, server: r.failure.server, body: `Request\n${JSON.stringify(payload, null, 2)}` });
      if (toastErrors) toast(`${title}: ${r.failure.message}`, "error");
      return null;
    }
    const reply = readCommandReply(r.reply.payload);
    if (!quiet || !reply.ok)
      log({ level: reply.ok ? "ok" : "error", title: `${title}: ${reply.message}`, subject, server: r.reply.server, elapsedMs: r.reply.elapsedMs,
        body: `Request\n${JSON.stringify(payload, null, 2)}\n\nReply\n${reply.pretty.length > 20000 ? `${reply.pretty.slice(0, 20000)}\n… (${reply.pretty.length} characters)` : reply.pretty}` });
    if (!reply.ok && toastErrors) toast(`${title}: ${reply.message}`, "error");
    if (subject === TOPIC.loggingStartStop && reply.ok) await loggingRef.current(payload as Record<string, unknown>, reply);
    return reply;
  };

  // ---- I2C worker log tabs: vision.measurements.query_measurements --------------------------------
  const logKey = (id: string, kind: LogKind) => `${id}:${kind}`;
  const onLog = (id: string, kind: LogKind, patch: Partial<LogTabState>) =>
    setLogs((m) => ({ ...m, [logKey(id, kind)]: { ...(m[logKey(id, kind)] ?? newLogTab()), ...patch } }));
  const logsRef = useRef(logs);
  logsRef.current = logs;
  /** A measurement-log query in the Backend tab: the SQL sent and how many rows came back. */
  const logQuery = (title: string, query: string, reply: { payload: string; server: string; elapsedMs: number }, n: number) =>
    log({ level: n ? "ok" : "info", title: `${title}: ${n} row(s)`, subject: QUERY_TOPIC, server: reply.server, elapsedMs: reply.elapsedMs,
      body: `Request\n${JSON.stringify(queryPayload(query))}\n\nReply${reply.payload.length > 2000 ? " (first 2000 characters)" : ""}\n${reply.payload.slice(0, 2000) || "(empty)"}` });
  /** The camera model to name in a channel's log queries (undefined: the channel name is enough). */
  const logModelOf = (n: CNode) => logModel(testerShapeRef.current?.cameras ?? [],
    String(idx.ancestor(n, "testerCamera")?.params.name ?? ""), String(idx.ancestor(n, "testerChannel")?.params.channelName ?? ""));
  /** Fetch one tab: the rows of this channel (device = Channel Name) and record, newest first. */
  const fetchLog = async (worker: CNode, kind: LogKind, manual = false) => {
    const ch = idx.ancestor(worker, "testerChannel");
    const device = String(ch?.params.channelName ?? "");
    const tab = logsRef.current[logKey(worker.id, kind)] ?? newLogTab();
    if (tab.busy) return;
    if (!device) { onLog(worker.id, kind, { error: "The channel has no Channel Name to query the log by" }); return; }
    const query = buildQuery(device, kind, tab.limit, logModelOf(worker));
    onLog(worker.id, kind, { busy: true });
    const r = await natsRequest(QUERY_TOPIC, JSON.stringify(queryPayload(query)));
    if (!r.ok) {
      onLog(worker.id, kind, { busy: false, error: `${r.failure.message}` });
      if (manual) log({ level: "error", title: `${LOG_TITLE[kind]} – ${device}: ${r.failure.message}`, subject: QUERY_TOPIC, server: r.failure.server, body: `Request\n${JSON.stringify(queryPayload(query))}` });
      return;
    }
    try {
      const rows = parseQueryReply(r.reply.payload);
      onLog(worker.id, kind, { busy: false, rows, at: Date.now(), elapsedMs: r.reply.elapsedMs, error: null });
      if (manual) logQuery(`${LOG_TITLE[kind]} – ${device}`, query, r.reply, rows.length);
    } catch (e) {
      onLog(worker.id, kind, { busy: false, error: `The backend's reply: ${(e as Error).message}` });
      log({ level: "error", title: `${LOG_TITLE[kind]} – ${device}: ${(e as Error).message}`, subject: QUERY_TOPIC, server: r.reply.server,
        elapsedMs: r.reply.elapsedMs, body: `Request\n${JSON.stringify(queryPayload(query))}\n\nReply\n${r.reply.payload.slice(0, 4000)}` });
    }
  };

  // ---- Reaction FuSa: vision.channel.fusaCheck, one rule on one channel ---------------------------------
  const onFusa = (id: string, patch: Partial<FusaState>) => setFusas((m) => ({ ...m, [id]: { ...(m[id] ?? newFusa()), ...patch } }));
  const fusaRef = useRef(fusas);
  fusaRef.current = fusas;
  /** The rules (project, else as saved) and the channel names of a Reaction FuSa node's camera model. */
  const fusaOf = (node: CNode) => {
    const cam = idx.ancestor(node, "testerCamera");
    return {
      cam, rules: cam ? testerFusaRules(cam, catalog) : [],
      channels: cam ? cam.children.filter((c) => c.type === "testerChannel").map((c) => String(c.params.channelName ?? "")).filter(Boolean) : [],
      subject: wireSubject(TOPIC.fusaCheck, nats?.topic),
    };
  };
  const checkFusa = async (node: CNode) => {
    const st = fusaRef.current[node.id] ?? newFusa();
    if (st.busy) return;
    const { cam, rules, channels } = fusaOf(node);
    const rule = rules[st.rule], channel = channels.includes(st.channel) ? st.channel : channels[0];
    if (!cam || !rule || !channel) return;
    const camName = String(cam.params.name ?? "");
    const payload = fusaPayload(rule, channel, camName);
    const title = `Check FuSa – ${String(rule.faultName ?? "")} on ${camName} › ${channel}`;
    onFusa(node.id, { busy: true, channel, result: null });
    const r = await natsRequest(TOPIC.fusaCheck, JSON.stringify(payload));
    if (!r.ok) {
      log({ level: "error", title: `${title}: ${r.failure.message}`, subject: TOPIC.fusaCheck, server: r.failure.server, body: `Request\n${JSON.stringify(payload, null, 2)}` });
      onFusa(node.id, { busy: false, result: { time: null, status: "", data: "", pass: null, message: r.failure.message, at: Date.now() } });
      return;
    }
    const res = parseFusaReply(r.reply.payload);
    log({ level: res.pass === true ? "ok" : "error",
      title: `${title}: ${res.status || res.message}${res.time !== null ? ` in ${res.time} ms` : ""}`, subject: TOPIC.fusaCheck,
      server: r.reply.server, elapsedMs: r.reply.elapsedMs, body: `Request\n${JSON.stringify(payload, null, 2)}\n\nReply\n${r.reply.payload.slice(0, 4000)}` });
    onFusa(node.id, { busy: false, result: res });
  };

  // ---- Fault Injection (PassthroughMode): setEmbeddedLineFault (one fault), setI2CFault (a list) ------
  const onFault = (id: string, patch: Partial<FaultRunState>) => setFaultRuns((m) => ({ ...m, [id]: { ...(m[id] ?? newFaultRun()), ...patch } }));
  const faultRef = useRef(faultRuns);
  faultRef.current = faultRuns;
  const faultsOf = (node: CNode) => {
    const cam = idx.ancestor(node, "testerCamera");
    const all = cam ? testerPassFaults(cam, catalog) : { embeddedLine: [], i2c: [] };
    const el = node.type === "testerElFault";
    return { cam, el, faults: el ? all.embeddedLine : all.i2c, subject: wireSubject(el ? TOPIC.setElFault : TOPIC.setI2cFault, nats?.topic) };
  };
  const setFault = async (node: CNode, enable: boolean) => {
    const st = faultRef.current[node.id] ?? newFaultRun();
    if (st.busy) return;
    const { cam, el, faults } = faultsOf(node);
    if (!cam) return;
    const byName = (n: string) => faults.find((f) => String(f.faultName ?? "") === n);
    // Enable: the chosen fault(s). Disable: the fault(s) enabled before.
    const picked = enable
      ? (el ? [faults[st.chosen[0] ?? 0]] : st.chosen.filter((k) => k < faults.length).map((k) => faults[k])).filter(Boolean)
      : st.active.map(byName).filter((f): f is Json => !!f);
    if (!picked.length) return;
    const camName = String(cam.params.name || cam.params.cameraModel || "");
    const subject = el ? TOPIC.setElFault : TOPIC.setI2cFault;
    const payload = el ? elFaultPayload(camName, picked[0], enable) : i2cFaultPayload(camName, picked, enable);
    const names = picked.map((f) => String(f.faultName ?? ""));
    const title = `${enable ? "Enable" : "Disable"} ${el ? "embedded line" : "I2C"} fault${names.length > 1 ? "s" : ""} – ${camName}: ${names.join(", ")}`;
    onFault(node.id, { busy: true, result: null });
    const r = await natsRequest(subject, JSON.stringify(payload));
    if (!r.ok) {
      log({ level: "error", title: `${title}: ${r.failure.message}`, subject, server: r.failure.server, body: `Request\n${JSON.stringify(payload, null, 2)}` });
      onFault(node.id, { busy: false, result: { ok: false, enable, message: r.failure.message, at: Date.now() } });
      return;
    }
    const res = parseFaultReply(r.reply.payload);
    log({ level: res.ok ? "ok" : "error", title: `${title}${res.ok ? "" : `: ${res.message}`}`, subject, server: r.reply.server, elapsedMs: r.reply.elapsedMs,
      body: `Request\n${JSON.stringify(payload, null, 2)}\n\nReply\n${r.reply.payload.slice(0, 4000)}` });
    onFault(node.id, { busy: false, result: { ok: res.ok, enable, message: res.message, at: Date.now() },
      ...(res.ok ? { active: enable ? names : [] } : {}) });
  };

  // ---- Frame Analysis Worker: vision.errorInfo.frameErrorMonitoring, per channel ---------------------
  const onFrameErrors = (id: string, patch: Partial<FrameErrorState>) =>
    setFrameErrs((m) => ({ ...m, [id]: { ...(m[id] ?? newFrameErrors()), ...patch } }));
  const frameErrsRef = useRef(frameErrs);
  frameErrsRef.current = frameErrs;
  /** Camera model: every channel; Frame Analysis Worker node: its channel. One request per channel, together. */
  const fetchFrameErrors = async (node: CNode, manual = false) => {
    if (frameErrsRef.current[node.id]?.busy) return;
    const cam = node.type === "testerCamera" ? node : idx.ancestor(node, "testerCamera");
    if (!cam) return;
    const camName = String(cam.params.name ?? "");
    const chNodes = node.type === "testerCamera"
      ? [...walk(cam)].filter((n) => n.type === "testerChannel")
      : [idx.ancestor(node, "testerChannel")].filter((n): n is CNode => !!n);
    const channels = chNodes.map((c) => String(c.params.channelName ?? "")).filter(Boolean);
    if (!channels.length) { onFrameErrors(node.id, { failures: ["No channel with a Channel Name to ask for"] }); return; }
    onFrameErrors(node.id, { busy: true, channels });
    const results = await Promise.all(channels.map(async (ch) => {
      const payload = frameErrorPayload(camName, ch);
      const title = `Frame errors – ${camName} › ${ch}`;
      const r = await natsRequest(TOPIC.frameErrors, JSON.stringify(payload));
      if (!r.ok) {
        if (manual) log({ level: "error", title: `${title}: ${r.failure.message}`, subject: TOPIC.frameErrors, server: r.failure.server, body: `Request\n${JSON.stringify(payload, null, 2)}` });
        return { ch, rows: [] as FrameErrorRow[], failure: `${ch}: ${r.failure.message}` };
      }
      try {
        const rows = parseFrameErrors(r.reply.payload, ch);
        if (manual) log({ level: "ok", title: `${title}: ${rows.length} error(s)`, subject: TOPIC.frameErrors, server: r.reply.server, elapsedMs: r.reply.elapsedMs,
          body: `Request\n${JSON.stringify(payload, null, 2)}\n\nReply${r.reply.payload.length > 2000 ? " (first 2000 characters)" : ""}\n${r.reply.payload.slice(0, 2000)}` });
        return { ch, rows, failure: null };
      } catch (e) {
        log({ level: "error", title: `${title}: ${(e as Error).message}`, subject: TOPIC.frameErrors, server: r.reply.server, elapsedMs: r.reply.elapsedMs,
          body: `Request\n${JSON.stringify(payload, null, 2)}\n\nReply\n${r.reply.payload.slice(0, 4000)}` });
        return { ch, rows: [] as FrameErrorRow[], failure: `${ch}: ${(e as Error).message}` };
      }
    }));
    onFrameErrors(node.id, { busy: false, rows: mergeFrameErrors(results.map((x) => x.rows)), at: Date.now(),
      failures: results.map((x) => x.failure).filter((f): f is string => !!f) });
  };

  // ---- virtual channel pages: Image Display, Embedded Line Info, Frame Analysis -----------------------
  const grabFolder = () => { try { return localStorage.getItem("vs.grabFolder") || DEFAULT_FOLDER; } catch { return DEFAULT_FOLDER; } };
  const vcRun = (id: string) => vcRuns[id] ?? newVcRun(grabFolder());
  const vcRunsRef = useRef(vcRuns);
  vcRunsRef.current = vcRuns;
  const onVc = (id: string, patch: Partial<VcRun>) => {
    if (patch.folder !== undefined) { try { localStorage.setItem("vs.grabFolder", patch.folder); } catch { /* private mode */ } }
    setVcRuns((m) => {
      const cur = m[id] ?? newVcRun(grabFolder());
      if (patch.imageUrl !== undefined && cur.imageUrl && cur.imageUrl !== patch.imageUrl && cur.imageUrl.startsWith("blob:")) URL.revokeObjectURL(cur.imageUrl);
      return { ...m, [id]: { ...cur, ...patch } };
    });
  };
  /** Shows the image of a reply (a data URL, or a file the backend saved on this PC). */
  const showReplyImage = async (id: string, reply: CommandReply, what: string) => {
    const img = replyImage(reply);
    if (!img) return false;
    if (img.dataUrl) { onVc(id, { imageUrl: img.dataUrl, imagePath: "", imageMessage: what }); return true; }
    try {
      const url = await loadImageFile(img.path!);
      onVc(id, { imageUrl: url, imagePath: img.path!, imageMessage: what });
    } catch (e) {
      onVc(id, { imagePath: img.path!, imageMessage: `${what} – it can't be shown here: ${(e as Error).message}` });
    }
    return true;
  };
  /** Frame Analysis: the latest 500 FPS / Frame Counter / Width / Height points of the channel. */
  const fetchFrames = async (vc: CNode, manual = false) => {
    const ch = idx.ancestor(vc, "testerChannel");
    const device = String(ch?.params.channelName ?? "");
    if ((vcRunsRef.current[vc.id] ?? newVcRun()).frameBusy) return;
    if (!device) { onVc(vc.id, { frameError: "The channel has no Channel Name to query the log by" }); return; }
    onVc(vc.id, { frameBusy: true });
    const t0 = performance.now();
    // one query per signal (units = FrameRate / FPGACounter / Width / Height), sent together
    const results = await Promise.all(FRAME_SIGNALS.map(async (s) => {
      const query = frameQuery(device, s.key, logModelOf(vc));
      const title = `Frame Analysis – ${device} ${s.label}`;
      const body = `Request\n${JSON.stringify(queryPayload(query))}`;
      const r = await natsRequest(QUERY_TOPIC, JSON.stringify(queryPayload(query)));
      if (!r.ok) {
        if (manual) log({ level: "error", title: `${title}: ${r.failure.message}`, subject: QUERY_TOPIC, server: r.failure.server, body });
        return { label: s.label, error: r.failure.message, rows: [] };
      }
      try {
        const rows = parseQueryReply(r.reply.payload);
        if (manual) logQuery(title, query, r.reply, rows.length);
        return { label: s.label, error: null, rows };
      } catch (e) {
        log({ level: "error", title: `${title}: ${(e as Error).message}`, subject: QUERY_TOPIC, server: r.reply.server,
          elapsedMs: r.reply.elapsedMs, body: `${body}\n\nReply\n${r.reply.payload.slice(0, 4000)}` });
        return { label: s.label, error: `The backend's reply: ${(e as Error).message}`, rows: [] };
      }
    }));
    const failed = results.filter((x) => x.error);
    const frameError = !failed.length ? null
      : failed.length === results.length ? failed[0].error
      : `${failed.map((x) => x.label).join(", ")}: ${failed[0].error}`;
    onVc(vc.id, { frameBusy: false, frameRows: results.flatMap((x) => x.rows), frameAt: Date.now(),
      frameElapsed: Math.round(performance.now() - t0), frameError });
  };
  /** Embedded Line Info › Save to CSV: the table shown (EL Information or Bitwise Monitoring). */
  const saveElCsv = async (vc: CNode) => {
    const st = vcRun(vc.id);
    if (!st.el) return;
    const ch = idx.ancestor(vc, "testerChannel");
    const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "_");
    const base = `${String(ch?.params.channelName ?? "channel")}_VC${vc.params.virtualChannel ?? ""}_${st.elTab === "el" ? "EL" : "Bitwise"}_${stamp}`;
    const csv = st.elTab === "el"
      ? toCsv(["Item Name", "Data (Hex)", "Calculated Values"], st.el.rows.map((r) => [r.name, r.hex, r.calculated]))
      : toCsv(["Item Name", "Data (Hex)", "Data (Binary)", "Errors"], st.el.bitwise.map((r) => [r.name, r.hex, r.binary, r.errors]));
    try {
      const where = await saveCsv(csv, base);
      if (where) toast(`Saved ${where}`, "info");
    } catch (e) { toast(`Save to CSV: ${(e as Error).message}`, "error"); }
  };

  /** A command of the run pages: sent to the vision backend over NATS (request/reply). */
  const runCommand = async (node: CNode, cmd: RunCommand) => {
    const cam = node.type === "testerCamera" ? node : idx.ancestor(node, "testerCamera");
    if (!cam) return;
    const camName = String(cam.params.name ?? "");
    const channels = cam.children.filter((c) => c.type === "testerChannel");
    const chName = (c: CNode) => String(c.params.channelName ?? "");
    const vcCh = node.type === "testerVc" ? idx.ancestor(node, "testerChannel") : null;
    const where = node.type === "testerChannel" ? `${camName} › ${chName(node)}`
      : vcCh ? `${camName} › ${chName(vcCh)} › VC${Number(node.params.virtualChannel) || 0}` : camName;
    const title = `${COMMAND_TITLE[cmd]} – ${where}`;
    if (NOT_YET.has(cmd)) {
      log({ level: "info", title: `${title} (not sent: the NATS topic of this command follows)` });
      toast(`${COMMAND_TITLE[cmd]}: the NATS topic of this command follows – written to the Backend log`, "info");
      return;
    }
    const key = busyKey(node, cmd);
    if (busy.has(key)) return;
    setBusy((b) => new Set(b).add(key));
    try {
      switch (cmd) {
        case "connectAll":
        case "connect": {
          const targets = cmd === "connect" ? [node] : channels;
          const names = targets.map(chName);
          const reply = await command(title, TOPIC.connect, connectPayload(camName, names));
          if (!reply?.ok) break;
          const times = firstFrames(reply, names);
          setChannelRuns((m) => {
            const next = { ...m };
            for (const t of targets) next[t.id] = { ...(next[t.id] ?? newChannelRun()), connected: true,
              ...(times[chName(t)] !== undefined ? { firstFrameMs: times[chName(t)] } : {}) };
            return next;
          });
          if (cmd === "connectAll") onCamera(cam.id, { connected: true });
          break;
        }
        case "startLogging": case "stopLogging": case "pauseLogging": case "resumeLogging": {
          const action = ({ startLogging: "start", stopLogging: "stop", pauseLogging: "pause", resumeLogging: "resume" } as const)[cmd];
          const reply = await command(title, action === "start" || action === "stop" ? TOPIC.loggingStartStop : TOPIC.loggingPauseResume,
            loggingPayload(camName, action));
          if (reply?.ok) onCamera(cam.id, { logging: action === "stop" ? "off" : action === "pause" ? "paused" : "on" });
          break;
        }
        case "startMonitoring": case "stopMonitoring": {
          const state = cmd === "startMonitoring";
          const replies = await Promise.all(channels.map((c) =>
            command(`${COMMAND_TITLE[cmd]} – ${camName} › ${chName(c)}`, TOPIC.i2cCheck, i2cCheckPayload(camName, chName(c), state))));
          const failed = replies.filter((r) => !r?.ok).length;
          seqMonitored.current.delete(camName);
          if (!failed) onCamera(cam.id, { monitoring: state });
          else if (state && failed < replies.length) {
            onCamera(cam.id, { monitoring: true });
            toast(`Continuous monitoring runs on ${replies.length - failed} of ${replies.length} channels`, "error");
          }
          break;
        }
        case "pulseStart": case "pulseStop": case "pulseUpdate": {
          const p = cameraRun(cam.id).pulse;
          const ch = channels.find((c) => c.id === p.channelId) ?? channels[0];
          if (!ch) break;
          const t = `${COMMAND_TITLE[cmd]} – ${camName} › ${chName(ch)}`;
          if (cmd === "pulseUpdate") {
            const reply = await command(t, TOPIC.pulseConfig, pulseConfigPayload(camName, chName(ch), p.config));
            if (reply) onPulse(cam.id, { valid: reply.ok, message: reply.ok ? "" : reply.message });
          } else {
            const reply = await command(t, cmd === "pulseStart" ? TOPIC.pulseStart : TOPIC.pulseStop, pulsePayload(camName, chName(ch)));
            if (reply?.ok) onPulse(cam.id, { running: cmd === "pulseStart" });
          }
          break;
        }
        case "firstFrame": case "getVoltage": case "getCurrent": {
          const [topic, keys, field] = {
            firstFrame: [TOPIC.getFirstFrame, ["first frame", "firstFrame", "first_frame"], "firstFrameMs"],
            getVoltage: [TOPIC.getVoltage, ["voltage", "Voltage"], "voltage"],
            getCurrent: [TOPIC.getCurrent, ["current", "Current"], "current"],
          }[cmd] as [string, string[], "firstFrameMs" | "voltage" | "current"];
          const reply = await command(title, topic, channelPayload(camName, chName(node)));
          if (!reply?.ok) break;
          const value = replyNumber(reply, ...keys);
          if (value === null) toast(`${COMMAND_TITLE[cmd]}: the reply has no ${keys[0]} value`, "error");
          else onChannel(node.id, { [field]: value });
          break;
        }
        case "cameraPower": case "powerOn": case "powerOff": {
          const enable = cmd === "cameraPower" ? channelRun(node.id).power === "Enable" : cmd === "powerOn";
          onChannel(node.id, { powerResponse: "", power: enable ? "Enable" : "Disable" });
          const reply = await command(`${enable ? "Power enable" : "Power disable"} – ${where}`,
            enable ? TOPIC.powerEnable : TOPIC.powerDisable, channelPayload(camName, chName(node)));
          onChannel(node.id, { powerResponse: reply ? (reply.ok ? reply.message : `Refused: ${reply.message}`) : "No reply from the backend",
            ...(reply?.ok ? { powered: enable } : {}) });
          break;
        }
        case "measurePower": {
          // every 10 s while the channel is shown: both values, logged only when something fails
          const payload = channelPayload(camName, chName(node));
          const [v, c] = await Promise.all([
            command(`${COMMAND_TITLE.getVoltage} – ${where}`, TOPIC.getVoltage, payload, true),
            command(`${COMMAND_TITLE.getCurrent} – ${where}`, TOPIC.getCurrent, payload, true),
          ]);
          const voltage = v?.ok ? replyNumber(v, "voltage", "Voltage") : null;
          const current = c?.ok ? replyNumber(c, "current", "Current") : null;
          onChannel(node.id, { ...(voltage !== null ? { voltage } : {}), ...(current !== null ? { current } : {}),
            ...(voltage !== null || current !== null ? { measuredAt: Date.now() } : {}) });
          break;
        }
        case "sendFile": {
          const ch = channelRun(node.id);
          const filepath = i2cPath(testerCtx?.dirs.i2c, ch.i2cFile);
          if (!filepath) break;
          onChannel(node.id, { fileDone: null, fileResponse: "Sending…" });
          const reply = await command(title, TOPIC.sendI2cFile, sendI2cFilePayload(camName, chName(node), filepath));
          onChannel(node.id, reply
            ? { fileDone: reply.ok, fileResponse: reply.ok ? `${reply.message === "done" ? "Done" : reply.message.replace(/^completed/, "Completed")} – ${ch.i2cFile}` : reply.message }
            : { fileDone: false, fileResponse: "No reply from the backend" });
          break;
        }
        case "i2cExecute": {
          const t = channelRun(node.id).i2c;
          const patch = (p: Partial<ChannelRun["i2c"]>) =>
            setChannelRuns((m) => { const c = m[node.id] ?? newChannelRun(); return { ...m, [node.id]: { ...c, i2c: { ...c.i2c, ...p } } }; });
          patch({ response: "" });
          const reply = await command(title, TOPIC.sendI2c,
            sendI2cPayload(camName, chName(node), { operation: t.operation, slave: t.slave, mode: t.mode, data: t.input, count: t.bytes }));
          if (!reply) { patch({ response: "No reply from the backend" }); break; }
          const text = reply.ok ? i2cResponseText(reply) ?? reply.message : `Refused: ${reply.message}`;
          // a Write returns no data: say it was written
          patch({ response: reply.ok && t.operation === "Write" && (text === "(no data)" || !text) ? "Completed · written" : text });
          break;
        }
        case "saveImage": case "saveRaw": case "saveMultiple": {
          const ch = idx.ancestor(node, "testerChannel");
          const chn = String(ch?.params.channelName ?? "");
          const st = vcRun(node.id);
          const folder = st.folder.trim();
          const types: GrabType[] = cmd === "saveImage" ? ["Image"] : cmd === "saveRaw" ? ["Raw_BigEndian"]
            : st.format === "BMP" ? ["Image"] : st.format === "RAW" ? ["Raw_BigEndian"] : ["Image", "Raw_BigEndian"];
          const n = cmd === "saveMultiple" ? st.count : 1;
          const saved: string[] = [];
          let lastImage: CommandReply | null = null;
          for (let i = 0; i < n; i++) {
            for (const type of types) {
              if (n > 1) onVc(node.id, { imageMessage: `Saving ${i + 1} of ${n}…` });
              const reply = await command(`${COMMAND_TITLE[cmd]} (${type === "Image" ? "image" : "raw"}${n > 1 ? ` ${i + 1}/${n}` : ""}) – ${camName} › ${chn}`,
                TOPIC.frameGrab, frameGrabPayload(camName, chn, type, folder));
              if (!reply?.ok) {
                onVc(node.id, { imageMessage: `Stopped${n > 1 ? ` after ${i} of ${n}` : ""}: ${reply?.message ?? "no reply from the backend"}`,
                  saved: [...saved.reverse(), ...vcRun(node.id).saved] });
                return;
              }
              saved.push(...replyPaths(reply));
              if (type === "Image") lastImage = reply;
            }
          }
          const all = [...[...saved].reverse(), ...vcRun(node.id).saved];
          const msg = saved.length ? `Saved ${saved.length} file(s) in ${folder}` : "Done – the reply names no file";
          onVc(node.id, { saved: all, imageMessage: msg });
          if (lastImage) await showReplyImage(node.id, lastImage, msg);
          break;
        }
        case "showImage": {
          const ch = idx.ancestor(node, "testerChannel");
          const reply = await command(title, TOPIC.showImage, showImagePayload(camName, String(ch?.params.channelName ?? ""), String(node.params.name ?? "")));
          if (!reply) { onVc(node.id, { imageMessage: "No reply from the backend" }); break; }
          if (!reply.ok) { onVc(node.id, { imageMessage: `Refused: ${reply.message}` }); break; }
          // Single streaming mode: the backend writes a frame on Refresh – take one now, as the CTP's UI does
          if (refreshAllowed(ch?.params.streamingMode)) window.setTimeout(() => void runCommand(node, "refreshImage"), 0);
          if (!(await showReplyImage(node.id, reply, `Image display switched to this virtual channel ${new Date().toLocaleTimeString()}`)))
            onVc(node.id, { imageMessage: `Image display switched to this virtual channel${reply.message ? `: ${reply.message}` : ""}` });
          break;
        }
        case "refreshImage": {
          const ch = idx.ancestor(node, "testerChannel");
          if (!refreshAllowed(ch?.params.streamingMode)) break;   // Single streaming mode only (the button is disabled)
          const reply = await command(title, TOPIC.imageRefresh, refreshPayload(camName, String(ch?.params.channelName ?? "")));
          if (!reply) { onVc(node.id, { imageMessage: "No reply from the backend" }); break; }
          if (!reply.ok) { onVc(node.id, { imageMessage: `Refused: ${reply.message}` }); break; }
          if (!(await showReplyImage(node.id, reply, `Refreshed ${new Date().toLocaleTimeString()}`)))
            onVc(node.id, { imageMessage: `Refreshed: ${reply.message} (the reply has no image)` });
          break;
        }
        case "getElInfo": case "saveLines": {
          const ch = idx.ancestor(node, "testerChannel");
          const chn = String(ch?.params.channelName ?? "");
          const st = vcRun(node.id);
          const reply = cmd === "getElInfo"
            ? await command(title, TOPIC.getElInfo, imagePayload(camName, chn))
            : await command(title, TOPIC.saveEl, saveElPayload(camName, chn, st.position, st.lines));
          if (!reply) { onVc(node.id, { elResponse: "No reply from the backend" }); break; }
          if (!reply.ok) { onVc(node.id, { elResponse: `Refused: ${reply.message}` }); break; }
          const el = readElInfo(reply);
          onVc(node.id, { el, elResponse: cmd === "getElInfo"
            ? `${el.rows.length} item(s), ${el.bitwise.length} bitwise · ${new Date().toLocaleTimeString()}`
            : `Saved ${st.lines} line(s) from position ${st.position} · ${el.rows.length} item(s)` });
          break;
        }
        default:
          break;
      }
    } finally {
      setBusy((b) => { const n = new Set(b); n.delete(key); return n; });
    }
  };

  // Switching to a virtual channel in Run mode switches the backend's image display (shared memory) to it.
  const shownVc = useRef<string | null>(null);
  useEffect(() => {
    if (!runMode || selected.type !== "testerVc") { shownVc.current = null; return; }
    if (shownVc.current === selected.id) return;
    shownVc.current = selected.id;
    // Multiple Display (CaptureMode): the backend shows every image in its own window – nothing to switch
    if (multipleDisplayOn(selected, idx, catalog)) return;
    void runCommand(selected, "showImage");
  }, [runMode, selected.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- pop-out image window (Run mode, right-click a virtual channel › Pop out image) -------------
  const popoutRef = useRef<PopoutInfo | null>(null);
  const popOut = async (vc: CNode) => {
    const ch = idx.ancestor(vc, "testerChannel"), cam = idx.ancestor(vc, "testerCamera");
    if (!ch || !cam) return;
    const vcName = String(vc.params.name ?? "");
    const info: PopoutInfo = {
      vcId: vc.id, channelId: ch.id, cameraId: cam.id, sizes: vcSizes(vc), streamingMode: String(ch.params.streamingMode ?? ""),
      title: `${String(cam.params.name ?? "")} › ${String(ch.params.channelName ?? "")} › VC${Number(vc.params.virtualChannel) || 0}${vcName ? ` (${vcName})` : ""}`,
    };
    try {
      await openPopout(info);
      popoutRef.current = info;
      log({ level: "info", title: `Image popped out: ${info.title}` });
    } catch (e) { toast(`Pop out image: ${(e as Error).message}`, "error"); }
  };
  const dropPopout = () => {
    if (!popoutRef.current) return;
    popoutRef.current = null;
    void closePopout();
  };
  // another channel (or virtual channel) selected → close it; its camera model keeps it open
  useEffect(() => {
    const p = popoutRef.current;
    if (p && !popoutStaysOpen(p, idx.path(selected).map((n) => n.id), selected.type)) dropPopout();
  }, [selected.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!runMode) dropPopout(); }, [runMode]); // eslint-disable-line react-hooks/exhaustive-deps
  // the pop-out's Refresh Image is sent from here, so it is logged in the Backend tab
  const popoutHandler = useRef<(m: PopoutMessage) => void>(() => {});
  popoutHandler.current = (m) => {
    const p = popoutRef.current;
    if (m.type === "closed") { if (p?.vcId === m.vcId) popoutRef.current = null; return; }
    if (m.type !== "refresh" || !p || p.vcId !== m.vcId) return;
    const vc = idx.get(m.vcId), ch = vc && idx.ancestor(vc, "testerChannel"), cam = vc && idx.ancestor(vc, "testerCamera");
    if (!vc || !ch || !cam || !runMode) { void popoutPost({ type: "refreshed", vcId: m.vcId, ok: false, message: "Not running" }); return; }
    void (async () => {
      const reply = await command(`Refresh Image (pop-out) – ${p.title}`, TOPIC.imageRefresh,
        refreshPayload(String(cam.params.name ?? ""), String(ch.params.channelName ?? "")));
      void popoutPost({ type: "refreshed", vcId: m.vcId, ok: !!reply?.ok,
        message: reply ? (reply.ok ? reply.message : `Refused: ${reply.message}`) : "No reply from the backend" });
    })();
  };
  useEffect(() => popoutListen((m) => popoutHandler.current(m)), []);

  /** Image sizes of a virtual channel from the tester configuration (cached per node; locked while running). */
  const vcSizeCache = useRef(new WeakMap<CNode, Array<[number, number]>>());
  const vcSizes = (n: CNode): Array<[number, number]> => {
    let s = vcSizeCache.current.get(n);
    if (!s) {
      try { s = vcImageSizes(exportNodeJson(root, n, catalog)); } catch { s = []; }
      vcSizeCache.current.set(n, s);
    }
    return s;
  };

  // ---- files ------------------------------------------------------------------
  const load = (text: string, name: string | null, handle: unknown) => {
    if (isSequenceText(text)) { void openSequenceText(text, name, false, false); return; }
    try {
      const doc = documentFromText(text);
      dispatch({ type: "load", doc, fileName: name, handle });
      setCollapsed(new Set());
      resetValidationView(true);
      storage.remove(DRAFT_KEY);
      const n = validateTree(doc.root, new TreeIndex(doc.root), catalogRef.current).filter((i) => i.severity === "error").length;
      toast(`Opened ${name ?? "file"}${n ? ` – ${n} validation error(s)` : ""}`, n ? "error" : "success");
    } catch (e) {
      toast(e instanceof LoadError ? `Could not open ${name ?? "file"}: ${e.message}` : `Could not open file: ${(e as Error).message}`, "error");
    }
  };

  const newDoc = async () => {
    if (!(await askDiscard())) return;
    dispatch({ type: "load", doc: newDocument(), fileName: null, handle: null });
    setCollapsed(new Set());
    storage.remove(DRAFT_KEY);
    resetValidationView(false);
  };
  /** File › Close: back to the start screen. */
  const closeDoc = async () => {
    if (!(await askDiscard())) return;
    dispatch({ type: "close" });
    setCollapsed(new Set());
    storage.remove(DRAFT_KEY);
    resetValidationView(false);
    void refreshFolder("project"); void refreshFolder("tester"); void refreshFolder("sequence");
  };
  /** Start screen: open a file of the project / tester folder directly. */
  const openNamed = async (k: "project" | "tester", name: string) => {
    const l = folders[k] ?? (await refreshFolder(k));
    if (!l) return;
    try { load(await readProject(l, name), name, { project: name, kind: k }); }
    catch (e) { toast(`Open failed: ${(e as Error).message}`, "error"); }
  };
  const refreshFolder = async (k: FolderKind) => {
    try { const l = await listFolder(k); setFolders((f) => ({ ...f, [k]: l })); return l; } catch { return null; }
  };
  useEffect(() => { void Promise.all([refreshFolder("project"), refreshFolder("tester"), refreshFolder("sequence")]).then(splashReady); }, []);

  // ---- test sequences (docs/sequences.md): new, open, save; `forBench`: chosen on the Sequence view of the running bench
  const [seqFile, setSeqFile] = useState<SequenceFile | null>(null);
  const [seqNew, setSeqNew] = useState<{ files: string[]; forBench: boolean } | null>(null);
  const [seqOpen, setSeqOpen] = useState<{ listing: ProjectListing; forBench: boolean } | null>(null);
  const testerFileNames = async () => (await refreshFolder("tester"))?.files.map((f) => f.name) ?? [];
  /** What a tester file offers a sequence; its project file gives the faults and FuSa rules. */
  const loadTesterShape = async (file: string): Promise<TesterShape> => {
    const l = await refreshFolder("tester");
    if (!l) throw new Error("the tester folder is not available");
    const d = documentFromText(await readProject(l, file));
    if (d.root.type !== "tester") throw new Error("not a tester configuration");
    const projectFile = String(d.root.params.project ?? "");
    let project: TesterContext["project"] = { name: projectFile, root: null };
    try {
      const pl = projectFile ? await refreshFolder("project") : null;
      const p = pl ? documentFromText(await readProject(pl, projectFile)) : null;
      if (p?.root.type === "project") project = { name: projectFile, root: p.root };
    } catch { /* faults and rules are then not checked */ }
    return testerShapeOf(d.root, { ...catalogRef.current, ctx: { projectFiles: null, project, bitfiles: null, dataloggers: null, dirs: {} } });
  };
  const editSequence = async (doc: SeqDoc, name: string | null, own: boolean, forBench: boolean, wanted?: string | null) => {
    if (seqEditRef.current && !(await seqHandle.current?.askClose())) return;
    const files = await testerFileNames();
    // the tester it is written for: the newest file of that name; for the running bench, the tester running now
    const prefix = doc.tester ? configFileName({ type: "tester", params: { applicationName: doc.tester } }).replace(/\.json$/i, "_v").toLowerCase() : null;
    const file = wanted !== undefined ? wanted : (prefix && files.find((f) => f.toLowerCase().startsWith(prefix))) || null;
    const running = forBench && testerShapeRef.current && (!doc.tester || doc.tester === testerShapeRef.current.name) ? testerShapeRef.current : null;
    let tester = running, testerFile = running ? stateRef.current.fileName ?? file : file;
    if (!running && file) try { tester = await loadTesterShape(file); } catch (e) { testerFile = null; toast(`${file}: ${(e as Error).message}`, "error"); }
    setSeqEdit({ doc: tester && !doc.tester && !name ? { ...doc, tester: tester.name } : doc, name, own, testerFile, tester, testerFiles: files, forBench });
  };
  const openSequenceText = async (text: string, name: string | null, own: boolean, forBench: boolean) => {
    // the bench shows the problems of a file itself, also of one that is no sequence
    if (forBench) { setSeqFile({ name: name ?? "sequence", text, own }); return; }
    try { await editSequence(docFromText(text), name, own, false); }
    catch (e) { toast(`Could not open ${name ?? "file"}: ${(e as Error).message}`, "error"); }
  };
  const openNamedSequence = async (name: string, forBench: boolean) => {
    const l = await refreshFolder("sequence");
    if (!l) return;
    try { await openSequenceText(await readProject(l, name), name, true, forBench); }
    catch (e) { toast(`Open failed: ${(e as Error).message}`, "error"); }
  };
  const browseSequence = async (forBench: boolean, dir?: string) => {
    try { const f = await browseFile(dir); if (f) await openSequenceText(f.text, f.name, false, forBench); }
    catch (e) { toast(`Open failed: ${(e as Error).message}`, "error"); }
  };
  const openSequence = async (forBench: boolean) => {
    const listing = await refreshFolder("sequence");
    if (listing) setSeqOpen({ listing, forBench }); else await browseSequence(forBench);
  };
  const createSequence = async (testerFile: string | null, template: "smoke" | "empty") => {
    setSeqNew(null);
    let shape: TesterShape | undefined;
    if (testerFile) try { shape = await loadTesterShape(testerFile); } catch (e) { toast(`${testerFile}: ${(e as Error).message}`, "error"); }
    const doc = newSequence(shape, template);
    await editSequence(shape ? doc : { ...doc, tester: undefined }, null, false, false, testerFile);
  };
  /** Writes `<sequence ID>_v<version>.sequence.json`; returns its name, or null when it was not written. */
  const saveSequence = async (doc: SeqDoc): Promise<string | null> => {
    const name = sequenceFileName(doc), text = docToText(doc);
    const open = seqEditRef.current;
    const folder = await refreshFolder("sequence");
    let written: string | null = null;
    if (!folder?.canSave) {
      const r = await confirm({ title: "Can't save to the sequence folder", confirmLabel: "Download a copy instead",
        message: folder ? <>Only the PC running {brand.name} may write to <code>{folder.dir}</code>.</> : <>This page is not served by {brand.name}, so it cannot reach the sequence folder.</> });
      if (r !== "confirm" || !(await downloadJson(text, name))) return null;
      written = name;
      toast(`Downloaded ${name} (not saved to the sequence folder)`, "info");
    } else {
      const own = !!open?.own && open.name?.toLowerCase() === name.toLowerCase();
      const ask = async () => (await confirm({ title: `Replace ${name}?`, confirmLabel: "Replace", danger: true,
        message: <>A sequence with this ID and version is already saved in <code>{folder.dir}</code>. To keep both, change the version first.</> })) === "confirm";
      const exists = folder.files.some((f) => f.name.toLowerCase() === name.toLowerCase());
      if (exists && !own && !(await ask())) return null;
      let saved;
      try { saved = await saveProject(folder, name, text, own || exists); }
      catch (e) {
        if (!(e instanceof ProjectFileError) || e.kind !== "exists") throw e;
        if (!(await ask())) return null;
        saved = await saveProject(folder, name, text, true);
      }
      written = saved.name;
      toast(`Saved ${saved.path}`, "success");
      void refreshFolder("sequence");
    }
    setSeqEdit((s) => (s ? { ...s, name: written, own: !!folder?.canSave } : s));
    if (open?.forBench) setSeqFile({ name: written, text, own: !!folder?.canSave });
    return written;
  };

  /** File › New › Tester: pick the project first; cancelling ends the request. */
  const newTester = async () => {
    if (!(await askDiscard())) return;
    const l = await refreshFolder("project");
    setPickProject(l ? { dir: l.dir, files: l.files, error: l.error } : { dir: null, files: [{ name: SAMPLE_NAME, modified: null, size: 0 }] });
  };
  const createTester = (projectFile: string) => {
    setPickProject(null);
    const doc = newTesterDocument(projectFile);
    dispatch({ type: "load", doc, fileName: null, handle: null });
    setCollapsed(new Set());
    storage.remove(DRAFT_KEY);
    resetValidationView(false);
    toast(`New tester configuration for ${projectFile} – right-click the tester to add a mode`, "success");
  };

  // ---- tester: load the project it refers to and list the bench folders -----------------
  const testerProject = kind === "tester" ? String(root.params.project ?? "") : null;
  const loadTesterContext = useCallback(async (projectFile: string): Promise<TesterContext> => {
    const [pl, bl, dl, il] = await Promise.all([refreshFolder("project"), refreshFolder("bitfile"), refreshFolder("datalogger"), refreshFolder("i2c")]);
    const names = (l: ProjectListing | null) => (l ? l.files.map((f) => f.name) : null);
    let project: TesterContext["project"] = null;
    if (projectFile) {
      try {
        const text = pl ? await readProject(pl, projectFile) : projectFile === SAMPLE_NAME ? JSON.stringify(sample) : null;
        if (text === null) project = { name: projectFile, root: null, error: `${projectFile} is not available here` };
        else {
          const d = documentFromText(text);
          project = d.root.type === "project" ? { name: projectFile, root: d.root } : { name: projectFile, root: null, error: `${projectFile} is not a project configuration` };
        }
      } catch (e) { project = { name: projectFile, root: null, error: (e as Error).message }; }
    }
    const ctx: TesterContext = {
      projectFiles: pl ? names(pl) : [SAMPLE_NAME], project, bitfiles: names(bl), dataloggers: names(dl), i2cFiles: names(il),
      dirs: { project: pl?.dir, bitfile: bl?.dir, datalogger: dl?.dir, i2c: il?.dir },
    };
    setTesterCtx(ctx);
    return ctx;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /**
   * The catalog to write a document with. A tester needs its project and the bench folders
   * (full paths, project values); right after opening they may still be loading – wait for them.
   */
  const readyCatalog = async (r: CNode): Promise<Catalog> => {
    const cur = catalogRef.current;
    if (docKind(r) !== "tester") return cur;
    const projectFile = String(r.params.project ?? "");
    if (cur.ctx && (cur.ctx.project?.name ?? "") === projectFile) return cur;
    return { ...cur, ctx: await loadTesterContext(projectFile) };
  };
  useEffect(() => {
    if (testerProject === null) { setTesterCtx(null); return; }
    void loadTesterContext(testerProject);
    const onFocus = () => void loadTesterContext(testerProject); // files added while away show up
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [testerProject, loadTesterContext]);
  // Reaction FuSa nodes follow the project's reaction analysis rules (not an edit: no undo, not unsaved)
  useEffect(() => {
    if (kind !== "tester" || !testerCtx?.project?.root) return;
    if (syncTesterFusa(state.doc.root, catalog, false)) dispatch({ type: "sync", recipe: (r) => { syncTesterFusa(r, catalog); } });
  }, [kind, testerCtx, catalog, state.revision]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // the project file could not be read: say so once
    if (!testerCtx?.project?.error) return;
    // an opened tester carries the project's values: then this is only information
    const saved = stateRef.current.doc?.root.params.$source?.project;
    if (saved && typeof saved === "object" && Object.keys(saved).length)
      toast(`Project configuration: ${testerCtx.project.error} – the project values saved in this tester are used`, "info");
    else toast(`Project configuration: ${testerCtx.project.error}`, "error");
  }, [testerCtx?.project?.error]); // eslint-disable-line react-hooks/exhaustive-deps

  const browse = async () => {
    const l = openList;
    setOpenList(null);
    try {
      const r = await browseFile(l?.files.length ? l.dir : undefined); // the folder exists once something was saved
      if (r) load(r.text, r.name, r.handle);
    } catch (e) { toast(`Open failed: ${(e as Error).message}`, "error"); }
  };
  const open = async (k: "project" | "tester" = kind) => {
    if (!(await askDiscard())) return;
    const l = await refreshFolder(k);
    if (l) setOpenList(l); else await browse();
  };
  const openFromFolder = async (name: string) => {
    const l = openList;
    setOpenList(null);
    if (!l) return;
    try {
      load(await readProject(l, name), name, { project: name, kind: l.kind });
    } catch (e) { toast(`Open failed: ${(e as Error).message}`, "error"); }
  };
  /** A project converted from the Camera Config Sheet: opened unsaved. Returns a problem, or null. */
  const openConverted = async (json: Json, name: string): Promise<string | null> => {
    let doc;
    try { doc = documentFromJson(json); }
    catch (e) { return `The converted project could not be opened: ${(e as Error).message}`; }
    if (!(await askDiscard())) return "Kept the open configuration – nothing was replaced";
    dispatch({ type: "load", doc, fileName: name, handle: null, dirty: true });
    setCollapsed(new Set());
    resetValidationView(true);
    toast(`Converted from the sheet – review it and Save (${name})`, "success");
    return null;
  };

  async function save(): Promise<boolean> {
    const st = stateRef.current;
    setRevealAll(true);
    const cat = await readyCatalog(st.doc.root);
    const errs = validateTree(st.doc.root, new TreeIndex(st.doc.root), cat).filter((i) => i.severity === "error").length;
    if (errs) {
      const r = await confirm({ title: "Configuration has errors", confirmLabel: "Save anyway",
        message: `${errs} validation error(s) remain. The file will not conform to the schema until they are fixed.` });
      if (r !== "confirm") { setBottomTab("problems"); return false; }
    }
    // The name always comes from the configuration: <project|tester>_v<version>.json in its folder.
    const docK = docKind(st.doc.root);
    const name = configFileName(st.doc.root);
    const text = documentToText(st.doc, cat);
    try {
      const folder = await refreshFolder(docK);
      if (!folder || !folder.canSave) {
        // No folder access: never fall back to a download silently – say why and what to open instead.
        const local = `http://127.0.0.1:${location.port || "8080"}/`;
        const r = await confirm({
          title: "Can't save to the configurations folder", confirmLabel: "Download a copy instead",
          message: folder
            ? <>This page was opened as <code>{location.host}</code>, which {brand.name} does not treat as this PC, so it
                may not write to <code>{folder.dir}</code>. Open <code>{local}</code> (the address shown on the {brand.name}
                tray icon) on the PC running {brand.name} and save again.</>
            : <>This page is not served by {brand.name}{isDesktop ? "" : <> (it was opened from <code>{location.origin === "null" ? "a file" : location.origin}</code>)</>},
                so it cannot reach the {docK} configuration folder. Start <b>VisionStudio.exe</b> (mode = web in
                VisionStudio.ini) and use the page it opens – usually <code>http://127.0.0.1:8080/</code> – then save
                again. Saves there go to <code>configurations/{docK}_configuration</code>.</>,
        });
        if (r !== "confirm") return false;
        if (!(await downloadJson(text, name))) return false;
        dispatch({ type: "saved", fileName: name, handle: null });
        storage.remove(DRAFT_KEY);
        toast(`Downloaded ${name} (not saved to the configurations folder)`, "info");
        return true;
      }
      // Re-saving the file that is open replaces it; any other file of that name needs a yes.
      const own = isProjectHandle(st.fileHandle) && (st.fileHandle.kind ?? "project") === docK && st.fileHandle.project.toLowerCase() === name.toLowerCase();
      const who = docK === "tester" ? st.doc.root.params.applicationName : st.doc.root.params.project;
      const askReplace = async () => (await confirm({ title: `Replace ${name}?`, confirmLabel: "Replace", danger: true,
          message: <>A configuration for {KIND_LABEL[docK]} <b>{String(who || "Untitled")}</b> version <b>{String(st.doc.root.params.version || "–")}</b> is already saved in <code>{folder.dir}</code>. Replace it with this one? To keep both, change the {KIND_LABEL[docK]} version first.</> })) === "confirm";
      const exists = folder.files.some((f) => f.name.toLowerCase() === name.toLowerCase());
      if (exists && !own && !(await askReplace())) return false;
      let saved;
      try {
        saved = await saveProject(folder, name, text, own || exists);
      } catch (e) { // created by someone else since the folder was listed
        if (!(e instanceof ProjectFileError) || e.kind !== "exists") throw e;
        if (!(await askReplace())) return false;
        saved = await saveProject(folder, name, text, true);
      }
      dispatch({ type: "saved", fileName: saved.name, handle: { project: saved.name, kind: docK } });
      storage.remove(DRAFT_KEY);
      void refreshFolder(docK);
      toast(`Saved ${saved.path}`, "success");
      return true;
    } catch (e) {
      toast(`Save failed: ${(e as Error).message}`, "error");
      return false;
    }
  }

  const restoreDraft = () => {
    if (!draftOffer) return;
    try {
      dispatch({ type: "load", doc: documentFromJson(draftOffer.json), fileName: draftOffer.fileName, handle: null, dirty: true });
      resetValidationView(true);
      toast("Restored your unsaved work", "success");
    } catch { toast("The recovery draft could not be restored", "error"); }
    setDraftOffer(null);
  };
  const discardDraft = () => { storage.remove(DRAFT_KEY); setDraftOffer(null); };

  // ---- keyboard shortcuts ---------------------------------------------------------
  const handlers = useRef<Record<string, () => void>>({});
  const ifDoc = (f: () => void) => () => { if (stateRef.current.open) f(); }; // start screen: only New / Open
  handlers.current = {
    save: ifDoc(() => void save()), open: () => void open(), new: () => void newDoc(),
    undo: ifDoc(() => dispatch({ type: "undo" })), redo: ifDoc(() => dispatch({ type: "redo" })), validate: ifDoc(validate),
    duplicate: ifDoc(() => duplicate(selected)),
    details: () => setDetailsOpen((o) => !o),
    assistant: () => setAssistOpen((o) => !o),
    settings: () => setSettingsAt((s) => s ?? "features"),
    menu: ifDoc(() => openMenuFor(selected)),
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const h = handlers.current;
      if (flashOpenRef.current || seqEditRef.current) return;   // Camera Flashing and the sequence editor have their own keys
      const run = (name: string) => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur?.(); h[name](); };
      if (e.key === "F5" || (mod && e.key === "Enter")) return run("validate");
      if (e.key === "F1") { e.preventDefault(); h.details(); return; }
      if (e.key === "F2") { e.preventDefault(); h.assistant(); return; }
      if (!mod) { if (e.key === "Insert") { e.preventDefault(); h.menu(); } return; }
      if (k === "s") return run("save");
      if (k === "o") return run("open");
      if (k === "n" && (e.altKey || isDesktop)) return run("new");
      if (k === "z" && !e.shiftKey) { e.preventDefault(); h.undo(); return; }
      if ((k === "z" && e.shiftKey) || k === "y") { e.preventDefault(); h.redo(); return; }
      if (k === "d") return run("duplicate");
      if (e.key === ",") return run("settings");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---- drag & drop a JSON file onto the window --------------------------------------
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    if (!f) return;
    const text = await f.text();
    if (isSequenceText(text)) { if (!seqRunning) await openSequenceText(text, f.name, false, runMode && benchView === "sequence" && !seqEditRef.current); return; }
    if (seqEditRef.current) { toast(`${f.name} is not a test sequence`, "error"); return; }
    if (!(await askDiscard())) return;
    load(text, f.name, null);
  };

  const startSidebarDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const x0 = e.clientX, w0 = sidebarW;
    const move = (ev: MouseEvent) => setSidebarW(Math.max(220, Math.min(560, w0 + ev.clientX - x0)));
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const targetName = configFileName(root);
  const renamed = !!state.fileName && isProjectHandle(state.fileHandle) && state.fileName.toLowerCase() !== targetName.toLowerCase();
  // Help › User manual › <language>. Synchronous up to window.open (web), so the new tab isn't blocked.
  // Help › Info and Support ([help] in the INI)
  const [about, setAbout] = useState<AppInfo>({ version: null, supportUrl: "", backendPlatforms: DEFAULT_PLATFORMS });
  const [aboutOpen, setAboutOpen] = useState(false);
  const closeAbout = useCallback(() => setAboutOpen(false), []);
  useEffect(() => { void appInfo().then(setAbout); }, []);
  const support = () => { openSupport(about.supportUrl).catch((e: Error) => toast(e.message, "error")); };
  const openUserManual = (code: string) => {
    if (!isDesktop && folders.project === null) {
      toast(`The user manual opens from the ${appName()} program (desktop or web mode); this page has no ${appName()} behind it.`, "error");
      return;
    }
    openManual(code).catch((e) => toast((e as Error).message, "error"));
  };
  const sep = projects?.dir.includes("\\") ? "\\" : "/";

  const showShortcuts = () => void confirm({ title: "Keyboard shortcuts", confirmLabel: "Close", cancelLabel: "OK", message: <Shortcuts /> });
  const assistCtx = useMemo<AssistContext>(() => ({ running: runMode, doc: hasDoc ? kind : null, node: hasDoc ? selected.type : undefined }),
    [runMode, hasDoc, kind, selected.type]);
  // I2C Assistant (second tab): the chips of the open tester / project, and a live read through the backend
  const assistCams = useMemo(() => (assistOpen && hasDoc && (kind === "tester" || kind === "project") ? cameraChips(root, catalog) : []), [assistOpen, hasDoc, kind, root, catalog]);
  const assistCam = useMemo(() => {
    if (!hasDoc) return null;
    const type = kind === "tester" ? "testerCamera" : "camera";
    return (selected.type === type ? selected : idx.ancestor(selected, type))?.id ?? null;
  }, [hasDoc, kind, selected, idx]);
  const assistRead = async (r: LiveRead): Promise<{ value: number } | { error: string }> => {
    const cam = idx.get(r.cameraId), ch = idx.get(r.channelId);
    if (!cam || !ch) return { error: "The channel is no longer there" };
    const reply = await command(`I2C Assistant: read 0x${r.data} of 0x${r.slave}`, TOPIC.sendI2c,
      sendI2cPayload(String(cam.params.name ?? ""), String(ch.params.channelName ?? ""), { operation: "Read", slave: r.slave, mode: r.mode, data: r.data, count: 1 }), false, false);
    if (!reply) return { error: "No reply from the backend" };
    if (!reply.ok) return { error: `Refused: ${reply.message}` };
    const v = i2cBytes(reply)?.[0];
    return v === undefined ? { error: "The backend sent no data" } : { value: v & 0xff };
  };
  /** The Assistant's "Show me": selects the node, opens the page or window; says why not when it can't. */
  const assistGo = (go: AssistGo): string | null => {
    if (go.open) {
      switch (go.open) {
        case "flash": if (run !== "running") return "Camera Flashing is available after Start (open a tester and press Start)."; if (seqRunning) return "A sequence is running."; setFlashOpen(true); return null;
        case "settings": setSettingsAt("features"); return null;
        case "configManager": setCmOpen(true); return null;
        case "sheetImport": setSheetOpen(true); return null;
        case "manual": openUserManual(MANUALS[0].code); return null;
        case "video": openUserManual("video"); return null;
        case "shortcuts": showShortcuts(); return null;
        case "details": if (!hasDoc) return "Open a configuration first."; setDetailsOpen(true); return null;
        case "problems": case "json": if (!hasDoc) return "Open a configuration first."; setBottomTab(go.open); return null;
        case "backend": if (kind !== "tester" || !hasDoc) return "The Backend tab belongs to tester configurations: open a tester first."; setBottomTab("backend"); return null;
        case "fileMenu": document.getElementById("file-menu-btn")?.click(); return null;
      }
    }
    if (go.node) {
      const want = go.node as NodeType;
      const label = DEFS[want].title;
      const forTester = ["tester", "testerMode", "testerCamera", "testerChannel", "i2cWorker", "testerVc", "frameAnalysisWorker", "testerFusa",
        "testerFault", "testerElFault", "testerI2cFault"].includes(want);
      if (!hasDoc) return `Open a ${forTester ? "tester" : "project"} configuration first.`;
      if (forTester !== (kind === "tester")) return `This is in ${forTester ? "tester" : "project"} configurations: open one first.`;
      // the selected node, else the nearest one: above it, below it, then the first in the tree
      const above = idx.path(selected).reverse().find((n) => n.type === want);
      const node = selected.type === want ? selected : above ?? [...walk(selected)].find((n) => n.type === want) ?? [...walk(root)].find((n) => n.type === want);
      if (!node) return `This ${kind} has no ${label} yet${runMode ? "" : " – add one with the right-click menu"}.`;
      for (const n of idx.path(node)) expand(n.id);
      select(node.id);
      // while running, nodes and their pages are in Open bench › Classic (the Cockpit has no tree)
      if (runMode) { setPicker(null); setBenchView("classic"); }
      if (go.page) {
        if (!runMode) return `Selected ${nodeLabel(node)}. This page appears in Run mode: press Start first.`;
        setRunPages((m) => ({ ...m, [want]: go.page }));
      }
    }
    return null;
  };


  // ---- Open bench: the camera wall and its channel picker -----------------------------------------
  // Start always shows Classic. Choosing Cockpit asks which channels to watch (max 4, any camera models), once
  // per run; the choice goes to the backend as vision.channel.selection. The live image is the backend's one shared
  // memory for now (see Cockpit.tsx). Cockpit (the wall) and Classic (tree and Run pages) are one click apart.
  const [benchView, setBenchView] = useState<"cockpit" | "classic" | "sequence">("classic");
  /** a sequence is running: the view switch and Stop wait for it */
  const [seqRunning, setSeqRunning] = useState(false);
  /** Review: finished runs (run folders), over whatever else is shown; needs no Start */
  const [reviewOpen, setReviewOpen] = useState(false);
  seqRunningRef.current = seqRunning;
  const [wall, setWall] = useState<string[]>([]);            // what the backend was last told
  const [wallSel, setWallSel] = useState<string | null>(null);
  const [liveKey, setLiveKey] = useState<string | null>(null);     // the channel in the backend's one shared memory
  const [viewerKey, setViewerKey] = useState<string | null>(null); // the channel open in the image viewer
  const [picker, setPicker] = useState<{ initial: string[]; remember: boolean } | null>(null);
  const [pickerBusy, setPickerBusy] = useState(false);
  const [pickerError, setPickerError] = useState("");
  const beforeRun = useRef<{ guide: boolean; details: boolean } | null>(null);
  // while running, the bench is what is shown (the configuration can't change until Stop)
  const benchShown = runMode;

  /** The channels of the running tester, per camera model, for the picker and the wall. */
  const wallChoices = useMemo(() => {
    const seen = new Set<string>();
    return testerCams.map((cam) => {
      const name = String(cam.params.name ?? "");
      const mode = idx.ancestor(cam, "testerMode");
      const chans: CNode[] = [];
      const visit = (n: CNode) => { if (n.type === "testerChannel") chans.push(n); else n.children.forEach(visit); };
      cam.children.forEach(visit);
      const channels = chans.map((ch) => ({ node: ch, channel: String(ch.params.channelName ?? ""), key: wallKey({ cameraModel: name, channel: String(ch.params.channelName ?? "") }) }))
        .filter((c) => name && c.channel && !seen.has(c.key) && (seen.add(c.key), true));
      return { cam, name, mode: mode ? nodeLabel(mode) : "", channels };
    }).filter((g) => g.channels.length);
  }, [testerCams, idx]);
  const wallAvailable = wallChoices.flatMap((g) => g.channels.map((c) => c.key));
  const savedWall = () => { try { return JSON.parse(storage.get(wallStorageKey(targetName)) ?? "null"); } catch { return null; } };
  const openPicker = () => {
    setPickerError("");
    setPicker({ initial: wall.length ? wall : restoreWall(savedWall(), wallAvailable),
      remember: !wall.length || storage.get(wallStorageKey(targetName)) !== null });
  };
  /** The first time in a run it asks for the channels; the view changes when they are confirmed (confirmWall). */
  const showCockpit = () => { if (wall.length) setBenchView("cockpit"); else openPicker(); };
  function onStarted() {
    beforeRun.current = { guide: guideOpen, details: detailsOpen };
    setGuideOpen(false);
    setDetailsOpen(false);
    setWall([]);
    setWallSel(null);
    setLiveKey(null);
    setViewerKey(null);
    setPicker(null);
    setBenchView("classic");
  }
  // back to editing: the build guide and Details come back as they were before Start
  const prevRun = useRef(run);
  useEffect(() => {
    if (prevRun.current !== "idle" && run === "idle") {
      if (beforeRun.current) { setGuideOpen(beforeRun.current.guide); setDetailsOpen(beforeRun.current.details); beforeRun.current = null; }
      setPicker(null);
      setWall([]);
      setWallSel(null);
      setLiveKey(null);
      setViewerKey(null);
    }
    prevRun.current = run;
  }, [run]);
  const confirmWall = async (sel: string[], remember: boolean) => {
    const reqs = selectionRequests(wall, sel);
    setPickerBusy(true);
    setPickerError("");
    setBottomTab("backend");
    // one after the other, in a fixed order: the chosen camera models first, then those left with none
    const replies: Array<CommandReply | null> = [];
    for (const r of reqs)
      replies.push(await command(`Show channels – ${r.cameraModel}: ${r.channels.length ? r.channels.join(", ") : "none"}`,
        TOPIC.channelSelection, selectionPayload(r.cameraModel, r.channels)));
    setPickerBusy(false);
    const failed = reqs.filter((_, i) => !replies[i]?.ok);
    if (failed.length) {
      const why = replies.find((r) => r && !r.ok)?.message;
      setPickerError(`The backend did not take the selection for ${failed.map((r) => r.cameraModel).join(", ")}${why ? `: ${why}` : replies.some((r) => !r) ? ": no reply" : ""}`);
      return;
    }
    if (remember) storage.set(wallStorageKey(targetName), JSON.stringify(sel)); else storage.remove(wallStorageKey(targetName));
    setWall(sel);
    setWallSel((k) => (k && sel.includes(k) ? k : sel[0] ?? null));
    setPicker(null);
    setBenchView("cockpit");
    // the backend writes one shared memory (the existing name) for the virtual channel shown with
    // vision.show.imageDisplay: switch it to the first channel of the wall, as Classic does on select
    const keep = liveKey && sel.includes(liveKey) ? liveKey : sel[0] ?? null;
    if (viewerKey && !sel.includes(viewerKey)) setViewerKey(null);
    if (keep && keep !== liveKey) {
      const first = keep && wallChoices.flatMap((g) => g.channels).find((c) => c.key === keep);
      const vc = first ? first.node.children.find((v) => v.type === "testerVc") : undefined;
      if (vc && !multipleDisplayOn(vc, idx, catalog)) void runCommand(vc, "showImage");
    }
    setLiveKey(keep);
  };
  /** Shows a channel in the backend's one shared memory (vision.show.imageDisplay for its first VC). */
  const makeLive = (ch: WallChannel) => {
    if (ch.key === liveKey) return;
    setLiveKey(ch.key);
    if (ch.vc && !multipleDisplayOn(ch.vc, idx, catalog)) void runCommand(ch.vc, "showImage");
  };
  const pickerModels: PickerModel[] = wallChoices.map((g) => ({
    name: g.name, mode: g.mode,
    channels: g.channels.map((c) => ({ key: c.key, channel: c.channel, label: nodeLabel(c.node),
      state: channelState(live[g.cam.id]?.channels[c.channel], now) })),
  }));
  // ---- Sequence view: the running tester's shape and the bench functions the runner uses
  const testerShape = useMemo((): TesterShape => { const t = testerShapeOf(root, catalog); return { ...t, name: t.name || targetName }; }, [root, catalog, targetName]);
  testerShapeRef.current = runMode ? testerShape : null;
  const cameraRunsRef = useRef(cameraRuns);
  cameraRunsRef.current = cameraRuns;
  /** channels that a sequence monitors: Classic has one state for the whole camera model */
  const seqMonitored = useRef(new Map<string, Set<string>>());
  /** What a sequence changed on the bench shows in the Cockpit and in Classic too: power, connection, logging, monitoring, the live channel. */
  const followSequence = (subject: string, p: Record<string, unknown>, reply: CommandReply) => {
    const cm = String(p.cameraModel ?? p.cameraModels ?? "");
    const names = Array.isArray(p.channelNames) ? p.channelNames.map(String) : [String(p.channelName ?? "")];
    const nodes = wallChoices.filter((g) => g.name === cm).flatMap((g) => g.channels).filter((c) => names.includes(c.channel));
    const g = wallChoices.find((x) => x.name === cm);
    if (g && (subject === TOPIC.loggingStartStop || subject === TOPIC.loggingPauseResume))
      onCamera(g.cam.id, { logging: p.Action === "stop" ? "off" : p.Action === "pause" ? "paused" : "on" });
    if (g && subject === TOPIC.i2cCheck) {
      // Classic started it: all channels were on
      const on = cameraRunsRef.current[g.cam.id]?.monitoring ? seqMonitored.current.get(cm) ?? new Set(g.channels.map((c) => c.channel)) : new Set<string>();
      if (p.state) on.add(String(p.channel)); else on.delete(String(p.channel));
      seqMonitored.current.set(cm, on);
      onCamera(g.cam.id, { monitoring: on.size > 0 });
      cameraRunsRef.current = { ...cameraRunsRef.current, [g.cam.id]: { ...(cameraRunsRef.current[g.cam.id] ?? newCameraRun()), monitoring: on.size > 0 } };
    }
    for (const c of nodes) {
      if (subject === TOPIC.powerEnable || subject === TOPIC.powerDisable) onChannel(c.node.id, { powered: subject === TOPIC.powerEnable, powerResponse: reply.message });
      if (subject === TOPIC.connect) { const ms = firstFrames(reply, names)[c.channel]; onChannel(c.node.id, { connected: true, ...(ms !== undefined ? { firstFrameMs: ms } : {}) }); }
      if (subject === TOPIC.showImage) setLiveKey(c.key);
    }
  };
  const liveRef = useRef(live);
  liveRef.current = live;
  const seqBench = useMemo((): SequenceBench => ({
    tester: testerShape,
    onRunStart: (seq, file) => onSequenceStart(seq, file),
    onRunEnd: (res, decisions) => { void onSequenceEnd(res, decisions); },
    request: async (title, subject, payload) => {
      const reply = await command(title, subject, payload, false, false);
      if (reply?.ok) followSequence(subject, payload as Record<string, unknown>, reply);
      return reply;
    },
    isRecording: (what, cm, ch) => {
      const g = wallChoices.find((x) => x.name === cm);
      const run = g && cameraRunsRef.current[g.cam.id];
      if (!run) return false;
      if (what === "Logging") return run.logging !== "off";
      const own = seqMonitored.current.get(cm);
      return run.monitoring && (!own || !ch || own.has(ch));
    },
    fault: (cm, type, name) => findFault(root, catalog, cm, type, name),
    fusaRule: (cm, name) => findFusaRule(root, catalog, cm, name),
    frameInfo: (cm, ch) => {
      const g = wallChoices.find((x) => x.name === cm);
      return g ? liveRef.current[g.cam.id]?.channels[ch] : undefined;
    },
    flashEvents: (on) => new Promise((resolve, reject) => {
      let settled = false;
      const end = natsSubscribe(FLASH_SUBJECT, (e) => {
        if (e.type === "messages") { for (const m of [...e.messages].sort((a, b) => Number(a.subject.endsWith(".complete")) - Number(b.subject.endsWith(".complete")))) on(m); return; }
        if (settled) return;                         // later problems: the program keeps trying
        if (e.type === "listening") { settled = true; window.clearTimeout(timer); resolve(end); } else fail(e.message);
      });
      const fail = (why: string) => { if (settled) return; settled = true; window.clearTimeout(timer); window.setTimeout(() => end()); reject(new Error(why)); };
      const timer = window.setTimeout(() => fail("could not listen within 10 s"), 10000);
    }),
    sizes: (cm, ch) => {
      const c = wallChoices.find((x) => x.name === cm)?.channels.find((x) => x.channel === ch);
      const vc = c?.node.children.find((v) => v.type === "testerVc");
      const s = vc ? vcSizes(vc) : [];
      return s.length ? s : null;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [testerShape, wallChoices, root, catalog]);
  const wallChannels: WallChannel[] = wall.flatMap((key) => {
    for (const g of wallChoices) {
      const c = g.channels.find((x) => x.key === key);
      if (!c) continue;
      const vc = c.node.children.find((v) => v.type === "testerVc") ?? null;
      return [{ key, cameraModel: g.name, channel: c.channel, label: nodeLabel(c.node), node: c.node, vc, poc: String(c.node.params.pocMode ?? ""),
        sizes: vc ? vcSizes(vc) : [], live: live[g.cam.id]?.channels[c.channel] }];
    }
    return [];
  });
  const inspected = wallChannels.find((c) => c.key === wallSel) ?? wallChannels[0] ?? null;
  const openClassic = (target: "status" | "image", ch: WallChannel) => {
    setBenchView("classic");
    if (target === "image" && ch.vc) { select(ch.vc.id); setRunPages((m) => ({ ...m, testerVc: "image" })); }
    else { select(ch.node.id); setRunPages((m) => ({ ...m, testerChannel: "status" })); }
  };

  return (
    <div className={`app ${reviewOpen ? "reviewing" : ""}`} onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragOver(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }} onDrop={onDrop}>
      {/* ------------------------------------------------ toolbar */}
      <header className="toolbar">
        <div className="brand" data-testid="brand"><AppLogo size={26} /><div><b>{brand.name}</b>{brand.subtitle && <span>{brand.subtitle}</span>}</div></div>
        <div className="tb-group">
          <button className="tb" id="file-menu-btn" aria-haspopup="menu" onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.left, y: r.bottom + 4, minWidth: 250, items: [
              { kind: "submenu", label: "New", icon: "file", items: [
                { label: "Project", nodeIcon: "project", hint: "Project configuration", shortcut: `${isDesktop ? MOD : "Alt+" + MOD}N`, onSelect: () => void newDoc() },
                { label: "Tester", nodeIcon: "tester", hint: "Tester configuration for a project", onSelect: () => void newTester() },
                { label: "Sequence", nodeIcon: "fusa", hint: "Test sequence for a tester", disabled: seqRunning, onSelect: () => void testerFileNames().then((files) => setSeqNew({ files, forBench: false })) },
              ] },
              { kind: "submenu", label: "Open", icon: "folder", items: [
                { label: "Project…", nodeIcon: "project", hint: "From the project configuration folder", shortcut: kind === "project" ? `${MOD}O` : undefined, onSelect: () => void open("project") },
                { label: "Tester…", nodeIcon: "tester", hint: "From the tester configuration folder", shortcut: kind === "tester" ? `${MOD}O` : undefined, onSelect: () => void open("tester") },
                { label: "Sequence…", nodeIcon: "fusa", hint: "From the sequence folder, to edit it", disabled: seqRunning, onSelect: () => void openSequence(false) },
              ] },
              { kind: "separator" },
              { label: hasDoc ? `Save as ${targetName}` : "Save", icon: "save", shortcut: `${MOD}S`, disabled: !hasDoc, onSelect: () => void save() },
              { label: "Close", icon: "close", disabled: !hasDoc, hint: "Back to the start screen", onSelect: () => void closeDoc() },
              { kind: "separator" },
              { label: "Validate", icon: "check", shortcut: "F5", disabled: !hasDoc, hint: "Check the whole configuration", onSelect: validate },
              { label: "Camera Flashing…", icon: "flash", disabled: run !== "running" || seqRunning,
                hint: run === "running" ? "Initialize the SerDes, flash the boot loader, erase the flash memory, flash the firmware"
                  : canRun ? "Available after Start (the backend needs the tester)" : "Needs a tester configuration – open a tester and press Start",
                onSelect: () => setFlashOpen(true) },
              { kind: "separator" },
              { label: "Convert Sheet to Project…", icon: "list", hint: "Camera Config Sheet (.xlsx or Google Sheets link) → new project", onSelect: () => setSheetOpen(true) },
              { label: "Config Manager…", icon: "globe", hint: "Shared configuration store: import, upload, versions", onSelect: () => setCmOpen(true) },
              { kind: "separator" },
              { label: "Settings…", icon: "gear", shortcut: `${MOD},`, onSelect: () => setSettingsAt("features") },
              { kind: "separator" },
              { label: "Keyboard shortcuts", icon: "keyboard", onSelect: showShortcuts },
            ] });
          }}>
            <Icon name="menu" /><span>File</span><Icon name="chevronDown" size={13} />
          </button>
          <TB icon="save" label="Save" kbd={`${MOD}S`} onClick={() => save()} accent={state.dirty} disabled={!hasDoc}
            title={`Save ${projects?.canSave ? `to ${projects.dir}${sep}${targetName}` : `(download ${targetName})`} (${MOD}S)`} />
        </div>
        <div className="tb-group">
          <TB icon="undo" label="Undo" kbd={`${MOD}Z`} onClick={() => dispatch({ type: "undo" })} disabled={!hasDoc || runMode || !state.past.length} iconOnly />
          <TB icon="redo" label="Redo" kbd={`${MOD}Y`} onClick={() => dispatch({ type: "redo" })} disabled={!hasDoc || runMode || !state.future.length} iconOnly />
        </div>
        {benchShown && (
          <div className="tb-group">
            <div className="seg view-seg" role="radiogroup" aria-label="Open bench view" data-testid="bench-view"
              {...(seqRunning ? { inert: true, title: "A sequence is running – Abort it to leave the Sequence view", "aria-disabled": true } : {})}>
              <button role="radio" aria-checked={benchView === "cockpit"} className={benchView === "cockpit" ? "on" : ""} onClick={showCockpit}
                title="Camera wall: the chosen channels live, with their controls">Cockpit</button>
              <button role="radio" aria-checked={benchView === "classic"} className={benchView === "classic" ? "on" : ""} onClick={() => setBenchView("classic")}
                title="The tree and the Run pages of every node, as before">Classic</button>
              <button role="radio" aria-checked={benchView === "sequence"} className={benchView === "sequence" ? "on" : ""} onClick={() => setBenchView("sequence")}
                title="Run a test sequence (*.sequence.json) on this bench">Sequence</button>
            </div>
          </div>
        )}
        <div className="tb-group">
          {run === "idle"
            ? <TB icon="play" label="Start" onClick={() => void start()} disabled={!canRun} accent={canRun}
                title={canRun ? `Start: send the tester configuration to the vision backend (${wireSubject(NATS_LOAD_TESTER, nats?.topic)}${nats ? ` on ${nats.url}` : ""})`
                  : "Start is available for tester configurations"} />
            : <TB icon={run === "running" ? "stop" : "spinner"} label={run === "starting" ? "Starting…" : run === "stopping" ? "Stopping…" : "Stop"}
                onClick={() => void stop()} disabled={run !== "running" || seqRunning} danger={run === "running" && !seqRunning}
                title={seqRunning ? "A sequence is running – Abort it first" : `Stop: tell the vision backend to stop (${wireSubject(TOPIC.stop, nats?.topic)})`} />}
        </div>
        <div className="tb-group">
          <button type="button" className={`tb tb-toggle ${reviewOpen ? "on" : ""}`} onClick={() => setReviewOpen(!reviewOpen)} aria-pressed={reviewOpen}
            title="Review: finished test runs – their logs, frame drops, I2C results and files" data-testid="review-btn">
            <Icon name="activity" /><span>Review</span>
          </button>
        </div>
        <span className="spacer" />
        {run !== "idle" && <span className={`hdr-pill run-pill run-${run}`} data-testid="header-run"><span className="run-dot" />
          {run === "starting" ? "Starting…" : run === "stopping" ? "Stopping…" : "Running"}</span>}
        {nats && runMode && <button type="button" className={`hdr-pill health health-${health.level}`} data-testid="header-health"
          onClick={() => void checkHealth(true)} title={`${health.message} – click to check now`}><span className="health-dot" />{HEALTH_TEXT[health.level]}</button>}
        {hasDoc && !benchShown && <div className="file-chip" title={renamed
          ? `Open: ${state.fileName}. ${kind === "tester" ? "Tester" : "Project"} name or version changed – Save writes ${targetName} (the old file is kept)`
          : projects?.canSave ? `${projects.dir}${sep}${targetName}` : targetName}>
          {state.dirty && <span className="dirty-dot" title="Unsaved changes" />}
          {renamed && <><span className="file-old">{state.fileName}</span><Icon name="chevronRight" size={12} /></>}
          <span>{targetName}</span>
        </div>}
        <div className="seg theme-seg" role="radiogroup" aria-label="Appearance">
          <button className={theme === "dark" ? "on" : ""} onClick={() => setTheme("dark")} title="Dark theme" aria-label="Dark theme" aria-checked={theme === "dark"} role="radio"><Icon name="moon" size={15} /></button>
          <button className={theme === "light" ? "on" : ""} onClick={() => setTheme("light")} title="Light theme" aria-label="Light theme" aria-checked={theme === "light"} role="radio"><Icon name="sun" size={15} /></button>
        </div>
        <button className={`tb tb-icon tb-toggle ${detailsOpen ? "on" : ""}`} onClick={() => setDetailsOpen(!detailsOpen)} title="Show / hide the Details pane (F1)" aria-label="Details" aria-pressed={detailsOpen}>
          <Icon name="info" />
        </button>
        <button className={`tb tb-icon tb-toggle ${assistOpen ? "on" : ""}`} onClick={() => setAssistOpen(!assistOpen)} title="Assistant: ask how to do something (F2)"
          aria-label="Assistant" aria-pressed={assistOpen} data-testid="assistant-btn">
          <Icon name="chat" />
        </button>
        <button className="tb tb-icon" id="help-menu-btn" aria-haspopup="menu" title="Help" aria-label="Help" onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setMenu({ x: r.right - 230, y: r.bottom + 4, minWidth: 230, items: [
            { label: "Assistant", icon: "chat", shortcut: "F2", hint: "Ask how to do something", onSelect: () => setAssistOpen(true) },
            { kind: "submenu", label: "User manual", icon: "book", hint: "Opens in your browser", items: MANUALS.map((m) => ({
              label: m.label, hint: m.label === m.english ? undefined : m.english, onSelect: () => openUserManual(m.code),
            })) },
            { kind: "separator" },
            { label: "Info", icon: "info", hint: "Versions and backend platforms", onSelect: () => setAboutOpen(true) },
            { label: "Support", icon: "lifebuoy", hint: about.supportUrl ? "Opens the support form in your browser" : "Not set up: [help] support_url in the INI",
              disabled: !about.supportUrl, onSelect: support },
            { label: "Getting started video", icon: "flag", hint: "Make a project and a tester, then run", onSelect: () => openUserManual("video") },
            { label: "Test sequence video", icon: "flag", hint: "Write a sequence, run it on the bench", onSelect: () => openUserManual("sequenceVideo") },
          ] });
        }}>
          <Icon name="help" />
        </button>
      </header>

      {draftOffer && (
        <div className="draft-bar">
          <Icon name="restore" />
          <span>Unsaved work{draftOffer.fileName ? ` on “${draftOffer.fileName}”` : ""} from {new Date(draftOffer.time).toLocaleString()} was found.</span>
          <button className="btn btn-sm btn-primary" onClick={restoreDraft}>Restore</button>
          <button className="btn btn-sm" onClick={discardDraft}>Discard</button>
        </div>
      )}

      <div className="main main-review" hidden={!reviewOpen}>
        <ReviewPage hidden={!reviewOpen} />
      </div>

      {/* ------------------------------------------------ main */}
      {!hasDoc ? (
        <div className="main main-start">
          <StartScreen project={folders.project} tester={folders.tester} sequence={folders.sequence}
            onNew={(k) => void (k === "project" ? newDoc() : k === "tester" ? newTester() : testerFileNames().then((files) => setSeqNew({ files, forBench: false })))}
            onOpen={(k) => void (k === "sequence" ? openSequence(false) : open(k))}
            onOpenFile={(k, n) => void (k === "sequence" ? openNamedSequence(n, false) : openNamed(k, n))} />
        </div>
      ) : <>
      {benchShown && (
        <div className="main main-seq" hidden={benchView !== "sequence"}>
          <SequencePage bench={seqBench} hidden={benchView !== "sequence"} onRunning={setSeqRunning} toast={toast} topic={nats?.topic}
            file={seqFile} onOpen={() => void openSequence(true)}
            onNew={() => void editSequence(newSequence(testerShape, "smoke"), null, false, true)}
            onEdit={() => {
              if (!seqFile) return;
              try { void editSequence(docFromText(seqFile.text), seqFile.name, seqFile.own, true); }
              catch (e) { toast(`${seqFile.name} cannot be edited here: ${(e as Error).message}`, "error"); }
            }} />
        </div>
      )}
      {benchShown && benchView === "sequence" ? null : benchShown && benchView === "cockpit" ? (
        <div className="main main-cockpit">
          <Cockpit channels={wallChannels} now={now} selectedKey={inspected?.key ?? null} onSelect={setWallSel} onPick={openPicker}
            onClassic={openClassic} liveKey={liveKey} onLive={makeLive}
            viewer={{ key: viewerKey,
              onOpen: (ch) => { makeLive(ch); setWallSel(ch.key); setViewerKey(ch.key); },
              onClose: () => setViewerKey(null),
              onSave: (ch, kind) => { if (ch.vc) void runCommand(ch.vc, kind); },
              saving: (ch) => !!ch.vc && (busy.has(busyKey(ch.vc, "saveImage")) || busy.has(busyKey(ch.vc, "saveRaw"))),
              message: (ch) => (ch.vc ? vcRun(ch.vc.id).imageMessage : "") }}
            inspector={inspected ? { ch: inspected, state: channelRun(inspected.node.id), onState: (p) => onChannel(inspected.node.id, p),
              cmd: { onCommand: (c) => void runCommand(inspected.node, c), busy: (c) => busy.has(busyKey(inspected.node, c)) } } : null} />
        </div>
      ) : <div className="main">
        <aside className="sidebar" style={{ width: sidebarW }}>
          <div className="sidebar-head">
            <span>Configuration</span>
            <span className="spacer" />
            <button className="icon-btn" title="Expand all" onClick={() => setCollapsed(new Set())}><Icon name="expand" size={14} /></button>
            <button className="icon-btn" title="Collapse all" onClick={() => setCollapsed(new Set([...walk(root)].filter((n) => n !== root && n.children.length).map((n) => n.id)))}><Icon name="collapse" size={14} /></button>
          </div>
          <Tree root={root} selectedId={selected.id} collapsed={collapsed} severity={subtreeSev} ownCount={ownCount} runDots={runDots}
            onSelect={select} onToggle={toggle} onContext={openContext} onDelete={deleteNode} />
          <BuildGuide steps={guideSteps} onStep={runStep} open={guideOpen} onToggle={() => setGuideOpen(!guideOpen)} />
        </aside>
        <div className="sidebar-resizer" onMouseDown={startSidebarDrag} />
        <main className="content" onFocusCapture={(e) => {
          const a = parseInputId((e.target as HTMLElement).id ?? "", selected.id);
          if (a) setActiveInput(a);
        }}
          onChangeCapture={(e) => markTouched((e.target as HTMLElement).id ?? "")}
          onBlurCapture={(e) => markTouched((e.target as HTMLElement).id ?? "")}>
          <Editor node={selected} idx={idx} issues={byNode.get(selected.id) ?? []} mutate={mutate} onNodeMenu={(n, x, y) => openContext(n, x, y)}
            onSelect={select} focus={focus} toast={toast} detailsOpen={detailsOpen} catalog={catalog}
            run={runMode ? { page: (t) => runPages[t], onPage: (t, p) => setRunPages((m) => ({ ...m, [t]: p })),
              log: (id, kind) => logs[logKey(id, kind)] ?? newLogTab(), onLog, fetchLog,
              vc: vcRun, onVc, fetchFrames, saveElCsv: (n) => void saveElCsv(n), vcSizes,
              frameErrors: (id) => frameErrs[id] ?? newFrameErrors(), onFrameErrors, fetchFrameErrors,
              fusa: (id) => fusas[id] ?? newFusa(), onFusa, checkFusa: (n) => void checkFusa(n), fusaOf,
              fault: (id) => faultRuns[id] ?? newFaultRun(), onFault, setFault: (n, on) => void setFault(n, on), faultsOf,
              camera: cameraRun, channel: channelRun, live: (id) => live[id] ?? noLive(), now, onChannel, onPulse,
              onCommand: (n, c) => void runCommand(n, c), busy: (n, c) => busy.has(busyKey(n, c)),
              i2cFiles: testerCtx?.i2cFiles ?? null, i2cDir: testerCtx?.dirs.i2c } : undefined} />
        </main>
        {detailsOpen && (
          <DetailsPane node={selected} idx={idx} issues={byNode.get(selected.id) ?? []} active={activeInput} catalog={catalog}
            width={detailsW} onResize={setDetailsW} onClose={() => setDetailsOpen(false)} />
        )}
      </div>}

      <BottomPanel tab={bottomTab} setTab={setBottomTab} height={bottomH} setHeight={setBottomH} issues={issues} idx={idx}
        onIssue={gotoIssue} previewNode={previewNode} wholeDoc={wholeDoc} docJson={docJson} quiet={!revealAll}
        backend={kind === "tester" ? { entries: backendLog, server: nats?.url ?? null, onClear: () => setBackendLog([]) } : undefined} />
      </>}

      <footer className="statusbar">
        <span className="status-item"><Icon name={isDesktop ? "desktop" : "globe"} size={13} />{platformName}</span>
        {run !== "idle" && <span className={`status-item status-run run-${run}`} title={nats?.url}>
          <span className="run-dot" />{run === "starting" ? "Starting…" : run === "stopping" ? "Stopping…" : "Running"}</span>}
        {nats && <button className={`status-item status-btn health health-${health.level}`} data-testid="health" onClick={() => void checkHealth(true)}
          title={[`${health.message}`,
            `Backend running (application_active): ${health.active === null ? "–" : health.active ? "yes" : "no"}`,
            `Workers active / FPGA board initialized (healthy): ${health.healthy === null ? "–" : health.healthy ? "yes" : "no"}`,
            health.timestamp ? `Backend time: ${health.timestamp}` : "",
            health.checkedAt ? `Checked ${new Date(health.checkedAt).toLocaleTimeString()} – again every 5 minutes; click to check now (${wireSubject(TOPIC.healthCheck, nats.topic)})` : "",
          ].filter(Boolean).join("\n")}>
          <span className="health-dot" />{HEALTH_TEXT[health.level]}</button>}
        {!hasDoc ? <span className="status-item">No configuration open</span> : <>
        <span className="status-item">{kind === "tester" ? `Tester · ${String(root.params.project || "no project")}` : `Schema ${String(root.params.schemaVersion ?? "")}`}</span>
        <span className="status-item">{state.dirty ? "Unsaved changes" : state.fileName ? "Saved" : "Not saved yet"}</span>
        </>}
        {!hasDoc ? null : projects?.canSave
          ? <span className="status-item status-path" title={`Save writes to ${projects.dir}`}><Icon name="folder" size={13} />{projects.dir}</span>
          : <span className="status-item status-warn" title="Save cannot write to the configurations folder from this page – it downloads a copy instead">
              <Icon name="folder" size={13} />No folder access – Save downloads</span>}
        <span className="spacer" />
        {hasDoc && <button className="status-item status-btn" onClick={() => setBottomTab("problems")}>
          <span className="dot dot-error" />{nErr} error{nErr === 1 ? "" : "s"}
          <span className="dot dot-warning" />{nWarn} warning{nWarn === 1 ? "" : "s"}
          {!revealAll && issues.length > visibleIssues.length && <span className="muted"> · press F5 to show all</span>}
        </button>}
      </footer>

      {assistOpen && <Assistant kb={assist.kb} source={assist.source} ctx={assistCtx} topic={nats?.topic ?? "vision"} app={brand.name}
        onGo={assistGo} onClose={() => setAssistOpen(false)}
        i2c={{ cameras: assistCams, selectedCamera: assistCam, source: assistCams.length ? kind as "tester" | "project" : null, running: runMode, onRead: assistRead }} />}
      {menu && <Menu menu={menu} onClose={() => setMenu(null)} />}
      {aboutOpen && <AboutDialog info={about} canAskBackend={!!nats} onSupport={support} onClose={closeAbout} toast={toast} />}
      {picker && runMode && <ChannelPicker models={pickerModels} initial={picker.initial} shown={wall} remember={picker.remember}
        subject={wireSubject(TOPIC.channelSelection, nats?.topic)} sending={pickerBusy} error={pickerError}
        onConfirm={(sel, rem) => void confirmWall(sel, rem)} onCancel={() => setPicker(null)} />}
      {sheetOpen && <SheetImportDialog onClose={() => setSheetOpen(false)} onOpen={openConverted} />}
      {cmOpen && <ConfigManagerDialog onClose={() => setCmOpen(false)}
        onImported={() => { for (const k of ["project", "tester", "sequence", "bitfile", "datalogger", "i2c"] as const) void refreshFolder(k); }} />}
      {seqEdit && <SequenceEditor key={`${seqEdit.forBench}-${seqEditKey(seqEdit.doc)}`} initial={seqEdit.doc} fileName={seqEdit.name} testerFile={seqEdit.testerFile} tester={seqEdit.tester}
        testerFiles={seqEdit.testerFiles} loadTester={loadTesterShape} topic={nats?.topic} onSave={saveSequence} onClose={() => setSeqEdit(null)} handle={seqHandle} />}
      {seqNew && <NewSequenceDialog testerFiles={seqNew.files} onCreate={(f, t) => void createSequence(f, t)} onCancel={() => setSeqNew(null)} />}
      {seqOpen && <OpenDialog listing={seqOpen.listing} current={seqOpen.forBench ? seqFile?.name ?? null : null} title={seqOpen.forBench ? "Open a sequence to run" : "Open sequence"} onClose={() => setSeqOpen(null)}
        onOpen={(n) => { const o = seqOpen; setSeqOpen(null); void openNamedSequence(n, o.forBench); }}
        onBrowse={() => { const o = seqOpen; setSeqOpen(null); void browseSequence(o.forBench, o.listing.files.length ? o.listing.dir : undefined); }} />}
      {flashOpen && kind === "tester" && <FlashDialog cameras={flashCameras} command={command} topic={nats?.topic} onClose={() => setFlashOpen(false)} />}
      {pickProject && <PickProjectDialog dir={pickProject.dir} files={pickProject.files} error={pickProject.error}
        onPick={createTester} onCancel={() => setPickProject(null)} />}
      {openList && <OpenDialog listing={openList} title={`Open ${openList.kind} configuration`}
        current={isProjectHandle(state.fileHandle) && (state.fileHandle.kind ?? "project") === openList.kind ? state.fileHandle.project : null}
        onOpen={(n) => void openFromFolder(n)} onBrowse={() => void browse()} onClose={() => setOpenList(null)} />}
      {settingsAt && (
        <SettingsWindow key={uiFile?.modified ?? 0} catalog={baseCatalog} usage={catalogUsage(root)} initialSection={settingsAt}
          storage={uiFile} onReload={() => void reloadUiConfig(true)}
          onApply={(c, r) => void applySettings(c, r)} onClose={() => setSettingsAt(null)} />
      )}
      {dragOver && <div className="drop-overlay"><Icon name="folder" size={40} /><span>Drop a configuration JSON to open it</span></div>}
    </div>
  );
}

function TB({ icon, label, kbd, onClick, disabled, iconOnly, accent, danger, title }: {
  icon: Parameters<typeof Icon>[0]["name"]; label: string; kbd?: string; onClick: () => void;
  disabled?: boolean; iconOnly?: boolean; accent?: boolean; danger?: boolean; title?: string;
}) {
  return (
    <button className={`tb ${iconOnly ? "tb-icon" : ""} ${accent ? "tb-accent" : ""} ${danger ? "tb-danger" : ""}`} onClick={onClick}
      disabled={disabled} title={title ?? (kbd ? `${label} (${kbd})` : label)} aria-label={label}>
      <Icon name={icon} />{!iconOnly && <span>{label}</span>}
    </button>
  );
}

function Shortcuts() {
  const rows: Array<[string, string]> = [
    [`${isDesktop ? MOD : "Alt+" + MOD}N`, "New project"], [`${MOD}O`, "Open (project or tester, like the open file)"], [`${MOD}S`, "Save (<project>_v<version>.json)"],
    [`${MOD}Z / ${MOD}Y`, "Undo / Redo"], ["F5 or " + MOD + "Enter", "Validate"], ["Right-click / Shift+F10 / Insert", "Node menu: add, duplicate, delete"],
    ["F1", "Show / hide the Details pane"], ["F2", "Assistant: ask how to do something, or about a chip's registers"], [`${MOD},`, "Settings (dropdown lists)"], ["↑ ↓ ← →", "Navigate the tree"], ["Del (tree focused)", "Delete node"], [`${MOD}D`, "Duplicate camera model / VC / channel"],
  ];
  return <table className="shortcuts"><tbody>{rows.map(([k, v]) => <tr key={k}><td><kbd>{k}</kbd></td><td>{v}</td></tr>)}</tbody></table>;
}
