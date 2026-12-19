/**
 * Frame Analysis Worker as tiles (camera model tab: all its channels; Frame Analysis Worker node:
 * its channel). One tile per channel with the errors of the last fetch: a pill (No errors / N errors
 * / Failed / Not fetched), the errors by type with their count and last time, and the newest
 * entries (Show all expands the full list). The fetch bar above is unchanged; "Table" shows the
 * previous table of all channels.
 */
import { useState } from "react";
import { channelFailure, localTime, localTimestamp, summarizeChannel, type FrameErrorRow } from "../core/frameErrors";
import { Icon } from "./icons";

export interface ErrorTileChannel { name: string; label: string }

type ErrState = "none" | "ok" | "errors" | "failed";
const LATEST = 5;

export function FrameErrorTiles({ channels, rows, failures, fetched }: {
  channels: ErrorTileChannel[];
  /** all channels, newest first; null before the first fetch (or after Clear) */
  rows: FrameErrorRow[] | null;
  failures: string[];
  fetched: boolean;
}) {
  const tiles = channels.map((c) => {
    const failure = channelFailure(failures, c.name);
    const sum = summarizeChannel(rows ?? [], c.name);
    const state: ErrState = failure ? "failed" : !fetched ? "none" : sum.count ? "errors" : "ok";
    return { c, failure, sum, state };
  });
  const n = (s: ErrState) => tiles.filter((t) => t.state === s).length;
  const total = tiles.reduce((a, t) => a + t.sum.count, 0);
  return (
    <div className="stiles" data-testid="frame-error-tiles">
      {fetched && channels.length > 1 && (
        <div className="stiles-summary" data-testid="ftiles-summary">
          <span className="stiles-count"><b>{channels.length}</b> channels</span>
          {n("errors") > 0 && <span className="stiles-count st-errors"><b>{n("errors")}</b> with errors · {total.toLocaleString()} in all</span>}
          {n("ok") > 0 && <span className="stiles-count st-streaming"><b>{n("ok")}</b> without errors</span>}
          {n("failed") > 0 && <span className="stiles-count st-errors"><b>{n("failed")}</b> failed</span>}
        </div>
      )}
      <div className={`stiles-grid ${channels.length === 1 ? "single" : ""}`}>
        {tiles.map((t) => <ErrorTile key={t.c.name} {...t} />)}
      </div>
    </div>
  );
}

function ErrorTile({ c, failure, sum, state }: { c: ErrorTileChannel; failure: string | null; sum: ReturnType<typeof summarizeChannel>; state: ErrState }) {
  const [all, setAll] = useState(false);
  const pill = state === "failed" ? "Failed" : state === "none" ? "Not fetched" : state === "ok" ? "No errors"
    : `${sum.count.toLocaleString()} error${sum.count === 1 ? "" : "s"}`;
  const shown = all ? sum.rows : sum.rows.slice(0, LATEST);
  return (
    <article className={`stile ftile ft-${state}`} data-channel={c.name} data-state={state} aria-label={`${c.label}: ${pill}`}>
      <header className="stile-head">
        <b className="stile-name">{c.label}</b>
        <span className={`stile-pill ft-${state}`} data-testid="ftile-state">
          {state === "ok" && <span aria-hidden="true">● </span>}{(state === "errors" || state === "failed") && <span aria-hidden="true">▲ </span>}{pill}
        </span>
      </header>
      {state === "none" && <p className="stile-note">Press Fetch to load the frame errors.</p>}
      {state === "ok" && <p className="stile-note">No frame errors reported.</p>}
      {state === "failed" && <p className="stile-note ftile-fail" role="alert"><Icon name="warning" size={14} />{failure}</p>}
      {state === "errors" && (
        <>
          <ul className="ftile-types" aria-label="Errors by type">
            {sum.types.map((t) => (
              <li key={t.type} data-type={t.type}>
                <span className="ftile-type">{t.type}</span>
                <span className="ftile-count mono">×{t.count.toLocaleString()}</span>
                <span className="ftile-last muted" title={localTimestamp(t.latest)}>last {localTime(t.latest)}</span>
              </li>
            ))}
          </ul>
          <div className="ftile-latest">
            <div className="ftile-h">{all ? "All entries" : "Latest"}</div>
            <ol className={all ? "all" : ""}>
              {shown.map((r, i) => (
                <li key={i}><span className="mono muted" title={localTimestamp(r)}>{localTime(r)}</span><span>{r.error}</span></li>
              ))}
            </ol>
            {sum.count > LATEST && (
              <button className="link-btn" onClick={() => setAll(!all)} aria-expanded={all}>
                {all ? "Show fewer" : `Show all ${sum.count.toLocaleString()}`}
              </button>
            )}
          </div>
        </>
      )}
    </article>
  );
}
