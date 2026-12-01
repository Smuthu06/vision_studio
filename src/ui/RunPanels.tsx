/**
 * Run mode (after Start): the Status pages of camera models and channels, with the controls
 * that talk to the vision backend and the indicators that show what it reports.
 */
import { useState, type ReactNode } from "react";
import type { CNode } from "../core/model";
import type { Json } from "../core/schema";
import { Icon } from "./icons";

/** What the run knows about a camera model (per tester node id). */
export interface CameraRun {
  connected: boolean;
  logging: "off" | "on" | "paused";
  monitoring: boolean;
  frameInfo: Json | null;          // tree indicator: frame information reported by the backend
}
/** What the run knows about a channel. */
export interface ChannelRun {
  connected: boolean;
  firstFrameMs: number | null;     // 1st frame time (floating point indicator)
  i2cFile: string;                 // chosen I2C text file (name in the I2C folder)
  cameraInfo: Json | null;         // tree indicator: information of the camera on this channel
}
export const newCameraRun = (): CameraRun => ({ connected: false, logging: "off", monitoring: false, frameInfo: null });
export const newChannelRun = (): ChannelRun => ({ connected: false, firstFrameMs: null, i2cFile: "", cameraInfo: null });

/** Commands of the Status pages (sent to the backend in the next step). */
export type RunCommand =
  | "connectAll" | "startLogging" | "stopLogging" | "pauseLogging" | "resumeLogging" | "startMonitoring" | "stopMonitoring"
  | "getFirstFrameTime" | "sendI2c" | "connect";

export const COMMAND_TITLE: Record<RunCommand, string> = {
  connectAll: "Connect all", startLogging: "Start logging", stopLogging: "Stop logging", pauseLogging: "Pause logging",
  resumeLogging: "Resume logging", startMonitoring: "Start continuous monitoring", stopMonitoring: "Stop continuous monitoring",
  getFirstFrameTime: "Get 1st frame time", sendI2c: "Send I2C file", connect: "Connect",
};

// ------------------------------------------------------------------------------------ pages
export type RunPage = "status" | "config";

/** Configuration | Status switch of camera models and channels in Run mode. */
export function RunPages({ page, onPage }: { page: RunPage; onPage: (p: RunPage) => void }) {
  return (
    <div className="run-pages" role="tablist" aria-label="Run mode pages">
      {(["config", "status"] as const).map((p) => (
        <button key={p} role="tab" aria-selected={page === p} className={`run-page ${page === p ? "on" : ""}`} onClick={() => onPage(p)}>
          <Icon name={p === "config" ? "gear" : "activity"} size={15} />{p === "config" ? "Configuration" : "Status"}
        </button>
      ))}
    </div>
  );
}

/** The configuration while running: shown, not editable. */
export function LockedConfig({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="run-locked-note"><Icon name="lock" size={14} />Running – the configuration is locked. Stop to edit it.</div>
      <fieldset className="run-locked" disabled>{children}</fieldset>
    </>
  );
}

// ------------------------------------------------------------------------------- camera model
export function CameraStatus({ node, state, onCommand }: { node: CNode; state: CameraRun; onCommand: (c: RunCommand) => void }) {
  const logging = state.logging;
  return (
    <div className="run-status" data-testid="camera-status">
      <section className="card">
        <h3 className="card-title">Controls</h3>
        <div className="run-controls">
          <button className="btn btn-primary" onClick={() => onCommand("connectAll")}><Icon name="link" size={15} />Connect All</button>
          <button className={`btn ${logging !== "off" ? "btn-danger" : ""}`} onClick={() => onCommand(logging === "off" ? "startLogging" : "stopLogging")}>
            <Icon name={logging === "off" ? "record" : "stop"} size={15} />{logging === "off" ? "Start Logging" : "Stop Logging"}
          </button>
          <button className="btn" disabled={logging === "off"} onClick={() => onCommand(logging === "paused" ? "resumeLogging" : "pauseLogging")}
            title={logging === "off" ? "Start logging first" : undefined}>
            <Icon name={logging === "paused" ? "play" : "pause"} size={15} />{logging === "paused" ? "Resume Logging" : "Pause Logging"}
          </button>
          <button className={`btn ${state.monitoring ? "btn-danger" : ""}`} onClick={() => onCommand(state.monitoring ? "stopMonitoring" : "startMonitoring")}>
            <Icon name={state.monitoring ? "stop" : "activity"} size={15} />{state.monitoring ? "Stop Continuous Monitoring" : "Start Continuous Monitoring"}
          </button>
        </div>
        <div className="run-badges">
          <Badge on={state.connected} label={state.connected ? "Connected" : "Not connected"} />
          <Badge on={logging === "on"} warn={logging === "paused"} label={logging === "on" ? "Logging" : logging === "paused" ? "Logging paused" : "Not logging"} />
          <Badge on={state.monitoring} label={state.monitoring ? "Monitoring" : "Not monitoring"} />
        </div>
      </section>
      <section className="card">
        <h3 className="card-title">Frame information</h3>
        <TreeIndicator data={state.frameInfo} testId="frame-info"
          empty={`The frame information of ${String(node.params.name || "this camera model")} appears here when the backend reports it.`} />
      </section>
    </div>
  );
}

