/**
 * Run mode (after Start): the pages of camera models and channels, with the controls that talk
 * to the vision backend and the indicators that show what it reports.
 *
 *   Camera model: Configuration · Status · Pulse
 *   Channel:      Configuration · Status · I2C Transaction
 *   Virtual ch.:  Configuration · Image Display · Embedded Line Info · Frame Analysis (VcPanels.tsx)
 *   I2C worker:   Configuration · I2C Transactions · Register Monitoring · Error Count · Temperature (LogPanels.tsx)
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { nodeLabel, type CNode } from "../core/model";
import type { ChannelLive } from "../core/streamTiles";
import { StreamingTiles, type TileChannel, type TileTarget } from "./StreamingTiles";
import {
  OUTPUT_ENABLE_COUNT, PULSE_MODES, SERDES_IDS, defaultPulseConfig, hexBytes, pulseConfigProblems, type FrameRow, type PulseConfig,
} from "../core/vision";
import { Icon, type UiIconName } from "./icons";
import { storage } from "../platform";

// ------------------------------------------------------------------------------------ state
export interface PulseRun {
  channelId: string;               // channel the pulse commands are for ("" = first channel)
  config: PulseConfig;
  running: boolean;
  valid: boolean | null;           // reply of the last Update
  message: string;
}
/** What the run knows about a camera model (per tester node id). */
export interface CameraRun {
  connected: boolean;
  logging: "off" | "on" | "paused";
  monitoring: boolean;
  pulse: PulseRun;
}

export interface I2cTransaction {
  slave: string;                   // hex, without 0x
  mode: "8 Bit" | "16 Bit";
  operation: "Read" | "Write";
  bytes: number;                   // number of bytes to read
  input: string;                   // data to write (hex bytes)
  response: string;
}
/** What the run knows about a channel. */
export interface ChannelRun {
  connected: boolean;
  firstFrameMs: number | null;
  power: "Enable" | "Disable";
  /** camera power as last confirmed by the backend (null = not switched in this run) */
  powered: boolean | null;
  powerResponse: string;
  i2cFile: string;                 // chosen I2C text file (name in the I2C folder)
  fileDone: boolean | null;        // Completed? LED
  fileResponse: string;
  voltage: number | null;
  current: number | null;
  /** voltage and current asked for every POWER_POLL_MS while the channel is shown */
  autoMeasure: boolean;
  measuredAt: number | null;
  i2c: I2cTransaction;
}

/** Voltage and current are polled every 10 s (decided 21 December 2026). */
export const POWER_POLL_MS = 10_000;
/** "Every 10 s" is remembered on this PC (on unless the operator turned it off). */
const AUTO_MEASURE_KEY = "vision-studio.autoMeasure";
export const autoMeasureDefault = () => storage.get(AUTO_MEASURE_KEY) !== "off";

/** Calls `fn` now and then every `ms` while `on` (the newest `fn` each time). */
export function usePoll(on: boolean, fn: () => void, ms: number) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!on) return;
    ref.current();
    const t = window.setInterval(() => ref.current(), ms);
    return () => window.clearInterval(t);
  }, [on, ms]);
}

/** Live frame information of a camera model, from vision.frameInfo.<cameraModel>.*. */
export interface LiveFrames {
  state: "off" | "connecting" | "listening" | "error";
  subject: string;
  message?: string;
  /** By channel name: the latest frames, when they arrived (ms since epoch) and a short history per VC. */
  channels: Record<string, ChannelLive>;
}

export const newCameraRun = (): CameraRun => ({
  connected: false, logging: "off", monitoring: false,
  pulse: { channelId: "", config: defaultPulseConfig(), running: false, valid: null, message: "" },
});
export const newChannelRun = (): ChannelRun => ({
  connected: false, firstFrameMs: null, power: "Enable", powered: null, powerResponse: "", i2cFile: "", fileDone: null, fileResponse: "",
  voltage: null, current: null, autoMeasure: autoMeasureDefault(), measuredAt: null,
  i2c: { slave: "50", mode: "16 Bit", operation: "Read", bytes: 1, input: "", response: "" },
});
export const noLive = (subject = ""): LiveFrames => ({ state: "off", subject, channels: {} });

