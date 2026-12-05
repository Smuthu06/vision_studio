/**
 * Fault Injection (tester camera model › Fault Injection, PassthroughMode):
 *  - editing: the embedded line / I2C faults of the camera model from the project, read-only
 *  - Run mode: Embedded Line Injection – choose one fault, Enable / Disable
 *              I2C Injection – tick one or more faults, Enable / Disable them together
 */
import type { Json } from "../core/schema";
import { elFaultFields, i2cFaultFields, type FaultField } from "../core/faultInjection";
import { Icon } from "./icons";

export interface FaultResult { ok: boolean; enable: boolean; message: string; at: number }
export interface FaultRunState {
  /** Embedded line: the chosen fault (index). I2C: the ticked faults (indices). */
  chosen: number[];
  busy: boolean;
  /** names of the faults enabled on the bench (after a successful Enable) */
  active: string[];
  result: FaultResult | null;
}
export const newFaultRun = (): FaultRunState => ({ chosen: [], busy: false, active: [], result: null });

const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));
const nameOf = (f: Json | undefined, i: number, kind: string) => str(f?.faultName) || `${kind} fault ${i + 1}`;

/** Editing: the faults as configured in the project, read-only. */
export function FaultListSection({ kind, faults, fromProject }: { kind: "el" | "i2c"; faults: Json[]; fromProject: boolean }) {
  const fields = kind === "el" ? elFaultFields : i2cFaultFields;
  const cols = kind === "el" ? ["Virtual Channel", "Data Identifier", "Line Number", "Position", "Length", "Fault Values", "Operation"]
    : ["Slave Address", "Register Address", "Command Type", "Fault Values", "Intercept Attempt"];
  return (
    <section className="card card-flush">
      <h3 className="card-title fusa-card-title">{kind === "el" ? "Embedded line faults" : "I2C faults"}
        <span className="muted small">{fromProject ? "from the project's Fault Injection › Passthrough Faults – edit them there" : "the project file is not loaded"}</span>
      </h3>
      {faults.length === 0 ? <p className="muted fusa-empty">No {kind === "el" ? "embedded line" : "I2C"} faults in the project.</p> : (
        <div className="fi-table" role="table" aria-label={kind === "el" ? "Embedded line faults" : "I2C faults"}
          style={{ gridTemplateColumns: `minmax(160px, 1.4fr) repeat(${cols.length}, minmax(70px, 1fr))` }}>
          <div className="fi-row head" role="row">
            {["Fault Name", ...cols].map((h) => <span key={h} role="columnheader">{h}</span>)}
          </div>
          {faults.map((f, i) => {
            const v = Object.fromEntries(fields(f).map((x) => [x.label, x.value]));
            return (
              <div className="fi-row" role="row" key={i}>
                <span role="cell"><b>{nameOf(f, i, kind === "el" ? "EL" : "I2C")}</b>{f.description ? <span className="muted small fi-desc">{str(f.description)}</span> : null}</span>
                {cols.map((c) => <span role="cell" key={c}><code>{v[c]}</code></span>)}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function Fields({ fields }: { fields: FaultField[] }) {
  return (
    <dl className="fi-fields">
      {fields.map((x) => (
        <div key={x.label} className={`fi-field ${x.wide ? "wide" : ""}`}>
          <dt>{x.label}</dt><dd><code>{x.value || "–"}</code></dd>
        </div>
      ))}
    </dl>
  );
}

function ActionBar({ count, noun, state, canEnable, onEnable, onDisable, subject }: {
  count: number; noun: string; state: FaultRunState; canEnable: boolean;
  onEnable: () => void; onDisable: () => void; subject: string;
}) {
  const r = state.result;
  const active = state.active.length > 0;
  return (
    <section className="card run-card fi-actions">
      <div className="fi-state">
        <span className={`fi-pill ${active ? "on" : ""}`} data-testid="fault-state">
          <Icon name={active ? "bolt" : "x"} size={13} />{active ? `${state.active.length} ${noun}${state.active.length > 1 ? "s" : ""} enabled` : "No fault enabled"}
        </span>
        {r && <span className={`fi-result ${r.ok ? "ok" : "err"}`} data-testid="fault-result">
          {r.ok ? (r.enable ? "Enabled" : "Disabled") : `${r.enable ? "Enable" : "Disable"} failed: ${r.message}`} · {new Date(r.at).toLocaleTimeString()}
        </span>}
      </div>
      <div className="fi-buttons">
        <button className="btn" disabled={state.busy || !active} onClick={onDisable} data-testid="fault-disable"
          title={`Switch the enabled fault(s) off again (${subject}, enableFault false)`}>
          <Icon name="x" size={15} />Disable
        </button>
        <button className="btn btn-primary run-exec" disabled={state.busy || !canEnable} aria-busy={state.busy} onClick={onEnable} data-testid="fault-enable"
          title={`${subject}, enableFault true`}>
          <Icon name={state.busy ? "spinner" : "bolt"} size={15} className={state.busy ? "spin" : undefined} />
          {count > 1 ? `Enable ${count} Faults` : `Enable ${noun === "I2C fault" && count === 0 ? "Faults" : "Fault"}`}
        </button>
      </div>
    </section>
  );
}

/** Run mode › Embedded Line Injection: one fault at a time. */
export function ElFaultPage({ faults, state, onState, onEnable, subject }: {
  faults: Json[]; state: FaultRunState; onState: (p: Partial<FaultRunState>) => void;
  onEnable: (enable: boolean) => void; subject: string;
}) {
  const i = state.chosen[0] ?? 0;
  const f = faults[i] as Json | undefined;
  return (
    <div className="run-status fi-page" data-testid="el-fault">
      <section className="card run-card">
        <label className="run-field">
          <span className="run-field-label">Embedded Line Fault</span>
          <select className="run-input" aria-label="Embedded line fault" value={f ? i : ""} disabled={state.busy || !faults.length}
            onChange={(e) => onState({ chosen: [Number(e.target.value)], result: null })}>
            {!faults.length && <option value="">No embedded line faults in the project</option>}
            {faults.map((x, k) => <option key={k} value={k}>{nameOf(x, k, "EL")}{state.active.includes(str(x.faultName)) ? "  (enabled)" : ""}</option>)}
          </select>
        </label>
      </section>
      {f && <section className="card run-card fi-card">
        <h3 className="card-title fi-title"><Icon name="bolt" size={16} />{nameOf(f, i, "EL")}
          {state.active.includes(str(f.faultName)) && <span className="fi-tag">enabled</span>}</h3>
        {f.description ? <p className="muted fi-description">{str(f.description)}</p> : null}
        <Fields fields={elFaultFields(f)} />
      </section>}
      <ActionBar count={f ? 1 : 0} noun="EL fault" state={state} canEnable={!!f} subject={subject}
        onEnable={() => onEnable(true)} onDisable={() => onEnable(false)} />
    </div>
  );
}

/** Run mode › I2C Injection: tick the faults, enable them together. */
export function I2cFaultPage({ faults, state, onState, onEnable, subject }: {
  faults: Json[]; state: FaultRunState; onState: (p: Partial<FaultRunState>) => void;
  onEnable: (enable: boolean) => void; subject: string;
}) {
  const chosen = state.chosen.filter((k) => k < faults.length);
  const all = faults.length > 0 && chosen.length === faults.length;
  const toggle = (k: number) => onState({ chosen: chosen.includes(k) ? chosen.filter((x) => x !== k) : [...chosen, k].sort((a, b) => a - b), result: null });
  return (
    <div className="run-status fi-page" data-testid="i2c-fault">
      <section className="card card-flush">
        <h3 className="card-title fusa-card-title">I2C Faults
          <span className="muted small">{chosen.length} of {faults.length} selected</span>
          {faults.length > 0 && <button className="btn btn-ghost btn-sm fi-all" disabled={state.busy}
            onClick={() => onState({ chosen: all ? [] : faults.map((_, k) => k), result: null })}>{all ? "Clear selection" : "Select all"}</button>}
        </h3>
        {faults.length === 0 ? <p className="muted fusa-empty">No I2C faults in the project.</p> : (
          <ul className="fi-list" aria-label="I2C faults">
            {faults.map((f, k) => {
              const on = state.active.includes(str(f.faultName));
              return (
                <li key={k}>
                  <label className={`fi-item ${chosen.includes(k) ? "sel" : ""}`}>
                    <input type="checkbox" checked={chosen.includes(k)} disabled={state.busy} onChange={() => toggle(k)} />
                    <span className="fi-item-name">{nameOf(f, k, "I2C")}{on && <span className="fi-tag">enabled</span>}</span>
                    <span className="muted small fi-item-sum">reg <code>{str(f.registerAdress)}</code> ← <code>{str(f.faultValues)}</code>{f.description ? ` · ${str(f.description)}` : ""}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {chosen.length > 0 && <>
        <h3 className="fi-section">Faults Selected</h3>
        <div className="fi-cards">
          {chosen.map((k) => {
            const f = faults[k];
            return (
              <section className="card run-card fi-card" key={k}>
                <h3 className="card-title fi-title"><Icon name="bolt" size={16} />{nameOf(f, k, "I2C")}
                  {state.active.includes(str(f.faultName)) && <span className="fi-tag">enabled</span>}</h3>
                {f.description ? <p className="muted fi-description">{str(f.description)}</p> : null}
                <Fields fields={i2cFaultFields(f)} />
              </section>
            );
          })}
        </div>
      </>}
      <ActionBar count={chosen.length} noun="I2C fault" state={state} canEnable={chosen.length > 0} subject={subject}
        onEnable={() => onEnable(true)} onDisable={() => onEnable(false)} />
    </div>
  );
}
