#!/usr/bin/env python3
"""Build the Vision Studio user manuals (PDF) from the Markdown sources in this folder.

    python "docs/user manual/source/build.py"            # all languages
    python "docs/user manual/source/build.py" de zh-CN   # some of them

Needs: Python packages markdown, pypdf, Pillow, playwright (with Chromium), pdftotext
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
import io
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import markdown
from PIL import Image
from playwright.sync_api import sync_playwright
from pypdf import PdfReader, PdfWriter
from pypdf.generic import NameObject, TextStringObject

HERE = Path(__file__).resolve().parent
OUT_DIR = HERE.parent
IMAGES = HERE / "images"
REPO = HERE.parents[2]
ICON = REPO / "src-tauri" / "icons" / "128x128@2x.png"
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
    return meta, text[m.end():]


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


def heading_pages(pdf: Path) -> dict[str, int]:
    """Page (1-based, in the body) of each heading marker. Uses pdftotext (poppler-utils):
    pypdf skips Chromium's heading text."""
    text = subprocess.run(["pdftotext", "-enc", "UTF-8", str(pdf), "-"], check=True,
                          capture_output=True, text=True, encoding="utf-8").stdout
    found: dict[str, int] = {}
    for i, page in enumerate(text.split("\f"), start=1):
        for hid in re.findall(r"@@(h\d+)@@", page):
            found.setdefault(hid, i)
    return found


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
            raise SystemExit(f"{lang}: no page found for headings {missing}")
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
                          "/Author": "Vision Studio", "/Subject": meta["subtitle"],
                          })
        out._root_object[NameObject("/Lang")] = TextStringObject(meta["lang"])
        out.page_mode = "/UseOutlines"
        target = OUT_DIR / meta["file"]
        with open(target, "wb") as f:
            out.write(f)
    page.close()
    return target


def main() -> None:
    global FONTS
    FONTS = font_faces()
    langs = sys.argv[1:] or LANGS
    cache: dict = {}
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for lang in langs:
            print("built", build(lang, browser, cache).relative_to(OUT_DIR.parents[1]))
        browser.close()


if __name__ == "__main__":
    main()
