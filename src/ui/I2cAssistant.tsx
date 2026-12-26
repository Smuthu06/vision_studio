/**
 * I2C Assistant: the second tab of the Assistant (F2). The chips come from the open tester or project, or from
 * the dropdowns; questions are answered from the register database (core/i2cAssistant.ts) – no AI.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  answer, binary, chipData, CHIP_ROLES, clearsOnRead, fieldBits, fieldValue, linkOf, linkProblem, matchChip, meaning, recipeText, regHex, ROLE_LABEL,
  type Answer, type ChipData, type ChipInfo, type ChipRole, type Chosen, type Recipe, type Reg, type RegisterDbFile, type Rule,
} from "../core/i2cAssistant";
import type { CameraChips } from "../core/ctpTester";
import { loadChip, loadRegisterDb, storage } from "../platform";
import { Icon } from "./icons";

export interface LiveRead { cameraId: string; channelId: string; slave: string; mode: "8 Bit" | "16 Bit"; data: string }
export interface I2cAssistantProps {
  /** the camera models of the open tester or project, with their chips */
  cameras: CameraChips[];
  /** the one the tree's selection belongs to */
  selectedCamera: string | null;
  source: "tester" | "project" | null;
  running: boolean;
  /** reads one byte through the vision backend; an error text when it can't */
  onRead: (r: LiveRead) => Promise<{ value: number } | { error: string }>;
}

