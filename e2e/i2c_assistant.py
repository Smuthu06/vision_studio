"""End-to-end: the I2C Assistant (F2, second tab) with a register database of made-up chips.

Usage: python e2e/i2c_assistant.py make-db <file>                     writes the database (tools/i2c_db/store.py)
       python e2e/i2c_assistant.py <url> <bench> <screenshots dir>
  The bench has two testers: Backend_Bench_v1.0.0.json (its chips aren't in the database) and
  Serdes_Bench_v1.0.0.json (MAX96717 and MAX96716A). The fake NATS backend runs and records every request.
"""
import json
import sys
from pathlib import Path


def make_db(path: str) -> None:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools" / "i2c_db"))
    from store import Database
    f = lambda msb, lsb, name, t="R/W", d=0, desc="", dec="", res=False: {"msb": msb, "lsb": lsb, "name": name, "type": t, "default": d, "description": desc, "decode": dec, "reserved": res, "review": []}
    r = lambda a, name, fields, reset="0x00", res=False: {"addr": a, "addr_end": a, "name": name, "page": 12, "reserved": res, "reset": reset, "fields": fields}
    pair = r("0x0030", "GPIOA", [f(7, 6, "RSVD", None, 1, res=True), f(5, 0, "FWD_DLY", d=1, desc="Delay, same value on both sides")], "0x41")
    lock = r("0x0013", "CTRL3", [f(7, 4, "RSVD", None, 1, res=True), f(3, 3, "LOCKED", "R", desc="Link status", dec="0b0: Link not locked\n0b1: Link locked"), f(2, 0, "SPEED", d=0)], "0x10")
    db = Database(path)
    for dev, role, bits, regs in (("MAX96717F", "serializer", 16, [pair, lock]), ("DS90UB953-Q1", "serializer", 8, [r("0x31", "PKT", [f(7, 0, "PKT_X")])]), ("MAX96716A", "deserializer", 16, [pair, lock])):
        db.write({"device": dev, "vendor": "", "role": role, "document": "Made-up Rev 1", "reg_addr_bits": bits, "reg_data_bits": 8, "registers": regs,
                  "i2c": {"address_8bit_write_options": ["0x80"], "address_7bit_options": ["0x40"], "selected_by": "strap", "page": 1},
                  "recipes": [{"name": "Set link A to 3Gbps", "when": "Link A", "conditions": [], "page": 9, "status": "draft", "steps": [{"reg": "0x0013", "value": "0x01", "mask": "0x07", "note": "speed"}]}] if role == "deserializer" else []},
                 {"file": "x.pdf", "sha256": dev, "reader": "gmsl", "first": 1, "last": 2, "date": None, "issues": []})
    db.close()


if sys.argv[1] == "make-db":
    make_db(sys.argv[2])
    sys.exit()

from playwright.sync_api import sync_playwright  # noqa: E402

