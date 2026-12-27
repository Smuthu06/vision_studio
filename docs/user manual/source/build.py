#!/usr/bin/env python3
"""Build the Vision Studio user manuals (PDF) from the Markdown sources in this folder.

    python "docs/user manual/source/build.py"            # all languages: PDFs + HTML manuals
    python "docs/user manual/source/build.py" de zh-CN   # some of them
    python "docs/user manual/source/build.py" --html     # only the HTML manuals (no Chromium needed)

Two outputs:
  * PDFs (docs/user manual/*.pdf): the generic edition, with the default name, icon and topic.
  * HTML manuals (docs/user manual/html/<lang>.html + images/ + fonts/): what Help > User manual
    opens. The program fills in, when it serves one, the application name, subtitle and logo
    (branding.ini), the program/INI file name (the exe's name) and the NATS topic prefix (INI) –
    see src-tauri/src/manual.rs. Marked spans carry the defaults; a small script swaps them.

Needs: Python packages markdown, pypdf, Pillow, playwright (with Chromium), optionally pdftotext
(poppler-utils), and `npm install` in the repository (the @fontsource fonts).

Each <lang>.md starts with a small header (title, subtitle, edition, lang, figure, contents,
file). The PDFs are written to the folder above this one ("docs/user manual").

How it works: Markdown -> HTML -> PDF with Chromium. The cover is printed without a page
footer, the body with one. The body is printed twice: the first pass finds the page of every
heading (from invisible markers), the second fills these pages into the table of contents.
The PDF outline (bookmarks) is added with pypdf.
"""
from __future__ import annotations

import base64
import html
import json
import io
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import markdown
from PIL import Image
from playwright.sync_api import sync_playwright

import pw_browser  # Chromium, Chrome or Edge (VS_BROWSER)
from pypdf import PdfReader, PdfWriter
from pypdf.generic import NameObject, TextStringObject

HERE = Path(__file__).resolve().parent
OUT_DIR = HERE.parent
HTML_DIR = OUT_DIR / "html"
IMAGES = HERE / "images"
REPO = HERE.parents[2]
ICON = REPO / "src-tauri" / "icons" / "128x128@2x.png"   # --icon: a PNG (make_docs.py converts other formats)
# Static TrueType web fonts (OFL) from the @fontsource dev dependencies. The system's CFF
# fonts would be embedded by Chromium as Type 3 fonts (blurry in some viewers, poor copy/paste).
FONT_CSS = [("inter", ["400.css", "400-italic.css", "600.css", "700.css"]),
            ("noto-sans-sc", ["400.css", "700.css"]),
            ("jetbrains-mono", ["400.css"])]
SANS = '"Inter", "Noto Sans SC", sans-serif'
MONO = '"JetBrains Mono", "Noto Sans SC", monospace'
LANGS = ["en", "zh-CN", "de", "pt-BR", "es-MX"]
FONTS = ""
IMG_WIDTH = 2000  # pixels; about 300 dpi at the printed width

