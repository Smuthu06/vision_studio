"""Loading screen: without a NATS server the editor does not open; it opens by itself once the server answers.

Usage: python e2e/splash.py <url> <monitoring port> <screenshots dir>
"""
import http.server
import sys
import threading

from playwright.sync_api import sync_playwright

URL, PORT, OUT = sys.argv[1], int(sys.argv[2]), sys.argv[3]
code, asked = 503, []


class Varz(http.server.BaseHTTPRequestHandler):
    """The monitoring page of nats-server -m."""
    def do_GET(self):
        asked.append(self.path)
        body = b'{"server_id":"TEST","version":"2.10.7"}'
        self.send_response(code)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a): pass


with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 900})
    page.goto(URL)
    down = page.locator("#splash.down .sp-down")
    down.wait_for(timeout=10000)
    text = down.inner_text()
    assert "The NATS server is not running" in text and f"http://127.0.0.1:{PORT}/varz" in text, text
    assert page.locator(".sp-quit").is_hidden(), "Close: desktop window only"
    page.keyboard.press("Enter"); page.keyboard.press("Escape")
    page.wait_for_timeout(7000)   # longer than the loading screen may last with a server
    page.screenshot(path=f"{OUT}/splash_no_nats.png")
    assert page.locator("#root > *").count() == 0 and down.is_visible(), "the editor must not open"

    # something answers, but not with 200
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Varz)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    page.wait_for_timeout(3000)
    assert asked and set(asked) == {"/varz"} and page.locator("#root > *").count() == 0, asked
    # the server runs: opens without a click
    code = 200
    page.get_by_test_id("start-screen").wait_for(timeout=8000)
    page.locator("#splash").wait_for(state="detached", timeout=8000)

    # a start with the server running
    n = len(asked)
    page = b.new_page(viewport={"width": 1440, "height": 900})
    page.goto(URL, wait_until="commit")
    page.wait_for_selector("#splash.named")
    page.wait_for_timeout(1000)
    page.screenshot(path=f"{OUT}/splash.png")
    page.locator("#splash.ready").wait_for(timeout=8000)
    page.screenshot(path=f"{OUT}/splash_ready.png")
    page.locator("#splash").wait_for(state="detached", timeout=8000)
    assert len(asked) > n and page.get_by_test_id("start-screen").is_visible()
    b.close()
print("loading screen e2e ok")
