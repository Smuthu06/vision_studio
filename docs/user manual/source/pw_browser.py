"""The browser the manual and video scripts drive with Playwright.

VS_BROWSER (environment) picks it:
  chrome      the installed Google Chrome
  msedge      the installed Microsoft Edge (on every Windows 10/11 PC)
  chromium    Playwright's own Chromium (python -m playwright install chromium)
  <path>      a chrome.exe / msedge.exe (or another Chromium) to start
Not set: Playwright's Chromium if it is installed, else Chrome, else Edge.

The installed Chrome or Edge needs no download, so this also works where a company proxy
blocks Playwright's download (SELF_SIGNED_CERT_IN_CHAIN).
"""
from __future__ import annotations

import os
import sys

CHANNELS = ("chrome", "msedge", "chrome-beta", "msedge-beta", "msedge-dev")


def launch(p, **kwargs):
    """p: sync_playwright(); kwargs go to chromium.launch()."""
    want = os.environ.get("VS_BROWSER", "").strip().strip('"')
    order = [want] if want else ["chromium", "chrome", "msedge"]
    errors = []
    for w in order:
        if w == "chromium":
            opts = {}
        elif w in CHANNELS:
            opts = {"channel": w}
        else:
            if not os.path.isfile(w):
                errors.append(f"{w}: file not found")
                continue
            opts = {"executable_path": w}
        try:
            browser = p.chromium.launch(**opts, **kwargs)
        except Exception as e:  # noqa: BLE001 – not installed: try the next one
            errors.append(f"{w}: {str(e).strip().splitlines()[0][:160]}")
            continue
        print(f"browser: {w} {browser.version}", file=sys.stderr, flush=True)
        return browser
    raise SystemExit("No browser for Playwright:\n  " + "\n  ".join(errors) +
                     "\nInstall Google Chrome or Microsoft Edge, set VS_BROWSER to a chrome.exe / msedge.exe,"
                     "\nor download Playwright's Chromium: python -m playwright install chromium")
