/**
 * run.json: what Vision Studio writes into the backend's run folder at each Start logging.
 *
 * The backend makes the folder (one per Start logging) and returns its path in the reply; only
 * Vision Studio knows whether the run is a manual session or a sequence, who runs it, and which
 * tester, project and sequence version ran. The file is written "in_progress" at Start logging and
 * replaced at Stop with the final status and verdict (the Rust core writes it through a temporary
 * file and a rename, and adds its own version and the operator when they are missing).
 */
import type { CommandReply } from "./vision";
import type { RunResult, StepResult } from "./sequenceEngine";

export const RUN_SCHEMA_VERSION = 1;

export type RunMode = "manual" | "sequence";
export type RunStatus = "in_progress" | "finished";
/** manual sessions have no verdict; a sequence's is its result */
export type RunVerdict = "passed" | "failed" | "aborted" | "error" | null;

export interface RunSequenceInfo {
  sequenceId: string;
  title: string;
  version: string;
  /** file name in the sequence folder (or the name it was opened as) */
  file?: string;
  /** the sequence folder: the Rust core asks git there for the file's last commit */
  dir?: string;
  /** git commit of the file, when the sequence folder is a git repository (filled in by the Rust core) */
  gitCommit?: string | null;
  verdict?: RunVerdict;
}

export interface RunCamera { cameraModel: string; channels: string[]; startedAt: string; endedAt: string | null }