CSS = """
@page { size: A4; margin: 18mm 18mm 20mm 18mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family: SANS; font-size: 10.5pt; line-height: 1.55;
       color: #1d2433; margin: 0; }
body:lang(zh) { line-height: 1.75; }
h1, h2, h3 { color: #0f2747; line-height: 1.25; break-after: avoid; position: relative; }
h1 { font-size: 20pt; margin: 0 0 6mm; padding-bottom: 3mm; border-bottom: 2px solid #1f6feb;
     break-before: page; }
h2 { font-size: 13.5pt; margin: 7mm 0 2.5mm; }
h3 { font-size: 11.5pt; margin: 5mm 0 2mm; }
.num { color: #1f6feb; margin-right: 0.6em; }
p, li { orphans: 3; widows: 3; }
ul, ol { padding-left: 6mm; margin: 2mm 0 3mm; }
li { margin: 1mm 0; }
li > p { margin: 1mm 0; }
code { font-family: MONO; font-size: 0.86em; background: #eef2f8;
       border-radius: 3px; padding: 0.05em 0.3em; color: #12345a; }
table { border-collapse: collapse; width: 100%; margin: 3mm 0 4mm; font-size: 9.3pt; break-inside: auto; }
tr { break-inside: avoid; }
th { background: #0f2747; color: #fff; text-align: left; font-weight: 600; }
th, td { padding: 1.6mm 2.4mm; border: 0.6pt solid #c9d3e3; vertical-align: top; }
tbody tr:nth-child(even) td { background: #f4f7fb; }
figure { margin: 4mm 0 5mm; break-inside: avoid; text-align: center; }
figure img { max-width: 100%; max-height: 98mm; border: 0.6pt solid #c9d3e3; border-radius: 2px; }
figcaption { font-size: 9pt; color: #4a5670; margin-top: 1.8mm; }
figcaption b { color: #1d2433; }
blockquote { margin: 4mm 0; padding: 2.5mm 4mm; background: #eef5ff; border-left: 3px solid #1f6feb;
             border-radius: 2px; break-inside: avoid; }
blockquote p { margin: 0; }
.marker { position: absolute; left: 0; top: 0; font-size: 2px; color: #fff; white-space: nowrap; }
/* contents */
.toc h1 { break-before: avoid; }
.toc ol { list-style: none; padding: 0; margin: 0; }
.toc li { margin: 0; line-height: 1.45; }
.toc a { display: flex; align-items: baseline; color: inherit; text-decoration: none; }
.toc .t1 > a { font-weight: 600; margin-top: 2.6mm; font-size: 11pt; }
.toc .t2 > a { padding-left: 8mm; font-size: 10pt; margin-top: 0.8mm; color: #3b4660; }
.toc .n { min-width: 8mm; color: #1f6feb; }
.toc .t2 .n { min-width: 10mm; }
.toc .dots { flex: 1; border-bottom: 0.8pt dotted #9aa6bd; margin: 0 2mm; transform: translateY(-1mm); }
.toc .pg { min-width: 7mm; text-align: right; font-variant-numeric: tabular-nums; }
"""

COVER_CSS = """
@page { size: A4; margin: 0; }
body { margin: 0; font-family: SANS; }
* { box-sizing: border-box; }
.cover { height: 297mm; overflow: hidden; display: flex; flex-direction: column; justify-content: space-between;
         background: linear-gradient(160deg, #0f2747 0%, #163a6b 55%, #1f6feb 100%); color: #fff;
         padding: 30mm 22mm 24mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.cover img { width: 30mm; height: 30mm; }
.cover h1 { font-size: 40pt; margin: 14mm 0 2mm; letter-spacing: -0.5pt; }
.cover h2 { font-size: 20pt; font-weight: 400; margin: 0; color: #cfe0ff; }
.cover .rule { width: 40mm; height: 3px; background: #7fb0ff; margin: 10mm 0; }
.cover .desc { font-size: 12pt; color: #dbe7ff; max-width: 140mm; line-height: 1.6; }
.cover .foot { font-size: 10.5pt; color: #b9cff5; }
"""


def font_faces() -> str:
    out = []
    for pkg, files in FONT_CSS:
        base = REPO / "node_modules" / "@fontsource" / pkg
        if not base.is_dir():
            raise SystemExit(f"missing {base}: run npm install first")
        for f in files:
            css = (base / f).read_text(encoding="utf-8")
            out.append(css.replace("url(./files/", f"url({(base / 'files').as_uri()}/"))
    return "\n".join(out)


def parse(path: Path) -> tuple[dict, str]:
    text = path.read_text(encoding="utf-8")
    m = re.match(r"---\n(.*?)\n---\n", text, re.S)
    if not m:
        raise SystemExit(f"{path.name}: missing header")
    meta = {}
    for line in m.group(1).splitlines():
        k, _, v = line.partition(":")
        meta[k.strip()] = v.strip()
    for key in ("title", "subtitle", "edition", "lang", "figure", "contents", "file", "description"):
        if key not in meta:
            raise SystemExit(f"{path.name}: header needs '{key}'")
    # this installation's name, exe name and topic (see --name, --exe, --topic)
    meta = {k: brand_md(v) for k, v in meta.items()}
    if BRAND["name"] != DEFAULT_NAME:
        safe = re.sub(r"[^A-Za-z0-9._-]+", "_", BRAND["name"]).strip("_") or "Manual"
        meta["file"] = meta["file"].replace("Vision_Studio", safe)
    return meta, brand_md(text[m.end():])


