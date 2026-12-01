# Vision Studio user manual

| Language | PDF |
| --- | --- |
| English | [Vision_Studio_User_Manual_EN.pdf](Vision_Studio_User_Manual_EN.pdf) |
| Simplified Chinese (简体中文) | [Vision_Studio_User_Manual_ZH-CN.pdf](Vision_Studio_User_Manual_ZH-CN.pdf) |
| German (Deutsch) | [Vision_Studio_Benutzerhandbuch_DE.pdf](Vision_Studio_Benutzerhandbuch_DE.pdf) |
| Brazilian Portuguese (Português do Brasil) | [Vision_Studio_Manual_do_Usuario_PT-BR.pdf](Vision_Studio_Manual_do_Usuario_PT-BR.pdf) |
| Mexican Spanish (Español de México) | [Vision_Studio_Manual_de_Usuario_ES-MX.pdf](Vision_Studio_Manual_de_Usuario_ES-MX.pdf) |

In Vision Studio, **Help › User manual** opens these PDFs in the default web browser. The builds
copy them into `manual/` next to the program (`[app] manual_dir`), so after changing a manual,
rebuild the app to ship it.

The software's interface is in English, so every edition keeps button, menu and field names in
English, exactly as they appear on screen.

## Updating the manual

The sources are in `source/`:

* `en.md`, `zh-CN.md`, `de.md`, `pt-BR.md`, `es-MX.md`: the text, one file per language, with
  the same chapters and figures. Change the English text first, then the same place in the other
  four files.
* `images/`: the screenshots, shared by all languages.
* `screenshots.py`: takes the screenshots from a running Vision Studio (see the instructions at
  the top of the script).
* `build.py`: builds the PDFs into this folder.

```bash
npm install                                   # once: the fonts (@fontsource/*)
python "docs/user manual/source/build.py"     # all languages
python "docs/user manual/source/build.py" de  # only German
```

The build needs Python with `markdown`, `pypdf`, `Pillow` and `playwright` (with Chromium), and
`pdftotext` from poppler-utils. It embeds the Inter, Noto Sans SC and JetBrains Mono fonts,
numbers the chapters and figures, fills in the page numbers of the table of contents and adds
PDF bookmarks.
