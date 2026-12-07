/**
 * File › Convert Sheet to Project: the Camera Config Sheet (.xlsx, or a Google Sheets link) → a new
 * project, opened in the editor (unsaved) after the conversion report.
 */
import { useEffect, useRef, useState } from "react";
import { convertWorkbook, projectFileName, sheetIdFromLink, type ConvertResult, type Problem } from "../core/sheetToProject";
import { readXlsx } from "../core/xlsx";
import type { Json } from "../core/schema";
import { cmCall } from "../platform";
import { Icon } from "./icons";

type Source = "file" | "link";

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function SheetImportDialog({ onClose, onOpen }: { onClose: () => void; onOpen: (json: Json, fileName: string) => Promise<string | null> }) {
  const [source, setSource] = useState<Source>("file");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<(ConvertResult & { from: string }) | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const convert = (bytes: Uint8Array, from: string) => {
    setFailure(null); setResult(null);
    try {
      setResult({ ...convertWorkbook(readXlsx(bytes)), from });
    } catch (e) { setFailure((e as Error).message); }
  };
  const fromFile = async (f: File | undefined) => {
    if (!f) return;
    if (!/\.xlsx$/i.test(f.name)) { setFailure(`${f.name} is not an .xlsx file. In Google Sheets use File › Download › Microsoft Excel (.xlsx), or paste the sheet's link.`); return; }
    setBusy("read");
    try { convert(new Uint8Array(await f.arrayBuffer()), f.name); }
    finally { setBusy(null); }
  };
  const fromLink = async () => {
    const id = sheetIdFromLink(link);
    if (!id) { setFailure("That is not a Google Sheets link (…docs.google.com/spreadsheets/d/<id>/…)"); return; }
    setBusy("fetch"); setFailure(null); setResult(null);
    try {
      const r = await cmCall<{ name: string; via: string; data: string }>("sheetXlsx", { id });
      convert(b64ToBytes(r.data), r.name || "Google Sheet");
    } catch (e) { setFailure((e as Error).message); }
    finally { setBusy(null); }
  };
  const open = async () => {
    if (!result?.json) return;
    setBusy("open");
    const problem = await onOpen(result.json, projectFileName(result.json));
    setBusy(null);
    if (problem) setFailure(problem); else onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".modal-backdrop:not(.sheet-backdrop)")) { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const ok = !!result?.json;
  return (
    <div className="modal-backdrop sheet-backdrop">
      <div className="modal sheet-dialog" role="dialog" aria-modal="true" aria-label="Convert Sheet to Project" data-testid="sheet-import">
        <div className="flash-head">
          <Icon name="list" /><h3>Convert Sheet to Project</h3>
          <span className="spacer" />
          <button className="icon-btn" onClick={onClose} aria-label="Close" title="Close (Esc)"><Icon name="x" /></button>
        </div>
        <div className="sheet-body">
          <p className="muted">The architects' <b>Camera Config Sheet</b> (tabs Project, Camera, Frame Outputs, Embedded Lines, Temp Monitor,
            Register Monitor, Error Count, Reaction Analysis) becomes a new project. Nothing is saved until you save it in the editor.</p>
          <div className="cm-tabs sheet-src" role="tablist">
            <button role="tab" aria-selected={source === "file"} className={`cm-tab ${source === "file" ? "on" : ""}`} onClick={() => setSource("file")}><Icon name="file" size={14} />Excel file (.xlsx)</button>
            <button role="tab" aria-selected={source === "link"} className={`cm-tab ${source === "link" ? "on" : ""}`} onClick={() => setSource("link")}><Icon name="link" size={14} />Google Sheets link</button>
          </div>
          {source === "file" ? (
            <div className={`sheet-drop ${drag ? "over" : ""}`} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); void fromFile(e.dataTransfer.files[0]); }}>
              <Icon name="download" size={22} />
              <div>Drop the <b>.xlsx</b> here, or <button className="btn btn-sm" onClick={() => fileRef.current?.click()} disabled={!!busy}>Choose file…</button></div>
              <div className="muted small">Google Sheets: File › Download › Microsoft Excel (.xlsx)</div>
              <input ref={fileRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden data-testid="sheet-file"
                onChange={(e) => { void fromFile(e.target.files?.[0]); e.target.value = ""; }} />
            </div>
          ) : (
            <div className="sheet-link">
              <div className="flash-path">
                <input className="inp" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…/edit" aria-label="Google Sheets link"
                  onKeyDown={(e) => { if (e.key === "Enter") void fromLink(); }} spellCheck={false} />
                <button className="btn btn-primary" onClick={() => void fromLink()} disabled={!!busy || !link.trim()} data-testid="sheet-fetch">
                  <Icon name={busy === "fetch" ? "spinner" : "download"} size={14} className={busy === "fetch" ? "spin" : undefined} />Convert</button>
              </div>
              <div className="muted small">Read with the Config Manager's Google account: share the sheet with its service account e-mail (Viewer).
                A sheet shared as "Anyone with the link can view" works without it.</div>
            </div>
          )}
          {failure && <div className="cm-problems sheet-fail" role="alert" data-testid="sheet-failure">{failure}</div>}
          {result && <Report r={result} />}
        </div>
        <div className="cm-foot">
          {result && <span className={`cm-role ${ok ? "" : "role-admin"}`} data-testid="sheet-verdict">
            <Icon name={ok ? "check" : "x"} size={13} />{ok ? "Ready" : `${result.errors.length} error${result.errors.length === 1 ? "" : "s"} to fix in the sheet`}</span>}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>Close</button>
          <button className="btn btn-primary" onClick={() => void open()} disabled={!ok || !!busy} data-testid="sheet-open"
            title={ok ? "Open the project in the editor (not saved yet)" : "Fix the errors in the sheet and convert again"}>
            <Icon name="check" size={15} />Open as new project</button>
        </div>
      </div>
    </div>
  );
}