def image_data(name: str, cache: dict) -> str:
    if name not in cache:
        im = Image.open(IMAGES / name).convert("RGB")
        if im.width > IMG_WIDTH:
            im = im.resize((IMG_WIDTH, round(im.height * IMG_WIDTH / im.width)), Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=88, optimize=True, subsampling=0)
        cache[name] = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()
    return cache[name]


def body_html(meta: dict, md: str, pages: dict[str, int] | None, cache: dict) -> tuple[str, list]:
    """Return the HTML of the contents + chapters, and the heading list [(level, id, number, text)]."""
    htm = markdown.markdown(md, extensions=["tables", "fenced_code", "sane_lists"])
    heads: list = []
    counters = [0, 0]

    def head(m: re.Match) -> str:
        level, text = int(m.group(1)), m.group(2)
        if level == 1:
            counters[0] += 1
            counters[1] = 0
            num = f"{counters[0]}"
        elif level == 2:
            counters[1] += 1
            num = f"{counters[0]}.{counters[1]}"
        else:
            return m.group(0)
        hid = f"h{len(heads)}"
        heads.append((level, hid, num, re.sub(r"<[^>]+>", "", text)))
        return (f'<h{level} id="{hid}"><span class="marker">@@{hid}@@</span>'
                f'<span class="num">{num}</span>{text}</h{level}>')

    htm = re.sub(r"<h([123])>(.*?)</h\1>", head, htm)

    fig = [0]

    def figure(m: re.Match) -> str:
        alt, src = html.unescape(m.group(1)), m.group(2)
        fig[0] += 1
        data = image_data(Path(src).name, cache)
        return (f'<figure><img src="{data}" alt="{html.escape(alt)}">'
                f'<figcaption><b>{meta["figure"]} {fig[0]}</b> · {html.escape(alt)}</figcaption></figure>')

    htm = re.sub(r'<p><img alt="([^"]*)" src="([^"]+)"\s*/?></p>',
                 figure, htm)
    if "<img" in htm.replace('<figure><img', ''):
        raise SystemExit("an image is not on its own paragraph (it would miss its caption)")

    items = []
    for level, hid, num, text in heads:
        pg = str(pages.get(hid, "")) if pages else "00"
        items.append(f'<li class="t{level}"><a href="#{hid}"><span class="n">{num}</span>'
                     f'<span>{html.escape(text)}</span><span class="dots"></span>'
                     f'<span class="pg">{pg}</span></a></li>')
    toc = (f'<section class="toc"><h1 style="break-before:avoid">{html.escape(meta["contents"])}</h1>'
           f'<ol>{"".join(items)}</ol></section>')
    return toc + htm, heads


def page_doc(meta: dict, css: str, inner: str) -> str:
    return (f'<!DOCTYPE html><html lang="{meta["lang"]}"><head><meta charset="utf-8">'
            f'<title>{html.escape(meta["title"])} – {html.escape(meta["subtitle"])}</title>'
            f'<style>{FONTS}{css.replace("SANS", SANS).replace("MONO", MONO)}</style></head><body>{inner}</body></html>')


def cover_html(meta: dict) -> str:
    icon = "data:image/png;base64," + base64.b64encode(ICON.read_bytes()).decode()
    return page_doc(meta, COVER_CSS, (
        f'<div class="cover"><div><img src="{icon}" alt="">'
        f'<h1>{html.escape(meta["title"])}</h1><h2>{html.escape(meta["subtitle"])}</h2>'
        f'<div class="rule"></div><div class="desc">{html.escape(meta["description"])}</div></div>'
        f'<div class="foot">{html.escape(meta["edition"])}</div></div>'))


def footer(meta: dict) -> str:
    # Chromium renders the footer without waiting for web fonts, so it uses a TrueType system
    # font (a CFF font such as the system's Inter would become a Type 3 font).
    return ('<div style="width:100%;font-family:\'DejaVu Sans\',Arial,sans-serif;'
            'font-size:7.5px;color:#7a869e;padding:0 18mm;display:flex;justify-content:space-between;">'
            f'<span>{html.escape(meta["title"])}</span>'  # Latin only: no CJK TrueType font here
            '<span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>')


