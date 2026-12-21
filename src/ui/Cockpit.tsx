/**
 * Open bench › Cockpit: the camera wall (1, 2 or 4 tiles) and an inspector for the tile clicked:
 * power, voltage and current every 10 s, first valid frame, and a way into the Classic pages of
 * that channel.
 *
 * Live image (21 December 2026): the backend still writes ONE shared memory, the existing
 * `[image] shared_memory` (default Local\SharedImageMemory), for the virtual channel chosen with
 * vision.show.imageDisplay. So the first tile shows it live (the app switches the backend to that
 * channel) and the other tiles say they need the per-channel memory. The per-channel name
 * `<shared_memory>_<cameraModel>_<channel>` is agreed and supported by the readers (shm.rs,
 * readLiveFrame); turn it on in WallTile below once the backend writes it.
 */
import { useEffect, useRef } from "react";
import type { CNode } from "../core/model";
import { wallLayout } from "../core/channelWall";
import {
  STATE_LABEL, ageSeconds, channelState, groupDigits, recentDrops, sparkPoints, type ChannelLive,
} from "../core/streamTiles";
import type { LiveFrame } from "../core/vision";
import { Icon } from "./icons";
import { AutoMeasure, POWER_POLL_MS, PowerSwitch, usePoll, type ChannelRun, type RunCommand } from "./RunPanels";
import { useLiveImage } from "./VcPanels";

/** One channel on the wall. */
export interface WallChannel {
  key: string;
  cameraModel: string;
  channel: string;
  /** as in the tree, e.g. "SI0 – Front" */
  label: string;
  node: CNode;
  /** its first virtual channel (image size, Image Display) */
  vc: CNode | null;
  /** image sizes of that virtual channel from the tester configuration */
  sizes: Array<[number, number]>;
  live: ChannelLive | undefined;
}

interface Cmd { onCommand: (c: RunCommand) => void; busy: (c: RunCommand) => boolean }

/** Tiles redraw less often when there are more of them (the frames are full size). */
const tileEvery = (n: number) => (n <= 1 ? 33 : n === 2 ? 66 : 100);

