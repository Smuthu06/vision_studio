/** Bottom panel › Backend: what Start / Stop sent over NATS and what the vision backend replied. */
import { Icon } from "./icons";

export interface BackendEntry {
  id: number;
  at: number;                         // Date.now()
  level: "ok" | "error" | "info";
  title: string;                      // one line, e.g. "Backend: Tester configuration loaded"
  subject?: string;
  server?: string;
  elapsedMs?: number;
  body?: string;                      // the reply (pretty-printed when JSON) or the error text
}

/**
 * How a reply reads: JSON with status "error" / "failed" / "nok" or ok / success = false counts as
 * a refusal; its "message" (or "error") is the one-line summary. Anything else is accepted.
 */
export function readReply(payload: string): { accepted: boolean; message: string; pretty: string } {
  let j: unknown;
  try { j = JSON.parse(payload); } catch { j = undefined; }
  if (j === undefined || j === null || typeof j !== "object" || Array.isArray(j)) {
    const text = payload.trim();
    return { accepted: true, message: text ? (text.length > 120 ? `${text.slice(0, 117)}…` : text) : "(empty reply)", pretty: payload };
  }
  const o = j as Record<string, unknown>;
  const status = typeof o.status === "string" ? o.status.toLowerCase() : "";
  const refused = ["error", "failed", "fail", "nok", "rejected"].includes(status) || o.ok === false || o.success === false;
  const msg = [o.message, o.error, o.status].find((v) => typeof v === "string" && v) as string | undefined;
  return { accepted: !refused, message: msg ?? (refused ? "refused" : "accepted"), pretty: JSON.stringify(j, null, 2) };
}

const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour12: false });

export function BackendLog({ entries, server }: { entries: BackendEntry[]; server: string | null }) {
  if (!entries.length) {
    return (
      <div className="backend-log">
        <div className="empty-ok muted"><Icon name="play" size={16} />
          Start sends the tester configuration to the vision backend{server ? ` (${server})` : ""} and its reply is shown here.
        </div>
      </div>
    );
  }
  return (
    <div className="backend-log">
      {[...entries].reverse().map((e) => (
        <details key={e.id} className={`backend-entry be-${e.level}`} open={e.id === entries[entries.length - 1].id && !!e.body}>
          <summary>
            <Icon name={e.level === "ok" ? "check" : e.level === "error" ? "error" : "info"} size={15} className={`be-icon be-${e.level}`} />
            <span className="be-time">{time(e.at)}</span>
            <span className="be-title">{e.title}</span>
            <span className="be-meta muted">
              {e.subject && <code>{e.subject}</code>}
              {e.elapsedMs !== undefined && <span>{e.elapsedMs} ms</span>}
            </span>
          </summary>
          {e.body && <pre className="be-body">{e.body}</pre>}
        </details>
      ))}
    </div>
  );
}