def print_pdf(page, doc: str, path: Path, meta: dict | None) -> None:
    src = path.with_suffix(".html")  # a file URL, so the page may load the font files
    src.write_text(doc, encoding="utf-8")
    page.goto(src.as_uri(), wait_until="load")
    page.evaluate("document.fonts.ready.then(() => document.fonts.status)")
    opts = dict(path=str(path), format="A4", print_background=True, prefer_css_page_size=True)
    if meta:
        opts.update(display_header_footer=True, header_template="<span></span>",
                    footer_template=footer(meta))
    page.pdf(**opts)


def link_pages(pdf: Path) -> dict[str, int]:
    """Page of each heading from the link targets the browser writes for the table of contents (#h1, #h2 ...)."""
    reader = PdfReader(str(pdf))
    number = {pg.indirect_reference.idnum: i for i, pg in enumerate(reader.pages, start=1)}
    found: dict[str, int] = {}
    for name, dest in reader.named_destinations.items():
        page = dest.get("/Page")
        idnum = getattr(page, "idnum", None) or getattr(getattr(page, "indirect_reference", None), "idnum", None)
        name = str(name).lstrip("/#")
        if re.fullmatch(r"h\d+", name) and idnum in number:
            found[name] = number[idnum]
    return found


def marker_pages(pdf: Path) -> dict[str, int]:
    """The same from the invisible markers in the text: pdftotext (poppler-utils) when installed, else pypdf."""
    if shutil.which("pdftotext"):
        text = subprocess.run(["pdftotext", "-enc", "UTF-8", str(pdf), "-"], check=True,
                              capture_output=True, text=True, encoding="utf-8").stdout
        pages = text.split("\f")
    else:
        pages = [pg.extract_text() or "" for pg in PdfReader(str(pdf)).pages]
    found: dict[str, int] = {}
    for i, page in enumerate(pages, start=1):
        # a reader may put spaces between the characters ("@@h 1 0@@", seen on Windows)
        for hid in re.findall(r"@\s*@\s*(h[\d\s]*\d)\s*@\s*@", page):
            found.setdefault(re.sub(r"\s+", "", hid), i)
    return found


def heading_pages(pdf: Path) -> dict[str, int]:
    """Page (1-based, in the body) of each heading. The link targets are exact and do not depend on how the text of
    the PDF reads; the markers fill in what they lack."""
    return {**marker_pages(pdf), **link_pages(pdf)}


def build(lang: str, browser, cache: dict) -> Path:
    meta, md = parse(HERE / f"{lang}.md")
    page = browser.new_page()
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        html1, heads = body_html(meta, md, None, cache)
        print_pdf(page, page_doc(meta, CSS, html1), tmp / "pass1.pdf", meta)
        pages = heading_pages(tmp / "pass1.pdf")
        missing = [h[1] for h in heads if h[1] not in pages]
        if missing:
            raise SystemExit(f"{lang}: no page found for headings {missing} ({len(pages)} of {len(heads)} found)")
        html2, _ = body_html(meta, md, pages, cache)
        print_pdf(page, page_doc(meta, CSS, html2), tmp / "body.pdf", meta)
        if heading_pages(tmp / "body.pdf") != pages:
            raise SystemExit(f"{lang}: page numbers changed between the passes")
        # Final print without the markers (they would show up in search and copy/paste).
        # They are absolutely positioned, so the layout stays the same.
        print_pdf(page, page_doc(meta, CSS, re.sub(r'<span class="marker">@@h\d+@@</span>', "", html2)),
                  tmp / "body.pdf", meta)
        print_pdf(page, cover_html(meta), tmp / "cover.pdf", None)

        out = PdfWriter()
        out.append(PdfReader(tmp / "cover.pdf"))
        out.append(PdfReader(tmp / "body.pdf"), import_outline=False)
        parent = None
        for level, hid, num, text in heads:
            item = out.add_outline_item(f"{num}  {text}", pages[hid],  # +1 cover, -1 zero-based
                                        parent=None if level == 1 else parent)
            if level == 1:
                parent = item
        out.add_metadata({"/Title": f'{meta["title"]} – {meta["subtitle"]}',
                          "/Author": BRAND["name"], "/Subject": meta["subtitle"],
                          })
        out._root_object[NameObject("/Lang")] = TextStringObject(meta["lang"])
        out.page_mode = "/UseOutlines"
        target = OUT_DIR / meta["file"]
        target.parent.mkdir(parents=True, exist_ok=True)
        with open(target, "wb") as f:
            out.write(f)
    page.close()
    return target