/** Commands of the run pages. */
export type RunCommand =
  | "connectAll" | "startLogging" | "stopLogging" | "pauseLogging" | "resumeLogging" | "startMonitoring" | "stopMonitoring"
  | "pulseStart" | "pulseStop" | "pulseUpdate"
  | "connect" | "firstFrame" | "cameraPower" | "powerOn" | "powerOff" | "sendFile" | "getVoltage" | "getCurrent" | "measurePower" | "i2cExecute"
  | "showImage" | "saveImage" | "saveRaw" | "refreshImage" | "saveMultiple" | "getElInfo" | "saveLines";

export const COMMAND_TITLE: Record<RunCommand, string> = {
  connectAll: "Connect all", startLogging: "Start logging", stopLogging: "Stop logging", pauseLogging: "Pause logging",
  resumeLogging: "Resume logging", startMonitoring: "Start continuous monitoring", stopMonitoring: "Stop continuous monitoring",
  pulseStart: "Start pulse", pulseStop: "Stop pulse", pulseUpdate: "Set pulse configuration",
  connect: "Connect", firstFrame: "Get 1st frame time", cameraPower: "Camera power", powerOn: "Power enable", powerOff: "Power disable",
  sendFile: "Send I2C file", getVoltage: "Get voltage", getCurrent: "Get current", measurePower: "Voltage and current", i2cExecute: "I2C transaction",
  showImage: "Show image", saveImage: "Save image", saveRaw: "Save raw", refreshImage: "Refresh image", saveMultiple: "Save multiple",
  getElInfo: "Get EL info", saveLines: "Save lines",
};

/** A data age after which a channel's frame information counts as stale (no frames). */
export { STALE_MS } from "../core/streamTiles";
import { STALE_MS } from "../core/streamTiles";

// ------------------------------------------------------------------------------------ pages
export type RunPage = "config" | "status" | "pulse" | "i2c" | "transactions" | "registers" | "errorCount" | "temperature"
  | "image" | "el" | "frames" | "frameErrors" | "fusa" | "elFault" | "i2cFault";
const PAGE: Record<RunPage, { label: string; icon: UiIconName }> = {
  config: { label: "Configuration", icon: "gear" },
  status: { label: "Status", icon: "activity" },
  pulse: { label: "Pulse", icon: "pulse" },
  i2c: { label: "I2C Transaction", icon: "swap" },
  transactions: { label: "I2C Transactions", icon: "list" },
  registers: { label: "Register Monitoring", icon: "activity" },
  errorCount: { label: "Error Count", icon: "warning" },
  temperature: { label: "Temperature", icon: "thermo" },
  image: { label: "Image Display", icon: "image" },
  el: { label: "Embedded Line Info", icon: "list" },
  frames: { label: "Frame Analysis", icon: "activity" },
  frameErrors: { label: "Frame Analysis Worker", icon: "warning" },
  fusa: { label: "Reaction FuSa", icon: "check" },
  elFault: { label: "Embedded Line Injection", icon: "bolt" },
  i2cFault: { label: "I2C Injection", icon: "bolt" },
};
export const CAMERA_PAGES: RunPage[] = ["status", "pulse", "frameErrors", "config"];
/** Frame Analysis Worker node: its configuration and the frame errors of its channel. */
export const FRAME_WORKER_PAGES: RunPage[] = ["frameErrors", "config"];
/** Reaction FuSa node: its rules and the check. */
export const FUSA_PAGES: RunPage[] = ["fusa", "config"];
/** Fault Injection nodes (PassthroughMode): the faults and enabling them. */
export const EL_FAULT_PAGES: RunPage[] = ["elFault", "config"];
export const I2C_FAULT_PAGES: RunPage[] = ["i2cFault", "config"];
export const CHANNEL_PAGES: RunPage[] = ["status", "i2c", "config"];
/** I2C worker: its configuration and the measurement-log tabs. */
export const WORKER_PAGES: RunPage[] = ["transactions", "registers", "errorCount", "temperature", "config"];
/** Virtual channel: its configuration, the image, the embedded lines and the frame measurements (VcPanels.tsx). */
export const VC_PAGES: RunPage[] = ["image", "el", "frames", "config"];

