"""End-to-end: the Assistant (F2) – questions, answers, "Show me", and the bench's own assistant_kb.json.

Usage: python e2e/assistant.py <url> <screenshots dir>
  The bench has configurations/tester_configuration/Backend_Bench_v1.0.0.json, the fake NATS backend
  runs, and assistant_kb.json next to the INI holds one team entry ("bench-a-init") and hides "pulse".
"""
import sys

from playwright.sync_api import sync_playwright

URL, OUT = sys.argv[1:3]

errors = []
def leave_picker(page):
    """After Start the channel picker opens on Open bench: "Not now", then the Classic view (tree and Run pages)."""
    page.wait_for_selector("[data-testid=channel-picker]", timeout=15000)
    page.get_by_test_id("channel-picker").get_by_role("button", name="Not now").click()
    page.wait_for_selector("[data-testid=channel-picker]", state="detached")
    page.get_by_test_id("bench-view").get_by_role("radio", name="Classic").click()


with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 900})
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(URL)
    page.wait_for_selector("[data-testid=start-screen]")

    # ---- F2 opens it on the start screen; the team's file is merged
    page.keyboard.press("F2")
    a = page.get_by_test_id("assistant")
    a.wait_for()
    # the team's file is read in the background at start-up: wait for it to be merged
    try:
        page.wait_for_function("() => document.querySelector('.assist-foot')?.innerText.includes('1 from your team')", timeout=10000)
    except Exception:
        raise AssertionError(a.locator(".assist-foot").inner_text())
    q = a.get_by_label("Question", exact=True)
    q.fill("bench a init")
    first = a.get_by_test_id("assist-result").first
    assert "Initialize the cameras on bench A" in first.inner_text() and "your team" in first.inner_text(), first.inner_text()
    q.fill("pulse trigger output")
    assert all("Generate a pulse" not in t for t in a.get_by_test_id("assist-result").all_inner_texts()), "pulse is hidden by the team file"

    # ---- a question with a typo → the answer; Show me before a tester is open explains why not
    q.fill("how do I get the frist frame time")
    page.keyboard.press("Enter")
    art = a.get_by_test_id("assist-article")
    art.wait_for()
    assert "first frame time" in art.locator("h3").inner_text().lower()
    art.get_by_test_id("assist-go").nth(0).click()   # step 1 highlights Start in the toolbar
    page.wait_for_selector(".tb.assist-flash", timeout=3000)
    art.get_by_test_id("assist-go").nth(1).click()   # step 2 needs a tester
    note = art.locator(".assist-note")
    assert "tester" in note.inner_text().lower(), note.inner_text()
    page.screenshot(path=f"{OUT}/assistant_answer.png")
    page.keyboard.press("F2")
    a.wait_for(state="detached")

    # ---- a tester open, not running: Show me selects the channel and says the page needs Start
    page.locator(".start-card[data-kind=tester] .start-file", has_text="Backend_Bench_v1.0.0.json").click()
    page.wait_for_selector(".tree-row:has-text('Backend_Bench')")
    page.get_by_test_id("assistant-btn").click()
    a.wait_for()
    suggested = a.get_by_test_id("assist-result").all_inner_texts()
    assert suggested, "suggestions for an open tester"
    q = a.get_by_label("Question", exact=True)
    q.fill("read register")
    page.keyboard.press("Enter")
    art.wait_for()
    assert art.locator("h3").inner_text() == "Read a register (I2C read)"
    assert "Needs Run mode" in art.locator(".assist-meta").inner_text()
    art.get_by_test_id("assist-go").nth(1).click()     # step 2: the channel's I2C Transaction page
    assert "press start" in art.locator(".assist-note").inner_text().lower()
    sel = page.locator(".tree-row.selected").inner_text()
    assert "Front" in sel, f"the channel is selected: {sel}"

    # ---- Run mode: Show me opens the page and highlights the control
    page.locator(".tb", has_text="Start").click()
    page.wait_for_selector(".status-run.run-running", timeout=20000)
    leave_picker(page)
    art.get_by_test_id("assist-go").nth(2).click()     # step 3: Slave Address on I2C Transaction
    page.wait_for_selector("[data-testid=channel-i2c]")
    page.wait_for_selector(".assist-flash", timeout=3000)
    assert page.locator(".run-page.on").inner_text().strip() == "I2C Transaction"
    page.screenshot(path=f"{OUT}/assistant_show_me.png")

    # ---- a window: Camera Flashing opens from the answer (Esc closes it)
    q.fill("flash firmware")
    page.keyboard.press("Enter")
    art.get_by_test_id("assist-go").first.click()
    page.wait_for_selector("text=Select Camera Model (Board Name)")
    page.keyboard.press("Escape")

    # ---- a misspelt word still finds the answer; nonsense says so and offers a spelling
    if page.get_by_test_id("assistant").count() == 0:
        page.get_by_test_id("assistant-btn").click()
    q.fill("volatge")
    assert "voltage" in page.get_by_test_id("assist-result").first.inner_text().lower()
    q.fill("zebra volatge banana")
    q.fill("qqqq")
    assert "No answer found" in page.get_by_test_id("assist-none").inner_text()
    page.locator(".tb", has_text="Stop").click()
    b.close()

if errors:
    sys.exit("console errors:\n" + "\n".join(errors))
print("assistant e2e ok")