# ------------------------------------------------------------------------------------ HTML manuals
DEFAULT_NAME, DEFAULT_SUBTITLE, DEFAULT_EXE, DEFAULT_TOPIC = "Vision Studio", "Camera Configuration Editor", "VisionStudio", "vision"
# Full-window screenshots (1440 x 900): the header's brand block, and the start screen's title.
SHOT_RATIO = 1440 / 900
START_SHOT = "01_start_screen.png"

HTML_CSS = """
:root { --ink: #1d2433; }
body { background: #e9edf3; }
.page { max-width: 210mm; margin: 0 auto; background: #fff; padding: 16mm 18mm 20mm; box-shadow: 0 1px 8px rgba(15,39,71,.12); }
.cover { min-height: auto !important; height: auto !important; padding: 26mm 22mm 18mm !important; max-width: 210mm; margin: 0 auto; }
.cover .foot { margin-top: 14mm; }
.toc .dots, .toc .pg { display: none; }
.toc a:hover span { text-decoration: underline; }
.vs-actions { position: fixed; top: 12px; right: 12px; z-index: 5; display: flex; gap: 8px; }
.vs-print, .vs-video { font: 600 13px SANS; padding: 8px 14px; border-radius: 8px; border: 0; background: #1f6feb; color: #fff;
            cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,.2); text-decoration: none; line-height: 1.3; }
.vs-video { background: #0f2747; }
.shot { position: relative; display: inline-block; max-width: 100%; line-height: 0; }
.shot > img { display: block; }
/* full-window screenshots: a fixed box (as large as the PDF's), so the overlays can be sized from it */
.shot.full { display: block; margin: 0 auto; width: min(100%, 156.8mm); container-type: inline-size; }
.shot.full > img { width: 100%; height: auto; max-height: none; }
.vs-hdr, .vs-start { display: none; position: absolute; align-items: center; overflow: hidden; line-height: 1.15; font-family: SANS; }
html.vs-branded .vs-hdr, html.vs-branded .vs-start { display: flex; }
.vs-hdr { left: 0; top: 0; width: 14.1cqw; height: 3.35cqw; background: #fff; padding-left: 0.7cqw; gap: 0.6cqw; }
.shot .vs-hdr img { max-height: none; border: 0; border-radius: 0; width: 1.9cqw; height: 1.9cqw; object-fit: contain; border: 0; }
.vs-hdr div { text-align: left; }
.vs-hdr b { display: block; font-size: 1.0cqw; font-weight: 600; color: #111827; white-space: nowrap; }
.vs-hdr i { display: block; font-style: normal; font-size: 0.74cqw; color: #6b7280; white-space: nowrap; margin-top: 0.15cqw; }
.vs-start { left: 23.4cqw; top: 7.2cqw; width: 30cqw; height: 3.2cqw; background: rgb(243,245,248); padding-left: 0.5cqw; }
.vs-start b { font-size: 1.95cqw; font-weight: 700; color: #111827; white-space: nowrap; }
.vs-start-logo { display: none; position: absolute; left: 19.4cqw; top: 8.3cqw; width: 3.9cqw; height: 2.7cqw; background: rgb(243,245,248);
                 align-items: center; justify-content: center; }
html.vs-branded .vs-start-logo { display: flex; }
.shot .vs-start-logo img { max-height: none; border: 0; border-radius: 0; width: 2.5cqw; height: 2.5cqw; object-fit: contain; }
/* the cover in the HTML manual: the chapter heading rules must not apply */
.cover h1 { color: #fff; border-bottom: 0; padding-bottom: 0; break-before: auto; }
.cover h2 { border: 0; }
@media print {
  body { background: #fff; }
  .page { max-width: none; margin: 0; padding: 0; box-shadow: none; }
  .vs-actions { display: none; }
  .cover { height: 297mm !important; break-after: page; }
}
"""