// ------------------------------------------------------------------------------------ channel
export function ChannelStatus({ node, state, i2cFiles, i2cDir, onState, onCommand }: {
  node: CNode; state: ChannelRun; i2cFiles: string[] | null; i2cDir: string | undefined;
  onState: (patch: Partial<ChannelRun>) => void; onCommand: (c: RunCommand) => void;
}) {
  const sep = i2cDir?.includes("\\") ? "\\" : "/";
  const full = state.i2cFile && i2cDir ? `${i2cDir.replace(/[\\/]+$/, "")}${sep}${state.i2cFile}` : state.i2cFile;
  const ch = `${String(node.params.channel ?? "")}${node.params.channelName ? ` – ${node.params.channelName}` : ""}`;
  return (
    <div className="run-status" data-testid="channel-status">
      <section className="card">
        <h3 className="card-title">1st frame time</h3>
        <div className="run-row">
          <output className="indicator indicator-num" data-testid="first-frame-time" aria-label="1st frame time in milliseconds">
            {state.firstFrameMs === null ? "—" : state.firstFrameMs.toFixed(3)}<span className="unit">ms</span>
          </output>
          <button className="btn" onClick={() => onCommand("getFirstFrameTime")}><Icon name="clock" size={15} />Get 1st Frame Time</button>
        </div>
      </section>
      <section className="card">
        <h3 className="card-title">Send I2C commands</h3>
        <div className="run-row">
          <div className="path-control">
            <Icon name="file" size={15} className="muted" />
            <select aria-label="I2C text file" value={state.i2cFile} onChange={(e) => onState({ i2cFile: e.target.value })}>
              <option value="">{i2cFiles?.length ? "Choose an I2C text file…" : "No .txt files in the I2C folder"}</option>
              {(i2cFiles ?? []).map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </div>
          <button className="btn btn-primary" disabled={!state.i2cFile} onClick={() => onCommand("sendI2c")}><Icon name="send" size={15} />Send</button>
        </div>
        <div className="path-full muted" title={full || i2cDir}>{full || (i2cDir ? `Folder: ${i2cDir}` : "")}</div>
      </section>
      <section className="card">
        <h3 className="card-title">Camera</h3>
        <div className="run-row">
          <button className="btn btn-primary" onClick={() => onCommand("connect")}><Icon name="link" size={15} />Connect</button>
          <Badge on={state.connected} label={state.connected ? "Connected" : "Not connected"} />
        </div>
        <TreeIndicator data={state.cameraInfo} testId="camera-info"
          empty={`The information of the camera on ${ch || "this channel"} appears here after Connect.`} />
      </section>
    </div>
  );
}

function Badge({ on, warn, label }: { on: boolean; warn?: boolean; label: string }) {
  return <span className={`run-badge ${on ? "on" : warn ? "warn" : ""}`}><span className="dot" />{label}</span>;
}

// ---------------------------------------------------------------------------- tree indicator
/** Read-only tree of what the backend reports (objects and arrays fold). */
export function TreeIndicator({ data, empty, testId }: { data: Json | null; empty: string; testId?: string }) {
  if (data === null || data === undefined || (typeof data === "object" && !Object.keys(data).length))
    return <div className="tree-indicator empty muted" data-testid={testId}><Icon name="info" size={15} />{empty}</div>;
  return (
    <div className="tree-indicator" data-testid={testId} role="tree">
      {typeof data === "object" ? Object.entries(data).map(([k, v]) => <TreeItem key={k} name={k} value={v} depth={0} />)
        : <TreeItem name="value" value={data} depth={0} />}
    </div>
  );
}

function TreeItem({ name, value, depth }: { name: string; value: Json; depth: number }) {
  const [open, setOpen] = useState(depth < 1);
  const branch = value !== null && typeof value === "object";
  const entries = branch ? (Array.isArray(value) ? value.map((v, i) => [`[${i}]`, v] as const) : Object.entries(value)) : [];
  return (
    <div role="treeitem" aria-expanded={branch ? open : undefined}>
      <div className="ti-row" style={{ paddingLeft: 8 + depth * 16 }} onClick={() => branch && setOpen(!open)}>
        <span className="ti-twisty">{branch && <Icon name={open ? "chevronDown" : "chevronRight"} size={13} />}</span>
        <span className="ti-key">{name}</span>
        {branch ? <span className="ti-meta muted">{Array.isArray(value) ? `${value.length} items` : `${entries.length} fields`}</span>
          : <span className="ti-val">{value === null ? "null" : String(value)}</span>}
      </div>
      {branch && open && entries.map(([k, v]) => <TreeItem key={k} name={k} value={v} depth={depth + 1} />)}
    </div>
  );
}