URL, BENCH, OUT = sys.argv[1:4]
DB = Path(BENCH) / "i2c_registers.sqlite"
errors = []

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 900})
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL)
    page.wait_for_selector("[data-testid=start-screen]")
    a = page.get_by_test_id("assistant")
    chip = lambda role: a.get_by_test_id(f"i2c-chip-{role}")
    card = a.get_by_test_id("i2c-answer")

    def ask(q):
        a.get_by_label("Register question").fill(q)
        page.keyboard.press("Enter")

    # ---- no database yet: says how to make it; the UI tab is unaffected
    page.keyboard.press("F2")
    a.get_by_role("tab", name="UI Assistant").wait_for()
    assert a.get_by_label("Question", exact=True).is_visible()
    a.get_by_role("tab", name="I2C Assistant").click()
    a.get_by_test_id("i2c-nodb").wait_for()
    assert "i2c_db.py" in a.get_by_test_id("i2c-nodb").inner_text()
    make_db(str(DB))
    a.get_by_role("button", name="Try again").click()

    # ---- no tester: choose from the lists; the choice survives a restart of the panel
    chip("serializer").locator("select").select_option("DS90UB953-Q1")
    chip("deserializer").locator("select").select_option("MAX96716A")
    assert "can't be linked" in a.get_by_role("alert").inner_text()
    assert chip("imager").locator("select").is_disabled()
    ask("what is the 0x30 regisert in serializer")
    card.wait_for()
    assert "Not in the datasheet" in card.inner_text() and "0x31" in card.inner_text(), card.inner_text()
    page.screenshot(path=f"{OUT}/i2c_assistant_missing.png")
    card.get_by_test_id("i2c-link").first.click()
    assert "PKT_X" in card.inner_text()
    page.keyboard.press("F2")
    a.wait_for(state="detached")
    page.keyboard.press("F2")
    page.wait_for_function("() => document.querySelector('[data-testid=i2c-chip-serializer] select')?.value === 'DS90UB953-Q1'")   # same tab, same choice

    # ---- a tester whose chips aren't in the database
    page.keyboard.press("F2")
    page.locator(".start-card[data-kind=tester] .start-file", has_text="Backend_Bench_v1.0.0.json").click()
    page.wait_for_selector(".tree-row:has-text('Backend_Bench')")
    page.keyboard.press("F2")
    page.wait_for_function("() => document.querySelector('[data-testid=i2c-chip-serializer]')?.innerText.includes('No register data')")
    assert "SER_IC_PART_A" in chip("serializer").inner_text()
    ask("0x30 in serializer")
    assert "No register data for this serializer" in card.inner_text()
    page.goto(URL)
    page.wait_for_selector("[data-testid=start-screen]")

    # ---- a tester with known chips: filled in by itself, also in CaptureMode
    page.locator(".start-card[data-kind=tester] .start-file", has_text="Serdes_Bench_v1.0.0.json").click()
    page.wait_for_selector(".tree-row:has-text('Serdes_Bench')")
    page.keyboard.press("F2")
    page.wait_for_function("() => document.querySelector('[data-testid=i2c-chip-serializer] select')?.value === 'MAX96717F'")
    assert chip("deserializer").locator("select").input_value() == "MAX96716A"
    assert "From tester" in chip("serializer").inner_text()
    assert "The tester says MAX96717. Showing MAX96717F" in a.inner_text()
    assert a.get_by_label("Camera model").locator("option").all_inner_texts() == ["Capture_Camera (CaptureMode)", "Pass_Camera (PassthroughMode)"]
    ask("what is the 0x30 register in serializer")
    card.wait_for()
    t = card.inner_text()
    assert card.count() == 1 and "0x0030" in t and "GPIOA" in t and "FWD_DLY" in t and "page 12" in t and "Not reviewed yet" in t, t
    page.screenshot(path=f"{OUT}/i2c_assistant_register.png")
    card.get_by_test_id("i2c-link").first.click()                      # the same register at the other end
    page.wait_for_function("() => document.querySelector('.i2ca-where')?.innerText.includes('Deserializer')")
    ask("link lock status")
    page.wait_for_function("() => document.querySelectorAll('[data-testid=i2c-answer]').length === 2")
    ask("0x13 = 0x18 in the serializer")
    page.wait_for_function("() => document.querySelector('[data-testid=i2c-answer]')?.innerText.includes('Now 1: Link locked')")
    ask("set link a to 3Gbps in the deserializer")
    a.get_by_test_id("i2c-recipe").locator("summary").click()
    assert "0x07" in a.get_by_test_id("i2c-recipe").inner_text() and "Draft" in a.get_by_test_id("i2c-recipe").inner_text()

    # ---- your own chip, and back to the tester's
    chip("serializer").locator("select").select_option("DS90UB953-Q1")
    assert "Chosen" in chip("serializer").inner_text()
    a.get_by_role("button", name="Use tester chips").click()
    assert chip("serializer").locator("select").input_value() == "MAX96717F"
    assert page.locator(".tb", has_text="Save").first.is_disabled() or "*" not in page.title(), "choosing chips never changes the tester"

    # ---- live read only in Run mode, only with a slave address the user gives
    ask("0x13 in the serializer")
    assert a.get_by_role("button", name="Read live value").is_disabled()
    page.locator(".tb", has_text="Start").click()
    page.wait_for_selector(".status-run.run-running", timeout=20000)
    page.wait_for_selector("[data-testid=channel-picker]", timeout=15000)
    page.get_by_test_id("channel-picker").get_by_role("button", name="Not now").click()
    live = a.get_by_test_id("i2c-live")
    live.wait_for()
    assert live.get_by_role("button", name="Read live value").is_disabled(), "no address is guessed"
    live.get_by_label("Slave address").fill("0x40")
    live.get_by_role("button", name="Read live value").click()
    page.wait_for_function("() => document.querySelector('[data-testid=i2c-answer]')?.innerText.includes('Read at')")   # the fake answers 55 = 0x37
    assert "0x37" in card.inner_text() and "Now 0: Link not locked" in card.inner_text(), card.inner_text()
    page.screenshot(path=f"{OUT}/i2c_assistant_live.png")
    b.close()

assert not errors, errors
print("i2c assistant: ok")
