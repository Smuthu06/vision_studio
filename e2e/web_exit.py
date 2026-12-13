"""End-to-end, with run_all.py: web mode keeps running while a tab is open (a reload too) and exits
when the last one is closed. This script opens, reloads and closes the tabs; run_all.py then
waits for the program to exit and checks that vision.close reached the backend.

Usage: python e2e/web_exit.py <url>
"""
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

URL = sys.argv[1]


def alive() -> bool:
    try:
        urllib.request.urlopen(URL + "api/files/project", timeout=3)
        return True
    except Exception:  # noqa: BLE001
        return False


with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context()
    one = ctx.new_page()
    one.goto(URL)
    one.wait_for_selector("[data-testid=start-screen]")
    two = ctx.new_page()                  # a second tab
    two.goto(URL)
    two.wait_for_selector("[data-testid=start-screen]")
    one.close()                           # one tab left: keeps running
    two.reload()                          # a reload reconnects within the grace time
    two.wait_for_selector("[data-testid=start-screen]")
    time.sleep(13)                        # longer than the grace time (10 s)
    assert alive(), "the program exited while a tab was still open"
    b.close()                             # the last tab goes away
print("tabs closed")
