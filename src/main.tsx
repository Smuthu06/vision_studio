import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { PopoutApp } from "./ui/Popout";
import { readPopoutInfo } from "./core/popout";
import "./styles.css";
import { loadBranding } from "./branding";
import { announceTab } from "./platform";

// ?popout=<json>: the pop-out image window of one virtual channel
const popout = readPopoutInfo(location.search);
// web mode: the program exits when the last editor tab is closed (not counting pop-out windows)
if (!popout) announceTab();

// branding.ini (name, icon) first, so the first paint already shows it; never waits more than 1.5 s
void Promise.race([loadBranding(), new Promise((r) => setTimeout(r, 1500))]).then(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      {popout ? <PopoutApp info={popout} /> : <App />}
    </StrictMode>,
  );
});
