/**
 * Sequence editor (File › New / Open › Sequence, or Edit on the Sequence view of the bench): settings,
 * variables, steps and cleanup on the left, the form of the chosen one in the middle, what it sends and
 * its JSON on the right, all problems below. The forms come from the feature catalog in core/sequence.ts,
 * so a new feature there needs nothing here.
 *
 * It lies over the application: the open project or tester (also a running one) stays as it is behind it.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import {
  FEATURES, FEATURE_NAMES, checksFor, parseSequence, type Feature, type Limit, type ParamSpec, type Problem, type TesterShape,
} from "../core/sequence";
import {
  changeFeature, docToText, duplicateStep, insertStep, makeStep, moveStep, problemRef, removeStep, renameVariable, resolved, sameRef,
  sequenceFileName, stepJson, updateStep, variableUses, type DocStep, type Section, type SeqDoc, type StepRef,
} from "../core/sequenceDoc";
import { wireSubject } from "../core/vision";
import { canPickPath, pickFilePath } from "../platform";
import { Icon, type UiIconName } from "./icons";
import { useOverlay } from "./overlays";

export const FEATURE_ICON: Record<Feature, UiIconName> = {
  HardwareControl: "power", FrameAnalysis: "activity", I2CTransaction: "swap", I2CMonitoring: "thermo", Logging: "record", EmbeddedLine: "list", FaultInjection: "bolt",
  FusaCheck: "check", CameraFlashing: "flash", SnapImage: "download", ImageVisualization: "image", OperatorPrompt: "flag", Wait: "clock",
};

export interface SequenceEditorHandle { dirty: () => boolean; askClose: () => Promise<boolean> }
type Sel = "settings" | "variables" | StepRef;
type Change = (f: (d: SeqDoc) => SeqDoc, key?: string) => void;

const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform);
const MOD = isMac ? "⌘" : "Ctrl+";
const isStep = (s: Sel): s is StepRef => typeof s === "object";

export function SequenceEditor({ initial, fileName, testerFile, tester: firstTester, testerFiles, loadTester, topic, onSave, onClose, handle }: {
  initial: SeqDoc;
  /** null: not saved yet */
  fileName: string | null;
  /** the tester file the steps are checked against, and what it offers */
  testerFile: string | null;
  tester: TesterShape | null;
  testerFiles: string[];
  loadTester: (file: string) => Promise<TesterShape>;
  /** the topic prefix of the INI, for the request names */
  topic?: string;
  /** writes the file; null when it was not written */
  onSave: (doc: SeqDoc) => Promise<string | null>;
  onClose: () => void;
  handle: MutableRefObject<SequenceEditorHandle | null>;
}) {
  const { confirm, toast } = useOverlay();
  const [hist, setHist] = useState<{ doc: SeqDoc; past: SeqDoc[]; future: SeqDoc[] }>({ doc: initial, past: [], future: [] });
  const [saved, setSaved] = useState<{ doc: SeqDoc | null; name: string | null }>({ doc: fileName ? initial : null, name: fileName });
  const [sel, setSel] = useState<Sel>(initial.steps.length ? { section: "steps", index: 0 } : "settings");
  const [tester, setTester] = useState<{ file: string | null; shape: TesterShape | null; busy: boolean }>({ file: testerFile, shape: firstTester, busy: false });
  const [adding, setAdding] = useState<Section | null>(null);
  const [busy, setBusy] = useState(false);
  /** Save was pressed while the last one was still being written */
  const again = useRef(false);
  const last = useRef<{ key: string; at: number }>({ key: "", at: 0 });
  const doc = hist.doc;
  const dirty = doc !== saved.doc;

  /** key: changes with the same key in quick succession (typing in one field) are one undo step */
  const change: Change = useCallback((f, key = "") => {
    setHist((h) => {
      const next = f(h.doc);
      if (next === h.doc) return h;
      const now = Date.now();
      const same = !!key && last.current.key === key && now - last.current.at < 1200 && h.past.length > 0;
      last.current = { key, at: now };
      return { doc: next, past: same ? h.past : [...h.past.slice(-199), h.doc], future: [] };
    });
  }, []);
  const undo = () => { last.current.key = ""; setHist((h) => (h.past.length ? { doc: h.past[h.past.length - 1], past: h.past.slice(0, -1), future: [h.doc, ...h.future] } : h)); };
  const redo = () => { last.current.key = ""; setHist((h) => (h.future.length ? { doc: h.future[0], past: [...h.past, h.doc], future: h.future.slice(1) } : h)); };

  // the selection may point past the end after undo or delete
  const cur: Sel = isStep(sel) && !doc[sel.section][sel.index]
    ? (doc[sel.section].length ? { section: sel.section, index: doc[sel.section].length - 1 } : "settings") : sel;
  const problems = useMemo(() => parseSequence(docToText(doc), tester.shape ?? undefined).problems, [doc, tester.shape]);
  const errors = problems.filter((p) => p.level === "error").length;
  const levelOf = (ref: StepRef | null) => {
    const own = problems.filter((p) => (ref ? sameRef(problemRef(p), ref) : problemRef(p) === null));
    return own.some((p) => p.level === "error") ? "error" : own.length ? "warning" : null;
  };

  // ---- tester
  const pickTester = async (file: string) => {
    if (!file) { setTester({ file: null, shape: null, busy: false }); return; }
    setTester((t) => ({ ...t, busy: true }));
    try {
      const shape = await loadTester(file);
      setTester({ file, shape, busy: false });
      change((d) => (d.tester === shape.name ? d : { ...d, tester: shape.name }));
    } catch (e) {
      setTester((t) => ({ ...t, busy: false }));
      toast(`Could not read ${file}: ${(e as Error).message}`, "error");
    }
  };

  // ---- save, close
  const save = async (): Promise<boolean> => {
    // still writing the last save: save what has changed since as soon as that is done (never drop a Ctrl+S)
    if (busy) { again.current = true; return false; }
    if (errors) {
      const r = await confirm({ title: "The sequence has errors", confirmLabel: "Save anyway",
        message: `${errors} error${errors > 1 ? "s" : ""} remain. The sequence cannot run until they are fixed.` });
      if (r !== "confirm") return false;
    }
    setBusy(true);
    try {
      const name = await onSave(doc);
      if (!name) return false;
      setSaved({ doc, name });
      return true;
    } catch (e) { toast(`Save failed: ${(e as Error).message}`, "error"); return false; }
    finally { setBusy(false); }
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    if (busy || !again.current) return;
    again.current = false;
    if (dirty) void saveRef.current();
  }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const askClose = async (): Promise<boolean> => {
    if (!dirty) return true;
    const r = await confirm({ title: "Unsaved sequence", message: `Save changes to “${doc.title || doc.sequenceId || "Untitled"}” before closing?`, confirmLabel: "Save", extraLabel: "Don't save" });
    return r === "extra" ? true : r === "confirm" ? save() : false;
  };
  handle.current = { dirty: () => dirty, askClose };
  useEffect(() => () => { handle.current = null; }, [handle]);
  const close = async () => { if (await askClose()) onClose(); };

  // ---- steps
  const add = (section: Section, feature: Feature) => {
    const index = isStep(cur) && cur.section === section ? cur.index + 1 : doc[section].length;
    change((d) => insertStep(d, { section, index }, makeStep(d, feature, tester.shape ?? undefined, { section, index })));
    setSel({ section, index });
    setAdding(null);
  };
  const move = (from: StepRef, to: StepRef) => {
    const r = moveStep(doc, from, to);
    if (r.doc === doc) return;
    change(() => r.doc);
    setSel(r.at);
  };
  const nudge = (ref: StepRef, by: -1 | 1) => move(ref, { ...ref, index: by < 0 ? ref.index - 1 : ref.index + 2 });
  const duplicate = (ref: StepRef) => { change((d) => duplicateStep(d, ref)); setSel({ ...ref, index: ref.index + 1 }); };
  const remove = (ref: StepRef) => { change((d) => removeStep(d, ref)); if (ref.index > 0 && ref.index === doc[ref.section].length - 1) setSel({ ...ref, index: ref.index - 1 }); };

  // ---- keys
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    if (document.querySelector(".modal-backdrop")) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && k === "s") { e.preventDefault(); void save(); }
    else if (mod && k === "z" && !e.shiftKey) { e.preventDefault(); undo(); }
    else if (mod && (k === "y" || (k === "z" && e.shiftKey))) { e.preventDefault(); redo(); }
    else if (mod && k === "d" && isStep(cur)) { e.preventDefault(); duplicate(cur); }
    else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && isStep(cur)) { e.preventDefault(); nudge(cur, e.key === "ArrowUp" ? -1 : 1); }
    else if (e.key === "Delete" && isStep(cur) && (e.target as HTMLElement | null)?.closest?.(".se-tree")) { e.preventDefault(); remove(cur); }
    else if (e.key === "Escape" && adding) setAdding(null);
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const target = sequenceFileName(doc);
  const step = isStep(cur) ? doc[cur.section][cur.index] : null;
  return (
    <div className="seq-editor" role="dialog" aria-label="Sequence editor" data-testid="sequence-editor">
      <header className="se-bar">
        <button type="button" className="btn btn-sm" onClick={() => void close()} data-testid="se-close"><Icon name="chevronLeft" size={14} />Close</button>
        <div className="se-title">
          <b>{doc.title || doc.sequenceId || "Untitled sequence"}</b>
          <span className="muted small" title={target}>{saved.name ?? "Not saved yet"}{dirty && saved.name ? " · unsaved changes" : ""}</span>
        </div>
        <button type="button" className="icon-btn" onClick={undo} disabled={!hist.past.length} title={`Undo (${MOD}Z)`} aria-label="Undo"><Icon name="undo" size={16} /></button>
        <button type="button" className="icon-btn" onClick={redo} disabled={!hist.future.length} title={`Redo (${MOD}Y)`} aria-label="Redo"><Icon name="redo" size={16} /></button>
        <span className="spacer" />
        <label className="se-tester"><span className="muted small">Check against tester</span>
          <select className="inp sel inp-sm" value={tester.file ?? ""} disabled={tester.busy} onChange={(e) => void pickTester(e.target.value)} data-testid="se-tester"
            title="The steps are checked against this tester; its camera models, channels, faults and rules fill the lists">
            <option value="">None</option>
            {tester.file && !testerFiles.includes(tester.file) && <option value={tester.file}>{tester.file}</option>}
            {testerFiles.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </label>
        <span className={`se-check ${errors ? "bad" : problems.length ? "warn" : "ok"}`} data-testid="se-check">
          <Icon name={errors ? "error" : problems.length ? "warning" : "check"} size={14} />
          {errors ? `${errors} error${errors > 1 ? "s" : ""}` : problems.length ? `${problems.length} warning${problems.length > 1 ? "s" : ""}` : "Ready to run"}</span>
        <button type="button" className="btn btn-sm btn-primary" onClick={() => void save()} disabled={busy || !dirty} title={`Save as ${target} (${MOD}S)`} data-testid="se-save">
          <Icon name="save" size={14} />Save</button>
      </header>

      <div className="se-body">
        <nav className="se-tree" aria-label="Sequence">
          <button type="button" className={`se-row ${cur === "settings" ? "on" : ""}`} onClick={() => setSel("settings")} data-testid="se-settings">
            <Icon name="gear" size={15} /><span>Settings</span>{levelOf(null) && <i className={`se-dot ${levelOf(null)}`} />}</button>
          <button type="button" className={`se-row ${cur === "variables" ? "on" : ""}`} onClick={() => setSel("variables")} data-testid="se-variables">
            <Icon name="code" size={15} /><span>Variables</span><span className="se-count">{Object.keys(doc.variables).length}</span></button>
          {(["steps", "cleanup"] as const).map((section) => (
            <StepList key={section} section={section} steps={doc[section]} sel={cur} onSelect={setSel} levelOf={levelOf} onMove={move}
              adding={adding === section} onAdd={() => setAdding((a) => (a === section ? null : section))} onFeature={(f) => add(section, f)} />
          ))}
        </nav>

        <main className="se-main">
          {cur === "settings" ? <SettingsForm doc={doc} change={change} problems={problems.filter((p) => problemRef(p) === null)} target={target} />
            : cur === "variables" ? <VariablesForm doc={doc} change={change} />
            : step && isStep(cur) && (
              <StepForm key={`${cur.section}-${String(step.id)}`} doc={doc} at={cur} step={step} tester={tester.shape} change={change}
                problems={problems.filter((p) => sameRef(problemRef(p), cur))}
                actions={<>
                  <button type="button" className="icon-btn" onClick={() => nudge(cur, -1)} disabled={cur.index === 0} title="Move up (Alt+↑)" aria-label="Move up"><Icon name="arrowUp" size={15} /></button>
                  <button type="button" className="icon-btn" onClick={() => nudge(cur, 1)} disabled={cur.index === doc[cur.section].length - 1} title="Move down (Alt+↓)" aria-label="Move down"><Icon name="arrowDown" size={15} /></button>
                  <button type="button" className="icon-btn" onClick={() => duplicate(cur)} title={`Duplicate (${MOD}D)`} aria-label="Duplicate"><Icon name="copy" size={15} /></button>
                  <button type="button" className="icon-btn" onClick={() => remove(cur)} title="Delete (undo brings it back)" aria-label="Delete step"><Icon name="trash" size={15} /></button>
                </>} />
            )}
        </main>

        <aside className="se-side">
          {step ? <StepInfo step={step} topic={topic} /> : <div className="se-info"><h4>File</h4><code>{target}</code>
            <p className="muted small">Saved in the sequence folder. The Config Manager can share it with other benches.</p></div>}
        </aside>
      </div>

      {problems.length > 0 && (
        <ul className="se-problems" data-testid="se-problems" aria-label="Problems">
          {problems.map((p, i) => {
            const ref = problemRef(p);
            const s = ref ? doc[ref.section][ref.index] : null;
            return <li key={i}><button type="button" className={p.level} onClick={() => setSel(ref ?? "settings")}>
              <Icon name={p.level === "error" ? "error" : "warning"} size={13} />
              <b>{s ? `${ref!.section === "steps" ? `${ref!.index + 1}.` : "Cleanup:"} ${s.title || s.id || "step"}` : "Settings"}</b><span>{p.message}</span></button></li>;
          })}
        </ul>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------ left: steps
function StepList({ section, steps, sel, onSelect, levelOf, onMove, adding, onAdd, onFeature }: {
  section: Section; steps: DocStep[]; sel: Sel; onSelect: (s: Sel) => void; levelOf: (r: StepRef) => string | null;
  onMove: (from: StepRef, to: StepRef) => void; adding: boolean; onAdd: () => void; onFeature: (f: Feature) => void;
}) {
  const [over, setOver] = useState<number | null>(null);
  const drop = (e: React.DragEvent, index: number) => {
    const raw = e.dataTransfer.getData("application/x-vs-step");
    setOver(null);
    if (!raw) return;
    e.preventDefault(); e.stopPropagation();
    const [s, i] = raw.split(":");
    onMove({ section: s as Section, index: Number(i) }, { section, index });
  };
  const allow = (e: React.DragEvent, index: number) => { if (e.dataTransfer.types.includes("application/x-vs-step")) { e.preventDefault(); e.stopPropagation(); setOver(index); } };
  const main = section === "steps";
  return (
    <section className="se-list" data-testid={`se-${section}`}>
      <div className="se-list-head"><span>{main ? "Steps" : "Cleanup – always runs"}</span><span className="se-count">{steps.length}</span><span className="spacer" />
        <button type="button" className="btn btn-sm" onClick={onAdd} aria-expanded={adding} data-testid={`se-add-${section}`}><Icon name="plus" size={13} />Add</button></div>
      {adding && (
        <div className="se-add" role="menu" aria-label="Step types">
          {FEATURE_NAMES.map((f) => <button key={f} type="button" role="menuitem" onClick={() => onFeature(f)} title={FEATURES[f].summary} data-testid={`se-feature-${f}`}>
            <span className={`se-ico f-${f}`}><Icon name={FEATURE_ICON[f]} size={13} /></span>{FEATURES[f].label}</button>)}
        </div>
      )}
      <ol>
        {steps.map((s, i) => {
          const ref = { section, index: i };
          const f = s.feature && Object.hasOwn(FEATURES, s.feature) ? s.feature as Feature : null;
          const level = levelOf(ref);
          return (
            <li key={`${String(s.id)}-${i}`} className={over === i ? "drop" : ""} onDragOver={(e) => allow(e, i)} onDrop={(e) => drop(e, i)}>
              <button type="button" draggable className={`se-row ${isStep(sel) && sameRef(sel, ref) ? "on" : ""} ${s.disabled ? "off" : ""}`} onClick={() => onSelect(ref)}
                onDragStart={(e) => { e.dataTransfer.setData("application/x-vs-step", `${section}:${i}`); e.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => setOver(null)}
                data-testid={`se-step-${String(s.id)}`}>
                <span className={`se-ico f-${f}`}><Icon name={f ? FEATURE_ICON[f] : "help"} size={13} /></span>
                <span className="se-row-text">{main ? `${i + 1}. ` : ""}{s.title || (f ? FEATURES[f].label : "Unknown step")}</span>
                {s.disabled && <span className="muted small">off</span>}
                {level && <i className={`se-dot ${level}`} />}
              </button>
            </li>
          );
        })}
        <li className={`se-end ${over === steps.length ? "drop" : ""}`} onDragOver={(e) => allow(e, steps.length)} onDrop={(e) => drop(e, steps.length)}>
          {!steps.length && <span className="muted small">{main ? "No steps yet – Add one" : "Nothing to clean up"}</span>}</li>
      </ol>
    </section>
  );
}

// ------------------------------------------------------------------------------ fields
function Row({ label, required, hint, wide, id, children }: { label: string; required?: boolean; hint?: ReactNode; wide?: boolean; id?: string; children: ReactNode }) {
  return <div className={`form-row ${wide ? "form-row-wide" : ""}`}><label className="form-label" htmlFor={id}>{label}{required && <span className="req">*</span>}</label>
    {children}{hint && <div className="form-msg">{hint}</div>}</div>;
}

/** A number, or empty (undefined). "${name}" is kept as text when `variables` allows it. */
function Num({ id, value, onChange, placeholder, bad, variables, label }: {
  id?: string; value: unknown; onChange: (v: number | string | undefined) => void; placeholder?: string; bad?: boolean; variables?: boolean; label?: string;
}) {
  const shown = value === undefined || value === null ? "" : String(value);
  const [text, setText] = useState(shown);
  const read = (t: string): number | string | undefined => (!t.trim() ? undefined : Number.isFinite(Number(t.trim())) ? Number(t.trim()) : variables && t.includes("${") ? t.trim() : NaN);
  // follow undo and other changes, but not while the typed text means the same number ("1." , "0.50")
  useEffect(() => { setText((t) => (String(read(t) ?? "") === shown || (Number.isNaN(read(t)) && document.activeElement?.id === id && !!id) ? t : shown)); }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  const invalid = Number.isNaN(read(text));
  return <input id={id} className={`inp ${bad || invalid ? "has-error" : ""}`} value={text} placeholder={placeholder} inputMode="decimal" aria-label={label} spellCheck={false}
    onChange={(e) => { setText(e.target.value); const v = read(e.target.value); if (!Number.isNaN(v)) onChange(v); }} onBlur={() => { if (invalid) setText(shown); }} />;
}

/** A value from the tester or a variable; free text while no tester is chosen. */
function Choice({ id, value, options, variables, onChange, bad, optional, none, known }: {
  id: string; value: string; options: string[]; variables: Record<string, string>; onChange: (v: string) => void; bad?: boolean; optional?: boolean; none?: string; known: boolean;
}) {
  if (!known) return <input id={id} className={`inp ${bad ? "has-error" : ""}`} value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} placeholder={none} />;
  // variables that hold one of the values
  const vars = Object.entries(variables).filter(([, v]) => options.includes(v));
  const all = [...options, ...vars.map(([k]) => `\${${k}}`)];
  return (
    <select id={id} className={`inp sel ${bad ? "has-error" : ""}`} value={value} onChange={(e) => onChange(e.target.value)}>
      {(optional || !value) && <option value="">{none ?? "Choose…"}</option>}
      {value && !all.includes(value) && <option value={value}>{value} (not in the tester)</option>}
      {vars.length > 0 && <optgroup label="Variables">{vars.map(([k, v]) => <option key={k} value={`\${${k}}`}>{`\${${k}} = ${v}`}</option>)}</optgroup>}
      <optgroup label="Tester">{options.map((o) => <option key={o} value={o}>{o}</option>)}</optgroup>
    </select>
  );
}

const PROBLEM_OF: Record<string, RegExp> = { cameraModel: /cameraModel|Camera model/, erase: /\berase (is missing|must)/, firmware: /\bfirmware (is missing|must)/, channel: /\bchannel\b|^Channel/, vc: /\bvc\b|Virtual channel/, fault: /\bfault\b|^Fault/, rule: /\brule\b|^Rule/ };

// ------------------------------------------------------------------------------ middle: a step
function StepForm({ doc, at, step, tester, change, problems, actions }: {
  doc: SeqDoc; at: StepRef; step: DocStep; tester: TesterShape | null; change: Change; problems: Problem[]; actions: ReactNode;
}) {
  const f = step.feature && Object.hasOwn(FEATURES, step.feature) ? step.feature as Feature : null;
  const key = (k: string) => `${at.section}.${at.index}.${k}`;
  const set = (k: string, v: unknown) => change((d) => updateStep(d, at, (s) => ({ ...s, [k]: v === "" ? undefined : v })), key(k));
  const setParam = (k: string, v: unknown) => change((d) => updateStep(d, at, (s) => {
    const params = { ...s.params };
    if (v === undefined || v === "") delete params[k]; else params[k] = v;
    // parameters and limits that no longer apply go with it
    if (f) for (const [n, p] of Object.entries(FEATURES[f].params)) if (n !== k && n in params && p.when && !p.when(params)) delete params[n];
    const expected = f && s.expected ? Object.fromEntries(Object.entries(s.expected).filter(([n]) => checksFor(f, params).includes(n))) : s.expected;
    return { ...s, params, expected };
  }), key(`params.${k}`));
  const setUi = (k: "prompt" | "timeoutMs", v: unknown) => change((d) => updateStep(d, at, (s) => {
    const uiView = { ...s.uiView, [k]: v };
    if (v === undefined || v === "") delete uiView[k];
    return { ...s, uiView };
  }), key(`ui.${k}`));
  const values = resolved(doc, step);
  const cam = tester?.cameras.find((c) => c.name === values.cameraModel);
  const options = (p: ParamSpec): string[] | null => {
    if (!tester) return null;
    switch (p.source) {
      case "camera": return tester.cameras.map((c) => c.name);
      case "channel": return cam?.channels.map((c) => c.name) ?? [];
      case "vc": return cam?.channels.find((c) => c.name === values.channel)?.vcs ?? [];
      case "fault": return (values.type === "i2c" ? cam?.i2cFaults : cam?.elFaults) ?? null;
      case "fusaRule": return cam?.fusaRules ?? null;
    }
    return null;
  };
  const badParam = (k: string) => problems.some((p) => p.level === "error" && (PROBLEM_OF[k] ?? new RegExp(`\\b${k}\\b`)).test(p.message));
  const checks = f ? checksFor(f, values) : [];
  const asks = f === "ImageVisualization" || f === "OperatorPrompt";

  return (
    <div className="se-form" data-testid="se-form">
      <div className="se-form-head">
        <span className={`se-ico big f-${f}`}><Icon name={f ? FEATURE_ICON[f] : "help"} size={17} /></span>
        <input className="inp se-step-title" value={step.title ?? ""} aria-label="Step title" placeholder={f ? FEATURES[f].label : "Title"} onChange={(e) => set("title", e.target.value)} data-testid="se-title" />
        <label className="se-toggle" title="A step that is off is listed, but not run"><input type="checkbox" checked={!step.disabled} onChange={(e) => set("disabled", e.target.checked ? undefined : true)} />On</label>
        {actions}
      </div>

      {problems.length > 0 && <ul className="se-own-problems">{problems.map((p, i) => <li key={i} className={p.level}><Icon name={p.level === "error" ? "error" : "warning"} size={13} />{p.message}</li>)}</ul>}

      <section className="card">
        <h3 className="card-title">What it does</h3>
        <div className="form-grid">
          <Row label="Step type" id="se-feature" hint={f ? FEATURES[f].summary : undefined} wide>
            <select id="se-feature" className={`inp sel ${f ? "" : "has-error"}`} value={f ?? ""} onChange={(e) => change((d) => changeFeature(d, at, e.target.value as Feature, tester ?? undefined))} data-testid="se-feature">
              {!f && <option value="">{step.feature ? `${step.feature} (unknown)` : "Choose…"}</option>}
              {FEATURE_NAMES.map((n) => <option key={n} value={n}>{FEATURES[n].label}</option>)}
            </select>
          </Row>
          {f && Object.entries(FEATURES[f].params).filter(([, p]) => !p.when || p.when(values)).map(([k, p]) => {
            const id = `se-p-${k}`, v = step.params?.[k];
            const label = p.unit ? `${p.label} (${p.unit})` : p.label;
            const text = v === undefined || v === null ? "" : String(v);
            return (
              <Row key={k} id={id} label={label} required={p.required} hint={p.hint} wide={k === "message" || k === "path" || !!p.file}>
                {p.oneOf ? (
                  <select id={id} className={`inp sel ${badParam(k) ? "has-error" : ""}`} value={text || String(p.default ?? "")} onChange={(e) => setParam(k, e.target.value)}>
                    {!text && p.default === undefined && <option value="">Choose…</option>}
                    {text && !p.oneOf.includes(text) && <option value={text}>{text}</option>}
                    {p.oneOf.map((o) => <option key={o} value={o}>{p.labels?.[o] ?? o}</option>)}
                  </select>
                ) : p.type === "number" ? <Num id={id} value={v} onChange={(n) => setParam(k, n)} placeholder={p.default === undefined ? "" : String(p.default)} bad={badParam(k)} variables />
                  : p.source ? <Choice id={id} value={text} options={options(p) ?? []} known={options(p) !== null} variables={doc.variables} onChange={(x) => setParam(k, x)} bad={badParam(k)}
                      optional={!p.required} none={p.none ?? (p.source === "vc" ? "First one" : p.required ? undefined : "None")} />
                  : k === "message" ? <textarea id={id} className={`inp se-area ${badParam(k) ? "has-error" : ""}`} rows={2} value={text} onChange={(e) => setParam(k, e.target.value)} />
                  : p.file ? (
                    <div className="flash-path">
                      <input id={id} className={`inp ${badParam(k) ? "has-error" : ""}`} value={text} onChange={(e) => setParam(k, e.target.value)} spellCheck={false} placeholder={`….${p.file}`} />
                      <button type="button" className="btn btn-sm" disabled={!canPickPath} aria-label={`Browse for ${label}`} title={canPickPath ? `Choose the .${p.file} file` : "A browser can't tell a page a file's path – type the full path"}
                        onClick={() => void pickFilePath(p.label, [p.file!], text.includes("${") ? undefined : text || undefined).then((x) => { if (x) setParam(k, x); }).catch(() => undefined)}>…</button>
                    </div>)
                  : <input id={id} className={`inp ${badParam(k) ? "has-error" : ""}`} value={text} onChange={(e) => setParam(k, e.target.value)} spellCheck={false} />}
              </Row>
            );
          })}
          {f === "ImageVisualization" && <Row label="Question for the operator" id="se-prompt" wide hint="Empty: the image is shown and the sequence goes on">
            <textarea id="se-prompt" className="inp se-area" rows={2} value={step.uiView?.prompt ?? ""} onChange={(e) => setUi("prompt", e.target.value)} /></Row>}
          {asks && (f === "OperatorPrompt" || step.uiView?.prompt) && <Row label="Time to answer (ms)" id="se-answer" hint="No answer in time: the step is skipped. Empty: waits">
            <Num id="se-answer" value={step.uiView?.timeoutMs} onChange={(n) => setUi("timeoutMs", n)} placeholder="waits" /></Row>}
        </div>
      </section>

      {f && checks.length > 0 && (
        <section className="card" data-testid="se-expected">
          <h3 className="card-title">Expected results</h3>
          <div className="se-limits">
            {checks.map((c) => <LimitRow key={c} name={c} label={FEATURES[f].checks[c].label} unit={FEATURES[f].checks[c].unit} value={step.expected?.[c]}
              onChange={(lim) => change((d) => updateStep(d, at, (s) => {
                const expected = { ...s.expected };
                if (lim) expected[c] = lim; else delete expected[c];
                return { ...s, expected };
              }), key(`expected.${c}`))} />)}
          </div>
          <p className="muted small">Results without a condition are still measured, shown and saved.</p>
        </section>
      )}

      <section className="card">
        <h3 className="card-title">If it fails, and details</h3>
        <div className="form-grid">
          <Row label="On failure" id="se-onfail"><select id="se-onfail" className="inp sel" value={step.onFail ?? ""} onChange={(e) => set("onFail", e.target.value)}>
            <option value="">As the sequence ({doc.onStepFail === "continue" ? "continue" : "stop"})</option><option value="stop">Stop the sequence</option><option value="continue">Continue</option></select></Row>
          <Row label="Retries" id="se-retries"><Num id="se-retries" value={step.retries} onChange={(n) => set("retries", n)} placeholder="0" /></Row>
          <Row label="Timeout (ms)" id="se-timeout" hint="Empty: no own limit. The step ends with an error when it takes longer"><Num id="se-timeout" value={step.timeoutMs} onChange={(n) => set("timeoutMs", n)} placeholder="none" /></Row>
          <Row label="Requirement ID" id="se-req"><input id="se-req" className="inp" value={step.requirementId ?? ""} onChange={(e) => set("requirementId", e.target.value)} /></Row>
          <Row label="Step ID" id="se-id" hint="Unique; used in the result file">
            <input id="se-id" className="inp" defaultValue={step.id ?? ""} key={String(step.id)} spellCheck={false} onBlur={(e) => { if (e.target.value.trim() !== (step.id ?? "")) set("id", e.target.value.trim()); }}
              onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></Row>
          <Row label="Intent" id="se-intent" wide hint="Why this step is there; shown while it runs"><textarea id="se-intent" className="inp se-area" rows={2} value={step.intent ?? ""} onChange={(e) => set("intent", e.target.value)} /></Row>
        </div>
      </section>
    </div>
  );
}

type Op = "" | "between" | "min" | "max" | "equals";
function LimitRow({ name, label, unit, value, onChange }: { name: string; label: string; unit: string; value: unknown; onChange: (l: Limit | null) => void }) {
  const lim: Limit | null = value === undefined ? null : value !== null && typeof value === "object" ? value as Limit : { equals: value as number | string };
  const textOnly = unit === "hex";
  const derived: Op = !lim ? "" : lim.equals !== undefined ? "equals" : lim.min !== undefined && lim.max !== undefined ? "between" : lim.min !== undefined ? "min" : lim.max !== undefined ? "max" : "";
  const [picked, setPicked] = useState<Op | null>(null);
  // a chosen condition whose value is not typed yet; undo or a full limit wins over it
  const op: Op = picked === "between" && (derived === "min" || derived === "max" || derived === "") ? "between" : derived || picked || "";
  const pick = (o: Op) => {
    setPicked(o);
    const n = typeof lim?.equals === "number" ? lim.equals : lim?.min ?? lim?.max;
    if (o === "") onChange(null);
    else if (o === "equals") onChange(lim?.equals !== undefined ? { equals: lim.equals } : n !== undefined ? { equals: n } : null);
    else if (o === "min") onChange(n !== undefined ? { min: lim?.min ?? n } : null);
    else if (o === "max") onChange(n !== undefined ? { max: lim?.max ?? n } : null);
    else onChange(n !== undefined ? { min: lim?.min ?? (lim?.max === undefined ? n : undefined), max: lim?.max } : null);
  };
  const num = (k: "min" | "max") => (v: number | string | undefined) => {
    const next: Limit = { ...(op === "between" ? { min: lim?.min, max: lim?.max } : {}), [k]: v as number | undefined };
    for (const x of ["min", "max"] as const) if (next[x] === undefined) delete next[x];
    onChange(Object.keys(next).length ? next : null);
  };
  return (
    <div className="se-limit" data-testid={`se-limit-${name}`}>
      <span className="se-limit-name">{label}</span>
      <select className="inp sel" value={op} onChange={(e) => pick(e.target.value as Op)} aria-label={`${label}: condition`}>
        <option value="">not checked</option>
        {!textOnly && <><option value="between">between</option><option value="min">at least</option><option value="max">at most</option></>}
        <option value="equals">equals</option>
      </select>
      <span className="se-limit-values">
        {(op === "between" || op === "min") && <Num value={lim?.min} onChange={num("min")} label={`${label}: min`} placeholder="min" bad={lim?.min === undefined} />}
        {op === "between" && <span className="muted">to</span>}
        {(op === "between" || op === "max") && <Num value={lim?.max} onChange={num("max")} label={`${label}: max`} placeholder="max" bad={lim?.max === undefined} />}
        {op === "equals" && (textOnly || name === "value"
          ? <input className={`inp ${lim?.equals === undefined ? "has-error" : ""}`} aria-label={`${label}: value`} placeholder={textOnly ? "hex bytes, e.g. 37 02" : "number or text"} value={lim?.equals === undefined ? "" : String(lim.equals)}
              onChange={(e) => { const t = e.target.value; onChange(t === "" ? null : { equals: !textOnly && t.trim() && String(Number(t)) === t.trim() ? Number(t) : t }); }} />
          : <Num value={lim?.equals} onChange={(v) => onChange(v === undefined ? null : { equals: v })} label={`${label}: value`} placeholder="value" bad={lim?.equals === undefined} />)}
      </span>
      <span className="muted small">{op && unit !== "hex" ? unit : ""}</span>
    </div>
  );
}

// ------------------------------------------------------------------------------ middle: settings, variables
function SettingsForm({ doc, change, problems, target }: { doc: SeqDoc; change: Change; problems: Problem[]; target: string }) {
  const set = (k: keyof SeqDoc, v: string) => change((d) => ({ ...d, [k]: v }), `settings.${String(k)}`);
  return (
    <div className="se-form">
      <h2>Settings</h2>
      {problems.length > 0 && <ul className="se-own-problems">{problems.map((p, i) => <li key={i} className={p.level}><Icon name={p.level === "error" ? "error" : "warning"} size={13} />{p.message}</li>)}</ul>}
      <section className="card"><div className="form-grid">
        <Row label="Title" id="se-s-title"><input id="se-s-title" className="inp" value={doc.title} onChange={(e) => set("title", e.target.value)} /></Row>
        <Row label="Sequence ID" id="se-s-id" required hint={<>File name: {target}</>}><input id="se-s-id" className={`inp ${doc.sequenceId ? "" : "has-error"}`} value={doc.sequenceId} spellCheck={false} onChange={(e) => set("sequenceId", e.target.value)} /></Row>
        <Row label="Version" id="se-s-version" hint="Change it to keep the old file"><input id="se-s-version" className="inp" value={doc.version} onChange={(e) => set("version", e.target.value)} placeholder="1.0.0" /></Row>
        <Row label="Tester" id="se-s-tester" hint="Its Application Name; a warning appears when another tester runs"><input id="se-s-tester" className="inp" value={doc.tester ?? ""} onChange={(e) => set("tester", e.target.value)} /></Row>
        <Row label="When a step fails" id="se-s-fail" hint="A step can have its own rule. Cleanup runs in any case">
          <select id="se-s-fail" className="inp sel" value={doc.onStepFail ?? "stop"} onChange={(e) => set("onStepFail", e.target.value)}><option value="stop">Stop the sequence</option><option value="continue">Continue with the next step</option></select></Row>
        <Row label="Description" id="se-s-desc" wide><textarea id="se-s-desc" className="inp se-area" rows={3} value={String(doc.description ?? "")} onChange={(e) => set("description", e.target.value)} /></Row>
      </div></section>
    </div>
  );
}

function VariablesForm({ doc, change }: { doc: SeqDoc; change: Change }) {
  const { confirm } = useOverlay();
  const names = Object.keys(doc.variables);
  const [bad, setBad] = useState<string | null>(null);
  const rename = (from: string, to: string) => {
    if (to === from) { setBad(null); return true; }
    if (!/^[A-Za-z_]\w*$/.test(to)) { setBad(`“${to}” is not a valid name: letters, digits and _, not starting with a digit`); return false; }
    if (to in doc.variables) { setBad(`“${to}” is already there`); return false; }
    setBad(null);
    change((d) => renameVariable(d, from, to));
    return true;
  };
  const remove = async (n: string) => {
    const uses = variableUses(doc, n);
    if (uses && (await confirm({ title: `Delete the variable “${n}”?`, message: `${uses} step${uses > 1 ? "s use" : " uses"} it and will show an error.`, confirmLabel: "Delete", danger: true })) !== "confirm") return;
    change((d) => ({ ...d, variables: Object.fromEntries(Object.entries(d.variables).filter(([k]) => k !== n)) }));
  };
  const addVar = () => change((d) => { let i = 1; while (`var${i}` in d.variables) i++; return { ...d, variables: { ...d.variables, [`var${i}`]: "" } }; });
  return (
    <div className="se-form">
      <h2>Variables</h2>
      <p className="muted">Write <code>{"${name}"}</code> in any step. Change the value here to run the same sequence on another camera or channel.</p>
      <section className="card">
        <table className="se-vars"><thead><tr><th>Name</th><th>Value</th><th>Used by</th><th /></tr></thead><tbody>
          {names.map((n) => <tr key={n}>
            <td><input className="inp" defaultValue={n} aria-label={`Name of ${n}`} spellCheck={false} onBlur={(e) => { if (!rename(n, e.target.value.trim())) e.target.value = n; }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></td>
            <td><input className="inp" value={doc.variables[n]} aria-label={`Value of ${n}`} spellCheck={false} onChange={(e) => change((d) => ({ ...d, variables: { ...d.variables, [n]: e.target.value } }), `var.${n}`)} /></td>
            <td className="muted small">{variableUses(doc, n)} steps</td>
            <td><button type="button" className="icon-btn" onClick={() => void remove(n)} aria-label={`Delete ${n}`}><Icon name="trash" size={15} /></button></td></tr>)}
        </tbody></table>
        {bad && <div className="form-msg msg-error">{bad}</div>}
        <button type="button" className="btn btn-sm" onClick={addVar} data-testid="se-add-variable"><Icon name="plus" size={13} />Add variable</button>
      </section>
    </div>
  );
}

// ------------------------------------------------------------------------------ right
function StepInfo({ step, topic }: { step: DocStep; topic?: string }) {
  const f = step.feature && Object.hasOwn(FEATURES, step.feature) ? FEATURES[step.feature as Feature] : null;
  return (
    <div className="se-info">
      {f && <><h4>{f.label}</h4><p className="small">{f.summary}</p>
        {f.subjects.length > 0 && <><h4>Requests</h4><ul className="se-subjects">{f.subjects.map((s) => <li key={s}><code>{wireSubject(s, topic)}</code></li>)}</ul></>}</>}
      <h4>This step in the file</h4>
      <pre className="se-json" data-testid="se-json">{JSON.stringify(stepJson(step), null, 2)}</pre>
    </div>
  );
}

// ------------------------------------------------------------------------------ File › New › Sequence
export function NewSequenceDialog({ testerFiles, onCreate, onCancel }: { testerFiles: string[]; onCreate: (testerFile: string | null, template: "smoke" | "empty") => void; onCancel: () => void }) {
  const [file, setFile] = useState(testerFiles[0] ?? "");
  const [template, setTemplate] = useState<"smoke" | "empty">("smoke");
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <form className="modal pick-project" role="dialog" aria-modal="true" aria-label="New sequence" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}
        onSubmit={(e) => { e.preventDefault(); onCreate(file || null, template); }}>
        <h3>New sequence</h3>
        <label className="form-label" htmlFor="se-new-tester">Tester configuration</label>
        <select id="se-new-tester" className="inp sel" value={file} autoFocus onChange={(e) => setFile(e.target.value)}>
          {testerFiles.map((f) => <option key={f} value={f}>{f}</option>)}<option value="">None – choose later</option></select>
        <p className="muted small">Its camera models, channels, faults and rules fill the lists, and the steps are checked against it.</p>
        <div className="se-templates" role="radiogroup" aria-label="Start with">
          {([["smoke", "Smoke test", "Power, voltage and current, connect, frame rate, I2C read, operator check, snap image, power off"], ["empty", "Empty", "Add every step yourself"]] as const).map(([k, t, text]) => (
            <label key={k} className={template === k ? "on" : ""}><input type="radio" name="se-template" checked={template === k} onChange={() => setTemplate(k)} /><span><b>{t}</b><span className="muted small">{text}</span></span></label>))}
        </div>
        <div className="modal-actions"><span className="spacer" /><button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <button type="submit" className="btn btn-primary" data-testid="se-create">Create sequence</button></div>
      </form>
    </div>
  );
}