function Report({ r }: { r: ConvertResult & { from: string } }) {
  const counts = Object.entries(r.summary.rows).filter(([, n]) => n > 0);
  return (
    <div className="sheet-report" data-testid="sheet-report">
      <div className="sheet-summary">
        <div><span className="muted small">Read from</span><b>{r.from}</b></div>
        {r.json && <div><span className="muted small">Project</span><b>{String((r.json.project as Json).project || "(no name)")} {String((r.json.project as Json).version ?? "")}</b></div>}
        <div><span className="muted small">Camera models</span><b>{r.summary.cameras.join(", ") || "–"}</b></div>
        <div><span className="muted small">Rows</span><b>{counts.map(([t, n]) => `${t} ${n}`).join(" · ") || "–"}</b></div>
      </div>
      {r.errors.length > 0 && <ProblemTable title="Errors – the project cannot be created until these are fixed in the sheet" items={r.errors} kind="error" />}
      {r.warnings.length > 0 && <ProblemTable title="Warnings – the project can be created; check these" items={r.warnings} kind="warn" />}
      {r.json && r.errors.length === 0 && r.warnings.length === 0 && <div className="cm-message ok">No problems found.</div>}
      {r.json && <p className="muted small">Opened in the editor, the project is validated like any other: values the editor does not know
        (e.g. a packet format) are flagged there. Reaction Analysis rules go to each camera's Fault Injection › Reaction Analysis.</p>}
    </div>
  );
}

function ProblemTable({ title, items, kind }: { title: string; items: Problem[]; kind: "error" | "warn" }) {
  return (
    <div className={`sheet-problems ${kind}`}>
      <h4 className="cm-h">{title} ({items.length})</h4>
      <table className="cm-plan-table">
        <thead><tr><th>Tab</th><th>Cell</th><th>Problem</th></tr></thead>
        <tbody>{items.slice(0, 300).map((p, i) => <tr key={i}><td>{p.tab}</td><td><code>{p.cell ?? ""}</code></td><td>{p.message}</td></tr>)}</tbody>
      </table>
      {items.length > 300 && <div className="muted small">… and {items.length - 300} more</div>}
    </div>
  );
}
