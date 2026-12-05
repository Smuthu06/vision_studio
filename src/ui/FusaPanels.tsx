/**
 * Reaction FuSa (tester camera model › Reaction FuSa):
 *  - editing: the camera model's reaction analysis rules from the project, read-only
 *  - Run mode: choose a rule and a channel, Check FuSa (vision.channel.fusaCheck)
 */
import type { Json } from "../core/schema";
import type { FusaResult } from "../core/fusa";
import { Icon } from "./icons";

export interface FusaState {
  /** the chosen rule (its index in the list) and channel */
  rule: number;
  channel: string;
  busy: boolean;
  result: FusaResult | null;
}
export const newFusa = (): FusaState => ({ rule: 0, channel: "", busy: false, result: null });

const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));
const part = (r: Json | undefined, k: "trigger" | "expectation") => (r && typeof r[k] === "object" && r[k] ? r[k] as Json : {});

/** Editing: the rules as saved (from the project), read-only. */
export function FusaRulesSection({ rules, fromProject }: { rules: Json[]; fromProject: boolean }) {
  return (
    <section className="card card-flush">
      <h3 className="card-title fusa-card-title">Reaction analysis rules
        <span className="muted small">{fromProject ? "from the project's Fault Injection › Reaction Analysis – edit them there" : "as saved in this file (project not loaded)"}</span>
      </h3>
      {rules.length === 0 ? <p className="muted fusa-empty">No reaction analysis rules.</p> : (
        <div className="fusa-table" role="table" aria-label="Reaction analysis rules">
          <div className="fusa-row head" role="row">
            {["Name", "Description", "Trigger", "Expectation", "Timeout (ms)"].map((h) => <span key={h} role="columnheader">{h}</span>)}
          </div>
          {rules.map((r, i) => {
            const t = part(r, "trigger"), e = part(r, "expectation");
            return (
              <div className="fusa-row" role="row" key={i}>
                <span role="cell"><b>{str(r.faultName)}</b></span>
                <span role="cell">{str(r.description)}</span>
                <span role="cell">{str(t.source_worker)} · {str(t.parameter_name)} {str(t.operator)} <code>{str(t.value)}</code></span>
                <span role="cell">{str(e.source_worker)} · {str(e.parameter_name)} {str(e.operator)} <code>{str(e.value)}</code></span>
                <span role="cell">{str(e.timeout_ms)}</span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function RO({ label, value, multiline = false, center = false, scope = "" }: { label: string; value: unknown; multiline?: boolean; center?: boolean; scope?: string }) {
  const id = `fusa-${scope}${label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <label className="run-field fusa-field" htmlFor={id}>
      <span className="run-field-label">{label}</span>
      {multiline
        ? <textarea id={id} className="run-input fusa-ro" readOnly rows={5} value={str(value)} />
        : <input id={id} className={`run-input fusa-ro ${center ? "center" : ""}`} readOnly value={str(value)} />}
    </label>
  );
}

/** Run mode: one rule on one channel. */
export function FusaPage({ rules, channels, state, onState, onCheck, subject }: {
  rules: Json[];
  channels: string[];
  state: FusaState;
  onState: (patch: Partial<FusaState>) => void;
  onCheck: () => void;
  /** the subject as sent, for the tooltip */
  subject: string;
}) {
  const rule = rules[state.rule] as Json | undefined;
  const channel = channels.includes(state.channel) ? state.channel : channels[0] ?? "";
  const t = part(rule, "trigger"), e = part(rule, "expectation");
  const r = state.result;
  const verdict = r?.pass === true ? "pass" : r?.pass === false ? "fail" : "unknown";
  return (
    <div className="run-status fusa-page" data-testid="fusa">
      <section className="card run-card">
        <div className="fusa-select">
          <label className="run-field">
            <span className="run-field-label">Reaction Rules (FuSa)</span>
            <select className="run-input" aria-label="Reaction rule" value={rule ? state.rule : ""} disabled={state.busy || !rules.length}
              onChange={(ev) => onState({ rule: Number(ev.target.value), result: null })}>
              {!rules.length && <option value="">No reaction analysis rules</option>}
              {rules.map((x, i) => <option key={i} value={i}>{str(x.faultName) || `Rule ${i + 1}`}</option>)}
            </select>
          </label>
          <label className="run-field">
            <span className="run-field-label">Channel</span>
            <select className="run-input" aria-label="Channel" value={channel} disabled={state.busy || !channels.length}
              onChange={(ev) => onState({ channel: ev.target.value, result: null })}>
              {!channels.length && <option value="">No channels</option>}
              {channels.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </div>
      </section>

      {rule && <section className="card run-card">
        <h3 className="card-title">Selected Reaction Analysis</h3>
        <div className="fusa-grid">
          <RO label="Name" value={rule.faultName} />
          <RO label="Description" value={rule.description} />
        </div>
        <div className="fusa-cols">
          <fieldset className="fusa-group">
            <legend>Trigger</legend>
            <RO scope="t-" label="Source Worker" value={t.source_worker} />
            <RO scope="t-" label="Parameter Name" value={t.parameter_name} />
            <RO scope="t-" label="Operator" value={t.operator} />
            <RO scope="t-" label="Comparison Value" value={t.value} />
            <RO scope="t-" label="Trigger Data (For I2C Trigger)" value={t.trigger_data} multiline />
          </fieldset>
          <fieldset className="fusa-group">
            <legend>Expectations</legend>
            <RO scope="e-" label="Source Worker" value={e.source_worker} />
            <RO scope="e-" label="Parameter Name" value={e.parameter_name} />
            <RO scope="e-" label="Operator" value={e.operator} />
            <RO scope="e-" label="Comparison Value" value={e.value} />
            <RO scope="e-" label="Timeout (ms)" value={e.timeout_ms} center />
            <div className="fusa-verdict">
              <span className="run-field-label">Pass_Fail</span>
              <span className={`fusa-lamp ${verdict}`} data-testid="fusa-verdict" role="img"
                aria-label={verdict === "pass" ? "Passed" : verdict === "fail" ? "Failed" : "Not checked"}>
                <Icon name={verdict === "pass" ? "check" : verdict === "fail" ? "x" : "help"} size={30} />
              </span>
            </div>
          </fieldset>
        </div>
      </section>}

      <section className="card run-card">
        <div className="fusa-run">
          <label className="run-field fusa-time">
            <span className="run-field-label">Time taken for Reaction (FuSa Time ms)</span>
            <input className="run-input num" readOnly aria-label="FuSa time in ms" data-testid="fusa-time" value={r?.time ?? (r ? "–" : 0)} />
          </label>
          <button className="btn btn-primary run-exec" disabled={state.busy || !rule || !channel} aria-busy={state.busy} onClick={onCheck}
            title={`Check this rule on ${channel || "the channel"} (${subject})`} data-testid="fusa-check">
            <Icon name={state.busy ? "spinner" : "check"} size={15} className={state.busy ? "spin" : undefined} />Check FuSa
          </button>
        </div>
        <label className="run-field">
          <span className="run-field-label">Status</span>
          <input className={`run-input fusa-ro fusa-status ${verdict}`} readOnly aria-label="FuSa status" data-testid="fusa-status"
            value={state.busy ? "Checking…" : r ? [r.status || r.message, r.data && `data ${r.data}`, new Date(r.at).toLocaleTimeString()].filter(Boolean).join(" · ") : ""} />
        </label>
      </section>
    </div>
  );
}
