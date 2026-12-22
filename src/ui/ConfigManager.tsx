/**
 * File › Config Manager: versioned test configurations in one shared store on Google Drive.
 *
 *   Import     browse the store (Project Code › Project Name › Host Name › Version › Configuration),
 *              read the version's Readme, import its files into this PC's configuration folders.
 *   Upload     Project Code, Project Name, Host Name, Description, Version + the project, tester,
 *              I2C (and optional FPGA bit and test sequence) files + Readme → a new version in the store.
 *   Passwords  the Super user and Admin passwords (kept hashed in the store's Users folder).
 *
 * Roles (password at the bottom): none = User (browse, import) · Super user = + upload · Admin = + delete.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { canPickPath, cmCall, pickFilePath } from "../platform";
import { Icon } from "./icons";
import { useOverlay } from "./overlays";

export interface CmNode { id: string; name: string; folder: boolean; size?: number | null; modified?: string | null; link?: string | null; children?: CmNode[] }
interface Status { account: string; root: { id: string; name: string; link?: string | null }; passwordsSet: boolean }
type Role = "user" | "superuser" | "admin";
type Tab = "import" | "upload" | "passwords";
type Slot = "project" | "tester" | "i2c" | "bitfile" | "sequence";
interface LocalFiles { project: string[]; tester: string[]; i2c: string[]; bitfile: string[]; sequence?: string[]; sequenceDir?: string; projectDir?: string; testerDir?: string; i2cDir?: string; bitfileDir?: string }
interface PlanFile { name: string; type: string; path: string; folder?: string; exists: boolean; size?: number | null }
interface ImportPlan { plan: PlanFile[]; skipped: { name: string; why: string }[]; folders: Record<string, string> }
interface ImportResult { conflicts?: { name: string; type: string; path: string }[]; imported?: { name: string; type: string; path: string }[]; skipped?: { name: string; why: string }[] }

export const LEVELS = ["Store", "Project Code", "Project Name", "Host Name", "Version", "Configuration"];
const ROLE_LABEL: Record<Role, string> = { user: "User", superuser: "Super user", admin: "Admin" };
const SLOTS: { slot: Slot; label: string; required: boolean; ext: string[]; filter: string }[] = [
  { slot: "project", label: "Project Configuration", required: true, ext: ["json"], filter: "Project configuration (.json)" },
  { slot: "tester", label: "Tester Configuration", required: true, ext: ["json"], filter: "Tester configuration (.json)" },
  { slot: "i2c", label: "I2C Configuration", required: true, ext: ["txt"], filter: "I2C configuration (.txt)" },
  { slot: "bitfile", label: "FPGA Bit file (Optional)", required: false, ext: ["lvbitx", "bit"], filter: "FPGA bit file (.lvbitx)" },
  { slot: "sequence", label: "Test Sequence (Optional)", required: false, ext: ["json"], filter: "Test sequence (.sequence.json)" },
];
const TYPE_LABEL: Record<string, string> = { project: "Project", tester: "Tester", i2c: "I2C", bitfile: "FPGA bit file", sequence: "Sequence" };

const BAD_CHARS = /[/\\:*?"<>|\u0000-\u001f]/;
export function nameProblem(label: string, v: string): string | null {
  const t = v.trim();
  if (!t) return `${label} is required`;
  if (t.length > 100) return `${label} is longer than 100 characters`;
  if (BAD_CHARS.test(t)) return `${label} may not contain / \\ : * ? " < > |`;
  if (t.endsWith(".")) return `${label} may not end with a dot`;
  if (t.toLowerCase() === "users") return `${label} may not be "Users"`;
  return null;
}
export const VERSION_RE = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(-[0-9A-Za-z.]{1,20})?$/;
/** 1.0.9 → 1.0.10; the highest of the given versions + 1 patch. */
export function nextVersion(versions: string[]): string {
  const nums = versions.map((v) => v.match(/^(\d+)\.(\d+)\.(\d+)/)).filter(Boolean).map((m) => [Number(m![1]), Number(m![2]), Number(m![3])]);
  if (!nums.length) return "1.0.0";
  nums.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const [a, b, c] = nums[nums.length - 1];
  return `${a}.${b}.${c + 1}`;
}
const fmtSize = (n?: number | null) => (n == null ? "" : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const fmtTime = (t?: string | null) => (t ? new Date(t).toLocaleString() : "");
const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** Every file under a node (with its path below it). */
function filesUnder(n: CmNode, path = ""): { path: string; node: CmNode }[] {
  if (!n.folder) return [{ path, node: n }];
  return (n.children ?? []).flatMap((k) => filesUnder(k, k.folder ? `${path}${k.name}/` : path));
}

export function ConfigManagerDialog({ onClose, onImported }: { onClose: () => void; onImported: (kinds: string[]) => void }) {
  const { confirm, toast } = useOverlay();
  const [status, setStatus] = useState<Status | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("import");
  const [tree, setTree] = useState<CmNode | null>(null);
  const [treeBusy, setTreeBusy] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<string | null>(null);
  const [readmes, setReadmes] = useState<Record<string, { text: string | null; name?: string } | "loading" | { error: string }>>({});
  const [plans, setPlans] = useState<Record<string, ImportPlan | "loading" | { error: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("user");
  const [unlocking, setUnlocking] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);

  // ---- loading
  const loadTree = useCallback(async (): Promise<CmNode | null> => {
    setTreeBusy(true); setTreeError(null);
    try {
      const t = await cmCall<CmNode>("tree");
      setTree(t);
      setOpen((o) => (o.size ? o : new Set([t.id])));
      setReadmes({});
      setPlans({});
      return t;
    } catch (e) { setTreeError((e as Error).message); return null; }
    finally { setTreeBusy(false); }
  }, []);
  const loadStatus = useCallback(async () => {
    setSetupError(null);
    try { const s = await cmCall<Status>("status"); setStatus(s); void loadTree(); }
    catch (e) { setSetupError((e as Error).message); }
  }, [loadTree]);
  useEffect(() => { void loadStatus(); }, [loadStatus]);

  // ---- tree index
  const index = useMemo(() => {
    const m = new Map<string, { node: CmNode; depth: number; path: string[]; parent: string | null }>();
    const walk = (n: CmNode, depth: number, path: string[], parent: string | null) => {
      m.set(n.id, { node: n, depth, path, parent });
      for (const k of n.children ?? []) walk(k, depth + 1, [...path, k.name], n.id);
    };
    if (tree) walk(tree, 0, [], null);
    return m;
  }, [tree]);
  const cur = sel ? index.get(sel) : undefined;
  const importable = !!cur && cur.node.folder && cur.depth >= 4;

  // readme of the selected version / configuration
  useEffect(() => {
    if (!cur || !importable || readmes[cur.node.id]) return;
    const id = cur.node.id;
    setReadmes((r) => ({ ...r, [id]: "loading" }));
    cmCall<{ text: string | null; name?: string }>("readme", { id })
      .then((v) => setReadmes((r) => ({ ...r, [id]: v })))
      .catch((e) => setReadmes((r) => ({ ...r, [id]: { error: (e as Error).message } })));
  }, [cur, importable, readmes]);

  // where each file of the selected version goes (the folders set in the INI)
  const loadPlan = useCallback((id: string) => {
    setPlans((r) => ({ ...r, [id]: "loading" }));
    cmCall<ImportPlan>("importPlan", { id })
      .then((v) => setPlans((r) => ({ ...r, [id]: v })))
      .catch((e) => setPlans((r) => ({ ...r, [id]: { error: (e as Error).message } })));
  }, []);
  useEffect(() => {
    if (cur && importable && !plans[cur.node.id]) loadPlan(cur.node.id);
  }, [cur, importable, plans, loadPlan]);

  // ---- password lock
  const unlock = async () => {
    if (!password) { setRole("user"); return; }
    setUnlocking(true); setMessage(null);
    try {
      const { role: r } = await cmCall<{ role: Role }>("login", { password });
      setRole(r);
      setMessage({ kind: "ok", text: `Unlocked: ${ROLE_LABEL[r]}` });
    } catch (e) { setRole("user"); setMessage({ kind: "error", text: (e as Error).message }); }
    finally { setUnlocking(false); }
  };
  const lock = () => { setPassword(""); setRole("user"); setMessage({ kind: "info", text: "Locked: User (browse and import)" }); };

  // ---- import / delete
  const doImport = async () => {
    if (!cur || !importable) return;
    const id = cur.node.id;
    setBusy("import"); setMessage(null);
    try {
      let r = await cmCall<ImportResult>("import", { id, overwrite: false });
      if (r.conflicts?.length) {
        const ok = await confirm({
          title: "Replace files on this PC?",
          message: <div className="cm-confirm"><p>These files already exist and will be replaced:</p>
            <ul>{r.conflicts.map((c) => <li key={c.path}><b>{c.name}</b> <span className="muted small">({TYPE_LABEL[c.type] ?? c.type}) {c.path}</span></li>)}</ul></div>,
          confirmLabel: "Replace", danger: true,
        });
        if (ok !== "confirm") { setMessage({ kind: "info", text: "Import cancelled – nothing was changed" }); return; }
        r = await cmCall<ImportResult>("import", { id, overwrite: true });
      }
      const done = r.imported ?? [];
      loadPlan(id);
      const kinds = [...new Set(done.map((f) => f.type))];
      onImported(kinds);
      setMessage({ kind: "ok", text: `Imported ${done.length} file${done.length === 1 ? "" : "s"}: ${done.map((f) => `${f.name} → ${f.path}`).join("; ")}`
        + (r.skipped?.length ? `. Skipped: ${r.skipped.map((s) => `${s.name} (${s.why})`).join("; ")}` : "") });
      toast(`Imported ${cur.path.join(" / ")}`, "success");
    } catch (e) { setMessage({ kind: "error", text: (e as Error).message }); }
    finally { setBusy(null); }
  };
  const doDelete = async () => {
    if (!cur || cur.depth === 0) return;
    const files = filesUnder(cur.node).length;
    const ok = await confirm({
      title: `Delete ${cur.node.folder ? LEVELS[cur.depth] ?? "folder" : "file"} "${cur.node.name}"?`,
      message: <div className="cm-confirm"><p><b>{cur.path.join(" / ")}</b>{cur.node.folder ? ` with ${files} file${files === 1 ? "" : "s"}` : ""} is moved to the Drive trash for every site.
        It can be restored from Google Drive's trash for 30 days.</p></div>,
      confirmLabel: "Delete", danger: true,
    });
    if (ok !== "confirm") return;
    setBusy("delete"); setMessage(null);
    try {
      const r = await cmCall<{ deleted: string; warnings: string[] }>("delete", { password, id: cur.node.id });
      setSel(cur.parent);
      setMessage({ kind: r.warnings.length ? "info" : "ok", text: [`Deleted ${cur.path.join(" / ")}`, ...r.warnings].join(". ") });
      await loadTree();
    } catch (e) { setMessage({ kind: "error", text: (e as Error).message }); }
    finally { setBusy(null); }
  };

  // ---- close (Escape too, unless a confirmation is on top)
  const busyRef = useRef(busy);
  busyRef.current = busy;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector(".modal-backdrop:not(.cm-backdrop)")) return;
      e.stopPropagation();
      if (!busyRef.current) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const ready = !!status && !setupError;
  return (
    <div className="modal-backdrop cm-backdrop">
      <div className="modal cm-dialog" role="dialog" aria-modal="true" aria-label="Config Manager" data-testid="config-manager">
        <div className="flash-head">
          <Icon name="globe" /><h3>Config Manager</h3>
          {status && <span className="muted small cm-store" title={`Signed in as ${status.account}`}>
            {status.root.link ? <a href={status.root.link} target="_blank" rel="noreferrer">{status.root.name}</a> : status.root.name} on Google Drive</span>}
          <span className="spacer" />
          <button className="icon-btn" onClick={onClose} disabled={!!busy} aria-label="Close" title="Close (Esc)"><Icon name="x" /></button>
        </div>
        <div className="cm-tabs" role="tablist">
          {([["import", "download", "Import"], ["upload", "arrowUp", "Upload"], ["passwords", "lock", "Passwords"]] as const).map(([t, icon, label]) => (
            <button key={t} role="tab" aria-selected={tab === t} className={`cm-tab ${tab === t ? "on" : ""}`} onClick={() => setTab(t)} disabled={!ready && t !== "import"}>
              <Icon name={icon} size={14} />{label}
            </button>
          ))}
        </div>
        <div className="cm-body">
          {setupError ? <SetupHelp error={setupError} onRetry={() => void loadStatus()} />
            : !status ? <div className="cm-empty"><Icon name="spinner" className="spin" /> Connecting to Google Drive…</div>
            : tab === "import" ? (
              <div className="cm-import">
                <div className="cm-tree-pane">
                  <div className="cm-pane-head"><b>{status.root.name}</b><span className="spacer" />
                    <button className="btn btn-sm" onClick={() => void loadTree()} disabled={treeBusy} title="Read the store again"><Icon name={treeBusy ? "spinner" : "refresh"} size={14} className={treeBusy ? "spin" : undefined} />Refresh</button>
                  </div>
                  <div className="cm-tree" role="tree" aria-label="Configurations">
                    {treeError ? <div className="cm-error">{treeError}</div>
                      : !tree ? <div className="cm-empty"><Icon name="spinner" className="spin" /> Reading the store…</div>
                      : !tree.children?.length ? <div className="cm-empty">The store is empty. Upload the first configuration on the Upload tab.</div>
                      : tree.children.map((k) => <TreeRow key={k.id} n={k} depth={1} open={open} sel={sel}
                          onToggle={(id) => setOpen((o) => { const s = new Set(o); if (s.has(id)) s.delete(id); else s.add(id); return s; })} onSelect={setSel} />)}
                  </div>
                </div>
                <div className="cm-detail">
                  {!cur || cur.depth === 0 ? <div className="cm-empty">Choose a version in the tree to see its Readme and import it.</div> : <>
                    <div className="cm-crumbs">{cur.path.map((p, i) => <span key={i}><span className="muted small">{LEVELS[i + 1] ?? ""}</span>{p}</span>)}</div>
                    {importable ? <>
                      <h4 className="cm-h">Readme</h4>
                      <ReadmeBox r={readmes[cur.node.id]} />
                      <h4 className="cm-h">Files and where Import puts them</h4>
                      <PlanBox p={plans[cur.node.id]} />
                    </> : cur.node.folder
                      ? <p className="muted">{LEVELS[cur.depth]} · {(cur.node.children ?? []).length} item(s). Open it down to a <b>Version</b> to import.</p>
                      : <p className="muted">File · {fmtSize(cur.node.size)} · {fmtTime(cur.node.modified)}</p>}
                    <div className="cm-actions">
                      {cur.node.link && <a className="btn btn-sm btn-ghost" href={cur.node.link} target="_blank" rel="noreferrer"><Icon name="link" size={14} />Open in Drive</a>}
                      <span className="spacer" />
                      <button className="btn btn-danger" onClick={() => void doDelete()} disabled={!!busy || role !== "admin"} data-testid="cm-delete"
                        title={role === "admin" ? "Move to the Drive trash" : "Only an Admin can delete – unlock with the Admin password"}>
                        <Icon name={busy === "delete" ? "spinner" : "trash"} size={15} className={busy === "delete" ? "spin" : undefined} />Delete</button>
                      <button className="btn btn-primary" onClick={() => void doImport()} disabled={!!busy || !importable} data-testid="cm-import"
                        title={importable ? "Copy the files into this PC's project, tester, sequence, I2C and FPGA bit file folders" : "Choose a version first"}>
                        <Icon name={busy === "import" ? "spinner" : "download"} size={15} className={busy === "import" ? "spin" : undefined} />Import</button>
                    </div>
                  </>}
                </div>
              </div>
            ) : tab === "passwords" ? (
              <PasswordsTab status={status} role={role} password={password} setMessage={setMessage}
                onSet={async (first) => { await loadStatus(); if (first) setMessage({ kind: "ok", text: "Passwords set. Unlock with one of them to upload or delete." }); }} />
            ) : null}
          {/* kept mounted, so the form keeps its values between tabs (the next version of the same host) */}
          {ready && <div hidden={tab !== "upload"}>
              <UploadTab tree={tree} role={role} password={password} busy={busy} setBusy={setBusy} setMessage={setMessage}
                onUploaded={async (path) => {
                  // show the new version: open its folders and select it
                  const t = await loadTree();
                  const ids = idsAlong(t, path.split("/").slice(0, 4));
                  if (ids.length) { setOpen((o) => new Set([...o, ...ids])); setSel(ids[ids.length - 1]); }
                  setTab((t) => (t === "upload" ? "import" : t));   // not if the user went elsewhere meanwhile
                }} />
          </div>}
        </div>
        {message && <div className={`cm-message ${message.kind}`} role="status" data-testid="cm-message">{message.text}</div>}
        <div className="cm-foot">
          <span className={`cm-role role-${role}`} data-testid="cm-role"><Icon name="lock" size={13} />{ROLE_LABEL[role]}</span>
          <span className="muted small">{role === "user" ? "Browse and import" : role === "superuser" ? "+ upload" : "+ upload, delete, passwords"}</span>
          <span className="spacer" />
          {role === "user" ? <>
            <input className="inp cm-pass" type="password" placeholder="Password" value={password} aria-label="Password" disabled={!ready}
              onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void unlock(); }} autoComplete="off" />
            <button className="btn" onClick={() => void unlock()} disabled={!ready || unlocking || !password} data-testid="cm-unlock">
              <Icon name={unlocking ? "spinner" : "lock"} size={14} className={unlocking ? "spin" : undefined} />Unlock</button>
          </> : <button className="btn" onClick={lock} data-testid="cm-lock"><Icon name="lock" size={14} />Lock</button>}
        </div>
      </div>
    </div>
  );
}