export interface RunFile {
  schemaVersion: number;
  kind: "vision-studio.run";
  status: RunStatus;
  mode: RunMode;
  verdict: RunVerdict;
  /** local time, "2026-12-28 10:41:01.123" (like the backend's timestamps) */
  startedAt: string;
  endedAt: string | null;
  /** the camera model whose Start logging made the run, and its channels */
  cameraModel: string;
  channels: string[];
  /** every camera model that logs into this folder: the backend may write several into one log */
  cameras?: RunCamera[];
  /** label typed in Review (optional) */
  label?: string;
  operator?: string;
  tester: { name: string; file?: string; snapshot: unknown };
  project: { name: string; file?: string; snapshot: unknown } | null;
  sequence: RunSequenceInfo | null;
  versions: { visionStudio?: string; backend?: Record<string, unknown> };
  /** the backend's log files at Stop: Review flags any that are missing later */
  logFiles?: string[];
  /** what Stop logging answered (or why the run ended without it) */
  endReason?: string;
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
/** Local time as the backend writes it: "2026-12-28 10:41:01.123" (no time zone). */
export function localStamp(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

/** The run folder from a Start logging reply: data.logFolder (also accepted: folderPath, logPath, path, folder). */
export function logFolderOf(reply: CommandReply | null): string | null {
  if (!reply?.ok) return null;
  for (const o of [reply.data, reply.json]) {
    if (!o) continue;
    for (const k of ["logFolder", "folderPath", "logPath", "path", "folder"]) {
      const v = o[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
  }
  return null;
}

/** Versions in a backend reply (Start / health check): a "versions" object, or keys that name a version. */
export function backendVersions(...replies: Array<Record<string, unknown> | null | undefined>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const r of replies) {
    if (!r) continue;
    for (const o of [r, typeof r.data === "object" && r.data ? (r.data as Record<string, unknown>) : null]) {
      if (!o) continue;
      const v = o.versions;
      if (v && typeof v === "object" && !Array.isArray(v)) Object.assign(out, v);
      for (const [k, val] of Object.entries(o))
        if (/version|firmware|bitfile/i.test(k) && k !== "version" && k !== "versions" && (typeof val === "string" || typeof val === "number")) out[k] = val;
    }
  }
  return out;
}

/**
 * The backend's own version in its health-check reply: versions.backend, backendVersion, buildVersion or
 * version (here "version" can only be the backend's; in the Start reply it is the tester's). null = not reported.
 */
export function backendVersionOf(payload: string): string | null {
  let j: unknown;
  try { j = JSON.parse(payload); } catch { return null; }
  if (!j || typeof j !== "object") return null;
  const o = j as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" || typeof v === "number") && String(v).trim() ? String(v).trim() : null;
  for (const x of [o, o.data]) {
    if (!x || typeof x !== "object") continue;
    const y = x as Record<string, unknown>;
    const v = y.versions && typeof y.versions === "object" ? (y.versions as Record<string, unknown>).backend : undefined;
    const hit = text(v) ?? text(y.backendVersion) ?? text(y.backend_version) ?? text(y.buildVersion) ?? text(y.version);
    if (hit) return hit;
  }
  return null;
}

export interface RunStart {
  at: number;
  cameraModel: string;
  channels: string[];
  mode: RunMode;
  tester: RunFile["tester"];
  project: RunFile["project"];
  sequence: RunSequenceInfo | null;
  backend: Record<string, unknown>;
  operator?: string;
}

export function startRunFile(s: RunStart): RunFile {
  return {
    schemaVersion: RUN_SCHEMA_VERSION, kind: "vision-studio.run", status: "in_progress", mode: s.mode, verdict: null,
    startedAt: localStamp(s.at), endedAt: null, cameraModel: s.cameraModel, channels: s.channels,
    cameras: [{ cameraModel: s.cameraModel, channels: s.channels, startedAt: localStamp(s.at), endedAt: null }],
    ...(s.operator ? { operator: s.operator } : {}),
    tester: s.tester, project: s.project, sequence: s.sequence, versions: { backend: s.backend },
  };
}

/** Another camera model (or the same one again) starts logging into a run's folder: the run goes on with it. */
export function addRunCamera(r: RunFile, cameraModel: string, channels: string[], at: number): RunFile {
  const cameras = (r.cameras ?? [{ cameraModel: r.cameraModel, channels: r.channels, startedAt: r.startedAt, endedAt: r.endedAt }]);
  const known = cameras.find((c) => c.cameraModel === cameraModel);
  const { endReason: _, logFiles: __, ...rest } = r;
  return { ...rest, status: "in_progress", endedAt: null,
    cameras: known ? cameras.map((c) => (c === known ? { ...c, channels, endedAt: null } : c)) : [...cameras, { cameraModel, channels, startedAt: localStamp(at), endedAt: null }] };
}

/** One camera model stops logging; `last` = none logs into the folder any more, so the run ends too (finishRunFile). */
export function endRunCamera(r: RunFile, cameraModel: string, at: number): { file: RunFile; last: boolean } {
  const cameras = (r.cameras ?? []).map((c) => (c.cameraModel === cameraModel && !c.endedAt ? { ...c, endedAt: localStamp(at) } : c));
  return { file: { ...r, cameras }, last: cameras.every((c) => c.endedAt) };
}

/** Stop: the final status, the end time, the log files then in the folder and, for a sequence, its verdict. */
export function finishRunFile(r: RunFile, at: number, opts: { verdict?: RunVerdict; logFiles?: string[]; endReason?: string } = {}): RunFile {
  const verdict = opts.verdict !== undefined ? opts.verdict : r.verdict;
  return {
    ...r, status: "finished", endedAt: localStamp(at), verdict,
    ...(r.sequence ? { sequence: { ...r.sequence, verdict } } : {}),
    ...(opts.logFiles ? { logFiles: opts.logFiles } : {}),
    ...(opts.endReason ? { endReason: opts.endReason } : {}),
  };
}

// ------------------------------------------------------------------------- sequence_results.duckdb
export interface Decision { stepId: string; question: string; answer: string; at: number }

/** What the Rust core writes into sequence_results.duckdb: times as local text. */
export function sequenceResults(res: RunResult, decisions: Decision[], extra: { file?: string; gitCommit?: string | null } = {}) {
  const t = (ms: number | null) => (ms === null ? null : localStamp(ms));
  const step = (s: StepResult) => ({
    id: s.id, title: s.title, feature: s.feature, requirementId: s.requirementId, cameraModel: s.cameraModel, channel: s.channel, cleanup: s.cleanup, status: s.status, message: s.message,
    attempts: s.attempts, startedAt: t(s.startedAt), endedAt: t(s.endedAt), files: s.files,
    measurements: s.measurements.map((m) => ({ name: m.name, value: m.value, unit: m.unit, limit: m.limit, ok: m.ok })),
  });
  return {
    run: { sequenceId: res.sequenceId, title: res.title, version: res.version, tester: res.tester, operator: res.operator, verdict: res.verdict,
      startedAt: t(res.startedAt), endedAt: t(res.endedAt), file: extra.file, gitCommit: extra.gitCommit ?? undefined },
    steps: res.steps.map(step),
    decisions: decisions.map((d) => ({ stepId: d.stepId, question: d.question, answer: d.answer, at: localStamp(d.at) })),
  };
}
