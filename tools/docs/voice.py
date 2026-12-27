"""Speaks the subtitles of the documentation videos: offline, with the voices of the computer.

Windows: the installed Windows voices (speak_windows.ps1). Linux: espeak-ng. VS_VOICE=off: no speech.
A language without an installed voice keeps its subtitles and gets no audio.

    python tools/docs/voice.py            says which voices are installed for the manual's languages
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

RATE = 48000                      # samples a second, mono, 16 bit
GAP = 0.6                         # seconds of silence after a sentence
SPOKEN = {"…": "", " › ": ", ", "Ctrl+": "Control ", "“": "", "”": ""}
ADD_VOICES = "Settings > Time & language > Speech > Add voices"


def ffmpeg() -> str:
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def spoken(text: str) -> str:
    for a, b in SPOKEN.items():
        text = text.replace(a, b)
    return text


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
    if os.environ.get("VS_VOICE", "").strip().lower() in ("off", "0", "no"):
        return {}
    with tempfile.TemporaryDirectory(prefix="voice_") as t:
        tmp = Path(t)
        jobs = [{"lang": l, "key": k, "text": spoken(captions[k][l].replace("{app}", app)), "file": str(tmp / f"{l}_{k}.wav")} for l in langs for k in captions]
        try:
            if os.name == "nt":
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
    TEST = {"en": "This is the voice of the video.", "zh-CN": "这是视频的语音。", "de": "Das ist die Stimme des Videos.",
            "pt-BR": "Esta é a voz do vídeo.", "es-MX": "Esta es la voz del video."}
    got = speak({"test": TEST}, list(TEST), "")
    for lang, s in got.items():
        print(f"  {lang}: {seconds(s['test']):.1f} s")
    sys.exit(0 if got else 1)