const PICKS = "vision-studio.i2cAssistant.chips", SLAVES = "vision-studio.i2cAssistant.slaves";
type Picks = Record<string, Partial<Record<ChipRole, string>>>;
const stored = <T,>(key: string): Record<string, T> => {
  try { const v = JSON.parse(storage.get(key) ?? "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; }
};
const TRY = ["What is the 0x30 register in the serializer?", "Link lock status", "CRC error"];

export function I2cAssistant({ cameras, selectedCamera, source, running, onRead, active }: I2cAssistantProps & { active: boolean }) {
  const [db, setDb] = useState<RegisterDbFile | null>(null);
  const [data, setData] = useState<Record<string, ChipData | { error: string }>>({});
  const [camId, setCamId] = useState<string | null>(null);
  const [picks, setPicks] = useState<Picks>(() => stored(PICKS));
  const [draft, setDraft] = useState("");
  const [question, setQuestion] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const reload = () => { setData({}); void loadRegisterDb().then(setDb); };
  useEffect(reload, []);
  useEffect(() => { if (active) inputRef.current?.focus(); }, [active]);

  const cam = cameras.find((c) => c.id === (camId ?? selectedCamera)) ?? cameras.find((c) => c.id === selectedCamera) ?? cameras[0] ?? null;
  // your own choice is remembered on this PC per camera model, never written into the tester
  const pickKey = cam ? `${source}:${cam.name}` : "";
  const mine = picks[pickKey] ?? {};
  const pick = (role: ChipRole, device: string | null) => {
    const own = { ...mine };
    if (device) own[role] = device; else delete own[role];
    const next = { ...picks, [pickKey]: own };
    setPicks(next);
    storage.set(PICKS, JSON.stringify(next));
  };
  const chips = useMemo(() => db?.devices ?? [], [db]);
  const rows = CHIP_ROLES.map((role) => {
    const given = cam?.[role] ?? "";
    const m = matchChip(given, role, chips);
    const own = mine[role] ? chips.find((c) => c.device === mine[role] && c.role === role) : undefined;
    return { role, given, info: own ?? m?.chip, own: !!own && own.device !== m?.chip.device, exact: m?.exact ?? true, name: own?.device ?? m?.chip.device ?? given };
  });

  const need = rows.map((r) => r.info?.device).filter((d): d is string => !!d && !(d in data));
  useEffect(() => {
    for (const d of new Set(need))
      void loadChip(d).then((x) => setData((m) => ({ ...m, [d]: chipData(x) })), (e) => setData((m) => ({ ...m, [d]: { error: (e as Error).message ?? String(e) } })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [need.join()]);
  const loading = !db || need.length > 0;
  const failed = rows.map((r) => r.info && data[r.info.device]).find((d): d is { error: string } => !!d && "error" in d);

  const chosen: Chosen[] = rows.map((r) => { const d = r.info && data[r.info.device]; return { role: r.role, name: r.name, info: r.info, data: d && !("error" in d) ? d : undefined }; });
  const answers = question && !loading ? answer(question, chosen) : [];
  const ask = (q: string) => { setDraft(q); setQuestion(q.trim()); bodyRef.current?.scrollTo?.({ top: 0 }); };
  const problem = linkProblem(rows[0].info, rows[1].info);

  if (db && (db.missing || db.error || !chips.length)) return (
    <div className="assist-body" data-testid="i2c-nodb">
      <h4 className="assist-h">{db.error ? "Register database not readable" : "No register database yet"}</h4>
      {db.error ? <p className="assist-warntext">{db.error}</p> : <p>Make it from your datasheet PDFs, then choose Try again:</p>}
      {!db.error && <pre className="i2ca-pre">python tools/i2c_db/i2c_db.py {"<PDF or folder>"} --db {db.path ?? "i2c_registers.sqlite"}</pre>}
      <button type="button" className="btn btn-sm" onClick={reload}>Try again</button>
    </div>
  );

  return (
    <>
      <section className="i2ca-chips" aria-label="Chips">
        <div className="i2ca-source">
          {!cam ? <span>No tester open. Choose your chips.</span>
            : cameras.length > 1 ? (
              <label>Camera model <select aria-label="Camera model" value={cam.id} onChange={(e) => { setCamId(e.target.value); }}>
                {cameras.map((c) => <option key={c.id} value={c.id}>{c.name}{c.mode ? ` (${c.mode})` : ""}</option>)}</select></label>
            ) : <span>Camera model {cam.name}, from the open {source}</span>}
          {cam && rows.some((r) => r.own) && <button type="button" className="link-btn" onClick={() => { const n = { ...picks }; delete n[pickKey]; setPicks(n); storage.set(PICKS, JSON.stringify(n)); }}>Use {source} chips</button>}
        </div>
        {rows.map((r) => <ChipRow key={r.role} {...r} chips={chips} source={source} onPick={(d) => pick(r.role, d)} />)}
        {rows.filter((r) => !r.own && !r.exact && r.info).map((r) => (
          <p key={r.role} className="i2ca-note">The {source} says {r.given}. Showing {r.info!.device}: check that it is the same variant.</p>
        ))}
        {problem && <p className="i2ca-alert" role="alert">{problem}</p>}
      </section>
      <form className="i2ca-ask" onSubmit={(e) => { e.preventDefault(); ask(draft); }}>
        <div className="i2ca-askrow">
          <input ref={inputRef} aria-label="Register question" value={draft} placeholder="e.g. what is 0x30 in the serializer?" onChange={(e) => setDraft(e.target.value)} spellCheck={false} />
          <button type="submit" className="btn btn-primary" disabled={!draft.trim()}>Ask</button>
        </div>
      </form>
      <div className="assist-body" ref={bodyRef} aria-live="polite" data-testid="i2c-answers">
        {failed && <p className="assist-warntext">{failed.error}</p>}
        {question && loading ? <p className="muted">Reading the register database…</p>
          : !question ? (
            <div className="i2ca-idle">
              <p>Ask by address, register name or bit name. Add a value to have it decoded, e.g. <b>0x13 = 0x18</b>.</p>
              {TRY.map((t) => <button key={t} type="button" className="i2ca-try" onClick={() => ask(t)}>{t}</button>)}
            </div>
          ) : answers.map((a) => <AnswerCard key={`${a.role}-${question}`} a={a} info={rows.find((r) => r.role === a.role)?.info} running={running} cam={cam} onRead={onRead}
            onAsk={ask} pair={pairOf(a, chosen)} />)}
      </div>
    </>
  );
}

/** The same register on the chip at the other end of the link (same name and address), e.g. GPIO_FWD_CDLY. */
function pairOf(a: Answer, chosen: Chosen[]): { role: ChipRole; device: string; reg: Reg } | null {
  if (a.kind !== "register" || a.role === "imager") return null;
  const role: ChipRole = a.role === "serializer" ? "deserializer" : "serializer";
  const me = chosen.find((c) => c.role === a.role), c = chosen.find((x) => x.role === role);
  if (!me?.info || !c?.info || !c.data || !linkOf(c.info) || linkOf(c.info) !== linkOf(me.info)) return null;
  const reg = c.data.registers.find((r) => r.space === a.reg.space && r.addr === a.reg.addr && !r.reserved && r.name === a.reg.name);
  return reg ? { role, device: c.info.device, reg } : null;
}

function ChipRow({ role, given, info, own, name, chips, source, onPick }: {
  role: ChipRole; given: string; info?: ChipInfo; own: boolean; name: string; chips: ChipInfo[]; source: string | null; onPick: (d: string | null) => void;
}) {
  const id = useId();
  const mine = chips.filter((c) => c.role === role);
  const tag = own || (info && !source) ? "Chosen" : info ? `From ${source}` : given ? "No register data" : source ? `Not in ${source}` : "";
  const warn = !info && !!tag;
  return (
    <div className={`i2ca-row ${warn ? "warn" : ""}`} data-testid={`i2c-chip-${role}`}>
      <label htmlFor={id}>{ROLE_LABEL[role]}</label>
      <select id={id} value={info?.device ?? ""} disabled={!mine.length} onChange={(e) => onPick(e.target.value || null)}
        title={mine.length ? undefined : `No ${ROLE_LABEL[role].toLowerCase()} datasheet in the register database yet`}>
        {!info && <option value="">{given ? name : mine.length ? `Choose ${ROLE_LABEL[role].toLowerCase()}` : "No datasheet yet"}</option>}
        {mine.map((c) => <option key={c.device} value={c.device}>{c.device}</option>)}
      </select>
      {tag && <span className={`i2ca-tag ${warn ? "warn" : own ? "" : "ok"}`}>{tag}</span>}
    </div>
  );
}

const Where = ({ a }: { a: Answer }) => <div className="i2ca-where">{ROLE_LABEL[a.role]}{a.chip ? ` · ${a.chip}` : ""}</div>;
const Notes = ({ rules }: { rules: Rule[] }) => rules.length ? <div className="i2ca-notes"><b>Datasheet notes</b><ul>{rules.map((r) => <li key={r.text}>{r.text}{r.page ? ` (page ${r.page})` : ""}</li>)}</ul></div> : null;
function Links({ title, regs, onAsk, role }: { title: string; regs: Reg[]; onAsk: (r: Reg) => void; role: ChipRole }) {
  return regs.length ? (
    <div className="i2ca-links"><span>{title}</span>
      {regs.map((r) => <button key={`${r.space}-${r.addr}`} type="button" onClick={() => onAsk(r)} data-testid="i2c-link" aria-label={`${r.hex} ${r.name}, ${ROLE_LABEL[role].toLowerCase()}`}>
        <span className="mono">{r.hex}</span><span>{r.name}</span>{r.space !== "main" && <small>{r.space}</small>}</button>)}
    </div>
  ) : null;
}

function AnswerCard({ a, info, running, cam, onRead, onAsk, pair }: {
  a: Answer; info?: ChipInfo; running: boolean; cam: CameraChips | null; onRead: I2cAssistantProps["onRead"]; onAsk: (q: string) => void; pair: ReturnType<typeof pairOf>;
}) {
  const [open, setOpen] = useState<Reg | null>(null);         // another register of the list, shown in place
  const role = ROLE_LABEL[a.role].toLowerCase();
  if (a.kind === "register" || (open && info)) {
    const main = a.kind === "register" ? a : null;
    const reg = open ?? main!.reg;
    return <RegisterCard key={`${reg.space}-${reg.addr}`} a={a} reg={reg} asked={open ? null : main!.value} info={info!} running={running} cam={cam} onRead={onRead} onBack={open ? () => setOpen(null) : undefined}>
      {!open && main && <>
        <Notes rules={main.rules} />
        {pair && <Links title={`Same register in the ${ROLE_LABEL[pair.role].toLowerCase()} (${pair.device})`} regs={[pair.reg]} role={pair.role} onAsk={() => onAsk(`${pair.reg.hex} in the ${ROLE_LABEL[pair.role].toLowerCase()}`)} />}
        <Links title="Same address in another register block" regs={main.sameAddress} role={a.role} onAsk={setOpen} />
        {main.recipes.map((r) => <RecipeCard key={r.name} chip={a.chip} r={r} />)}
        <Links title="Other matches" regs={main.others} role={a.role} onAsk={setOpen} />
      </>}
    </RegisterCard>;
  }
  return (
    <article className="i2ca-card" data-testid="i2c-answer">
      <div className="i2ca-top">
        <Where a={a} />
        {a.kind === "choose" && <><h3>Choose the {role} first</h3><p>Pick it in the list above.</p></>}
        {a.kind === "noData" && <><h3>No register data for this {role}</h3><p>Add its datasheet to the register database with <code>tools/i2c_db</code>, or choose another chip above.</p></>}
        {a.kind === "noSequence" && <><h3>No sequence stored for this chip</h3><p>Its datasheet entry holds registers only. A working init script can be added as a sequence.</p></>}
        {a.kind === "nothing" && <><h3>Nothing found</h3><p>Try the register or bit name as printed in the datasheet, or an address such as 0x13.</p></>}
        {a.kind === "reserved" && <><h3><span className="mono">{a.reg.hex}</span> Reserved</h3><p>The datasheet lists this address as reserved{a.reg.page ? ` (page ${a.reg.page})` : ""}. Do not write to it.</p></>}
        {a.kind === "missing" && <><h3><span className="mono">{a.hex}</span> Not in the datasheet</h3><p>The {a.chip} datasheet doesn’t describe this address. Do not write to it.</p>
          {a.ownAddress && <p>{a.hex} is also an I2C device address of this chip, if that is what you meant.</p>}</>}
        {a.kind === "recipes" && <><h3>{a.all ? "Sequences in the datasheet" : "Matching sequences"}</h3>
          <p>Drafts taken from the datasheet. They are parts of a start-up, not a complete one, and need a check on the bench.</p></>}
      </div>
      {a.kind === "missing" && <Links title="Nearest documented registers" regs={a.near} role={a.role} onAsk={setOpen} />}
      {a.kind === "reserved" && <Links title="Same address in another register block" regs={a.sameAddress} role={a.role} onAsk={setOpen} />}
      {a.kind === "recipes" && <>{a.recipes.map((r) => <RecipeCard key={r.name} chip={a.chip} r={r} />)}<Notes rules={a.rules} /></>}
    </article>
  );
}

function RecipeCard({ chip, r }: { chip: string; r: Recipe }) {
  const [copied, setCopied] = useState(false);
  return (
    <details className="i2ca-recipe" data-testid="i2c-recipe">
      <summary><b>{r.name}</b><span className="i2ca-tag warn">Draft</span></summary>
      <p>{r.when}{r.conditions ? `. ${r.conditions}` : ""}{r.page ? ` (page ${r.page})` : ""}</p>
      <table><thead><tr><th>Register</th><th>Value</th><th>Mask</th><th>Note</th></tr></thead>
        <tbody>{r.steps.map((s, i) => <tr key={i}><td className="mono">{s.addr}</td><td className="mono">{s.value}</td><td className="mono">{s.mask}</td><td>{s.note}</td></tr>)}</tbody></table>
      <p>A mask other than 0xFF means: read the register, change only these bits, write it back.</p>
      <button type="button" className="btn btn-sm" onClick={() => void navigator.clipboard?.writeText(recipeText(chip, r)).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); })}>
        <Icon name="copy" size={13} />{copied ? "Copied" : "Copy"}</button>
    </details>
  );
}

function RegisterCard({ a, reg, asked, info, running, cam, onRead, onBack, children }: {
  a: Answer; reg: Reg; asked: number | null; info: ChipInfo; running: boolean; cam: CameraChips | null; onRead: I2cAssistantProps["onRead"]; onBack?: () => void; children?: React.ReactNode;
}) {
  const [live, setLive] = useState<{ value: number; at: string } | null>(null);
  const reset = reg.reset && /^0x/i.test(reg.reset) ? parseInt(reg.reset, 16) : null;
  const value = live?.value ?? asked;
  const shown = value ?? reset;
  const named = reg.fields.filter((f) => !f.reserved);
  return (
    <article className="i2ca-card" data-testid="i2c-answer">
      <div className="i2ca-top">
        {onBack && <button type="button" className="btn btn-sm btn-ghost assist-back" onClick={onBack}><Icon name="chevronRight" size={13} className="flip" />Back</button>}
        <Where a={a} />
        <h3><span className="mono">{reg.hex}</span> {reg.name}</h3>
        {reg.description && <p>{reg.description}</p>}
        {reg.space !== "main" && <p>In the block “{reg.space}”: not at this address directly, but through the chip’s indirect access registers.</p>}
        {reg.portPaged && <p>Exists once per RX port. Select the port first.</p>}
      </div>
      {reg.fields.length > 0 && <div className="i2ca-bits">
        <div className="i2ca-bitshead"><span>{live ? `Read at ${live.at}` : asked !== null ? "Value you gave" : "Reset value"}, bit 7 to 0</span><b className="mono">{shown !== null ? regHex(shown, 8) : reg.reset ?? "not given"}</b></div>
        <div className="i2ca-bar">
          {reg.fields.map((f) => { const v = value !== null ? fieldValue(f, value) : f.def; return (
            <div key={f.msb} style={{ flexGrow: f.msb - f.lsb + 1 }} className={f.reserved ? "res" : ""}><span className="mono">{v !== null ? binary(v, f) : "?"}</span><small className="mono">{fieldBits(f)}</small></div>); })}
        </div>
      </div>}
      {named.length > 0 && <table className="i2ca-fields">
        <thead><tr><th>Bits</th><th>Field</th><th>Access</th></tr></thead>
        <tbody>{named.map((f) => { const v = value !== null ? fieldValue(f, value) : f.def, m = v !== null ? meaning(f, v) : null; return (
          <tr key={f.msb}><td className="mono">{fieldBits(f)}</td>
            <td><b>{f.name}</b>
              {v !== null && <div className="i2ca-val">{value !== null ? "Now" : "Default"} <span className="mono">{v}</span>{m ? `: ${m}` : ""}</div>}
              {f.description && <div className="i2ca-desc">{f.description}</div>}
              {f.decode && <div className="i2ca-desc">{f.decode}</div>}
              {f.review && <div className="i2ca-review">Check in the datasheet: {f.review}</div>}</td>
            <td>{f.type ?? "?"}</td></tr>); })}</tbody>
      </table>}
      {reg.review && <p className="i2ca-review i2ca-pad">Check in the datasheet: {reg.review}</p>}
      {children}
      <div className="i2ca-foot"><span>{info.document}{reg.page ? `, PDF page ${reg.page}` : ""}</span><span className={/^draft/i.test(info.status) ? "i2ca-review" : ""}>{/^draft/i.test(info.status) ? "Not reviewed yet" : info.status}</span></div>
      {reg.space === "main" && <LiveReader reg={reg} info={info} running={running} cam={cam} onRead={onRead} onValue={(v) => setLive({ value: v, at: new Date().toLocaleTimeString() })} />}
    </article>
  );
}

/** One byte through the backend. The user states the slave address: chips have several (straps, aliases), and nothing is guessed. */
function LiveReader({ reg, info, running, cam, onRead, onValue }: { reg: Reg; info: ChipInfo; running: boolean; cam: CameraChips | null; onRead: I2cAssistantProps["onRead"]; onValue: (v: number) => void }) {
  const id = useId();
  const key = `${cam?.name ?? ""}:${info.device}`;
  const [slave, setSlave] = useState(() => stored<string>(SLAVES)[key] ?? "");
  const [chId, setChId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const channel = cam?.channels.find((c) => c.id === chId) ?? cam?.channels[0];
  if (!running || !cam || !channel) return <div className="i2ca-live"><button type="button" className="btn btn-sm" disabled>Read live value</button><span>Press Start with a tester open to read from the camera.</span></div>;
  const hex = slave.trim().replace(/^0x/i, "");
  const ok = /^[0-9a-f]{1,2}$/i.test(hex);
  const read = async () => {
    setBusy(true); setError(null);
    storage.set(SLAVES, JSON.stringify({ ...stored<string>(SLAVES), [key]: slave.trim() }));
    const r = await onRead({ cameraId: cam.id, channelId: channel.id, slave: hex, mode: info.regAddrBits > 8 ? "16 Bit" : "8 Bit", data: reg.addr.toString(16).toUpperCase().padStart(info.regAddrBits > 8 ? 4 : 2, "0") });
    setBusy(false);
    if ("error" in r) setError(r.error); else onValue(r.value);
  };
  return (
    <div className="i2ca-live" data-testid="i2c-live">
      {cam.channels.length > 1 && <label>Channel <select value={channel.id} onChange={(e) => setChId(e.target.value)}>{cam.channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      <label htmlFor={id}>Slave address <input id={id} list={`${id}-l`} value={slave} placeholder="0x…" size={6} spellCheck={false} onChange={(e) => setSlave(e.target.value)} /></label>
      <datalist id={`${id}-l`}>
        {info.i2cWrite.map((x, i) => <option key={x} value={x}>{`8-bit form (7-bit: ${info.i2c7bit[i] ?? "?"})`}</option>)}
        {info.i2c7bit.map((x) => <option key={`7${x}`} value={x}>7-bit form</option>)}
      </datalist>
      <button type="button" className="btn btn-sm" disabled={!ok || busy} onClick={() => void read()}>{busy ? "Reading…" : "Read live value"}</button>
      <span>Use the same address form as on the I2C Transaction page.{reg.portPaged ? " The value is that of the RX port selected now." : ""}</span>
      {clearsOnRead(reg) && <span className="i2ca-review">Reading this register clears some of its bits.</span>}
      {error && <span className="assist-warntext" role="alert">{error}</span>}
    </div>
  );
}
