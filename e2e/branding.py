"""branding.ini next to the program: name "ACME Camera Lab", subtitle "Bench Setup", icon branding/logo.png.

Usage: python e2e/branding.py <url> <screenshots dir>
"""
import json
import sys
import urllib.error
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

    # ---- Help > User manual: this installation's name, subtitle, logo and NATS topic
    with urllib.request.urlopen(URL + "api/manual/en") as r:
        raw = r.read().decode()
    assert "/*VS_BRANDING*/null" not in raw and '"name":"ACME Camera Lab"' in raw and '"topic":"acme"' in raw, raw[:300]
    # Help > Getting started video: not made yet for this build (tools/docs/make_docs.py makes it)
    try:
        urllib.request.urlopen(URL + "api/manual/video")
        raise AssertionError("no video yet: 404 expected")
    except urllib.error.HTTPError as e:
        assert e.code == 404 and "make_docs" in e.read().decode(), e
    m = b.new_page(viewport={"width": 1280, "height": 900})
    m.on("console", lambda msg: msg.type == "error" and errors.append("manual: " + msg.text))
    m.goto(URL + "api/manual/en")
    m.wait_for_selector("html.vs-branded")
    assert m.title().startswith("ACME Camera Lab"), m.title()
    assert m.locator(".cover h1").inner_text().startswith("ACME Camera Lab")
    assert m.locator(".cover img.vs-logo").get_attribute("src").startswith("data:image/png")
    apps = m.locator('[data-vs="app"]').all_inner_texts()
    assert apps and set(apps) == {NAME}, set(apps)
    body = m.locator(".page").inner_text()
    assert "Vision Studio" not in body, "every name is replaced"
    assert "acme.channel.connect" in body and "vision.channel.connect" not in body
    assert "acme.loadTesterConfig" in body
    # the screenshots' brand block shows the configured name and logo
    hdr = m.locator(".shot .vs-hdr").first
    hdr.scroll_into_view_if_needed()
    assert hdr.is_visible() and hdr.locator("b").inner_text() == NAME and hdr.locator("i").inner_text() == SUB
    box, img = hdr.bounding_box(), m.locator(".shot.full img").first.bounding_box()
    assert abs(box["width"] / img["width"] - 0.141) < 0.01, (box, img)   # over the brand block, scaled with the image
    logo = hdr.locator("img").bounding_box()
    assert logo["height"] <= box["height"] and logo["width"] < box["width"] / 4, (logo, box)
    m.locator("figure").nth(1).scroll_into_view_if_needed()
    m.wait_for_timeout(300)
    m.locator("figure").nth(1).screenshot(path=f"{OUT}/manual_branded_figure.png")
    m.screenshot(path=f"{OUT}/manual_branded.png")
    assert m.locator("figure").nth(1).locator("img").first.evaluate("i => i.complete && i.naturalWidth > 0"), "screenshots load"
    m.close()
    b.close()

assert not errors, errors
print("branding e2e ok")