# Applies the program's values (filled in by the program; left as is, the defaults stay).
HTML_SCRIPT = """
(function () {
  var b = null;
  try { b = JSON.parse(document.getElementById("vs-branding").textContent); } catch (e) { return; }
  if (!b || typeof b !== "object") return;
  function set(kind, v) { if (typeof v !== "string") return; document.querySelectorAll('[data-vs="' + kind + '"]').forEach(function (e) { e.textContent = v; }); }
  set("app", b.name); set("exe", b.exe); set("topic", b.topic); set("subtitle", b.subtitle);
  if (b.icon) document.querySelectorAll("img.vs-logo").forEach(function (i) { i.src = b.icon; });
  if (b.subtitle === "") document.querySelectorAll(".vs-hdr i").forEach(function (e) { e.style.display = "none"; });
  if (b.branded) document.documentElement.classList.add("vs-branded");
  if (b.name) document.title = document.title.split(%DEFAULT%).join(b.name);
})();
"""


# Set by --name/--subtitle/--exe/--topic (tools/docs/make_docs.py): the manual is written for that
# installation; its values replace the defaults in the text, and are what the program may update.
BRAND = {"name": DEFAULT_NAME, "subtitle": DEFAULT_SUBTITLE, "exe": DEFAULT_EXE, "topic": DEFAULT_TOPIC}
NATIVE_SHOTS = False   # screenshots taken from the branded program: no overlays needed
VIDEOS: list[str] = []   # videos next to the manuals: video/<name>.html (getting_started, sequence)


def brand_md(text: str) -> str:
    """The defaults in a manual's text → this installation's name, exe name and NATS topic."""
    if BRAND == {"name": DEFAULT_NAME, "subtitle": DEFAULT_SUBTITLE, "exe": DEFAULT_EXE, "topic": DEFAULT_TOPIC}:
        return text
    t = text.replace(DEFAULT_EXE, BRAND["exe"]).replace(DEFAULT_NAME, BRAND["name"])
    if BRAND["topic"] != DEFAULT_TOPIC:
        t = re.sub(r"`[^`\n]+`", lambda m: re.sub(r"(?<![\w-])vision(?=\.[A-Za-z*{])", BRAND["topic"], m.group(0)), t)
    return t


def mark_text(htm: str) -> str:
    """Wrap the defaults the program replaces: the application name, the exe / INI file name
    and the NATS topic prefix (in code: vision.channel.connect → <topic>.channel.connect)."""
    out, in_code = [], 0
    for part in re.split(r"(<[^>]+>)", htm):
        if part.startswith("<"):
            if re.match(r"<code\b", part):
                in_code += 1
            elif part.startswith("</code"):
                in_code = max(0, in_code - 1)
            out.append(part)
            continue
        # one pass, longest first, so e.g. exe "CTP_UI" is never split by name "CTP"
        alts = [(html.escape(BRAND["exe"]), "exe", ""), (html.escape(BRAND["name"]), "app", "")]
        if in_code:
            alts.append((html.escape(BRAND["topic"]), "topic", r"(?=\.[A-Za-z*{])"))
        alts = sorted((a for a in alts if a[0]), key=lambda a: -len(a[0]))
        pattern = "|".join(f"(?P<{kind}>(?<![A-Za-z0-9_-]){re.escape(v)}(?![A-Za-z0-9_]){extra})" for v, kind, extra in alts)
        t = re.sub(pattern, lambda m: f'<span data-vs="{m.lastgroup}">{m.group(0)}</span>', part) if pattern else part
        out.append(t)
    return "".join(out)


def logo_tag(icon_uri: str, cls: str = "vs-logo") -> str:
    return f'<img class="{cls}" src="{icon_uri}" alt="">'


def html_image(name: str, cache: dict) -> tuple[str, bool]:
    """images/<name>.jpg (written once); and whether it is a full-window screenshot."""
    if name not in cache:
        im = Image.open(IMAGES / name).convert("RGB")
        full = abs(im.width / im.height - SHOT_RATIO) < 0.01
        if im.width > IMG_WIDTH:
            im = im.resize((IMG_WIDTH, round(im.height * IMG_WIDTH / im.width)), Image.LANCZOS)
        (HTML_DIR / "images").mkdir(parents=True, exist_ok=True)
        out = HTML_DIR / "images" / (Path(name).stem + ".jpg")
        im.save(out, "JPEG", quality=85, optimize=True, subsampling=0)
        cache[name] = (f"images/{out.name}", full)
    return cache[name]


