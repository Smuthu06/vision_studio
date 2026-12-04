/**
 * Camera Flashing (toolbar): a modal window – the editor behind it can't be used while it is open.
 *   SERDES Initialization     vision.channel.connect     {"cameraModels","channelNames":[channel]}
 *   Flash Boot Loader         vision.channel.sendI2CFile {"cameraModel","channelName","filepath":<.txt>}
 *   Erase Flash               vision.channel.sendI2CFile (the erase script, .txt)
 *   Flash Firmware            vision.channel.flashFW     {"cameraModel","channelName","filepath":<.bin>}
 *     progress on vision.cameraflash.progress, the end on vision.cameraflash.complete.
 */
import { useEffect, useRef, useState } from "react";
import { canPickPath, natsSubscribe, pickFilePath, storage } from "../platform";
import { TOPIC, connectPayload, sendI2cFilePayload, wireSubject, type CommandReply } from "../core/vision";
import { FLASH_SUBJECT, flashFwPayload, flashPercent, parseFlashComplete, parseFlashProgress, type FlashProgress } from "../core/flash";
import { Icon } from "./icons";
import { useOverlay } from "./overlays";

export interface FlashCamera { name: string; channels: string[] }
type Step = "serdes" | "boot" | "erase" | "firmware";
type Led = "idle" | "busy" | "ok" | "fail";
interface LogLine { at: number; level: "info" | "ok" | "error"; text: string }

const KEY = "vs.flash.paths";
interface Paths { boot: string; erase: string; firmware: string }
const loadPaths = (): Paths => {
  try { return { boot: "", erase: "", firmware: "", ...(JSON.parse(storage.get(KEY) ?? "{}") as Partial<Paths>) }; }
  catch { return { boot: "", erase: "", firmware: "" }; }
};
const hasExt = (p: string, ext: string) => p.trim().toLowerCase().endsWith(ext);