export function Cockpit({ channels, now, selectedKey, onSelect, onPick, inspector, onClassic }: {
  channels: WallChannel[];
  now: number;
  selectedKey: string | null;
  onSelect: (key: string) => void;
  /** "Show channels": open the picker */
  onPick: () => void;
  /** the selected channel's run state and commands */
  inspector: { ch: WallChannel; state: ChannelRun; onState: (p: Partial<ChannelRun>) => void; cmd: Cmd } | null;
  /** open the Classic page of a channel: its Status, or its first VC's Image Display */
  onClassic: (target: "status" | "image", ch: WallChannel) => void;
}) {
  const layout = wallLayout(channels.length);
  const empty = Math.max(0, layout.slots - channels.length);
  return (
    <div className="cockpit" data-testid="cockpit">
      <div className="wall-area">
        <div className="wall-bar">
          <span className="muted">{channels.length
            ? `${channels.length} of 4 channels · ${layout.name}` : "No channels chosen"}</span>
          <span className="spacer" />
          <button type="button" className="btn btn-sm" onClick={onPick} data-testid="show-channels"><Icon name="grid" size={14} />Show channels</button>
        </div>
        {channels.length === 0
          ? <div className="wall-none">
              <Icon name="grid" size={28} />
              <b>Choose the channels to watch</b>
              <span className="muted">Up to 4 channels from any camera model.</span>
              <button type="button" className="btn btn-primary" onClick={onPick}>Show channels</button>
            </div>
          : <div className={`wall wall-${layout.slots}`} style={{ gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))` }} data-testid="wall">
              {channels.map((c, i) => (
                <WallTile key={c.key} ch={c} now={now} every={tileEvery(channels.length)} selected={c.key === selectedKey}
                  liveImage={i === 0} onSelect={() => onSelect(c.key)} onImage={() => onClassic("image", c)} />
              ))}
              {Array.from({ length: empty }, (_, i) => (
                <div key={`empty-${i}`} className="wall-tile wall-empty" data-testid="wall-empty" role="note">
                  <Icon name="warning" size={22} />
                  <b>No channel chosen</b>
                  <span>This space stays empty. Use Show channels to add a 4th.</span>
                </div>
              ))}
            </div>}
      </div>
      {inspector && <Inspector {...inspector} onClassic={onClassic} />}
    </div>
  );
}

function WallTile({ ch, now, every, selected, liveImage, onSelect, onImage }: {
  ch: WallChannel; now: number; every: number; selected: boolean;
  /** this tile shows the backend's (single) shared memory */
  liveImage: boolean;
  onSelect: () => void; onImage: () => void;
}) {
  const sizes = ch.sizes.length ? ch.sizes : null;
  // Per-channel shared memory <shared_memory>_<cameraModel>_<channel>: not written by the backend yet.
  // When it is, read every tile from its own memory again:
  //   const live = useLiveImage(sizes !== null, sizes, { cameraModel: ch.cameraModel, channel: ch.channel }, every);
  // and pass liveImage={true} for every tile in Cockpit above.
  const live = useLiveImage(liveImage && sizes !== null, sizes, undefined, every);
  const state = channelState(ch.live, now);
  const f = ch.live?.frames[0];
  const hist = f ? ch.live?.history?.[String(f.vc)] : undefined;
  const drops = f ? recentDrops(hist, now) : 0;
  const spark = sparkPoints(hist, now, 90, 20);
  return (
    <div className={`wall-tile st-${state} ${selected ? "selected" : ""}`} data-testid={`tile-${ch.key}`}>
      <button type="button" className="tile-hit" onClick={onSelect} onDoubleClick={onImage} aria-pressed={selected}
        aria-label={`${ch.cameraModel} ${ch.channel}: ${STATE_LABEL[state]}. Select to see its controls; double-click for Image Display`} />
      <div className="tile-image">
        <TileCanvas frame={live.frame} />
        {!live.frame && <div className="tile-wait" data-testid="tile-wait">{!liveImage
          ? "Live image for one channel only: the backend writes one shared memory for now. Click the tile, then Image Display, to see this channel."
          : sizes === null ? "No image size for this channel in the tester"
          : live.error ? live.error : "Waiting for the live image…"}</div>}
      </div>
      <div className="tile-top">
        <span className="tile-tag"><b>{ch.cameraModel}</b> · {ch.channel}</span>
        {f && <span className="tile-tag mono">VC{String(f.vc)}</span>}
        <span className="spacer" />
        {f?.fps !== null && f?.fps !== undefined && state !== "nodata" && <span className={`tile-tag mono fps st-${state}`}>{f.fps.toFixed(2)} fps</span>}
      </div>
      <div className="tile-foot">
        <span className={`tile-state st-${state}`}><span className="dot" />{STATE_LABEL[state]}{state === "nodata" && ch.live ? ` · ${ageSeconds(ch.live.at, now)} s` : ""}</span>
        {f && <span className="mono muted">{f.imageWidth ?? "–"}×{f.imageHeight ?? "–"}</span>}
        {f?.bitRate !== null && f?.bitRate !== undefined && <span className="mono muted">{f.bitRate.toFixed(2)} Gb/s</span>}
        {f && <span className={`mono ${drops ? "warn" : "muted"}`}>drop {groupDigits(f.frameDrops)}</span>}
        <span className="spacer" />
        {spark && <svg width="90" height="20" viewBox="0 0 90 20" aria-hidden="true"><polyline points={spark} fill="none" className="tile-spark" /></svg>}
      </div>
    </div>
  );
}

/** Draws the newest frame, scaled to the tile by CSS (object-fit: contain). */
function TileCanvas({ frame }: { frame: LiveFrame | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !frame) return;
    if (c.width !== frame.width || c.height !== frame.height) { c.width = frame.width; c.height = frame.height; }
    c.getContext("2d")?.putImageData(new ImageData(frame.data, frame.width, frame.height), 0, 0);
  }, [frame]);
  return <canvas ref={ref} className={`tile-canvas ${frame ? "" : "hidden"}`} />;
}

function Inspector({ ch, state, onState, cmd, onClassic }: {
  ch: WallChannel; state: ChannelRun; onState: (p: Partial<ChannelRun>) => void; cmd: Cmd;
  onClassic: (target: "status" | "image", ch: WallChannel) => void;
}) {
  usePoll(state.autoMeasure, () => cmd.onCommand("measurePower"), POWER_POLL_MS);
  const fmt = (v: number | null, d = 2) => (v === null ? "—" : v.toFixed(d));
  const busy = (c: RunCommand) => cmd.busy(c);
  return (
    <aside className="inspector" aria-label={`Channel ${ch.channel}`} data-testid="inspector">
      <div className="insp-head">
        <div>
          <div className="insp-kicker">{ch.cameraModel}</div>
          <div className="insp-title">{ch.channel}</div>
          <div className="muted small">{ch.label}</div>
        </div>
        <span className="spacer" />
        <span className={`run-badge ${state.connected ? "on" : ""}`}><span className="dot" />{state.connected ? "Connected" : "Not connected"}</span>
      </div>
      <div className="insp-actions">
        <button type="button" className="btn btn-sm btn-primary" disabled={busy("connect")} onClick={() => cmd.onCommand("connect")} data-testid="insp-connect">
          <Icon name={busy("connect") ? "spinner" : "link"} size={14} className={busy("connect") ? "spin" : undefined} />Connect</button>
        <button type="button" className="btn btn-sm" onClick={() => onClassic("image", ch)} disabled={!ch.vc}><Icon name="image" size={14} />Image Display</button>
        <button type="button" className="btn btn-sm" onClick={() => onClassic("status", ch)}><Icon name="activity" size={14} />All controls</button>
      </div>

      <section className="insp-card">
        <div className="insp-card-head"><b>Camera power</b><span className="spacer" /><PowerSwitch state={state} cmd={cmd} /></div>
        {state.powerResponse && <div className="muted small" data-testid="insp-power-response">{state.powerResponse}</div>}
        <div className="insp-meters">
          <div className="meter"><span className="muted">Voltage</span><b className="mono" data-testid="insp-voltage">{fmt(state.voltage)}<small> V</small></b></div>
          <div className="meter"><span className="muted">Current</span><b className="mono" data-testid="insp-current">{fmt(state.current)}<small> A</small></b></div>
        </div>
        <AutoMeasure state={state} onState={onState} />
      </section>

      <section className="insp-card">
        <div className="insp-card-head"><b>First valid frame</b><span className="spacer" />
          <button type="button" className="btn btn-sm" disabled={busy("firstFrame")} onClick={() => cmd.onCommand("firstFrame")} title="Measure again (vision.channel.getFirstFrame)">
            <Icon name={busy("firstFrame") ? "spinner" : "clock"} size={14} className={busy("firstFrame") ? "spin" : undefined} />Measure</button></div>
        <div className="insp-big mono" data-testid="insp-first-frame">{state.firstFrameMs === null ? "—" : state.firstFrameMs.toFixed(1)}<small> ms</small></div>
      </section>
    </aside>
  );
}
