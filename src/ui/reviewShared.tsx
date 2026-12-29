/** What the Review tabs share: one query to the Rust core, the chosen channel, names and small tables. */
import { useEffect, useState } from "react";
import { reviewCall } from "../platform";
import { Icon } from "./icons";

export type Json = Record<string, unknown>;
/** One stream of a run: a channel of a camera model; `vc` only when the channel sends several. */
export interface Stream { model: string; channel: string; vc?: number | null }
/** The chosen camera model and channel; "" = all. */
export interface Pick { model: string; channel: string }
/** A place in a run to jump to: a failure, or a moment in the frame charts. */
export interface Target extends Stream { to: "failures" | "frames"; time?: string; ms: number; name: string }
export interface Table { columns: string[]; rows: unknown[][]; total?: number }

export const I2C_RECORDS = [["I2C_RegisterMonitor", "Register monitoring"], ["I2C_Error_Count", "Error counters"], ["I2C_Temperature", "Temperature"],
  ["I2C_Transaction", "Transactions"]] as const;
export const RECORD_TEXT: Record<string, string> = { Frame_Measurement: "Frame", I2C_RegisterMonitor: "Register", I2C_Error_Count: "Error counter", I2C_Temperature: "Temperature" };

export const inPick = (c: { model?: unknown; channel?: unknown }, p: Pick) => (!p.model || c.model === p.model) && (!p.channel || c.channel === p.channel);
/** "Front", with several camera models "SVC1 › Front", with several VCs "Front VC1". */
export const streamLabel = (c: { model?: unknown; channel?: unknown; vc?: unknown }, several: boolean) =>
  `${several && c.model ? `${String(c.model)} › ` : ""}${String(c.channel ?? "") || "(no name)"}${typeof c.vc === "number" ? ` VC${c.vc}` : ""}`;

/** DuckDB's epoch_ms of a local timestamp without zone: shown as written (UTC fields) */
export const clock = (ms: number, fine = false) => new Date(ms).toISOString().slice(11, fine ? 23 : 19);
export const cell = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : String(v));

/**
 * One Review query, loaded when the tab opens (again when `deps` change). Until the new answer is there, `data` is
 * the earlier one and `stale` is true: a chart may keep it, what belongs to one failure must not.
 */
export function useQuery<T>(op: string, args: Json, deps: unknown[], skip = false): { data: T | null; error: string; loading: boolean; stale: boolean } {
  const key = JSON.stringify([op, ...deps]);
  const [st, setSt] = useState<{ key: string; data: T | null; error: string }>({ key: "", data: null, error: "" });
  useEffect(() => {
    if (skip) return;
    let live = true;
    reviewCall<T>(op, args).then((data) => live && setSt({ key, data, error: "" }), (e) => live && setSt({ key, data: null, error: (e as Error).message }));
    return () => { live = false; };
  }, [key, skip]); // eslint-disable-line react-hooks/exhaustive-deps
  const waiting = !skip && st.key !== key;
  return { data: skip ? null : st.data, error: waiting ? "" : st.error, loading: waiting, stale: waiting };
}

export function Loading({ error, loading }: { error: string; loading: boolean }) {
  if (error) return <div className="review-error" role="alert">{error}</div>;
  return loading ? <p className="muted small"><Icon name="spinner" size={13} className="spin" /> Reading the log…</p> : null;
}

/** A query's table. Its column "bad" marks failed rows and is not shown; `hide` leaves out more. */
export function DataTable({ table, testid, hide = [] }: { table: Table; testid?: string; hide?: string[] }) {
  const bad = table.columns.indexOf("bad");
  const cols = table.columns.map((c, i) => ({ c, i })).filter(({ c }) => c !== "bad" && !hide.includes(c));
  return (
    <div className="review-scroll">
      <table className="review-table" data-testid={testid}>
        <thead><tr>{cols.map(({ c }) => <th key={c}>{c.replace(/_/g, " ")}</th>)}</tr></thead>
        <tbody>{table.rows.map((r, n) => <tr key={n} className={bad >= 0 && r[bad] ? "bad" : ""}>{cols.map(({ c, i }) => <td key={c}>{cell(r[i])}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
