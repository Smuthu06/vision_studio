"""branding.ini next to the program: name "ACME Camera Lab", subtitle "Bench Setup", icon branding/logo.png.

Usage: python e2e/branding.py <url> <screenshots dir>
"""
import json
import sys
import urllib.request

from playwright.sync_api import sync_playwright

URL, OUT = sys.argv[1:3]
NAME, SUB = "ACME Camera Lab", "Bench Setup"

with urllib.request.urlopen(URL + "api/branding") as r:
    j = json.load(r)
assert j["name"] == NAME and j["subtitle"] == SUB, j
assert j["icon"].startswith("data:image/png;base64,"), j["icon"][:40]
assert j["source"].endswith("branding.ini"), j

errors = []
with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 900})
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(URL)
    page.wait_for_selector("[data-testid=start-screen]")
    assert page.locator(".start-head h1").inner_text() == NAME
    assert page.locator(".start-head img.app-logo").count() == 1, "the logo on the start screen"
    assert page.title() == NAME, page.title()
    assert page.locator("link[rel~=icon]").get_attribute("href").startswith("data:image/png"), "favicon = the logo"
    brand = page.get_by_test_id("brand")
    assert brand.locator("b").inner_text() == NAME and brand.locator("span").inner_text() == SUB
    assert brand.locator("img.app-logo").count() == 1
    page.screenshot(path=f"{OUT}/branding_start.png")
    # a document open: "<file> — ACME Camera Lab"
    page.get_by_role("button", name="Open the sample project").click()
    page.wait_for_selector(".tree-row")
    page.wait_for_function(f"() => document.title.endsWith('— {NAME}')")
    page.screenshot(path=f"{OUT}/branding_editor.png")
    b.close()

assert not errors, errors
print("branding e2e ok")
