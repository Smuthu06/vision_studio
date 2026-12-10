# Vision Studio user manual

| Language | PDF |
| --- | --- |
| English | [Vision_Studio_User_Manual_EN.pdf](Vision_Studio_User_Manual_EN.pdf) |
| Simplified Chinese (简体中文) | [Vision_Studio_User_Manual_ZH-CN.pdf](Vision_Studio_User_Manual_ZH-CN.pdf) |
| German (Deutsch) | [Vision_Studio_Benutzerhandbuch_DE.pdf](Vision_Studio_Benutzerhandbuch_DE.pdf) |
| Brazilian Portuguese (Português do Brasil) | [Vision_Studio_Manual_do_Usuario_PT-BR.pdf](Vision_Studio_Manual_do_Usuario_PT-BR.pdf) |
| Mexican Spanish (Español de México) | [Vision_Studio_Manual_de_Usuario_ES-MX.pdf](Vision_Studio_Manual_de_Usuario_ES-MX.pdf) |

These PDFs are the **generic edition** (default name, icon and NATS topic).

In the program, **Help › User manual** opens the **HTML manuals** in `html/` (one `<lang>.html` per
language, with `images/` and `fonts/`) in the default web browser. The builds copy `html/` into
`manual/` next to the program (`[app] manual_dir`). When the program serves a manual it fills in
this installation's values, so the manual reads like the program the user has:

| In the manual | Taken from |
| --- | --- |
| Application name (text, cover, title) | `branding.ini` › `name` |
| Logo (cover, screenshots' brand block) | `branding.ini` › `icon` |
| Header subtitle in the screenshots | `branding.ini` › `subtitle` |
| `VisionStudio.exe`, `VisionStudio.ini` | the program's file name (`[build] exe_name`) |
| NATS subjects, e.g. `vision.channel.connect` | INI `[Topic Name] topic` |

On the full-window screenshots the program's logo, name and subtitle are laid over the app's
brand block (and over the start screen's title), so they match too. Other text inside the
screenshots (for example a subject in the Backend tab) stays as captured. The page's **Print /
Save as PDF** button gives a PDF of the filled-in manual.

After changing a manual, run `build.py` and rebuild the app to ship it.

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
* `build.py`: builds the PDFs into this folder and the HTML manuals into `html/`
  (`build.py --html` builds only the HTML manuals; no Chromium needed).

```bash
npm install                                   # once: the fonts (@fontsource/*)
python "docs/user manual/source/build.py"     # all languages
python "docs/user manual/source/build.py" de  # only German
```

The build needs Python with `markdown`, `pypdf`, `Pillow` and `playwright` (with Chromium);
`pdftotext` from poppler-utils is used when installed. It embeds the Inter, Noto Sans SC and JetBrains Mono fonts,
numbers the chapters and figures, fills in the page numbers of the table of contents and adds
PDF bookmarks.

## Manuals and video for your own build

`tools\make_docs.bat` (or `python tools/docs/make_docs.py`) runs `screenshots.py` and `build.py`
against **your** exe and its `branding.ini`, and records the getting-started video
(`tools/docs/getting_started.py`, 5 subtitle languages). The result goes to the exe's `manual\`
folder; see "Manuals and getting-started video made from your program" in the main README.
