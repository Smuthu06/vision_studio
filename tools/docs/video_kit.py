"""What the documentation videos share: a drawn cursor, timed subtitles in five languages, the same
sentences spoken (voice.py), the H.264 encode with one subtitle and one audio track per language, and the
player page.

A video script defines CAPTIONS (key → language → text) and story(r: Recorder), then calls record().
"""
from __future__ import annotations

import html
import json
import shutil
import subprocess
import sys
from pathlib import Path
import time

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "docs" / "user manual" / "source"))
import pw_browser  # noqa: E402  (Chromium, Chrome or Edge; VS_BROWSER)
import voice  # noqa: E402  (same folder)

W, H = 1440, 900
LANG_INFO = {  # code: (ISO 639-2 for the MP4 track, name shown in the menu)
    "en": ("eng", "English"), "zh-CN": ("chi", "简体中文"), "de": ("ger", "Deutsch"),
    "pt-BR": ("por", "Português (Brasil)"), "es-MX": ("spa", "Español (México)"),
}

CURSOR_JS = """
(() => {
  if (window.__vsCursor) return;
  const make = () => {
    const c = document.createElement('div');
    c.id = 'vs-cursor';
    c.innerHTML = '<svg width="26" height="30" viewBox="0 0 26 30"><path d="M2 2 L2 24 L8 18 L12.5 28 L16.5 26.2 L12 16.5 L20.5 16.5 Z" fill="#111" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, { position: 'fixed', left: '0', top: '0', zIndex: 2147483647, pointerEvents: 'none',
      transform: 'translate(720px, 450px)', transition: 'transform 0.6s cubic-bezier(.4,.0,.2,1)', filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.35))' });
    document.body.appendChild(c);
    const style = document.createElement('style');
    style.textContent = '@keyframes vsRipple { from { transform: scale(.2); opacity: .9 } to { transform: scale(1.6); opacity: 0 } }';
    document.head.appendChild(style);
    window.__vsCursor = {
      move(x, y) { c.style.transform = `translate(${x - 3}px, ${y - 3}px)`; },
      ripple(x, y) {
        const r = document.createElement('div');
        Object.assign(r.style, { position: 'fixed', left: (x - 22) + 'px', top: (y - 22) + 'px', width: '44px', height: '44px',
          borderRadius: '50%', border: '3px solid #1f6feb', zIndex: 2147483646, pointerEvents: 'none', animation: 'vsRipple .6s ease-out forwards' });
        document.body.appendChild(r); setTimeout(() => r.remove(), 700);
      },
    };
  };
  if (document.body) make(); else document.addEventListener('DOMContentLoaded', make);
})();
"""


class Recorder:
    def __init__(self, page, captions: dict, spoken: dict | None = None):
        self.page = page
        self.captions = captions
        self.spoken = spoken or {}   # language → key → sound
        self.t0 = time.monotonic()
        self.cues: list[list] = []  # [start, end, key]

    def now(self) -> float:
        return time.monotonic() - self.t0

    def reading_time(self, key: str) -> float:
        """Seconds the slowest reader needs for this subtitle (about 15 letters a second; 7 Chinese characters)."""
        read = max(len(t) / (7 if lang.startswith("zh") else 15) + 1.2 for lang, t in self.captions[key].items())
        # and the slowest voice to say it
        return max([read] + [voice.seconds(s[key]) + voice.GAP for s in self.spoken.values()])

    def say(self, key: str) -> None:
        if self.cues and self.cues[-1][1] is None:
            start, _, prev = self.cues[-1]
            left = self.reading_time(prev) - (self.now() - start)
            if left > 0:   # let the previous subtitle be read to the end
                self.wait(int(left * 1000))
            self.cues[-1][1] = self.now()
        self.cues.append([self.now(), None, key])

    def end(self) -> None:
        if self.cues and self.cues[-1][1] is None:
            left = self.reading_time(self.cues[-1][2]) - (self.now() - self.cues[-1][0])
            if left > 0:
                self.wait(int(left * 1000))
            self.cues[-1][1] = self.now()

    def wait(self, ms: int) -> None:
        self.page.wait_for_timeout(ms)

    def at(self, loc):
        loc.wait_for(state="visible", timeout=15000)
        loc.scroll_into_view_if_needed()
        b = loc.bounding_box()
        x, y = b["x"] + min(b["width"] / 2, 60), b["y"] + b["height"] / 2
        self.page.evaluate("([x, y]) => window.__vsCursor && window.__vsCursor.move(x, y)", [x, y])
        self.wait(700)
        return x, y

    def click(self, loc, button: str = "left") -> None:
        x, y = self.at(loc)
        self.page.evaluate("([x, y]) => window.__vsCursor && window.__vsCursor.ripple(x, y)", [x, y])
        loc.click(button=button)
        self.wait(450)

    def type(self, loc, text: str) -> None:
        self.click(loc)
        loc.fill("")
        loc.press_sequentially(text, delay=55)
        self.wait(250)

    def choose(self, loc, label: str) -> None:
        # point and pick, without opening the native list (it would stay open and swallow keys)
        x, y = self.at(loc)
        self.page.evaluate("([x, y]) => window.__vsCursor && window.__vsCursor.ripple(x, y)", [x, y])
        loc.select_option(label=label)
        self.wait(600)

    def key(self, keys: str) -> None:
        self.page.keyboard.press(keys)
        self.wait(450)


