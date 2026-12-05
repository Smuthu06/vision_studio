/**
 * Run mode › Reaction FuSa: check one reaction analysis rule on one channel.
 *   vision.channel.fusaCheck {"reaction_analyzer_config":<rule>,"channelName":"CH0","cameraModel":"Renault"}
 *   → {"fusa_time":22,"status":"passed","data":"DEBA","code":200}
 */
import { parseLoose } from "./vision";
import type { Json } from "./schema";

export const fusaPayload = (rule: Json, channelName: string, cameraModel: string) =>
  ({ reaction_analyzer_config: rule, channelName, cameraModel });

export interface FusaResult {
  /** fusa_time: time taken for the reaction (ms) */
  time: number | null;
  status: string;
  data: string;
  /** true passed · false failed · null no verdict (no reply, refused, unexpected reply) */
  pass: boolean | null;
  message: string;
  at: number;
}

const PASS = /^(pass|passed|ok|success)$/i;
const FAIL = /^(fail|failed|nok|timeout|timed out)$/i;

export function parseFusaReply(text: string, at = Date.now()): FusaResult {
  const j = parseLoose(text);
  if (!j || typeof j !== "object" || Array.isArray(j))
    return { time: null, status: "", data: "", pass: null, message: `Unexpected reply: ${text.slice(0, 120) || "(empty)"}`, at };
  const o0 = j as Record<string, unknown>;
  const o = o0.data && typeof o0.data === "object" && !Array.isArray(o0.data) && !("status" in o0) ? o0.data as Record<string, unknown> : o0;
  const t = typeof o.fusa_time === "number" ? o.fusa_time : typeof o.fusa_time === "string" && o.fusa_time.trim() ? Number(o.fusa_time) : NaN;
  const status = String(o.status ?? "");
  const data = o.data === undefined || o.data === null || typeof o.data === "object" ? "" : String(o.data);
  const code = typeof o.code === "number" ? o.code : null;
  const pass = PASS.test(status) ? true : FAIL.test(status) ? false : null;
  const bad = code !== null && (code < 200 || code > 299);
  const message = String(o.message ?? o.error ?? "") || (bad ? `code ${code}` : status || "no status in the reply");
  return { time: Number.isFinite(t) ? t : null, status, data, pass: bad && pass === null ? false : pass, message, at };
}
