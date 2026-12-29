"""Speaks the subtitles of the documentation videos, on this computer (no cloud service).

VS_VOICE (make_docs.py --voice) picks the voice:
  female, male   natural voices (default: female). Kokoro speaks English, Chinese, Portuguese and Spanish, Thorsten
                 (male only) German. Needs sherpa-onnx; the voices are downloaded once from GitHub (450 MB).
  windows        the voices installed in Windows (speak_windows.ps1); Linux: espeak-ng. They sound more robotic.
  off            no speech
Without the natural voices the Windows ones are used. A language without a voice keeps its subtitles only.

    python tools/docs/voice.py [folder]   downloads and tries the voices; with a folder: writes samples there
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import wave
from pathlib import Path

RATE = 48000                      # samples a second, mono, 16 bit
GAP = 0.6                         # seconds of silence after a sentence
SPOKEN = {"…": "", " › ": ", ", "“": "", "”": ""}
SPOKEN_IN = {                     # abbreviations as they are said; the subtitles keep them
    "en": {"Ctrl+": "Control ", "min 9 V": "minimum 9 volts"},
    "zh-CN": {"Ctrl+": "Control ", "9 V": "9 伏", "I2C": "I 2 C"},
    "de": {"Ctrl+": "Steuerung ", "Strg+": "Steuerung ", "Min. 9 V": "Minimum 9 Volt", "I2C": "I 2 C", "Smoke-Test": "Kurztest"},
    "pt-BR": {"Ctrl+": "Control ", "mín. 9 V": "mínimo 9 volts", "I2C": "I 2 C"},
    "es-MX": {"Ctrl+": "Control ", "mín. 9 V": "mínimo 9 voltios", "I2C": "I 2 C"},
}
ADD_VOICES = "Settings > Time & language > Speech > Add voices"


def ffmpeg() -> str:
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def spoken(text: str, lang: str) -> str:
    for a, b in {**SPOKEN, **SPOKEN_IN.get(lang, {})}.items():
        text = text.replace(a, b)
    return text


# ------------------------------------------------------------------------------ natural voices
RELEASE = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/"
KOKORO, THORSTEN = "kokoro-multi-lang-v1_0", "vits-piper-de_DE-thorsten-high"   # Apache 2.0; CC0
SHA256 = {KOKORO: "554078e536e7f426be00f3bda601307dbc26b3baa3607af962abe61fe167c25c",
          THORSTEN: "dd4ed1b0d42c30a1a4862fc2b243e8044d52b8889c9ff3d1e99e92028888bc4a"}
SPEAKERS = {  # language → (engine language, voice number and name: female, male)
    "en": ("en-us", (3, "Heart"), (16, "Michael")), "zh-CN": ("zh", (47, "Xiaoxiao"), (50, "Yunxi")),
    "pt-BR": ("pt-br", (42, "Dora"), (43, "Alex")), "es-MX": ("es", (28, "Dora"), (29, "Alex")),
}


def voice_dir() -> Path:
    base = os.environ.get("LOCALAPPDATA") if os.name == "nt" else os.environ.get("XDG_CACHE_HOME")
    return Path(os.environ.get("VS_VOICE_DIR") or Path(base or Path.home() / ".cache") / "vision-studio-voices")


def model(name: str) -> Path:
    """The folder of a voice; downloaded and checked the first time."""
    home = voice_dir()
    if (home / name / "tokens.txt").is_file():
        return home / name
    home.mkdir(parents=True, exist_ok=True)
    archive, url = home / f"{name}.tar.bz2", f"{RELEASE}{name}.tar.bz2"
    if not archive.is_file():
        part = archive.with_suffix(".part")
        try:
            with urllib.request.urlopen(url, timeout=60) as web, open(part, "wb") as f:   # Windows: trusts what Windows trusts
                total, got, shown = int(web.headers.get("Content-Length") or 0), 0, -1
                while chunk := web.read(1 << 20):
                    f.write(chunk)
                    got += len(chunk)
                    if total and got * 10 // total != shown:
                        shown = got * 10 // total
                        print(f"voice: downloading {name}: {got >> 20} of {total >> 20} MB", flush=True)
            part.replace(archive)
        except OSError as e:
            part.unlink(missing_ok=True)
            raise RuntimeError(f"download failed ({e}).\n  Download it in your browser: {url}\n  and put the file into: {home}") from e
    digest = hashlib.sha256()
    with open(archive, "rb") as f:
        while chunk := f.read(1 << 20):
            digest.update(chunk)
    if digest.hexdigest() != SHA256[name]:
        archive.unlink()
        raise RuntimeError(f"{archive.name} is damaged or not the expected file (deleted). Try again, or download {url}")
    print(f"voice: unpacking {name}", flush=True)
    with tempfile.TemporaryDirectory(dir=home) as t, tarfile.open(archive, "r:bz2") as tar:
        # Python before 3.11.4 (3.10.12) has no filter; the checksum above already says it is the expected file
        tar.extractall(t, **({"filter": "data"} if hasattr(tarfile, "data_filter") else {}))
        shutil.rmtree(home / name, ignore_errors=True)
        (Path(t) / name).replace(home / name)
    archive.unlink()
    return home / name


def _natural(jobs: list[dict], male: bool) -> dict[str, str]:
    import array

    import sherpa_onnx as so
    out = {}
    for lang in dict.fromkeys(j["lang"] for j in jobs):
        if lang == "de":
            d = model(THORSTEN)
            part = dict(vits=so.OfflineTtsVitsModelConfig(model=str(d / "de_DE-thorsten-high.onnx"), tokens=str(d / "tokens.txt"), data_dir=str(d / "espeak-ng-data"), lexicon=""))
            sid, name, rules = 0, "Thorsten", ""
        elif lang in SPEAKERS:
            d = model(KOKORO)
            code, *two = SPEAKERS[lang]
            sid, name = two[1 if male else 0]
            zh = code == "zh"
            # Chinese reads from the word lists; the others by letter-to-sound rules (the lists would skip unknown words)
            part = dict(kokoro=so.OfflineTtsKokoroModelConfig(model=str(d / "model.onnx"), voices=str(d / "voices.bin"), tokens=str(d / "tokens.txt"), data_dir=str(d / "espeak-ng-data"),
                                                              dict_dir=str(d / "dict"), lexicon=f"{d / 'lexicon-us-en.txt'},{d / 'lexicon-zh.txt'}" if zh else "", lang="" if zh else code))
            rules = f"{d / 'date-zh.fst'},{d / 'number-zh.fst'}" if zh else ""
        else:
            continue
        tts = so.OfflineTts(so.OfflineTtsConfig(model=so.OfflineTtsModelConfig(num_threads=max(1, min(4, os.cpu_count() or 1)), **part), rule_fsts=rules))
        for j in (x for x in jobs if x["lang"] == lang):
            a = tts.generate(j["text"], sid=sid, speed=1.0)
            if not len(a.samples):
                raise RuntimeError(f"{name} could not say: {j['text']}")
            pcm = array.array("h", (int(max(-1.0, min(1.0, x)) * 32767) for x in a.samples))
            with wave.open(j["file"], "wb") as f:
                f.setnchannels(1)
                f.setsampwidth(2)
                f.setframerate(a.sample_rate)
                f.writeframes(pcm.tobytes())
        out[lang] = name
    return out


# ------------------------------------------------------------------------------ voices of the computer
def _windows(jobs: list[dict], tmp: Path) -> dict[str, str]:
    f = tmp / "jobs.json"
    f.write_text(json.dumps(jobs, ensure_ascii=False), encoding="utf-8")
    r = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(Path(__file__).with_name("speak_windows.ps1")), str(f)],
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode:
        raise RuntimeError((r.stderr or r.stdout).strip()[:600])
    rows = [json.loads(line) for line in r.stdout.splitlines() if line.startswith("{")]
    return {x["lang"]: x["voice"] for x in rows}


def _espeak(jobs: list[dict]) -> dict[str, str]:
    names = {"en": "en-us", "zh-CN": "cmn", "de": "de", "pt-BR": "pt-br", "es-MX": "es-419"}
    for j in jobs:
        subprocess.run(["espeak-ng", "-v", names[j["lang"]], "-s", "155", "-w", j["file"], j["text"]], check=True)
    return {j["lang"]: f"espeak-ng {names[j['lang']]}" for j in jobs}


def speak(captions: dict, langs: list[str], app: str) -> dict[str, dict[str, bytes]]:
    """language → caption key → sound (RATE, mono, 16 bit). Only the languages with a voice."""
    want = os.environ.get("VS_VOICE", "").strip().lower() or "female"
    if want in ("off", "0", "no"):
        return {}
    with tempfile.TemporaryDirectory(prefix="voice_") as t:
        tmp = Path(t)
        jobs = [{"lang": l, "key": k, "text": spoken(captions[k][l].replace("{app}", app), l), "file": str(tmp / f"{l}_{k}.wav")} for l in langs for k in captions]
        voices = None
        if want != "windows":
            try:
                voices = _natural(jobs, want == "male")
            except ImportError:
                print("voice: no natural voices: python -m pip install -r tools/docs/requirements.txt")
            except Exception as e:  # noqa: BLE001
                print(f"voice: no natural voices: {e}")
            if voices is None:
                print("voice: using the more robotic voices of this computer instead")
        try:
            if voices is not None:
                pass
            elif os.name == "nt":
                voices = _windows(jobs, tmp)
            elif shutil.which("espeak-ng"):
                voices = _espeak(jobs)
            else:
                print("voice: none (install espeak-ng), the video gets subtitles only")
                return {}
        except Exception as e:  # noqa: BLE001 – a video without speech is better than none
            print(f"voice: not available, the video gets subtitles only: {e}")
            return {}
        out: dict[str, dict[str, bytes]] = {}
        for l in langs:
            if not voices.get(l):
                print(f"voice: {l}: none installed, subtitles only. To add one: {ADD_VOICES}")
                continue
            print(f"voice: {l}: {voices[l]}")
            out[l] = {}
            for j in (x for x in jobs if x["lang"] == l):
                # one format, without the silence that some voices put before and after
                trim = "silenceremove=start_periods=1:start_threshold=-55dB,areverse,silenceremove=start_periods=1:start_threshold=-55dB,areverse"
                out[l][j["key"]] = subprocess.run([ffmpeg(), "-loglevel", "error", "-i", j["file"], "-af", trim, "-ar", str(RATE), "-ac", "1", "-f", "s16le", "-"],
                                                  check=True, capture_output=True).stdout
        return out


def seconds(sound: bytes) -> float:
    return len(sound) / 2 / RATE


def track(sounds: dict[str, bytes], cues: list, length: float, target: Path) -> None:
    """All sentences of one language at the start of their subtitles, as one AAC file of `length` seconds."""
    pcm = bytearray(int(length * RATE) * 2)
    for start, _, key in cues:
        at, s = int(start * RATE) * 2, sounds[key]
        pcm[at:at + len(s)] = s[:max(0, len(pcm) - at)]
    subprocess.run([ffmpeg(), "-y", "-loglevel", "error", "-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", "-",
                    "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", str(RATE), "-c:a", "aac", "-b:a", "96k", str(target)], input=bytes(pcm), check=True)


if __name__ == "__main__":
    TEST = {"en": "Welcome to Vision Studio. This is the voice of the video.", "zh-CN": "欢迎使用 Vision Studio。这是视频的语音。",
            "de": "Willkommen bei Vision Studio. Das ist die Stimme des Videos.", "pt-BR": "Bem-vindo ao Vision Studio. Esta é a voz do vídeo.",
            "es-MX": "Bienvenido a Vision Studio. Esta es la voz del video."}
    got = speak({"test": TEST}, list(TEST), "")
    for lang, one in got.items():
        print(f"  {lang}: {seconds(one['test']):.1f} s")
        if len(sys.argv) > 1:
            Path(sys.argv[1]).mkdir(parents=True, exist_ok=True)
            with wave.open(str(Path(sys.argv[1]) / f"voice.{lang}.wav"), "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(RATE)
                w.writeframes(one["test"])
    sys.exit(0 if got else 1)
