/**
 * The loading screen (markup in index.html, animation in splash.css, so it shows before this script runs).
 * It ends when the start page has its folders, never later than MAX_MS after the script started. The first time
 * in a window it stays at least MIN_MS, so that the animation is seen; a reload, reduced motion, a click or a
 * key ends it as soon as the program is ready.
 *
 * No NATS server, no editor: untilNats() holds the start until the server's monitoring page answers.
 */
import type { Branding } from "./branding";
import { isDesktop, natsAlive, quitApp } from "./platform";

const MIN_MS = 1700, READY_MS = 260, FADE_MS = 400, MAX_MS = 6000;
const SEEN = "vision-studio.splash";

const el = (): HTMLElement | null => (typeof document === "undefined" ? null : document.getElementById("splash"));
let ready = false, hurry = false, wake: (() => void) | null = null;

const status = (text: string) => { const s = el()?.querySelector(".sp-status"); if (s) s.textContent = text; };

/** How long it still has to stay, `elapsed` ms after the page opened. */
export const splashRest = (elapsed: number, seen: boolean, reduced: boolean): number => (seen || reduced ? 0 : Math.max(0, MIN_MS - elapsed));

/** A pop-out window has none. */
export function removeSplash() { el()?.remove(); }

/** The name and logo of branding.ini; from here on the logo comes into focus. */
export function brandSplash(b: Branding) {
  const s = el();
  if (!s) return;
  s.querySelector(".sp-name")!.textContent = b.name;
  s.querySelector(".sp-sub")!.textContent = b.subtitle;
  if (b.icon) {
    const img = document.createElement("img");
    img.src = b.icon; img.alt = "";
    s.querySelector(".sp-mark")!.replaceChildren(img);
  }
  s.classList.add("named");
}

/** Waits for the NATS server. Without one the screen says so and keeps asking; the program opens by itself once it answers. */
export async function untilNats(app: string): Promise<void> {
  const s = el();
  status("Looking for the NATS server");
  for (let tries = 1; ; tries++) {
    const a = await natsAlive().catch((e) => ({ required: true, alive: false, url: "", error: String(e) }));
    // null after a failure: the program behind the page has ended, so keep waiting
    if (a ? a.alive || !a.required : tries === 1) break;
    if (s && a && tries >= 2 && !s.classList.contains("down")) {
      s.classList.add("down");
      status("");
      const text = (sel: string, t: string) => { s.querySelector(sel)!.textContent = t; };
      text(".sp-down h2", "The NATS server is not running");
      text(".sp-down-why", `No answer from ${a.url}`);
      text(".sp-down-do", `Start the NATS server with monitoring on (nats-server -m 8222). ${app} opens by itself as soon as it answers.`);
      s.querySelector<HTMLElement>(".sp-quit")!.hidden = !isDesktop;
      s.querySelector(".sp-quit")!.addEventListener("click", () => void quitApp());
      s.querySelector(".sp-down-why")!.setAttribute("title", a.error ?? "");
    }
    await new Promise<void>((r) => {
      const t = setTimeout(r, tries < 2 ? 500 : 2000);
      const again = s?.querySelector<HTMLButtonElement>(".sp-again");
      if (again) again.onclick = () => { clearTimeout(t); r(); };
    });
  }
  s?.classList.remove("down");
}

/** The program itself starts now. */
export function splashStart() {
  const s = el();
  if (!s) return;
  status("Reading the configuration folders");
  const skip = () => { hurry = true; wake?.(); };
  s.addEventListener("pointerdown", skip, { once: true });
  window.addEventListener("keydown", skip, { once: true });
  setTimeout(splashReady, MAX_MS);
}

/** The start page can be used. */
export function splashReady() {
  const s = el();
  if (ready || !s) return;
  ready = true;
  let seen = false;
  try { seen = sessionStorage.getItem(SEEN) !== null; sessionStorage.setItem(SEEN, "1"); } catch { /* no storage: shown in full */ }
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const leave = () => { s.classList.add("leave"); setTimeout(() => s.remove(), FADE_MS); };
  const lock = () => {
    if (s.classList.contains("ready")) return;
    s.classList.add("ready");
    status("Ready");
    setTimeout(leave, hurry || seen || reduced ? 0 : READY_MS);
  };
  const rest = hurry ? 0 : splashRest(performance.now(), seen, reduced);
  wake = lock;
  if (rest) setTimeout(lock, rest); else lock();
}
