"""Opens the sample project (src/assets/sample.json) like a user: File › Open › Project…, then the
file picker (a static page) or Browse… in the Open dialog (served by Vision Studio).
Playwright can't answer Chrome's showOpenFilePicker, so it is hidden for this open (the page then
uses an <input type=file>) and put back afterwards."""
import time
from pathlib import Path

SAMPLE = str(Path(__file__).resolve().parent.parent / "src" / "assets" / "sample.json")


def open_sample(page, timeout: float = 15.0) -> None:
    chosen = []

    def pick(fc):
        fc.set_files(SAMPLE)
        chosen.append(True)

    page.on("filechooser", pick)
    page.evaluate("() => { if (window.showOpenFilePicker) { window.__e2ePicker = window.showOpenFilePicker; delete window.showOpenFilePicker; } }")
    try:
        page.click("#file-menu-btn")
        page.locator(".menu-item", has_text="Open").first.hover()
        page.locator(".menu .menu-label").get_by_text("Project…", exact=True).click()
        browsed = False
        end = time.time() + timeout
        while not chosen:
            if time.time() > end:
                raise TimeoutError("open_sample: no file picker")
            discard = page.locator(".modal .btn", has_text="Don't save")
            if discard.count() and discard.first.is_visible():
                discard.first.click()
            dlg = page.locator(".open-dialog")
            if not browsed and dlg.count() and dlg.first.is_visible():
                dlg.get_by_role("button", name="Browse…").click()
                browsed = True
            page.wait_for_timeout(100)
    finally:
        page.remove_listener("filechooser", pick)
        page.evaluate("() => { if (window.__e2ePicker) { window.showOpenFilePicker = window.__e2ePicker; delete window.__e2ePicker; } }")
    page.wait_for_selector(".tree-row:has-text('ADAS_Vision_Project_Sample')")
