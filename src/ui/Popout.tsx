import { appName } from "../branding";
/**
 * The pop-out image window: the live image (shared memory) of one virtual channel, in a window of
 * its own. Refresh Image (Single streaming mode only) is sent by the main window, so it is logged there.
 */
import { useEffect, useState } from "react";
import { closeSelf, popoutListen, popoutPost, storage } from "../platform";
import { refreshAllowed } from "../core/vision";
import type { PopoutInfo } from "../core/popout";
import { ImageViewer, useLiveImage } from "./VcPanels";
import { Icon } from "./icons";

export function PopoutApp({ info }: { info: PopoutInfo }) {
  const live = useLiveImage(true, info.sizes.length ? info.sizes : null);
  const single = refreshAllowed(info.streamingMode);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    document.documentElement.dataset.theme = storage.get("vision-studio.theme") === "light" ? "light" : "dark";
    document.title = `Image – ${info.title} – ${appName()}`;
    const off = popoutListen((m) => {
      if (m.type === "refreshed" && m.vcId === info.vcId) {
        setBusy(false);
        setMessage(m.ok ? `Refreshed ${new Date().toLocaleTimeString()}` : m.message);
      }
    });
    const bye = () => void popoutPost({ type: "closed", vcId: info.vcId });
    window.addEventListener("pagehide", bye);
    return () => { off(); window.removeEventListener("pagehide", bye); };
  }, [info]);

  const refresh = () => {
    setBusy(true);
    setMessage("");
    void popoutPost({ type: "refresh", vcId: info.vcId });
    window.setTimeout(() => setBusy(false), 15000);   // the main window answers; don't stay busy forever
  };

  return (
    <div className="popout">
      <div className="popout-head">
        <Icon name="image" />
        <span className="popout-title" data-testid="popout-title">{info.title}</span>
        <span className={`live-state ${live.error ? "bad" : live.frame ? "ok" : ""}`} data-testid="live-state" title={live.error || undefined}>
          {live.error ? "No live image" : live.frame ? "Live" : "Waiting for the live image…"}
        </span>
        {!live.error && live.changedAt && <span className="muted" data-testid="live-changed">image changed {live.changedAt.toLocaleTimeString()}</span>}
        <span className="spacer" />
        {message && <span className="muted" data-testid="popout-message">{message}</span>}
        {single && (
          <button className="btn btn-sm" onClick={refresh} disabled={busy} data-testid="popout-refresh"
            title="Take a new frame (Single streaming mode); sent by the main window">
            <Icon name={busy ? "spinner" : "refresh"} size={14} /> Refresh Image
          </button>
        )}
        <button className="btn btn-sm" onClick={() => void closeSelf()} title="Close this window">Close</button>
      </div>
      {live.error && <div className="log-meta bad popout-error" data-testid="live-error">{live.error}</div>}
      <div className="popout-body">
        <ImageViewer fitOnResize frame={live.frame} url={null} empty={live.error ? "No live image" : "Waiting for the live image…"} />
      </div>
    </div>
  );
}
