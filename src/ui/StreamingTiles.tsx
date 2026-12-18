/**
 * Streaming status as tiles (camera model › Status, channel › Status): one tile per channel,
 * grouped under its board; one row per virtual channel with fps, a one-minute trend line, frames,
 * size, bit rate and dropped frames. The state of a tile (Streaming / Dropping frames / No data /
 * Not connected) comes from core/streamTiles.ts. "Table" shows the previous tree view.
 */
import { useState, type ReactNode } from "react";
import type { CNode } from "../core/model";
import {
  STATE_LABEL, ageSeconds, channelState, countStates, groupDigits, recentDrops, sparkPoints,
  type ChannelLive, type TileState,
} from "../core/streamTiles";
import { Icon } from "./icons";

export interface TileChannel {
  node: CNode;
  /** Channel Name: the key of the live data */
  name: string;
  /** as in the tree, e.g. "SI0 – Front" */
  label: string;
  /** its virtual channel nodes (Show image opens the first) */
  vcs: CNode[];
}

export type TileTarget = "status" | "image" | "frameErrors";

interface Props {
  /** "board1 · PXIe-1487 · RIO0" */
  board: string;
  channels: TileChannel[];
  live: Record<string, ChannelLive>;
  now: number;
  /** opens a page: the channel's Status, its first VC's Image Display, the camera model's Frame errors */
  onOpen?: (target: TileTarget, ch: TileChannel) => void;
  /** Connect on a tile that has no data */
  onConnect?: (ch: TileChannel) => void;
  /** the channel Status page: one tile, no summary, no board heading */
  single?: boolean;
  /** the previous tree view, for "Table" */
  table: ReactNode;
  testId?: string;
}

const VIEW_KEY = "vision-studio.streaming-view";
function savedView(): "tiles" | "table" {
  try { return localStorage.getItem(VIEW_KEY) === "table" ? "table" : "tiles"; } catch { return "tiles"; }
}

const PILL_ICON: Record<TileState, string> = { streaming: "●", dropping: "▲", nodata: "○", off: "" };