def ts(t: float, sep: str) -> str:
    ms = int(round(t * 1000))
    return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d}{sep}{ms % 1000:03d}"


def write_subtitles(cues: list, lang: str, out: Path, name: str, captions: dict, app: str) -> tuple[Path, Path]:
    # & < > would be markup in WebVTT (and in ffmpeg's SRT reader)
    text = lambda key: html.escape(captions[key][lang].replace("{app}", app), quote=False)
    srt = out / f"{name}.{lang}.srt"
    vtt = out / f"{name}.{lang}.vtt"
    srt.write_text("".join(f"{i}\n{ts(a, ',')} --> {ts(b, ',')}\n{text(k)}\n\n" for i, (a, b, k) in enumerate(cues, 1)), encoding="utf-8")
    vtt.write_text("WEBVTT\n\n" + "".join(f"{ts(a, '.')} --> {ts(b, '.')}\n{text(k)}\n\n" for a, b, k in cues), encoding="utf-8")
    return srt, vtt


def encode(webm: Path, srts: list[tuple[str, Path]], audio: list[tuple[str, Path]], mp4: Path, title: str) -> None:
    import imageio_ffmpeg
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [ff, "-y", "-loglevel", "error", "-i", str(webm)]
    for _, s in audio + srts:
        cmd += ["-i", str(s)]
    cmd += ["-map", "0:v"] + sum((["-map", str(i + 1)] for i in range(len(audio) + len(srts))), [])
    cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", "25", "-c:a", "copy", "-c:s", "mov_text"]
    for i, (lang, _) in enumerate(audio):
        cmd += [f"-metadata:s:a:{i}", f"language={LANG_INFO[lang][0]}", f"-metadata:s:a:{i}", f"title={LANG_INFO[lang][1]}",
                f"-metadata:s:a:{i}", f"handler_name={LANG_INFO[lang][1]}", f"-disposition:a:{i}", "default" if i == 0 else "0"]
    for i, (lang, _) in enumerate(srts):
        cmd += [f"-metadata:s:s:{i}", f"language={LANG_INFO[lang][0]}", f"-metadata:s:s:{i}", f"title={LANG_INFO[lang][1]}",
                f"-metadata:s:s:{i}", f"handler_name={LANG_INFO[lang][1]}",   # the track name MP4 players show
                f"-disposition:s:{i}", "default" if i == 0 else "0"]
    cmd += ["-metadata", f"title={title}", "-movflags", "+faststart", str(mp4)]
    subprocess.run(cmd, check=True)
    # a browser plays only the first audio track: the player page uses one file per further language
    for i, (lang, _) in enumerate(audio[1:], 1):
        subprocess.run([ff, "-y", "-loglevel", "error", "-i", str(mp4), "-map", "0:v", "-map", f"0:a:{i}", "-c", "copy", "-disposition:a:0", "default",
                        "-movflags", "+faststart", str(mp4.with_suffix(f".{lang}.mp4"))], check=True)



PLAYER = """<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>%TITLE%</title><style>
body { margin: 0; background: #0f172a; color: #e5e7eb; font: 15px/1.5 "Segoe UI", "Inter", "Microsoft YaHei", "PingFang SC", sans-serif; }
main { max-width: 1280px; margin: 0 auto; padding: 18px 20px 28px; }
header { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin-bottom: 12px; }
h1 { font-size: 20px; margin: 0; font-weight: 650; } .sp { flex: 1; }
label { color: #94a3b8; font-size: 13px; } select { font: inherit; padding: 6px 10px; border-radius: 8px; border: 1px solid #334155; background: #1e293b; color: #e5e7eb; }
video { width: 100%; border-radius: 10px; background: #000; box-shadow: 0 8px 30px rgba(0,0,0,.45); }
video::cue { font-size: 1.15em; background: rgba(0,0,0,.72); color: #fff; }
.chapters { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 14px; } .chapters button { font: inherit; font-size: 13px; padding: 5px 10px; border-radius: 99px;
 border: 1px solid #334155; background: #1e293b; color: #cbd5e1; cursor: pointer; } .chapters button:hover { border-color: #60a5fa; color: #fff; }
</style></head><body><main>
<header><h1>%TITLE%</h1><span class="sp"></span><label for="lang">%SUBS%</label><select id="lang">%OPTIONS%<option value="off">—</option></select></header>
<video id="v" controls preload="metadata" src="%NAME%.mp4">%TRACKS%</video>
<div class="chapters" id="ch"></div>
</main><script>
const CUES = %CUES%, FILES = %FILES%;   // FILES: language → the video that speaks it
const v = document.getElementById('v'), sel = document.getElementById('lang');
const want = new URLSearchParams(location.search).get('lang') || (navigator.language || 'en');
const codes = [...sel.options].map(o => o.value);
sel.value = codes.find(c => c.toLowerCase() === want.toLowerCase()) || codes.find(c => c.split('-')[0] === want.split('-')[0]) || 'en';
function speak() {   // the chosen language, at the same moment of the video
  const file = FILES[sel.value];
  if (!file || v.getAttribute('src') === file) return;
  const at = v.currentTime, go = !v.paused;
  v.src = file;
  v.addEventListener('loadedmetadata', () => { v.currentTime = at; if (go) v.play(); }, { once: true });
}
function apply() {
  for (const t of v.textTracks) t.mode = (t.language === sel.value) ? 'showing' : 'disabled';
  const ch = document.getElementById('ch'); ch.innerHTML = '';
  const lang = sel.value === 'off' ? 'en' : sel.value;
  for (const c of CUES) { const b = document.createElement('button'); b.textContent = c.text[lang]; b.title = c.at;
    b.onclick = () => { v.currentTime = c.start + 0.05; v.play(); }; ch.appendChild(b); }
}
sel.onchange = () => { speak(); apply(); }; v.addEventListener('loadedmetadata', apply); speak(); apply();
</script></body></html>"""