/** The page switch of camera models and channels in Run mode. */
export function RunPages({ pages, page, onPage }: { pages: RunPage[]; page: RunPage; onPage: (p: RunPage) => void }) {
  return (
    <div className="run-pages" role="tablist" aria-label="Run mode pages">
      {pages.map((p) => (
        <button key={p} role="tab" aria-selected={page === p} className={`run-page ${page === p ? "on" : ""}`} onClick={() => onPage(p)}>
          <Icon name={PAGE[p].icon} size={15} />{PAGE[p].label}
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

/** Props every page gets. */
interface Cmd { onCommand: (c: RunCommand) => void; busy: (c: RunCommand) => boolean }

/** A button that sends a command and shows a spinner until the reply. */
function CmdButton({ cmd, c, icon, label, primary, danger, disabled, title, testId, exec }: {
  cmd: Cmd; c: RunCommand; icon: UiIconName; label: string; primary?: boolean; danger?: boolean; disabled?: boolean; title?: string; testId?: string;
  /** In the right-hand Execute column of the channel Status page. */
  exec?: boolean;
}) {
  const busy = cmd.busy(c);
  return (
    <button className={`btn ${primary ? "btn-primary" : ""} ${danger ? "btn-danger" : ""} ${exec ? "run-exec" : ""}`} disabled={disabled || busy} title={title}
      aria-busy={busy} data-testid={testId} onClick={() => cmd.onCommand(c)}>
      <Icon name={busy ? "spinner" : icon} size={15} className={busy ? "spin" : undefined} />{label}
    </button>
  );
}

function Card({ title, children, testId, actions }: { title: string; children: ReactNode; testId?: string; actions?: ReactNode }) {
  return (
    <section className="card run-card" data-testid={testId}>
      <div className="run-card-head"><h3 className="card-title">{title}</h3>{actions}</div>
      {children}
    </section>
  );
}

/** A labelled control. wide: its own full-width line (grids); grow: takes the free width of a row. */
function Field({ label, children, wide, grow, center }: { label: string; children: ReactNode; wide?: boolean; grow?: boolean; center?: boolean }) {
  return <label className={`run-field ${wide ? "wide" : ""} ${grow ? "grow" : ""} ${center ? "center" : ""}`}><span className="run-field-label">{label}</span>{children}</label>;
}

function Badge({ on, warn, bad, label, testId }: { on: boolean; warn?: boolean; bad?: boolean; label: string; testId?: string }) {
  return <span className={`run-badge ${on ? "on" : bad ? "bad" : warn ? "warn" : ""}`} data-testid={testId}><span className="dot" />{label}</span>;
}

/** A read-only value box (LabVIEW indicator). */
function Indicator({ value, unit, label, testId, wide }: { value: string; unit?: string; label: string; testId?: string; wide?: boolean }) {
  return (
    <output className={`indicator indicator-num ${wide ? "wide" : ""}`} data-testid={testId} aria-label={label}>
      {value}{unit && <span className="unit">{unit}</span>}
    </output>
  );
}

const fmt = (v: number | null, digits = 3) => (v === null ? "—" : Number.isInteger(v) ? String(v) : v.toFixed(digits));

/** Commands whose NATS topic isn't specified yet: they are logged, not sent. */
export const NOT_YET: ReadonlySet<RunCommand> = new Set<RunCommand>([]);
/** Full path of a file in the I2C folder, with the folder's own separator. */
export const i2cPath = (dir: string | undefined, file: string) =>
  file && dir ? `${dir.replace(/[\\/]+$/, "")}${dir.includes("\\") ? "\\" : "/"}${file}` : "";

// ------------------------------------------------------------------------------- camera model
/** The tiles of a camera model's channels. */
export function tileChannels(channels: CNode[]): TileChannel[] {
  return channels.map((c) => ({ node: c, name: String(c.params.channelName ?? ""), label: nodeLabel(c),
    vcs: c.children.filter((v) => v.type === "testerVc") }));
}

/** "board1 · PXIe-1487 · RIO0" from a tester camera model. */
export function boardLabel(camera: CNode | undefined): string {
  if (!camera) return "Camera model";
  const p = camera.params;
  return [p.fpgaBoardName, p.deviceModel, p.deviceResource].map((v) => String(v ?? "").trim()).filter(Boolean).join(" · ")
    || String(p.name || "Camera model");
}

export function CameraStatus({ node, state, live, now, cmd, onOpen, onConnect }: {
  node: CNode; state: CameraRun; live: LiveFrames; now: number; cmd: Cmd;
  onOpen?: (target: TileTarget, ch: TileChannel) => void; onConnect?: (ch: TileChannel) => void;
}) {
  const logging = state.logging;
  const channels = node.children.filter((c) => c.type === "testerChannel");
  return (
    <div className="run-status" data-testid="camera-status">
      <Card title="Controls">
        <div className="run-controls">
          <CmdButton cmd={cmd} c="connectAll" icon="link" label="Connect All" primary disabled={!channels.length}
            title={channels.length ? `Connect ${channels.length} channel(s)` : "This camera model has no channels"} />
          <CmdButton cmd={cmd} c={logging === "off" ? "startLogging" : "stopLogging"} icon={logging === "off" ? "record" : "stop"}
            label={logging === "off" ? "Start Logging" : "Stop Logging"} danger={logging !== "off"} />
          <CmdButton cmd={cmd} c={logging === "paused" ? "resumeLogging" : "pauseLogging"} icon={logging === "paused" ? "play" : "pause"}
            label={logging === "paused" ? "Resume Logging" : "Pause Logging"} disabled={logging === "off"}
            title={logging === "off" ? "Start logging first" : undefined} />
          <CmdButton cmd={cmd} c={state.monitoring ? "stopMonitoring" : "startMonitoring"} icon={state.monitoring ? "stop" : "activity"}
            label={state.monitoring ? "Stop Continuous Monitoring" : "Start Continuous Monitoring"} danger={state.monitoring}
            disabled={!channels.length} />
        </div>
        <div className="run-badges">
          <Badge on={state.connected} label={state.connected ? "Connected" : "Not connected"} testId="badge-connected" />
          <Badge on={logging === "on"} warn={logging === "paused"} label={logging === "on" ? "Logging" : logging === "paused" ? "Logging paused" : "Not logging"} testId="badge-logging" />
          <Badge on={state.monitoring} label={state.monitoring ? "Monitoring" : "Not monitoring"} testId="badge-monitoring" />
        </div>
      </Card>
      <Card title="Streaming status" actions={<LiveState live={live} />}>
        <StreamingTiles board={boardLabel(node)} channels={tileChannels(channels)} live={live.channels} now={now}
          onOpen={onOpen} onConnect={onConnect} testId="frame-tiles"
          table={<StreamingTree board={String(node.params.fpgaBoardName || node.params.name || "Camera model")} live={live} now={now}
            channels={channels.map((c) => String(c.params.channelName ?? ""))} testId="frame-info" />} />
      </Card>
    </div>
  );
}

/** Pulse tab of a camera model: the pulse generation of one of its channels. */
export function CameraPulse({ node, state, onPulse, cmd }: {
  node: CNode; state: CameraRun; onPulse: (patch: Partial<PulseRun>) => void; cmd: Cmd;
}) {
  const channels = node.children.filter((c) => c.type === "testerChannel");
  const p = state.pulse;
  const c = p.config;
  const set = (patch: Partial<PulseConfig>) => onPulse({ config: { ...c, ...patch }, valid: null, message: "" });
  const problems = pulseConfigProblems(c);
  const chId = channels.some((ch) => ch.id === p.channelId) ? p.channelId : channels[0]?.id ?? "";
  const us = (v: number) => (Number.isFinite(v) ? `= ${(v / 10).toLocaleString(undefined, { maximumFractionDigits: 1 })} µs` : "");
  const intInput = (v: number, onV: (n: number) => void, label: string, min = 0) => (
    <input type="number" className="run-input num" aria-label={label} min={min} step={1} value={Number.isFinite(v) ? v : ""}
      onChange={(e) => onV(e.target.value === "" ? NaN : Number(e.target.value))} />
  );
  if (!channels.length)
    return <div className="run-status"><Card title="Pulse configuration"><p className="muted">This camera model has no channels.</p></Card></div>;
  return (
    <div className="run-status" data-testid="camera-pulse">
      <Card title="Pulse configuration">
        <div className="run-grid">
          <Field label="Channel">
            <select className="run-input" aria-label="Pulse channel" value={chId} onChange={(e) => onPulse({ channelId: e.target.value, valid: null, message: "" })}>
              {channels.map((ch) => <option key={ch.id} value={ch.id}>{String(ch.params.channelName || ch.params.channel)} ({String(ch.params.channel)})</option>)}
            </select>
          </Field>
          <Field label="Pulse Mode">
            <select className="run-input" aria-label="Pulse mode" value={c.mode} onChange={(e) => set({ mode: e.target.value })}>
              {[...new Set([...PULSE_MODES, c.mode])].map((m) => <option key={m}>{m}</option>)}
            </select>
          </Field>
          <Field label="T High (0.1 µs)">
            <div className="run-inline">{intInput(c.tHigh, (v) => set({ tHigh: v }), "T High in 0.1 µs", 1)}<span className="muted small">{us(c.tHigh)}</span></div>
          </Field>
          <Field label="T Low (0.1 µs)">
            <div className="run-inline">{intInput(c.tLow, (v) => set({ tLow: v }), "T Low in 0.1 µs", 1)}<span className="muted small">{us(c.tLow)}</span></div>
          </Field>
          <Field label="SerDes ID">
            <select className="run-input" aria-label="SerDes ID" value={c.serdesId} onChange={(e) => set({ serdesId: e.target.value })}>
              {[...new Set([...SERDES_IDS, c.serdesId])].map((m) => <option key={m}>{m}</option>)}
            </select>
          </Field>
          <Field label="GPIO">{intInput(c.gpio, (v) => set({ gpio: v }), "GPIO")}</Field>
          <Field label="Output Enable" wide>
            <div className="output-enable" role="group" aria-label="Output enable">
              {c.outputEnable.slice(0, OUTPUT_ENABLE_COUNT).map((on, i) => (
                <label key={i} className={`oe-bit ${on ? "on" : ""}`} title={`Output ${i}`}>
                  <input type="checkbox" checked={on} aria-label={`Output ${i}`}
                    onChange={(e) => set({ outputEnable: c.outputEnable.map((v, j) => (j === i ? e.target.checked : v)) })} />
                  <span className="oe-box" /><span className="oe-num">{i}</span>
                </label>
              ))}
            </div>
          </Field>
        </div>
        {problems.length > 0 && <div className="run-problems" role="alert"><Icon name="warning" size={14} />{problems.join(" · ")}</div>}
        <div className="run-controls run-controls-split">
          <div className="run-controls">
            <CmdButton cmd={cmd} c="pulseStart" icon="play" label="Start" primary disabled={p.running} testId="pulse-start" />
            <CmdButton cmd={cmd} c="pulseStop" icon="stop" label="Stop" danger={p.running} testId="pulse-stop" />
          </div>
          <CmdButton cmd={cmd} c="pulseUpdate" icon="refresh" label="Update" disabled={problems.length > 0} testId="pulse-update"
            title="Send this pulse configuration to the backend" />
        </div>
        <div className="run-badges">
          <Badge on={p.running} label={p.running ? "Pulse running" : "Pulse stopped"} testId="badge-pulse" />
          <Badge on={p.valid === true} bad={p.valid === false} testId="badge-pulse-config"
            label={p.valid === null ? "Configuration not sent" : p.valid ? "Valid configuration" : `Invalid configuration${p.message ? ` – ${p.message}` : ""}`} />
        </div>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------------------------ channel
export function ChannelStatus({ node, camera, state, live, now, i2cFiles, i2cDir, onState, cmd, onOpen }: {
  node: CNode; camera: CNode | undefined; state: ChannelRun; live: LiveFrames; now: number;
  i2cFiles: string[] | null; i2cDir: string | undefined; onState: (patch: Partial<ChannelRun>) => void; cmd: Cmd;
  onOpen?: (target: TileTarget, ch: TileChannel) => void;
}) {
  const full = i2cPath(i2cDir, state.i2cFile);
  const name = String(node.params.channelName ?? "");
  usePoll(state.autoMeasure, () => cmd.onCommand("measurePower"), POWER_POLL_MS);
  return (
    <div className="run-status" data-testid="channel-status">
      {/* first: is the channel streaming? */}
      <Card title="Streaming status" actions={<div className="run-row">
        <Badge on={state.connected} label={state.connected ? "Connected" : "Not connected"} testId="badge-channel-connected" />
        <CmdButton cmd={cmd} c="connect" icon="link" label="Connect" primary testId="channel-connect" />
      </div>}>
        <StreamingTiles board={boardLabel(camera)} channels={tileChannels([node])} live={live.channels} now={now} single
          onOpen={onOpen} testId="channel-tiles"
          table={<StreamingTree board={String(camera?.params.fpgaBoardName || camera?.params.name || "Camera model")} live={live} now={now}
            channels={[name]} testId="camera-info" />} />
        <LiveState live={live} />
      </Card>
      <Card title="First valid frame">
        <div className="run-row">
          <Field label="First Frame time (ms)">
            <Indicator value={fmt(state.firstFrameMs)} unit="ms" label="1st frame time in milliseconds" testId="first-frame-time" wide />
          </Field>
          <CmdButton cmd={cmd} c="firstFrame" icon="clock" label="Execute" exec />
        </div>
      </Card>
      <Card title="Camera power">
        <div className="run-row">
          <PowerSwitch state={state} cmd={cmd} locked={powerLocked(node.params.pocMode)} />
          <Field label="Response" grow><output className="run-response" data-testid="power-response">{state.powerResponse}</output></Field>
        </div>
      </Card>
      <Card title="Send file">
        <div className="run-row">
          <Field label="I2C File Path" grow>
            <div className="path-control">
              <Icon name="file" size={15} className="muted" />
              <select aria-label="I2C text file" value={state.i2cFile} onChange={(e) => onState({ i2cFile: e.target.value, fileDone: null, fileResponse: "" })}>
                <option value="">{i2cFiles?.length ? "Choose an I2C text file…" : "No .txt files in the I2C folder"}</option>
                {(i2cFiles ?? []).map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            </div>
          </Field>
          <Field label="Completed?" center>
            <span className={`led ${state.fileDone === true ? "on" : state.fileDone === false ? "bad" : ""}`} data-testid="file-done"
              role="img" aria-label={state.fileDone === null ? "not sent" : state.fileDone ? "completed" : "failed"} />
          </Field>
        </div>
        <div className="path-full muted" title={full || i2cDir}>{full || (i2cDir ? `Folder: ${i2cDir}` : "")}</div>
        <div className="run-row">
          <Field label="Response" grow><output className="run-response" data-testid="file-response">{state.fileResponse}</output></Field>
          <CmdButton cmd={cmd} c="sendFile" icon="send" label="Execute" disabled={!state.i2cFile} title={state.i2cFile ? `Send ${full}` : "Choose an I2C text file first"} exec />
        </div>
      </Card>
      <Card title="Power measurements" actions={<AutoMeasure state={state} onState={onState} />}>
        <div className="run-row">
          <Field label="Voltage (V)"><Indicator value={fmt(state.voltage)} unit="V" label="Voltage in volts" testId="voltage" /></Field>
          <CmdButton cmd={cmd} c="getVoltage" icon="bolt" label="Get Voltage" exec />
        </div>
        <div className="run-row">
          <Field label="Current (A)"><Indicator value={fmt(state.current)} unit="A" label="Current in amperes" testId="current" /></Field>
          <CmdButton cmd={cmd} c="getCurrent" icon="meter" label="Get Current" exec />
        </div>
      </Card>
    </div>
  );
}

/** The bench switches the camera power only with PoC Mode Internal; otherwise why not (else undefined). */
export function powerLocked(pocMode: unknown): string | undefined {
  const m = String(pocMode ?? "").trim();
  return m.toLowerCase() === "internal" ? undefined
    : `PoC Mode is ${m || "not set"}: the camera power is not switched by the bench (only with PoC Mode Internal)`;
}

/** Camera power as a switch: one click sends vision.channel.powerEnable / powerDisable. */
export function PowerSwitch({ state, cmd, locked }: { state: ChannelRun; cmd: Cmd;
  /** why the bench can't switch the power (PoC Mode not Internal) – the switch is disabled */
  locked?: string }) {
  const busy = cmd.busy("powerOn") || cmd.busy("powerOff");
  const on = state.powered === true;
  const label = locked ? "Not switchable" : busy ? "Switching…" : state.powered === null ? "Not switched yet" : on ? "On" : "Off";
  return (
    <div className="power-switch">
      <button type="button" role="switch" aria-checked={on} aria-label="Camera power" data-testid="power-switch" disabled={busy || !!locked}
        className={`switch ${on ? "on" : ""} ${state.powered === null ? "unknown" : ""}`} onClick={() => cmd.onCommand(on ? "powerOff" : "powerOn")}
        title={locked ?? (on ? "Switch the camera power off (vision.channel.powerDisable)" : "Switch the camera power on (vision.channel.powerEnable)")}>
        <span className="switch-knob" />
      </button>
      <span className="power-label" data-testid="power-state">{label}</span>
    </div>
  );
}

/** "Every 10 s" for voltage and current, with the time of the last reading. */
export function AutoMeasure({ state, onState }: { state: ChannelRun; onState: (patch: Partial<ChannelRun>) => void }) {
  return (
    <label className="log-auto" title={`Ask for voltage and current every ${POWER_POLL_MS / 1000} s while this channel is shown`}>
      <input type="checkbox" checked={state.autoMeasure} aria-label="Measure voltage and current every 10 s"
        onChange={(e) => { storage.set(AUTO_MEASURE_KEY, e.target.checked ? "on" : "off"); onState({ autoMeasure: e.target.checked }); }} />
      Every {POWER_POLL_MS / 1000} s
      {state.measuredAt && <span className="muted" data-testid="measured-at">· {new Date(state.measuredAt).toLocaleTimeString()}</span>}
    </label>
  );
}

/** What is wrong with an I2C transaction before it can be sent (I2C Transaction tab, Cockpit). */
export function i2cCheck(t: I2cTransaction) {
  const slaveOk = /^[0-9a-f]{1,2}$/i.test(t.slave) && parseInt(t.slave, 16) <= 0x7f;
  const bytesOk = Number.isInteger(t.bytes) && t.bytes >= 1 && t.bytes <= 256;
  const dataOk = hexBytes(t.input) !== null;
  const problems = [
    !slaveOk && "Slave Address must be a hex number 0–7F",
    t.operation === "Read" && !bytesOk && "Number of Bytes to Read must be 1–256",
    !dataOk && (t.input.trim() ? "Input Data must be hex bytes, e.g. AC03 or 0xAC 0x03" : "Enter the register address (and the data to write) in Input Data"),
  ].filter(Boolean) as string[];
  return { slaveOk, dataOk, problems };
}

/** I2C Transaction tab of a channel. */
export function ChannelI2c({ state, onState, cmd }: { state: ChannelRun; onState: (patch: Partial<ChannelRun>) => void; cmd: Cmd }) {
  const t = state.i2c;
  const set = (patch: Partial<I2cTransaction>) => onState({ i2c: { ...t, ...patch } });
  const { slaveOk, problems } = i2cCheck(t);
  return (
    <div className="run-status" data-testid="channel-i2c">
      <Card title="I2C transaction">
        <div className="run-form">
          <Field label="Slave Address">
            <div className={`hex-input ${slaveOk ? "" : "invalid"}`}>
              <span className="hex-prefix">0x</span>
              <input aria-label="Slave address (hex)" value={t.slave} maxLength={2} spellCheck={false}
                onChange={(e) => set({ slave: e.target.value.trim() })} aria-invalid={!slaveOk} />
            </div>
          </Field>
          <Field label="Mode">
            <select className="run-input" aria-label="Register address mode" value={t.mode} onChange={(e) => set({ mode: e.target.value as I2cTransaction["mode"] })}>
              <option>8 Bit</option><option>16 Bit</option>
            </select>
          </Field>
          <Field label="Operation">
            <select className="run-input" aria-label="Operation" value={t.operation} onChange={(e) => set({ operation: e.target.value as I2cTransaction["operation"] })}>
              <option>Read</option><option>Write</option>
            </select>
          </Field>
          <Field label="Number of Bytes to Read">
            <input type="number" className="run-input num" aria-label="Number of bytes to read" min={1} max={256} step={1}
              disabled={t.operation !== "Read"} value={Number.isFinite(t.bytes) ? t.bytes : ""}
              onChange={(e) => set({ bytes: e.target.value === "" ? NaN : Number(e.target.value) })} />
          </Field>
          <Field label="Input Data" wide>
            <textarea className="run-input run-text" aria-label="Input data" rows={4} spellCheck={false} value={t.input}
              placeholder={t.operation === "Write" ? "Register address and data, e.g. AC03 0E" : "Register address, e.g. AC03"}
              onChange={(e) => set({ input: e.target.value })} />
          </Field>
          <Field label="Response" wide>
            <output className="run-response run-text" data-testid="i2c-response">{t.response}</output>
          </Field>
        </div>
        {problems.length > 0 && <div className="run-problems" role="alert"><Icon name="warning" size={14} />{problems.join(" · ")}</div>}
        <div className="run-controls run-controls-end">
          <CmdButton cmd={cmd} c="i2cExecute" icon="send" label="Execute" primary disabled={problems.length > 0} exec />
        </div>
      </Card>
    </div>
  );
}

// --------------------------------------------------------------------------- live data views
function LiveState({ live }: { live: LiveFrames }) {
  const text = live.state === "listening" ? "Live" : live.state === "connecting" ? "Connecting…" : live.state === "error" ? live.message ?? "No live data" : "Not listening";
  return (
    <span className={`live-state live-${live.state}`} title={live.subject} data-testid="live-state">
      <span className="dot" />{text}{live.subject && live.state !== "error" && <code>{live.subject}</code>}
    </span>
  );
}

const FIELDS: Array<[keyof FrameRow, string, number]> = [
  ["bitRate", "BitRate_Gbps", 4], ["fps", "FPS", 4], ["frameCounter", "Frame_Counter", 0], ["imageHeight", "Height", 0],
  ["imageWidth", "Width", 0], ["frameDrops", "Frame_Drop_Counter", 0],
];

/**
 * The streaming status tree (as on the bench PC): board › channel › VC › values.
 * A channel without frames for STALE_MS is shown as stale.
 */
export function StreamingTree({ board, channels, live, now, testId }: {
  board: string; channels: string[]; live: LiveFrames; now: number; testId?: string;
}) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setClosed((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const row = (key: string, depth: number, icon: UiIconName, label: string, branch: boolean, extra?: ReactNode, cls = "") => (
    <div className={`ti-row ${cls}`} style={{ paddingLeft: 8 + depth * 18 }} onClick={() => branch && toggle(key)} role="treeitem"
      aria-expanded={branch ? !closed.has(key) : undefined}>
      <span className="ti-twisty">{branch && <Icon name={closed.has(key) ? "chevronRight" : "chevronDown"} size={13} />}</span>
      <Icon name={icon} size={14} className="ti-icon" />
      <span className="ti-key">{label}</span>{extra}
    </div>
  );
  return (
    <div className="tree-indicator streaming" role="tree" data-testid={testId}>
      <div className="ti-head"><span>Streaming status</span><span>Value</span></div>
      {row("b", 0, "board", board, true)}
      {!closed.has("b") && channels.map((ch) => {
        const data = live.channels[ch];
        const stale = !data || now - data.at > STALE_MS;
        const age = data ? `${Math.max(0, Math.round((now - data.at) / 1000))} s ago` : "no frames";
        return (
          <div key={ch} data-channel={ch} className={stale ? "stale" : ""}>
            {row(`c:${ch}`, 1, "stream", ch || "(channel)", true,
              <span className="ti-meta muted">{stale ? age : "streaming"}</span>)}
            {!closed.has(`c:${ch}`) && (data?.frames.length ? data.frames.map((f) => {
              const k = `v:${ch}:${f.vc}`;
              return (
                <div key={k}>
                  {row(k, 2, "vc", `VC_${f.vc}`, true)}
                  {!closed.has(k) && FIELDS.map(([field, label, digits]) => (
                    <div key={field} className="ti-row" style={{ paddingLeft: 8 + 3 * 18 }} data-field={label}>
                      <span className="ti-twisty" /><span className={`led small ${stale ? "" : "on"}`} />
                      <span className="ti-key">{label}</span>
                      <span className="ti-val">{fmt(f[field] as number | null, digits)}</span>
                    </div>
                  ))}
                </div>
              );
            }) : <div className="ti-row muted" style={{ paddingLeft: 8 + 2 * 18 + 20 }}>No frame information yet</div>)}
          </div>
        );
      })}
    </div>
  );
}