def html_fonts() -> str:
    """Inter and JetBrains Mono (Latin subsets) copied to html/fonts; CJK uses the system's fonts."""
    (HTML_DIR / "fonts").mkdir(parents=True, exist_ok=True)
    out = []
    for pkg, files in [("inter", ["400.css", "400-italic.css", "600.css", "700.css"]), ("jetbrains-mono", ["400.css"])]:
        base = REPO / "node_modules" / "@fontsource" / pkg
        if not base.is_dir():
            raise SystemExit(f"missing {base}: run npm install first")
        for f in files:
            css = (base / f).read_text(encoding="utf-8")
            for block in re.findall(r"/\*[^*]*\*/\s*@font-face\s*\{[^}]*\}", css):
                if not re.search(r"-latin(-ext)?-", block):
                    continue
                woff2 = re.search(r"url\(\./files/([^)]+\.woff2)\)", block).group(1)
                (HTML_DIR / "fonts" / woff2).write_bytes((base / "files" / woff2).read_bytes())
                block = re.sub(r"src:[^;]*;", f"src: url(fonts/{woff2}) format('woff2');", block)
                out.append(block)
    return "\n".join(out)


def build_html(lang: str, cache: dict, fonts: str) -> Path:
    meta, md = parse(HERE / f"{lang}.md")
    (HTML_DIR / "images").mkdir(parents=True, exist_ok=True)
    (HTML_DIR / "images" / "logo.png").write_bytes(ICON.read_bytes())
    icon_uri = "images/logo.png"   # the program's logo replaces it (branding.ini icon)
    htm, _ = body_html(meta, md, None, {})
    # images: files instead of data URLs; full-window screenshots get the brand overlays
    names = iter(re.findall(r'<p><img alt="[^"]*" src="([^"]+)"', markdown.markdown(md, extensions=["tables", "fenced_code", "sane_lists"])))
    parts, pos = [], 0
    for m in re.finditer(r'<figure><img src="(data:[^"]+)" alt="([^"]*)">(<figcaption>.*?</figcaption>)</figure>', htm):
        name = Path(next(names)).name
        src, full = html_image(name, cache)
        over = ""
        if full and not NATIVE_SHOTS:
            over = (f'<div class="vs-hdr">{logo_tag(icon_uri)}<div><b data-vs="app">{DEFAULT_NAME}</b>'
                    f'<i data-vs="subtitle">{DEFAULT_SUBTITLE}</i></div></div>')
            if name == START_SHOT:
                over += (f'<div class="vs-start-logo">{logo_tag(icon_uri)}</div>'
                         f'<div class="vs-start"><b data-vs="app">{DEFAULT_NAME}</b></div>')
        parts.append(htm[pos:m.start()])
        cls = "shot full" if full else "shot"
        parts.append(f'<figure><div class="{cls}"><img src="{src}" alt="{m.group(2)}" loading="lazy">{over}</div>{mark_text(m.group(3))}</figure>')
        pos = m.end()
    parts.append(htm[pos:])
    body = "".join(p if p.startswith('<figure><div class="shot') else mark_text(p) for p in parts)
    body = re.sub(r'<span class="marker">@@h\d+@@</span>', "", body)
    labels = {
        "getting_started": {"en": "Getting started video", "de": "Video: Erste Schritte", "pt-BR": "Vídeo: primeiros passos",
                            "es-MX": "Video: primeros pasos", "zh-CN": "入门视频"},
        "sequence": {"en": "Test sequence video", "de": "Video: Testsequenzen", "pt-BR": "Vídeo: sequências de teste",
                     "es-MX": "Video: secuencias de prueba", "zh-CN": "测试序列视频"},
    }
    video = "".join(f'<a class="vs-video" href="video/{v}.html?lang={lang}">&#9654; {labels[v].get(lang, labels[v]["en"])}</a>'
                    for v in VIDEOS if v in labels)
    cover = (f'<div class="cover"><div>{logo_tag(icon_uri)}'
             f'<h1>{mark_text(html.escape(meta["title"]))}</h1><h2>{mark_text(html.escape(meta["subtitle"]))}</h2>'
             f'<div class="rule"></div><div class="desc">{mark_text(html.escape(meta["description"]))}</div></div>'
             f'<div class="foot">{mark_text(html.escape(meta["edition"]))}</div></div>')
    cover_css = COVER_CSS.split("* { box-sizing", 1)[1]
    css = (fonts + CSS + "\n* { box-sizing" + cover_css + HTML_CSS).replace("SANS", SANS + ', "Microsoft YaHei", "PingFang SC"').replace("MONO", MONO)
    css = re.sub(r"@page \{ size: A4; margin: 0; \}", "", css)
    label = {"en": "Print / Save as PDF", "de": "Drucken / Als PDF speichern", "pt-BR": "Imprimir / Salvar como PDF",
             "es-MX": "Imprimir / Guardar como PDF", "zh-CN": "打印 / 另存为 PDF"}.get(lang, "Print / Save as PDF")
    doc = (f'<!DOCTYPE html><html lang="{meta["lang"]}"><head><meta charset="utf-8">'
           f'<meta name="viewport" content="width=device-width, initial-scale=1">'
           f'<title>{html.escape(meta["title"])} – {html.escape(meta["subtitle"])}</title>'
           f'<style>{css}</style>'
           f'<script id="vs-branding" type="application/json">/*VS_BRANDING*/null</script></head><body>'
           f'<div class="vs-actions">{video}<button class="vs-print" onclick="window.print()">{label}</button></div>'
           f'{cover}<div class="page">{body}</div>'
           f'<script>{HTML_SCRIPT.replace("%DEFAULT%", json.dumps(BRAND["name"]))}</script></body></html>')
    HTML_DIR.mkdir(parents=True, exist_ok=True)
    target = HTML_DIR / f"{lang}.html"
    target.write_text(doc, encoding="utf-8")
    return target