/** The ids of the folders named `names` below the root (as far as they exist). */
function idsAlong(tree: CmNode | null, names: string[]): string[] {
  const out: string[] = [];
  let n = tree;
  for (const name of names) {
    n = n?.children?.find((k) => k.folder && k.name === name) ?? null;
    if (!n) break;
    out.push(n.id);
  }
  return out;
}

function TreeRow({ n, depth, open, sel, onToggle, onSelect }: {
  n: CmNode; depth: number; open: Set<string>; sel: string | null; onToggle: (id: string) => void; onSelect: (id: string) => void;
}) {
  const isOpen = open.has(n.id);
  const kids = n.children ?? [];
  return (
    <div role="treeitem" aria-expanded={n.folder ? isOpen : undefined} aria-selected={sel === n.id}>
      <div className={`cm-row ${sel === n.id ? "sel" : ""}`} style={{ paddingLeft: 6 + (depth - 1) * 16 }} onClick={() => onSelect(n.id)}
        onDoubleClick={() => n.folder && onToggle(n.id)} title={n.folder ? LEVELS[depth] ?? "Folder" : fmtSize(n.size)}>
        {n.folder ? <button className="cm-twist" aria-label={isOpen ? "Collapse" : "Expand"} onClick={(e) => { e.stopPropagation(); onToggle(n.id); }}>
          <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={13} /></button> : <span className="cm-twist" />}
        <Icon name={!n.folder ? "file" : depth === 4 ? "flag" : depth >= 5 ? "list" : "folder"} size={14} />
        <span className="cm-name">{n.name}</span>
        {depth === 4 && <span className="cm-badge">version</span>}
      </div>
      {n.folder && isOpen && kids.map((k) => <TreeRow key={k.id} n={k} depth={depth + 1} open={open} sel={sel} onToggle={onToggle} onSelect={onSelect} />)}
    </div>
  );
}