def player(cues: list, langs: list[str], out: Path, name: str, title: str, captions: dict, app: str, spoken: list[str]) -> None:
    short = {k: {l: captions[k][l].replace("{app}", app).split(":")[0].split("：")[0].split(".")[0][:48] for l in langs} for k in captions}
    data = [{"start": round(a, 2), "at": ts(a, ".")[3:8], "text": short[k]} for a, b, k in cues]
    tracks = "".join(f'<track kind="subtitles" srclang="{l}" label="{html.escape(LANG_INFO[l][1])}" src="{name}.{l}.vtt"{" default" if i == 0 else ""}>'
                     for i, l in enumerate(langs))
    options = "".join(f'<option value="{l}">{html.escape(LANG_INFO[l][1])}{" (CC)" if spoken and l not in spoken else ""}</option>' for l in langs)
    files = {l: f"{name}.mp4" if i == 0 else f"{name}.{l}.mp4" for i, l in enumerate(spoken)}
    page = (PLAYER.replace("%NAME%", name).replace("%TITLE%", html.escape(title)).replace("%SUBS%", "Language · 语言 · Sprache · Idioma")
            .replace("%FILES%", json.dumps(files))
            .replace("%OPTIONS%", options).replace("%TRACKS%", tracks).replace("%CUES%", json.dumps(data, ensure_ascii=False).replace("</", "<\\/")))
    (out / f"{name}.html").write_text(page, encoding="utf-8")


def record(story, captions: dict, out: Path, name: str, title: str, app: str, langs: list[str]) -> None:
    """Runs story(Recorder) in a recorded browser, then writes <name>.mp4, <name>.<lang>.vtt/.srt and <name>.html."""
    out.mkdir(parents=True, exist_ok=True)
    raw = out / f"raw_{name}"
    spoken = voice.speak(captions, langs, app)   # first: a scene stays until its sentence is said
    with sync_playwright() as p:
        b = pw_browser.launch(p)
        ctx = b.new_context(viewport={"width": W, "height": H}, record_video_dir=str(raw), record_video_size={"width": W, "height": H},
                            color_scheme="light", accept_downloads=True)
        ctx.add_init_script("localStorage.clear(); " + CURSOR_JS)
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        r = Recorder(page, captions, spoken)
        try:
            story(r)
        except Exception:
            page.screenshot(path=str(out / f"failure_{name}.png"))
            print(f"FAILED at subtitle '{r.cues[-1][2] if r.cues else '-'}' – screenshot: {out / f'failure_{name}.png'}; title: {page.title()}; errors: {errors}")
            raise
        finally:
            video = page.video
            page.close()
            ctx.close()
            b.close()
        webm = Path(video.path())
        if errors:
            print("page errors:", errors)
    cues = [c for c in r.cues if c[1] is not None]
    srts = []
    for lang in langs:
        srt, _ = write_subtitles(cues, lang, out, name, captions, app)
        srts.append((lang, srt))
    audio = []
    for lang, sounds in spoken.items():
        m4a = raw / f"{lang}.m4a"
        voice.track(sounds, cues, cues[-1][1] + 0.5, m4a)
        audio.append((lang, m4a))
    encode(webm, srts, audio, out / f"{name}.mp4", title)   # the .srt files stay: for a video site or another player
    player(cues, langs, out, name, title, captions, app, list(spoken))
    shutil.rmtree(raw, ignore_errors=True)
    print(f"video: {out / (name + '.mp4')} ({cues[-1][1]:.0f} s, subtitles: {', '.join(langs)}; voice: {', '.join(spoken) or 'none'})")
