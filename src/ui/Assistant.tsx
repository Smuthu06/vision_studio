/**
 * Help Assistant (F2), two tabs: UI Assistant (this file) and I2C Assistant (I2cAssistant.tsx).
 * UI Assistant: type a question, get step-by-step instructions from the knowledge base
 * (core/assistant.ts) – no AI, nothing leaves the PC. "Show me" selects the node / opens the page
 * or window a step is about and highlights the control.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  byCategory, didYouMean, fill, search, suggestions,
  type AssistContext, type AssistEntry, type AssistGo, type Kb,
} from "../core/assistant";
import { storage } from "../platform";
import { I2cAssistant, type I2cAssistantProps } from "./I2cAssistant";
import { Icon } from "./icons";

const TAB_KEY = "vision-studio.assistant.tab";

export interface KbSource {
  /** the bench's knowledge base file ([app] assistant_kb), if any */
  path: string | null;
  /** entries read from it */
  custom: number;
  warnings: string[];
}

interface Props {
  kb: Kb;
  source: KbSource;
  ctx: AssistContext;
  topic: string;
  app: string;
  /** carries out a step's "go"; returns why it can't (e.g. "Open a tester first"), or null */
  onGo: (go: AssistGo) => string | null;
  onClose: () => void;
  i2c: I2cAssistantProps;
}