/** The import plan: each file, its type and its target folder from the INI. */
function PlanBox({ p }: { p: ImportPlan | "loading" | { error: string } | undefined }) {
  if (!p || p === "loading") return <div className="cm-readme muted"><Icon name="spinner" size={13} className="spin" /> Reading the files…</div>;
  if ("error" in p) return <div className="cm-readme cm-error">{p.error}</div>;
  return (
    <div className="cm-plan" data-testid="cm-plan">
      {p.plan.length === 0 ? <div className="muted">No project, tester, sequence, I2C or FPGA bit files in this version.</div> : (
        <table className="cm-plan-table">
          <thead><tr><th>File</th><th>Type</th><th>Copied to (folder from the INI)</th></tr></thead>
          <tbody>
            {p.plan.map((f) => (
              <tr key={f.path}>
                <td><Icon name="file" size={13} /> {f.name} <span className="muted small">{fmtSize(f.size)}</span></td>
                <td>{TYPE_LABEL[f.type] ?? f.type}</td>
                <td><code title={f.path}>{f.folder}</code>{f.exists && <span className="cm-replace" title="A file with this name is already there; Import asks before replacing it">replaces existing</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {p.skipped.length > 0 && <div className="muted small">Not imported: {p.skipped.map((s) => `${s.name} (${s.why})`).join("; ")}</div>}
    </div>
  );
}

function ReadmeBox({ r }: { r: { text: string | null; name?: string } | "loading" | { error: string } | undefined }) {
  if (!r || r === "loading") return <div className="cm-readme muted"><Icon name="spinner" size={13} className="spin" /> Loading…</div>;
  if ("error" in r) return <div className="cm-readme cm-error">{r.error}</div>;
  if (r.text === null) return <div className="cm-readme muted">This version has no Readme.</div>;
  return <pre className="cm-readme" data-testid="cm-readme">{r.text}</pre>;
}

function SetupHelp({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className="cm-setup" data-testid="cm-setup">
      <p className="cm-error">{error}</p>
      <p>The Config Manager keeps configurations in a folder of a <b>Shared drive</b> on Google Drive and reaches it with a
        Google Cloud <b>service account</b>:</p>
      <ol>
        <li>In Google Cloud, create a service account, enable the Google Drive API and download its JSON key.</li>
        <li>Add the service account's e-mail to the Shared drive as <b>Content manager</b>.</li>
        <li>Copy the key file next to the program and set the INI (then restart the program):</li>
      </ol>
      <pre className="cm-ini">{`[config_manager]
credentials    = service-account.json
root_folder_id = <ID from the folder link …/folders/<ID>>`}</pre>
      <button className="btn" onClick={onRetry}><Icon name="refresh" size={14} />Try again</button>
    </div>
  );
}

// ---------------------------------------------------------------------------------- Upload
function UploadTab({ tree, role, password, busy, setBusy, setMessage, onUploaded }: {
  tree: CmNode | null; role: Role; password: string; busy: string | null; setBusy: (b: string | null) => void;
  setMessage: (m: { kind: "ok" | "error" | "info"; text: string } | null) => void; onUploaded: (path: string) => Promise<void>;
}) {
  const [f, setF] = useState({ projectCode: "", projectName: "", hostName: "", description: "", version: "" });
  const [files, setFiles] = useState<Record<Slot, string[]>>({ project: [""], tester: [""], i2c: [""], bitfile: [""], sequence: [""] });
  const [readme, setReadme] = useState("");
  const [local, setLocal] = useState<LocalFiles | null>(null);
  const [tried, setTried] = useState(false);
  useEffect(() => { cmCall<LocalFiles>("localFiles").then(setLocal).catch(() => setLocal(null)); }, []);

  // what the store already has, for suggestions
  const child = (n: CmNode | undefined, name: string) => n?.children?.find((k) => k.folder && k.name.toLowerCase() === name.trim().toLowerCase());
  const codes = tree?.children?.filter((k) => k.folder) ?? [];
  const codeN = child(tree ?? undefined, f.projectCode);
  const nameN = child(codeN, f.projectName);
  const hostN = child(nameN, f.hostName);
  const versions = (hostN?.children ?? []).filter((k) => k.folder).map((k) => k.name);
  const exists = versions.some((v) => v.toLowerCase() === f.version.trim().toLowerCase());

  const problems: string[] = [];
  for (const [k, label] of [["projectCode", "Project Code"], ["projectName", "Project Name"], ["hostName", "Host Name"], ["description", "Description"]] as const) {
    const p = nameProblem(label, f[k]); if (p) problems.push(p);
  }
  if (!VERSION_RE.test(f.version.trim())) problems.push("Version must look like 1.0.0");
  else if (exists) problems.push(`Version ${f.version.trim()} already exists for this host – use ${nextVersion(versions)}`);
  for (const s of SLOTS) if (s.required && !files[s.slot].some((p) => p.trim())) problems.push(`${s.label}: choose a file`);

  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const setRow = (slot: Slot, i: number, v: string) => setFiles((m) => ({ ...m, [slot]: m[slot].map((p, j) => (j === i ? v : p)) }));
  const browse = async (slot: Slot, i: number) => {
    const s = SLOTS.find((x) => x.slot === slot)!;
    const start = files[slot][i] || local?.[`${slot}Dir` as keyof LocalFiles] as string | undefined;
    const p = await pickFilePath(s.filter, s.ext, start ? `${start}${/[\\/]$/.test(start) ? "" : "/x"}` : undefined).catch(() => null);
    if (p) setRow(slot, i, p);
  };
  const upload = async () => {
    setTried(true);
    if (problems.length) return;
    setBusy("upload"); setMessage({ kind: "info", text: "Uploading…" });
    try {
      const r = await cmCall<{ path: string; files: unknown[]; warnings: string[] }>("upload", {
        password, ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim()])), readme,
        files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.map((p) => p.trim()).filter(Boolean)])),
      });
      setF((x) => ({ ...x, version: "" }));
      await onUploaded(r.path);   // show it in the tree first, then say it is done
      setMessage({ kind: r.warnings.length ? "info" : "ok", text: [`Uploaded ${r.path} (${r.files.length} files)`, ...r.warnings].join(". ") });
    } catch (e) { setMessage({ kind: "error", text: (e as Error).message }); }
    finally { setBusy(null); }
  };
  const canUpload = role !== "user";
  const path = ["projectCode", "projectName", "hostName", "version", "description"].map((k) => f[k as keyof typeof f].trim() || `<${k}>`);
  return (
    <div className="cm-upload" data-testid="cm-upload">
      {!canUpload && <div className="cm-note"><Icon name="lock" size={14} /> Uploading needs the Super user or Admin password – enter it at the bottom and press Unlock.</div>}
      <fieldset className="flash-group">
        <legend>Path Configuration</legend>
        <div className="cm-grid">
          <Field id="cm-code" label="Project Code" value={f.projectCode} onChange={(v) => set("projectCode", v)} list={codes.map((k) => k.name)} placeholder="e.g. 1ST251791" />
          <Field id="cm-name" label="Project Name" value={f.projectName} onChange={(v) => set("projectName", v)} list={(codeN?.children ?? []).filter((k) => k.folder).map((k) => k.name)} placeholder="e.g. MSIL_SVC_1.3MP" />
          <Field id="cm-host" label="Host Name" value={f.hostName} onChange={(v) => set("hostName", v)} list={(nameN?.children ?? []).filter((k) => k.folder).map((k) => k.name)} placeholder="e.g. CHE7-L24413" />
          <Field id="cm-desc" label="Description" value={f.description} onChange={(v) => set("description", v)} placeholder="e.g. MSIL_SVC_1MP_DV_8CH" />
          <div className="cm-field">
            <label className="form-label" htmlFor="cm-version">Version</label>
            <div className="flash-path">
              <input id="cm-version" className="inp" value={f.version} onChange={(e) => set("version", e.target.value)} placeholder="1.0.0" aria-invalid={tried && (!VERSION_RE.test(f.version.trim()) || exists)} />
              <button className="btn btn-sm" type="button" onClick={() => set("version", nextVersion(versions))} title="The next free version for this host">Next</button>
            </div>
            {versions.length > 0 && <div className="muted small">Existing: {versions.join(", ")}</div>}
          </div>
        </div>
        <div className="muted small cm-pathpreview">Stored as <code>{path.join(" / ")}</code></div>
      </fieldset>
      <fieldset className="flash-group">
        <legend>Upload Files</legend>
        {SLOTS.map((s) => {
          const sugg = local?.[s.slot] ?? [];
          return (
            <div key={s.slot} className="cm-slot">
              <div className="form-label">{s.label}</div>
              {files[s.slot].map((p, i) => (
                <div key={i} className="flash-path">
                  <input className="inp" value={p} spellCheck={false} list={`cm-l-${s.slot}`} aria-label={`${s.label} ${i + 1}`}
                    placeholder={`Full path of the .${s.ext[0]} file on this PC`} onChange={(e) => setRow(s.slot, i, e.target.value)} />
                  <button className="btn btn-sm" type="button" onClick={() => void browse(s.slot, i)} disabled={!canPickPath}
                    title={canPickPath ? "Choose the file" : "A browser can't tell a page a file's path – type it or pick one of the suggestions"}>…</button>
                  {files[s.slot].length > 1 && <button className="btn btn-sm btn-ghost" type="button" aria-label="Remove this file"
                    onClick={() => setFiles((m) => ({ ...m, [s.slot]: m[s.slot].filter((_, j) => j !== i) }))}><Icon name="x" size={13} /></button>}
                </div>
              ))}
              <datalist id={`cm-l-${s.slot}`}>{sugg.map((x) => <option key={x} value={x}>{baseName(x)}</option>)}</datalist>
              <button className="btn btn-sm btn-ghost cm-add" type="button" onClick={() => setFiles((m) => ({ ...m, [s.slot]: [...m[s.slot], ""] }))}><Icon name="plus" size={13} />Add file</button>
            </div>
          );
        })}
      </fieldset>
      <fieldset className="flash-group">
        <legend>Readme.txt</legend>
        <textarea className="inp cm-readme-in" rows={5} value={readme} onChange={(e) => setReadme(e.target.value)} aria-label="Readme"
          placeholder="What this configuration is for, what changed, how to use it. Shown before anyone imports it." />
      </fieldset>
      {tried && problems.length > 0 && <ul className="cm-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      <div className="cm-actions">
        <span className="spacer" />
        <button className="btn btn-primary" onClick={() => void upload()} disabled={!!busy || !canUpload} data-testid="cm-upload-btn">
          <Icon name={busy === "upload" ? "spinner" : "arrowUp"} size={15} className={busy === "upload" ? "spin" : undefined} />Upload</button>
      </div>
    </div>
  );
}

function Field({ id, label, value, onChange, list, placeholder }: { id: string; label: string; value: string; onChange: (v: string) => void; list?: string[]; placeholder?: string }) {
  return (
    <div className="cm-field">
      <label className="form-label" htmlFor={id}>{label}</label>
      <input id={id} className="inp" value={value} onChange={(e) => onChange(e.target.value)} list={list?.length ? `${id}-l` : undefined} placeholder={placeholder} spellCheck={false} />
      {list && list.length > 0 && <datalist id={`${id}-l`}>{list.map((x) => <option key={x} value={x} />)}</datalist>}
    </div>
  );
}

// ---------------------------------------------------------------------------------- Passwords
function PasswordsTab({ status, role, password, setMessage, onSet }: {
  status: Status; role: Role; password: string; setMessage: (m: { kind: "ok" | "error" | "info"; text: string } | null) => void; onSet: (first: boolean) => Promise<void>;
}) {
  const [p, setP] = useState({ admin: "", admin2: "", superuser: "", superuser2: "" });
  const [busy, setBusy] = useState(false);
  const first = !status.passwordsSet;
  const allowed = first || role === "admin";
  const problems: string[] = [];
  if (p.admin.length < 6 || p.superuser.length < 6) problems.push("At least 6 characters each");
  if (p.admin !== p.admin2) problems.push("The two Admin passwords differ");
  if (p.superuser !== p.superuser2) problems.push("The two Super user passwords differ");
  if (p.admin && p.admin === p.superuser) problems.push("The Admin and Super user passwords must differ");
  const save = async () => {
    setBusy(true);
    try {
      const r = await cmCall<{ first: boolean }>("setPasswords", { password, admin: p.admin, superuser: p.superuser });
      setP({ admin: "", admin2: "", superuser: "", superuser2: "" });
      setMessage({ kind: "ok", text: "Passwords saved in the store – every site uses them from now on" });
      await onSet(r.first);
    } catch (e) { setMessage({ kind: "error", text: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const pw = (k: keyof typeof p, label: string) => (
    <div className="cm-field"><label className="form-label" htmlFor={`cm-pw-${k}`}>{label}</label>
      <input id={`cm-pw-${k}`} className="inp" type="password" value={p[k]} autoComplete="new-password" disabled={!allowed} onChange={(e) => setP((x) => ({ ...x, [k]: e.target.value }))} /></div>
  );
  return (
    <div className="cm-passwords" data-testid="cm-passwords">
      <p>{first ? <><b>No passwords are set for this store yet.</b> Set them now: until then nobody can upload or delete.</>
        : allowed ? "Change the passwords. Tell the Super users and Admins at every site."
        : <>Only an Admin can change the passwords – unlock with the Admin password below.</>}</p>
      <p className="muted small">Kept as salted hashes in the store's <code>Users</code> folder, so all sites share them. The password lock guards the buttons;
        who can reach the store at all is decided by who has the service account key file.</p>
      <fieldset className="flash-group">
        <legend>Admin (upload, delete, passwords)</legend>
        <div className="cm-grid">{pw("admin", "Password")}{pw("admin2", "Repeat")}</div>
      </fieldset>
      <fieldset className="flash-group">
        <legend>Super user (upload)</legend>
        <div className="cm-grid">{pw("superuser", "Password")}{pw("superuser2", "Repeat")}</div>
      </fieldset>
      {allowed && (p.admin || p.superuser) && problems.length > 0 && <ul className="cm-problems">{problems.map((x) => <li key={x}>{x}</li>)}</ul>}
      <div className="cm-actions"><span className="spacer" />
        <button className="btn btn-primary" disabled={!allowed || busy || problems.length > 0} onClick={() => void save()} data-testid="cm-set-passwords">
          <Icon name={busy ? "spinner" : "save"} size={15} className={busy ? "spin" : undefined} />{first ? "Set passwords" : "Change passwords"}</button>
      </div>
    </div>
  );
}
