/**
 * Pop-out image window of one virtual channel (Run mode, right-click › Pop out image).
 * The main window opens it with the VC's details in the URL (?popout=<json>); the pop-out reads the
 * shared memory itself and asks the main window to send Refresh Image (so it is logged there).
 */
export interface PopoutInfo {
  /** node ids in the main window: the VC, its channel and its camera model */
  vcId: string;
  channelId: string;
  cameraId: string;
  /** e.g. "MSIL_SVC › CH1 › VC0 (Image)" */
  title: string;
  /** image sizes of the VC from the tester (shared memory size) */
  sizes: Array<[number, number]>;
  streamingMode: string;
}

/** Messages between the main window and the pop-out. */
export type PopoutMessage =
  | { type: "refresh"; vcId: string }
  | { type: "refreshed"; vcId: string; ok: boolean; message: string }
  | { type: "closed"; vcId: string };

export const POPOUT_PARAM = "popout";

export function popoutUrl(info: PopoutInfo, base = "index.html"): string {
  return `${base}?${POPOUT_PARAM}=${encodeURIComponent(JSON.stringify(info))}`;
}

export function readPopoutInfo(search: string): PopoutInfo | null {
  const raw = new URLSearchParams(search).get(POPOUT_PARAM);
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as PopoutInfo;
    return typeof j.vcId === "string" && Array.isArray(j.sizes) ? j : null;
  } catch { return null; }
}

/**
 * Selecting a node in the main window closes the pop-out unless the node is the pop-out's camera model
 * or belongs to its channel (the channel, its I2C worker, the same virtual channel). Another virtual
 * channel – even of the same channel – switches the backend's image, so it closes the pop-out too.
 * `path` = ids from the tree root to the selected node.
 */
export function popoutStaysOpen(info: PopoutInfo, path: string[], selectedType: string): boolean {
  const sel = path[path.length - 1];
  if (sel === info.cameraId || sel === info.vcId || sel === info.channelId) return true;
  if (selectedType === "testerVc") return false;
  if (path.includes(info.channelId)) return true;                       // I2C worker etc. of the channel
  // nodes above the camera model (tester, mode) are not "another channel"
  return selectedType === "tester" || selectedType === "testerMode";
}
