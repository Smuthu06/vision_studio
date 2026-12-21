/**
 * Open bench › channel picker: shown right after Start, and again from "Show channels" on the
 * camera wall. Up to 4 channels from any camera models; a preview shows how the screen is split.
 * Confirming sends vision.channel.selection (one request per camera model, see channelWall.ts).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  MAX_WALL_CHANNELS, parseWallKey, selectionRequests, toggleWall, wallLayout,
} from "../core/channelWall";
import { STATE_LABEL, type TileState } from "../core/streamTiles";
import { Icon } from "./icons";

export interface PickerChannel {
  /** "<cameraModel>/<channel>" */
  key: string;
  /** Channel Name, as on the wire */
  channel: string;
  /** as in the tree, e.g. "SI0 – Front" */
  label: string;
  state: TileState;
}
export interface PickerModel {
  name: string;
  /** test mode, e.g. PassthroughMode */
  mode: string;
  channels: PickerChannel[];
}

export function ChannelPicker({ models, initial, shown, remember: rememberInit, subject, sending, error, first, onConfirm, onCancel }: {
  models: PickerModel[];
  /** the selection to start from */
  initial: string[];
  /** what the wall shows now (what the backend was last told); [] right after Start */
  shown: string[];
  remember: boolean;
  /** vision.channel.selection as on the wire (topic prefix) */
  subject: string;
  sending: boolean;
  error: string;
  /** right after Start: "Not now" instead of "Cancel" */
  first: boolean;
  onConfirm: (selection: string[], remember: boolean) => void;
  onCancel: () => void;
}) {
  const [sel, setSel] = useState<string[]>(initial);
  const [remember, setRemember] = useState(rememberInit);
  const full = sel.length >= MAX_WALL_CHANNELS;
  const layout = wallLayout(sel.length);
  const labels = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of models) for (const c of g.channels) m.set(c.key, `${g.name} · ${c.channel}`);
    return m;
  }, [models]);
  const requests = selectionRequests(shown, sel);
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { okRef.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !sending) { e.preventDefault(); onCancel(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, sending]);
  const n = sel.length;
  const total = models.reduce((a, g) => a + g.channels.length, 0);

  return (
    <div className="modal-backdrop picker-backdrop">
      <div className="modal channel-picker" role="dialog" aria-modal="true" aria-labelledby="picker-title" data-testid="channel-picker">
        <div className="picker-head">
          <div className="picker-titles">
            <div className="picker-kicker">{first ? "Open bench · before the camera wall" : "Open bench · camera wall"}</div>
            <h2 id="picker-title">Which cameras do you want to watch?</h2>
            <p>Pick up to {MAX_WALL_CHANNELS} channels, from any camera model. You can change this at any time with <b>Show channels</b>.</p>
          </div>
          <div className="picker-count" aria-live="polite">
            <span className={full ? "full" : ""} data-testid="picker-count">{n}</span><span className="of"> / {MAX_WALL_CHANNELS}</span>
            <div className="muted">channels chosen</div>
          </div>
        </div>

        <div className="picker-body">
          <section className="picker-choices" aria-label="Channels">
            {total === 0 && <p className="muted">This tester has no channels to show.</p>}
            {models.map((g) => {
              const picked = g.channels.filter((c) => sel.includes(c.key)).length;
              return (
                <div className="picker-model" key={g.name}>
                  <div className="picker-model-head"><b>{g.name}</b><span className="muted">{g.mode}</span><span className="spacer" />
                    {picked > 0 && <span className="muted">{picked} chosen</span>}</div>
                  <div className="picker-grid">
                    {g.channels.map((c) => {
                      const on = sel.includes(c.key);
                      const disabled = !on && full;
                      return (
                        <button key={c.key} type="button" className={`picker-ch ${on ? "on" : ""}`} aria-pressed={on} disabled={disabled}
                          data-testid={`pick-${c.key}`} title={disabled ? `${MAX_WALL_CHANNELS} channels is the most the screen shows – untick one first` : undefined}
                          onClick={() => setSel((s) => toggleWall(s, c.key).selection)}>
                          <span className="picker-box">{on && <Icon name="check" size={13} strokeWidth={3} />}</span>
                          <span className="picker-ch-text"><b>{c.channel}</b><span className="muted">{c.label}</span></span>
                          <span className={`picker-state st-${c.state}`}><span className="dot" />{STATE_LABEL[c.state]}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {full && <div className="picker-note" role="status">{MAX_WALL_CHANNELS} channels is the most the screen shows. Untick one to choose another.</div>}
          </section>

          <section className="picker-preview" aria-label="Screen preview">
            <div className="picker-preview-head"><b>Your screen</b><span className="spacer" /><span className="pill" data-testid="picker-layout">{layout.name}</span></div>
            <div className="wall-mini" style={{ gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))` }} data-testid="picker-preview">
              {Array.from({ length: layout.slots }, (_, i) => {
                const k = sel[i];
                if (k) return <div key={i} className="mini-tile on"><span>{labels.get(k) ?? parseWallKey(k)?.channel ?? k}</span></div>;
                return n === 0
                  ? <div key={i} className="mini-tile none"><span>Choose at least one channel</span></div>
                  : <div key={i} className="mini-tile empty" data-testid="mini-empty"><Icon name="warning" size={16} /><span>No channel chosen</span><small>This space stays empty</small></div>;
              })}
            </div>
            <p className="muted small">1 channel fills the screen, 2 sit side by side, 3 or 4 use a 2 × 2 grid.</p>
            {n > 1 && <p className="picker-note small" data-testid="picker-one-live">For now the backend writes one live image: the first channel is shown live,
              the others show their frame information. Choose one channel for the full live view.</p>}
            <pre className="picker-payload" aria-label="Requests that will be sent">{requests.length
              ? requests.map((r) => `${subject}  ${JSON.stringify(r)}`).join("\n")
              : `${subject}  (nothing changes)`}</pre>
            {error && <div className="picker-error" role="alert"><Icon name="error" size={14} />{error}</div>}
          </section>
        </div>

        <div className="picker-foot">
          <label className="log-auto"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember for this tester</label>
          <span className="spacer" />
          <button type="button" className="btn" onClick={() => setSel([])} disabled={!n || sending}>Clear</button>
          <button type="button" className="btn" onClick={onCancel} disabled={sending}>{first ? "Not now" : "Cancel"}</button>
          <button type="button" ref={okRef} className="btn btn-primary" disabled={!n || sending} data-testid="picker-ok"
            onClick={() => onConfirm(sel, remember)}>
            {sending ? <><Icon name="spinner" size={14} className="spin" />Sending…</> : n ? `Show ${n} channel${n === 1 ? "" : "s"}` : "Choose a channel"}
          </button>
        </div>
      </div>
    </div>
  );
}
