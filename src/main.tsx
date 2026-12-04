import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { PopoutApp } from "./ui/Popout";
import { readPopoutInfo } from "./core/popout";
import "./styles.css";

// ?popout=<json>: the pop-out image window of one virtual channel
const popout = readPopoutInfo(location.search);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {popout ? <PopoutApp info={popout} /> : <App />}
  </StrictMode>,
);
