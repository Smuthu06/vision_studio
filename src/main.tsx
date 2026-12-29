import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { PopoutApp } from "./ui/Popout";
import { readPopoutInfo } from "./core/popout";
import "./styles.css";
import { getBranding, loadBranding } from "./branding";
import { announceTab } from "./platform";
import { brandSplash, removeSplash, splashStart, untilNats } from "./splash";

// ?popout=<json>: the pop-out image window of one virtual channel
const popout = readPopoutInfo(location.search);
// web mode: the program exits when the last editor tab is closed (not counting pop-out windows)
if (popout) removeSplash(); else announceTab();

// branding.ini (name, icon) first, so the first paint already shows it; never waits more than 1.5 s
void Promise.race([loadBranding(), new Promise((r) => setTimeout(r, 1500))]).then(async () => {
  if (!popout) {
    brandSplash(getBranding());
    await untilNats(getBranding().name); // no NATS server: the editor does not open
    splashStart();
  }
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      {popout ? <PopoutApp info={popout} /> : <App />}
    </StrictMode>,
  );
});