def main() -> None:
    global FONTS, IMAGES, OUT_DIR, HTML_DIR, ICON, NATIVE_SHOTS, VIDEOS
    import argparse
    ap = argparse.ArgumentParser(description="Builds the user manuals (PDF + HTML).")
    ap.add_argument("langs", nargs="*", help=f"languages (default: all: {' '.join(LANGS)})")
    ap.add_argument("--html", action="store_true", help="only the HTML manuals (no Chromium needed)")
    ap.add_argument("--images", type=Path, help="screenshots folder (default: source/images)")
    ap.add_argument("--out", type=Path, help="output folder for the PDFs; HTML goes to <out>/html (default: docs/user manual)")
    ap.add_argument("--html-out", type=Path, help="output folder for the HTML manuals (default: <out>/html)")
    ap.add_argument("--name", help="application name (branding.ini name)")
    ap.add_argument("--subtitle", help="header subtitle (branding.ini subtitle)")
    ap.add_argument("--icon", type=Path, help="logo, a PNG (branding.ini icon)")
    ap.add_argument("--exe", help="program file name without .exe (also the INI's name)")
    ap.add_argument("--topic", help="NATS topic prefix (INI [Topic Name] topic)")
    ap.add_argument("--native-shots", action="store_true", help="the screenshots already show this branding: no overlays")
    ap.add_argument("--video", nargs="*", default=None, metavar="NAME",
                    help="link the videos video/<NAME>.html (getting_started, sequence); no name: getting_started")
    a = ap.parse_args()
    if a.images:
        IMAGES = a.images.resolve()
    if a.out:
        OUT_DIR = a.out.resolve()
        HTML_DIR = OUT_DIR / "html"
    if a.html_out:
        HTML_DIR = a.html_out.resolve()
    if a.icon:
        ICON = a.icon.resolve()
    for k in ("name", "subtitle", "exe", "topic"):
        if getattr(a, k) is not None:
            BRAND[k] = getattr(a, k)
    NATIVE_SHOTS = a.native_shots
    VIDEOS = [] if a.video is None else (a.video or ["getting_started"])
    html_only = a.html
    langs = a.langs or LANGS
    if unknown := [l for l in langs if l not in LANGS]:
        raise SystemExit(f"unknown language(s): {', '.join(unknown)} (available: {' '.join(LANGS)})")
    fonts = html_fonts()
    img_cache: dict = {}
    for lang in langs:
        print("built", build_html(lang, img_cache, fonts))
    if html_only:
        return
    FONTS = font_faces()
    cache: dict = {}
    with sync_playwright() as p:
        browser = pw_browser.launch(p)
        for lang in langs:
            print("built", build(lang, browser, cache))
        browser.close()


if __name__ == "__main__":
    main()