export function FlashDialog({ cameras, command, topic, onClose }: {
  cameras: FlashCamera[];
  /** sends one request, logs it in the Backend tab; null = no reply */
  command: (title: string, subject: string, payload: unknown) => Promise<CommandReply | null>;
  topic?: string;
  onClose: () => void;
}) {
  const { confirm } = useOverlay();
  const [cam, setCam] = useState("");
  const [ch, setCh] = useState("");
  const [paths, setPaths] = useState<Paths>(loadPaths);
  const [leds, setLeds] = useState<Record<Step, Led>>({ serdes: "idle", boot: "idle", erase: "idle", firmware: "idle" });
  const [busy, setBusy] = useState<Step | null>(null);
  /** firmware flashing started: waiting for progress / complete */
  const [flashing, setFlashing] = useState(false);
  const [progress, setProgress] = useState<FlashProgress | null>(null);
  const [lines, setLines] = useState<LogLine[]>([]);
  const [sub, setSub] = useState<{ state: "connecting" | "listening" | "error"; message?: string }>({ state: "connecting" });
  const flashingRef = useRef(flashing);
  flashingRef.current = flashing;
  const logEnd = useRef<HTMLDivElement>(null);

  const channels = cameras.find((c) => c.name === cam)?.channels ?? [];
  const add = (level: LogLine["level"], text: string) => setLines((l) => [...l.slice(-199), { at: Date.now(), level, text }]);
  const led = (s: Step, v: Led) => setLeds((m) => ({ ...m, [s]: v }));
  useEffect(() => { try { storage.set(KEY, JSON.stringify(paths)); } catch { /* ignore */ } }, [paths]);
  useEffect(() => { logEnd.current?.scrollIntoView({ block: "nearest" }); }, [lines.length]);

  // progress and the end of a firmware flash
  useEffect(() => natsSubscribe(FLASH_SUBJECT, (e) => {
    if (e.type === "listening") { setSub({ state: "listening" }); return; }
    if (e.type === "error") { setSub({ state: "error", message: e.message }); return; }
    // the program batches the latest message per subject: handle "complete" after "progress"
    const msgs = [...e.messages].sort((a, b) => Number(a.subject.endsWith(".complete")) - Number(b.subject.endsWith(".complete")));
    for (const m of msgs) {
      if (m.subject.endsWith(".complete")) {
        const c = parseFlashComplete(m.payload);
        if (!c) { add("error", `Unexpected message on ${m.subject}: ${m.payload.slice(0, 120)}`); continue; }
        setFlashing(false);
        led("firmware", c.completed ? "ok" : "fail");
        if (c.completed) setProgress((p) => ({ written: c.written ?? p?.total ?? 0, total: p?.total || c.written || 0, error: null, readResponse: p?.readResponse ?? [] }));
        add(c.completed ? "ok" : "error", c.completed ? `Firmware flashed${c.written !== null ? `: ${c.written} bytes written` : ""}` : "Firmware flashing did not complete");
      } else {
        const p = parseFlashProgress(m.payload);
        if (!p) { add("error", `Unexpected message on ${m.subject}: ${m.payload.slice(0, 120)}`); continue; }
        setProgress(p);
        if (p.error) {
          setFlashing(false);
          led("firmware", "fail");
          add("error", `Firmware flashing failed: ${p.error} at ${p.written} of ${p.total} bytes`);
        }
      }
    }
  }), []);

  const ready = !!cam && !!ch;
  const locked = busy !== null || flashing;
  const run = async (step: Step, title: string, subject: string, payload: unknown): Promise<CommandReply | null> => {
    setBusy(step);
    led(step, "busy");
    add("info", `${title}: sending to ${wireSubject(subject, topic)}`);
    const reply = await command(`Camera Flashing – ${title}`, subject, payload);
    setBusy(null);
    led(step, reply?.ok ? "ok" : "fail");
    add(reply?.ok ? "ok" : "error", `${title}: ${reply ? reply.message : "no reply from the backend"}`);
    return reply;
  };
  const initSerdes = () => run("serdes", `Initialize SERDES (${cam} › ${ch})`, TOPIC.connect, connectPayload(cam, [ch]));
  const sendScript = (step: "boot" | "erase") =>
    run(step, step === "boot" ? `Flash Boot Loader (${ch})` : `Erase Flash (${ch})`, TOPIC.sendI2cFile, sendI2cFilePayload(cam, ch, paths[step].trim()));
  const flashFirmware = async () => {
    setProgress(null);
    const reply = await run("firmware", `Flash Firmware (${ch})`, TOPIC.flashFw, flashFwPayload(cam, ch, paths.firmware.trim()));
    if (reply?.ok) {
      setFlashing(true);
      led("firmware", "busy");
      add("info", `Waiting for the progress on ${wireSubject(FLASH_SUBJECT, topic)}`);
    }
  };

  const close = async () => {
    if (busy) return;
    if (flashingRef.current && (await confirm({ title: "Firmware flashing in progress",
      message: "The backend is still flashing the firmware. Closing this window does not stop it – you only stop seeing its progress.",
      confirmLabel: "Close anyway", danger: true })) !== "confirm") return;
    onClose();
  };
  // Escape closes, also when the focus left the window (a button disabled while it runs)
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector(".modal-backdrop:not(.flash-backdrop)")) return;   // a confirm on top
      e.stopPropagation();
      void closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const browse = async (step: "boot" | "erase" | "firmware") => {
    const bin = step === "firmware";
    const p = await pickFilePath(bin ? "Firmware (.bin)" : "Script (.txt)", [bin ? "bin" : "txt"], paths[step] || undefined).catch(() => null);
    if (p) setPaths((m) => ({ ...m, [step]: p }));
  };
  const pathRow = (step: "boot" | "erase" | "firmware", label: string, ext: ".txt" | ".bin") => {
    const v = paths[step];
    const bad = v.trim() !== "" && !hasExt(v, ext);
    return (
      <>
        <label className="form-label" htmlFor={`flash-${step}`}>{label}</label>
        <div className="flash-path">
          <input id={`flash-${step}`} className="inp" value={v} spellCheck={false} disabled={locked} aria-invalid={bad}
            placeholder={`Full path of the ${ext} file on the backend PC`}
            onChange={(e) => setPaths((m) => ({ ...m, [step]: e.target.value }))} />
          <button className="btn btn-sm" onClick={() => void browse(step)} disabled={locked || !canPickPath} aria-label={`Browse for the ${label}`}
            title={canPickPath ? `Choose the ${ext} file` : "A browser can't tell a page a file's path – type the full path"}>…</button>
        </div>
        {bad && <div className="flash-hint bad">Choose a {ext} file</div>}
      </>
    );
  };
  const pathOk = (step: "boot" | "erase" | "firmware", ext: string) => hasExt(paths[step], ext);
  const action = (step: Step, label: string, onClick: () => void, enabled: boolean, title: string) => (
    <div className="flash-action">
      <span className={`flash-led led-${leds[step]}`} data-testid={`flash-led-${step}`} title={{ idle: "Not run yet", busy: "Running…", ok: "Done", fail: "Failed" }[leds[step]]} />
      <button className="btn" onClick={onClick} disabled={!enabled || locked} title={title}>
        {busy === step || (step === "firmware" && flashing) ? <Icon name="spinner" size={14} /> : null}{label}
      </button>
    </div>
  );
  const pct = flashPercent(progress);
  const needCh = ready ? "" : "Select the camera model and the input channel first";

  return (
    <div className="modal-backdrop flash-backdrop">
      <div className="modal flash-dialog" role="dialog" aria-modal="true" aria-label="Camera Flashing">
        <div className="flash-head">
          <Icon name="flash" /><h3>Camera Flashing</h3><span className="spacer" />
          <button className="icon-btn" onClick={() => void close()} disabled={busy !== null} aria-label="Close" title="Close"><Icon name="x" /></button>
        </div>
        <div className="flash-body">
          <fieldset className="flash-group">
            <legend>SERDES Initialization</legend>
            <label className="form-label" htmlFor="flash-cam">Select Camera Model (Board Name)</label>
            <select id="flash-cam" className="inp sel" value={cam} autoFocus disabled={locked}
              onChange={(e) => { setCam(e.target.value); setCh(""); }}>
              <option value="">{cameras.length ? "Choose a camera model…" : "The tester has no camera models"}</option>
              {cameras.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
            </select>
            <label className="form-label" htmlFor="flash-ch">Select Input Channel</label>
            <select id="flash-ch" className="inp sel" value={ch} disabled={locked || !cam} onChange={(e) => setCh(e.target.value)}>
              <option value="">{!cam ? "Choose a camera model first" : channels.length ? "Choose a channel…" : "This camera model has no channels"}</option>
              {channels.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            {action("serdes", "Initialize SERDES", () => void initSerdes(), ready, needCh || `Connect ${ch} (${wireSubject(TOPIC.connect, topic)})`)}
          </fieldset>

          <fieldset className="flash-group">
            <legend>Boot Loader Configurations</legend>
            {pathRow("boot", "Boot Loader - Script", ".txt")}
            {action("boot", "Flash Boot Loader", () => void sendScript("boot"), ready && pathOk("boot", ".txt"),
              needCh || (pathOk("boot", ".txt") ? `Send the boot loader script (${wireSubject(TOPIC.sendI2cFile, topic)})` : "Choose the boot loader script (.txt)"))}
          </fieldset>

          <fieldset className="flash-group">
            <legend>Erase Flash memory</legend>
            {pathRow("erase", "Erase Flash Memory - Script", ".txt")}
            {action("erase", "Erase Flash", () => void sendScript("erase"), ready && pathOk("erase", ".txt"),
              needCh || (pathOk("erase", ".txt") ? `Send the erase script (${wireSubject(TOPIC.sendI2cFile, topic)})` : "Choose the erase script (.txt)"))}
          </fieldset>

          <fieldset className="flash-group">
            <legend>Flash Firmware</legend>
            {pathRow("firmware", "Firmware Script", ".bin")}
            {action("firmware", "Flash Firmware", () => void flashFirmware(), ready && pathOk("firmware", ".bin"),
              needCh || (pathOk("firmware", ".bin") ? `Flash the firmware (${wireSubject(TOPIC.flashFw, topic)})` : "Choose the firmware file (.bin)"))}
            <div className="form-label">Progress</div>
            <div className="flash-progress" role="progressbar" aria-label="Firmware flashing progress" aria-valuemin={0} aria-valuemax={100}
              aria-valuenow={pct === null ? undefined : Math.round(pct)} data-testid="flash-progress">
              <div className={`flash-bar ${progress?.error ? "bad" : leds.firmware === "ok" ? "ok" : ""}`} style={{ width: `${pct ?? 0}%` }} />
            </div>
            <div className="flash-hint" data-testid="flash-progress-text">
              {progress ? `${progress.written} of ${progress.total} bytes${pct !== null ? ` (${pct.toFixed(0)} %)` : ""}${progress.error ? ` – ${progress.error}` : ""}`
                : flashing ? "Flashing started – waiting for progress…" : " "}
            </div>
          </fieldset>
        </div>
        <div className="flash-log" data-testid="flash-log" aria-live="polite">
          {sub.state === "error" && <div className="flash-line error">Progress updates unavailable: {sub.message}</div>}
          {lines.length === 0 && sub.state !== "error" && <div className="flash-line muted">Messages appear here.</div>}
          {lines.map((l, i) => (
            <div key={i} className={`flash-line ${l.level}`}><span className="flash-time">{new Date(l.at).toLocaleTimeString()}</span>{l.text}</div>
          ))}
          <div ref={logEnd} />
        </div>
      </div>
    </div>
  );
}