export function StreamingTiles({ board, channels, live, now, onOpen, onConnect, single, table, testId }: Props) {
  const [view, setView] = useState<"tiles" | "table">(savedView);
  const pick = (v: "tiles" | "table") => { setView(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode: not remembered */ } };
  const states = channels.map((c) => channelState(live[c.name], now));
  const counts = countStates(states);

  return (
    <div className="stiles" data-testid={testId} data-view={view}>
      <div className="stiles-bar">
        {!single && view === "tiles" && (
          <div className="stiles-summary" data-testid="stiles-summary">
            <span className="stiles-count"><b>{channels.length}</b> channel{channels.length === 1 ? "" : "s"}</span>
            {counts.streaming > 0 && <span className="stiles-count st-streaming"><b>{counts.streaming}</b> streaming</span>}
            {counts.dropping > 0 && <span className="stiles-count st-dropping"><b>{counts.dropping}</b> dropping frames</span>}
            {counts.nodata > 0 && <span className="stiles-count st-nodata"><b>{counts.nodata}</b> no data</span>}
            {counts.off > 0 && <span className="stiles-count st-off"><b>{counts.off}</b> not connected</span>}
          </div>
        )}
        <span className="spacer" />
        <div className="seg" role="group" aria-label="Streaming status view">
          <button className={view === "tiles" ? "on" : ""} aria-pressed={view === "tiles"} onClick={() => pick("tiles")}>Tiles</button>
          <button className={view === "table" ? "on" : ""} aria-pressed={view === "table"} onClick={() => pick("table")}>Table</button>
        </div>
      </div>
      {view === "table" ? table : (
        <>
          {!single && <div className="stiles-board">{board}</div>}
          {channels.length === 0 && <div className="muted small">This camera model has no channels.</div>}
          <div className={`stiles-grid ${single ? "single" : ""}`}>
            {channels.map((c, i) => (
              <Tile key={c.node.id} ch={c} data={live[c.name]} state={states[i]} now={now} single={single} onOpen={onOpen} onConnect={onConnect} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Tile({ ch, data, state, now, single, onOpen, onConnect }: {
  ch: TileChannel; data: ChannelLive | undefined; state: TileState; now: number; single?: boolean;
  onOpen?: Props["onOpen"]; onConnect?: Props["onConnect"];
}) {
  const quiet = state === "nodata" || state === "off";
  const pill = state === "nodata" && data ? `${STATE_LABEL.nodata} · ${ageSeconds(data.at, now)} s` : STATE_LABEL[state];
  const drops = (data?.frames ?? []).reduce((n, f) => n + recentDrops(data?.history?.[String(f.vc)], now), 0);
  return (
    <article className={`stile st-${state}`} data-channel={ch.name} data-state={state} aria-label={`${ch.label}: ${pill}`}>
      <header className="stile-head">
        <b className="stile-name">{ch.label}</b>
        <span className={`stile-pill st-${state}`} data-testid="tile-state">{PILL_ICON[state] && <span aria-hidden="true">{PILL_ICON[state]} </span>}{pill}</span>
      </header>
      {state === "off" ? (
        <p className="stile-note">No frame information since Start.</p>
      ) : (
        <div className="stile-vcs">
          {data!.frames.length === 0 && <p className="stile-note">The backend sent no virtual channels for this channel.</p>}
          {data!.frames.map((f) => {
            const key = String(f.vc);
            const dropped = recentDrops(data!.history?.[key], now) > 0;
            const pts = quiet ? "" : sparkPoints(data!.history?.[key], now, 96, 26);
            return (
              <div key={key} className={`stile-vc ${dropped ? "dropping" : ""}`} data-vc={key}>
                <div className="stile-fps">
                  <span className="stile-vcname">VC{key}</span>
                  <span className="stile-big mono" data-field="fps">{quiet || f.fps === null ? "–" : f.fps.toFixed(2)}</span>
                  <span className="muted">fps</span>
                  {pts && (
                    <svg className="stile-spark" width="96" height="26" viewBox="0 0 96 26" role="img"
                      aria-label={`Frame rate of VC${key} over the last minute`}>
                      <polyline points={pts} fill="none" strokeWidth="2" />
                    </svg>
                  )}
                </div>
                <dl className="stile-vals">
                  <div><dt>Frames</dt><dd className="mono" data-field="frameCounter">{groupDigits(f.frameCounter)}</dd></div>
                  <div><dt>Size</dt><dd className="mono" data-field="size">{f.imageWidth ?? "–"}×{f.imageHeight ?? "–"}</dd></div>
                  <div><dt>Bit rate</dt><dd className="mono" data-field="bitRate">{quiet || f.bitRate === null ? "–" : `${f.bitRate.toFixed(2)} Gb/s`}</dd></div>
                  <div className={dropped ? "warn" : ""}><dt>Dropped</dt><dd className="mono" data-field="frameDrops">{groupDigits(f.frameDrops)}</dd></div>
                </dl>
              </div>
            );
          })}
        </div>
      )}
      {state === "dropping" && <p className="stile-note">{drops} frame{drops === 1 ? "" : "s"} dropped in the last 10 s.</p>}
      {state === "nodata" && data && <p className="stile-note">No frame information for {ageSeconds(data.at, now)} s. Last values shown greyed.</p>}
      {(onOpen || onConnect) && (
        <div className="stile-actions">
          {quiet && onConnect && !single && (
            <button className="btn btn-sm btn-primary" onClick={() => onConnect(ch)}><Icon name="link" size={13} />Connect</button>
          )}
          {!quiet && ch.vcs.length > 0 && onOpen && (
            <button className="btn btn-sm" onClick={() => onOpen("image", ch)}><Icon name="image" size={13} />Show image</button>
          )}
          {state === "dropping" && onOpen && (
            <button className="btn btn-sm" onClick={() => onOpen("frameErrors", ch)}><Icon name="alert" size={13} />Frame errors</button>
          )}
          {!single && state !== "dropping" && onOpen && (
            <button className="btn btn-sm" onClick={() => onOpen("status", ch)}><Icon name="activity" size={13} />Channel status</button>
          )}
        </div>
      )}
    </article>
  );
}