/** **bold** and `code` in knowledge base texts (no HTML). */
function Rich({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return <>{parts.map((p, i) => p.startsWith("**") ? <b key={i}>{p.slice(2, -2)}</b> : p.startsWith("`") ? <code key={i}>{p.slice(1, -1)}</code> : <span key={i}>{p}</span>)}</>;
}

/** Briefly highlights the control labelled `label`: in the page content first, then anywhere. */
export function highlightControl(label: string, contentFirst: boolean): boolean {
  const want = label.trim().toLowerCase();
  const scopes = [contentFirst ? document.querySelector("main.content") : null, document.body].filter(Boolean) as Element[];
  const visible = (el: Element) => (el as HTMLElement).offsetParent !== null || (el as HTMLElement).getClientRects().length > 0;
  const textOf = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  for (const scope of scopes) {
    const byAttr = [...scope.querySelectorAll("[aria-label], [title]")].filter((el) =>
      !el.closest(".assistant") && [el.getAttribute("aria-label"), el.getAttribute("title")].some((v) => v?.trim().toLowerCase() === want));
    const byText = [...scope.querySelectorAll("button, label, h2, h3, h4, legend, .card-title, .field-label, .run-field > span, th")].filter((el) =>
      !el.closest(".assistant") && textOf(el) === want);
    const el = [...byAttr, ...byText].find(visible);
    if (el) {
      // an input is highlighted with its label (the field box), a control on its own
      const target = (el.matches("input, select, textarea, output") ? el.closest(".run-field, .field") ?? el : el) as HTMLElement;
      target.scrollIntoView({ block: "center", behavior: "smooth" });
      target.classList.remove("assist-flash");
      void target.offsetWidth;   // restart the animation
      target.classList.add("assist-flash");
      window.setTimeout(() => target.classList.remove("assist-flash"), 2600);
      return true;
    }
  }
  return false;
}

export function Assistant({ kb, source, ctx, topic, app, onGo, onClose, i2c }: Props) {
  const [tab, setTabState] = useState<"ui" | "i2c">(() => (storage.get(TAB_KEY) === "i2c" ? "i2c" : "ui"));
  const setTab = (t: "ui" | "i2c") => { setTabState(t); storage.set(TAB_KEY, t); };
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [back, setBack] = useState<string[]>([]);
  const [note, setNote] = useState<{ step: number; text: string } | null>(null);
  const [browse, setBrowse] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [top, setTop] = useState<number | undefined>(undefined);
  useEffect(() => { if (tab === "ui") inputRef.current?.focus(); }, [tab]);
  // just below the toolbar, whatever its height (branding)
  useLayoutEffect(() => {
    const place = () => setTop(document.querySelector("header.toolbar")?.getBoundingClientRect().bottom);
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, []);

  const hits = useMemo(() => (query.trim() ? search(kb, query, ctx) : []), [kb, query, ctx]);
  const hints = useMemo(() => (query.trim() && !hits.length ? didYouMean(kb, query) : []), [kb, query, hits.length]);
  const suggested = useMemo(() => suggestions(kb, ctx), [kb, ctx]);
  const categories = useMemo(() => byCategory(kb), [kb]);
  const entry = openId ? kb.entries.find((e) => e.id === openId) ?? null : null;
  const t = (s: string) => fill(s, topic, app);

  const openEntry = (e: AssistEntry) => { if (openId) setBack((b) => [...b, openId]); setOpenId(e.id); setNote(null); };
  const goBack = () => { const b = [...back]; const prev = b.pop() ?? null; setBack(b); setOpenId(prev); setNote(null); };

  const show = (go: AssistGo, step: number) => {
    const why = onGo(go);
    if (why) { setNote({ step, text: why }); return; }
    setNote(null);
    if (go.highlight) {
      const label = go.highlight;
      // after React has rendered the node / page / window
      let tries = 0;
      const tick = () => { if (!highlightControl(label, !!(go.node || go.page)) && ++tries < 8) window.setTimeout(tick, 120); };
      window.setTimeout(tick, 80);
    }
  };

  const goLabel = (go: AssistGo) => (go.open ? "Open" : "Show me");
  const avail = (e: AssistEntry) =>
    e.when === "run" && !ctx.running ? "Needs Run mode: open a tester and press Start"
      : e.doc === "tester" && ctx.doc !== "tester" ? "For tester configurations" : e.doc === "project" && ctx.doc !== "project" ? "For project configurations" : null;

  const list = (es: AssistEntry[], withScore?: boolean) => (
    <ul className="assist-list">
      {es.map((e) => (
        <li key={e.id}>
          <button className="assist-item" onClick={() => openEntry(e)} data-testid="assist-result">
            <span className="assist-item-title"><Rich text={t(e.title)} /></span>
            <span className="assist-item-sub">{e.category}{e.source === "custom" ? " · your team" : ""}</span>
            {withScore && e.summary && <span className="assist-item-sum">{t(e.summary)}</span>}
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <aside className="assistant" role="complementary" aria-label="Assistant" data-testid="assistant" style={top !== undefined ? { top } : undefined}>
      <div className="assist-head">
        <Icon name="chat" size={15} />
        <span>Assistant</span>
        <span className="spacer" />
        <button className="icon-btn" onClick={onClose} title="Close (F2)" aria-label="Close the assistant"><Icon name="x" size={15} /></button>
      </div>
      <div className="assist-tabs" role="tablist" aria-label="Assistant"
        onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { const t = tab === "ui" ? "i2c" : "ui"; setTab(t); (e.currentTarget.querySelector(`#assist-tab-${t}`) as HTMLElement)?.focus(); } }}>
        {(["ui", "i2c"] as const).map((k) => (
          <button key={k} type="button" role="tab" id={`assist-tab-${k}`} aria-selected={tab === k} aria-controls={`assist-pane-${k}`} tabIndex={tab === k ? 0 : -1} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
            {k === "ui" ? "UI Assistant" : "I2C Assistant"}</button>
        ))}
      </div>
      <div className="assist-pane" role="tabpanel" id="assist-pane-i2c" aria-labelledby="assist-tab-i2c" hidden={tab !== "i2c"}
        onKeyDown={(e) => { if (e.key === "Escape") { onClose(); e.stopPropagation(); } }}>
        <I2cAssistant {...i2c} active={tab === "i2c"} />
      </div>
      <div className="assist-pane" role="tabpanel" id="assist-pane-ui" aria-labelledby="assist-tab-ui" hidden={tab !== "ui"}>
      <div className="assist-search">
        <Icon name="search" size={15} />
        <input ref={inputRef} value={query} placeholder="Ask, e.g. how do I read a register?" aria-label="Question"
          onChange={(e) => { setQuery(e.target.value); setOpenId(null); setBack([]); setBrowse(null); }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && hits[0]) openEntry(hits[0].entry);
            if (e.key === "Escape") { if (openId) goBack(); else if (query) setQuery(""); else onClose(); e.stopPropagation(); }
          }} />
        {query && <button className="icon-btn" onClick={() => { setQuery(""); setOpenId(null); inputRef.current?.focus(); }} aria-label="Clear the question"><Icon name="x" size={13} /></button>}
      </div>

      <div className="assist-body">
        {entry ? (
          <article className="assist-article" data-testid="assist-article">
            <button className="btn btn-sm btn-ghost assist-back" onClick={goBack}><Icon name="chevronRight" size={13} className="flip" />{back.length ? "Back" : "All answers"}</button>
            <h3><Rich text={t(entry.title)} /></h3>
            <div className="assist-meta">
              <span>{entry.category}</span>
              {entry.source === "custom" && <span className="assist-tag">your team</span>}
              {avail(entry) && <span className="assist-tag assist-warn">{avail(entry)}</span>}
            </div>
            {entry.summary && <p className="assist-summary"><Rich text={t(entry.summary)} /></p>}
            <ol className="assist-steps">
              {entry.steps.map((s, i) => (
                <li key={i}>
                  <span className="assist-step-text"><Rich text={t(s.text)} /></span>
                  {s.go && (
                    <button className="btn btn-sm assist-go" onClick={() => show(s.go!, i)} data-testid="assist-go">
                      <Icon name={s.go.open ? "chevronRight" : "pointer"} size={13} />{goLabel(s.go)}
                    </button>
                  )}
                  {note?.step === i && <span className="assist-note" role="status">{note.text}</span>}
                </li>
              ))}
            </ol>
            {!!entry.tips?.length && (
              <div className="assist-tips">
                <b>Tips</b>
                <ul>{entry.tips.map((x, i) => <li key={i}><Rich text={t(x)} /></li>)}</ul>
              </div>
            )}
            {!!entry.subjects?.length && (
              <div className="assist-subjects" title="NATS requests involved (as sent, with the topic of the INI)">
                {entry.subjects.map((x) => <code key={x}>{t(x)}</code>)}
              </div>
            )}
            {!!entry.related?.length && (
              <div className="assist-related">
                <b>Related</b>
                {list(entry.related.map((id) => kb.entries.find((e) => e.id === id)).filter(Boolean) as AssistEntry[])}
              </div>
            )}
          </article>
        ) : query.trim() ? (
          hits.length ? list(hits.map((h) => h.entry), true) : (
            <div className="assist-none" data-testid="assist-none">
              <p>No answer found for “{query.trim()}”.</p>
              {hints.length > 0 && (
                <p>Did you mean {hints.map((h, i) => (
                  <span key={h}>{i ? ", " : ""}<button className="link-btn" onClick={() => setQuery(h)}>{h}</button></span>
                ))}?</p>
              )}
              <p className="muted small">Try other words, or browse the topics below. Missing an answer? Your team can add it to the
                assistant file{source.path ? <> (<code>{source.path}</code>)</> : <> (INI <code>[app] assistant_kb</code>)</>}.</p>
            </div>
          )
        ) : (
          <>
            {suggested.length > 0 && <>
              <h4 className="assist-h">Suggested here</h4>
              {list(suggested)}
            </>}
            <h4 className="assist-h">All topics</h4>
            <ul className="assist-cats">
              {categories.map(([cat, es]) => (
                <li key={cat}>
                  <button className="assist-cat" onClick={() => setBrowse(browse === cat ? null : cat)} aria-expanded={browse === cat}>
                    <Icon name={browse === cat ? "chevronDown" : "chevronRight"} size={13} />{cat}<span className="muted small">{es.length}</span>
                  </button>
                  {browse === cat && list(es)}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <div className="assist-foot muted small" title={source.warnings.length ? source.warnings.join("\n") : undefined}>
        {kb.entries.length} answers · built in{source.custom ? ` + ${source.custom} from your team's file` : ""}
        {source.warnings.length > 0 && <span className="assist-warn"> · {source.warnings.length} entr{source.warnings.length === 1 ? "y" : "ies"} skipped (hover)</span>}
        <span className="muted"> · offline, no AI</span>
      </div>
      </div>
    </aside>
  );
}
