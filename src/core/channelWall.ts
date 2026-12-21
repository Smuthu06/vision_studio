/**
 * Open bench camera wall: which channels are shown, how the screen is split, and what is sent
 * to the backend (vision.channel.selection) when the choice changes.
 *
 *   - At most 4 channels, from any camera models of the running tester.
 *   - 1 channel fills the screen, 2 sit side by side, 3 or 4 use a 2 × 2 grid; with 3 the fourth
 *     tile is a static "No channel chosen" warning.
 *   - Confirming sends one request per camera model: {"cameraModel": …, "channels": [...]}.
 *     A camera model that had channels before and has none now gets "channels": [], so the
 *     backend stops writing its images.
 */

/** Most channels the wall shows at once. */
export const MAX_WALL_CHANNELS = 4;

/** One channel that can be shown: its camera model and channel names (as on the wire). */
export interface WallChoice {
  cameraModel: string;
  channel: string;
}

/** Selection key of a channel: "<cameraModel>/<channel>". */
export const wallKey = (c: WallChoice) => `${c.cameraModel}/${c.channel}`;

/** Splits a selection key back into its names (the first "/" separates them). */
export function parseWallKey(key: string): WallChoice | null {
  const i = key.indexOf("/");
  if (i <= 0 || i === key.length - 1) return null;
  return { cameraModel: key.slice(0, i), channel: key.slice(i + 1) };
}

/** How the screen is split for `n` chosen channels. */
export interface WallLayout {
  /** columns of the grid */
  cols: 1 | 2;
  /** tiles on the screen: the channels, then empty tiles that show a warning */
  slots: number;
  /** short name, for the picker's preview */
  name: string;
}

export function wallLayout(n: number): WallLayout {
  if (n <= 1) return { cols: 1, slots: 1, name: "1 channel" };
  if (n === 2) return { cols: 2, slots: 2, name: "2 side by side" };
  return { cols: 2, slots: 4, name: "2 × 2 grid" };
}

/**
 * Ticks or unticks a channel. Adding one past the maximum is refused (the selection is returned
 * unchanged with `full: true`), so the operator unticks one first, as the picker says.
 */
export function toggleWall(selection: readonly string[], key: string, max = MAX_WALL_CHANNELS): { selection: string[]; full: boolean } {
  if (selection.includes(key)) return { selection: selection.filter((k) => k !== key), full: false };
  if (selection.length >= max) return { selection: [...selection], full: true };
  return { selection: [...selection, key], full: false };
}

/**
 * The selection to start with: the saved one, without channels the tester no longer has and
 * without duplicates; when nothing saved is left, the first channels of the tester.
 */
export function restoreWall(saved: unknown, available: readonly string[], max = MAX_WALL_CHANNELS): string[] {
  const have = new Set(available);
  const out: string[] = [];
  if (Array.isArray(saved))
    for (const k of saved) if (typeof k === "string" && have.has(k) && !out.includes(k) && out.length < max) out.push(k);
  return out.length ? out : available.slice(0, max);
}

/** Payload of one vision.channel.selection request. */
export interface SelectionRequest {
  cameraModel: string;
  channels: string[];
}

/**
 * The vision.channel.selection requests for a new selection: one per camera model with chosen
 * channels (in the order they were chosen), then one with no channels for each camera model
 * that had channels in `previous` and has none now.
 */
export function selectionRequests(previous: readonly string[], next: readonly string[]): SelectionRequest[] {
  const byModel = new Map<string, string[]>();
  for (const key of next) {
    const c = parseWallKey(key);
    if (!c) continue;
    const list = byModel.get(c.cameraModel) ?? [];
    if (!list.includes(c.channel)) list.push(c.channel);
    byModel.set(c.cameraModel, list);
  }
  const out: SelectionRequest[] = [...byModel].map(([cameraModel, channels]) => ({ cameraModel, channels }));
  for (const key of previous) {
    const c = parseWallKey(key);
    if (c && !byModel.has(c.cameraModel) && !out.some((r) => r.cameraModel === c.cameraModel))
      out.push({ cameraModel: c.cameraModel, channels: [] });
  }
  return out;
}

/** Where the choice of a tester is remembered ("Remember for this tester"). */
export const wallStorageKey = (tester: string) => `vision-studio.wall.${tester || "tester"}`;
