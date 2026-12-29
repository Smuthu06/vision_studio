/**
 * Branding: the application's name, subtitle and icon from branding.ini (read by the program next
 * to its executable; desktop: branding_info command, web mode: GET api/branding). Without the
 * program behind the page (static build) the built-in values stay.
 */
import { useSyncExternalStore } from "react";

const isDesktop: boolean = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export interface Branding {
  name: string;
  subtitle: string;
  /** data URL of the logo, or null for the built-in camera icon */
  icon: string | null;
  /** data URL of the picture in Help › Info, or null for the built-in banner */
  banner: string | null;
}

export const DEFAULT_BRANDING: Branding = { name: "Vision Studio", subtitle: "Camera Configuration Editor", icon: null, banner: null };

let current: Branding = DEFAULT_BRANDING;
const listeners = new Set<() => void>();

/** The application's name (for titles and messages). */
export const appName = (): string => current.name;
export const getBranding = (): Branding => current;

export function useBranding(): Branding {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, getBranding, getBranding);
}

function sanitize(j: unknown): Branding | null {
  if (!j || typeof j !== "object") return null;
  const o = j as Record<string, unknown>;
  const name = typeof o.name === "string" && o.name.trim() ? o.name.trim() : DEFAULT_BRANDING.name;
  const subtitle = typeof o.subtitle === "string" ? o.subtitle.trim() : DEFAULT_BRANDING.subtitle;
  const image = (v: unknown) => (typeof v === "string" && /^data:image\/(png|x-icon|svg\+xml|jpeg|gif|webp);base64,/.test(v) ? v : null);
  return { name, subtitle, icon: image(o.icon), banner: image(o.banner) };
}

export function setBranding(b: Branding) {
  current = b;
  applyToDocument(b);
  listeners.forEach((l) => l());
}

/** Browser tab: favicon (the logo, when there is one); the title is kept by the app. */
function applyToDocument(b: Branding) {
  if (typeof document === "undefined") return;
  if (b.icon) {
    let link = document.querySelector<HTMLLinkElement>("link[rel~='icon']");
    if (!link) { link = document.createElement("link"); link.rel = "icon"; document.head.appendChild(link); }
    link.href = b.icon;
  }
  const meta = document.querySelector<HTMLMetaElement>("meta[name='application-name']");
  if (meta) meta.content = b.name;
}

/** Reads the branding from the program (and gives a desktop window its icon). Never throws. */
export async function loadBranding(): Promise<Branding> {
  let got: Branding | null = null;
  try {
    if (isDesktop) {
      const { invoke } = await import("@tauri-apps/api/core");
      got = sanitize(await invoke("branding_info"));
    } else {
      const r = await fetch("api/branding", { cache: "no-store" });
      const type = r.headers.get("content-type") ?? "";
      if (r.ok && type.includes("json")) got = sanitize(await r.json());
    }
  } catch { /* no program behind the page: built-in branding */ }
  if (got) setBranding(got);
  return current;
}
