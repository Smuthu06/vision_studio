/**
 * Help › Info: banner, application version, front-end build, backend build and the backend's hardware
 * platforms. The backend's version is asked for when the window opens (vision.healthCheck).
 */
import { useEffect, useRef, useState } from "react";
import { useBranding } from "../branding";
import { backendVersionOf } from "../core/runFile";
import { TOPIC } from "../core/vision";
import { natsRequest, type AppInfo } from "../platform";
import { Icon } from "./icons";

type Backend = { state: "checking" | "ok" | "unknown" | "none"; text: string; hint?: string };

/** The built-in banner: a lens and the frames it sends, on the brand blue. The name is text on top of it. */
function BuiltInBanner() {
  return (
    <svg className="about-art" viewBox="0 0 560 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="ab-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#0b1b3a" /><stop offset="1" stopColor="#1d4ed8" /></linearGradient>
        <radialGradient id="ab-lens" cx="0.38" cy="0.35" r="0.75"><stop offset="0" stopColor="#a5c8ff" /><stop offset="0.35" stopColor="#3b82f6" /><stop offset="1" stopColor="#081226" /></radialGradient>
      </defs>
      <rect width="560" height="160" fill="url(#ab-bg)" />
      {[0, 1, 2, 3].map((i) => <rect key={i} x={318 + i * 26} y={34 - i * 7} width={104} height={78 + i * 14} rx="6" fill="none" stroke="#93c5fd" strokeOpacity={0.5 - i * 0.1} />)}
      <circle cx="462" cy="80" r="56" fill="#0f172a" stroke="#93c5fd" strokeOpacity="0.55" strokeWidth="2" />
      <circle cx="462" cy="80" r="40" fill="url(#ab-lens)" />
      <circle cx="462" cy="80" r="17" fill="#050b18" fillOpacity="0.75" />
      <circle cx="447" cy="64" r="7" fill="#fff" fillOpacity="0.75" />
    </svg>
  );
}

export function AboutDialog({ info, canAskBackend, onSupport, onClose, toast }: {
  info: AppInfo;
  /** a NATS server is known (not the static page) */
  canAskBackend: boolean;
  onSupport: () => void;
  onClose: () => void;
  toast: (text: string, kind?: "success" | "error") => void;
}) {
  const brand = useBranding();
  const [backend, setBackend] = useState<Backend>({ state: "checking", text: "Asking the backend…" });
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeRef.current?.focus(); }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  useEffect(() => {
    if (!canAskBackend) { setBackend({ state: "none", text: "Not connected" }); return; }
    let live = true;
    void natsRequest(TOPIC.healthCheck, "{}").then((r) => {
      if (!live) return;
      if (!r.ok) return setBackend({ state: "none", text: "Not connected", hint: r.failure.message });
      const v = backendVersionOf(r.reply.payload);
      setBackend(v ? { state: "ok", text: v } : { state: "unknown", text: "Not reported by the backend", hint: "The backend answers, but its health-check reply has no \"version\"" });
    });
    return () => { live = false; };
  }, [canAskBackend]);

  const version = info.version ?? __APP_VERSION__;
  const copy = async () => {
    const text = [brand.name, `Application version: ${version}`, `Front-end build: ${__FRONTEND_BUILD__}`, `Backend build: ${backend.text}`,
      `Backend platforms: ${info.backendPlatforms.join(", ")}`].join("\n");
    try { await navigator.clipboard.writeText(text); toast("Version information copied", "success"); }
    catch { toast("The browser did not allow copying", "error"); }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal about-dialog" role="dialog" aria-modal="true" aria-labelledby="about-title" data-testid="about">
        <div className="about-banner" data-testid="about-banner">
          {brand.banner
            ? <img src={brand.banner} alt="" />
            : <><BuiltInBanner /><div className="about-name"><b>{brand.name}</b>{brand.subtitle && <span>{brand.subtitle}</span>}</div></>}
        </div>
        <div className="about-body">
          <h2 id="about-title">{brand.name}</h2>
          <dl className="about-facts">
            <dt>Application version</dt><dd data-testid="about-version">{version}</dd>
            <dt>Front-end build</dt><dd data-testid="about-frontend">{__FRONTEND_BUILD__}</dd>
            <dt>Backend build</dt><dd data-testid="about-backend" data-state={backend.state} title={backend.hint} aria-live="polite">{backend.text}</dd>
            <dt>Backend platforms</dt>
            <dd><ul className="about-platforms" data-testid="about-platforms">{info.backendPlatforms.map((p) => <li key={p}>{p}</li>)}</ul></dd>
          </dl>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => void copy()} title="For a support request">Copy</button>
            {info.supportUrl && <button type="button" className="btn" onClick={onSupport}><Icon name="lifebuoy" size={14} />Support</button>}
            <span className="spacer" />
            <button type="button" ref={closeRef} className="btn btn-primary" onClick={onClose}>Close</button>
          </div>
        </div>
      </div>
    </div>
  );
}
