"""File > Config Manager against e2e/fake_drive.py (Google Drive API stand-in).

Usage: python e2e/config_manager.py <url> <bench folder> <fake drive url> <screenshots dir>
       python e2e/config_manager.py <url> - - <screenshots dir>      (no [config_manager] in the INI)
"""
import csv
import io
import json
import sys
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

URL, BENCH, DRIVE, OUT = sys.argv[1:5]
CFG = None if BENCH == "-" else Path(BENCH) / "configurations"
errors = []


def state():
    with urllib.request.urlopen(DRIVE + "/_state") as r:
        return json.load(r)


def live(name=None, parent=None):
    return [i for i in state() if not i["gone"] and (name is None or i["name"] == name) and (parent is None or parent in i["parents"])]


def path_of(items, it):
    by = {i["id"]: i for i in items}
    out = []
    while it and it["id"] != "ROOT":
        out.insert(0, it["name"])
        it = by.get(it["parents"][0])
    return "/".join(out)


with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 950})
    page.on("console", lambda m: m.type == "error" and "favicon" not in m.text and errors.append(m.text))
    page.goto(URL)
    page.wait_for_selector("[data-testid=start-screen]")
    page.click("#file-menu-btn")
    page.locator(".menu-item", has_text="Config Manager").click()
    cm = page.get_by_test_id("config-manager")
    cm.wait_for()

    if CFG is None:
        setup = cm.get_by_test_id("cm-setup")
        setup.wait_for()
        assert "not set up" in setup.inner_text() and "[config_manager]" in setup.inner_text()
        page.screenshot(path=f"{OUT}/cm_setup.png")
        page.keyboard.press("Escape")
        cm.wait_for(state="detached")
        print("config manager (not set up) e2e ok")
        sys.exit(0)

    msg = cm.get_by_test_id("cm-message")
    page.wait_for_selector("text=The store is empty")
    assert "Configuration on Google Drive" in cm.inner_text()

    # ---- first run: set the passwords (anyone may, while none are set)
    cm.get_by_role("tab", name="Passwords").click()
    pw = cm.get_by_test_id("cm-passwords")
    assert "No passwords are set" in pw.inner_text()
    pw.locator("#cm-pw-admin").fill("admin-pass1"); pw.locator("#cm-pw-admin2").fill("admin-pass1")
    pw.locator("#cm-pw-superuser").fill("super-pass1"); pw.locator("#cm-pw-superuser2").fill("super-pass1")
    pw.get_by_test_id("cm-set-passwords").click()
    page.wait_for_selector("[data-testid=cm-message]:has-text('Passwords set')")
    roles = json.loads(live("roles.json")[0]["content"])
    assert "super-pass1" not in json.dumps(roles) and roles["admin"]["salt"] and roles["iterations"] >= 100000, roles
    assert path_of(state(), live("roles.json")[0]) == "Users/roles.json"

    # ---- upload: locked as User, wrong password refused, Super user may
    cm.get_by_role("tab", name="Upload").click()
    up = cm.get_by_test_id("cm-upload")
    assert up.get_by_test_id("cm-upload-btn").is_disabled()
    cm.get_by_label("Password").fill("nope-nope")
    cm.get_by_test_id("cm-unlock").click()
    page.wait_for_selector("[data-testid=cm-message]:has-text('Wrong password')")
    assert cm.get_by_test_id("cm-role").inner_text().strip() == "User"
    cm.get_by_label("Password").fill("super-pass1")
    cm.get_by_test_id("cm-unlock").click()
    page.wait_for_selector("[data-testid=cm-role]:has-text('Super user')")

    up.locator("#cm-code").fill("1ST251791")
    up.locator("#cm-name").fill("MSIL_SVC_1.3MP")
    up.locator("#cm-host").fill("CHE7-L24413")
    up.locator("#cm-desc").fill("MSIL_SVC_1MP_DV_8CH")
    up.get_by_role("button", name="Next").click()
    assert up.locator("#cm-version").input_value() == "1.0.0"
    files = {"Project Configuration 1": CFG / "project_configuration" / "sample_v1.0.0.json",
             "Tester Configuration 1": CFG / "tester_configuration" / "Backend_Bench_v1.0.0.json",
             "I2C Configuration 1": CFG / "i2c_configuration" / "front_init.txt",
             "FPGA Bit file (Optional) 1": CFG / "fpga_bitfile" / "FPGA_4IN4OUT_NI1487_Universal_v10.0.0.lvbitx"}
    for label, f in files.items():
        up.get_by_label(label, exact=True).fill(str(f))
    up.locator("textarea").fill("this is a basic configuration for MSIL SVC 1.3MP file\nDV build, 8 channels")
    page.screenshot(path=f"{OUT}/cm_upload.png")
    up.get_by_test_id("cm-upload-btn").click()
    page.wait_for_selector("[data-testid=cm-message]:has-text('Uploaded 1ST251791/MSIL_SVC_1.3MP/CHE7-L24413/1.0.0/MSIL_SVC_1MP_DV_8CH (4 files)')", timeout=30000)

    items = state()
    leaf = [i for i in items if i["name"] == "MSIL_SVC_1MP_DV_8CH" and not i["gone"]][0]
    assert path_of(items, leaf) == "1ST251791/MSIL_SVC_1.3MP/CHE7-L24413/1.0.0/MSIL_SVC_1MP_DV_8CH"
    names = sorted(i["name"] for i in items if leaf["id"] in i["parents"])
    assert names == sorted(["sample_v1.0.0.json", "Backend_Bench_v1.0.0.json", "front_init.txt", "FPGA_4IN4OUT_NI1487_Universal_v10.0.0.lvbitx", "Readme.txt", "manifest.json"]), names
    up_lv = [i for i in items if i["name"].endswith(".lvbitx") and leaf["id"] in i["parents"]][0]
    assert int(up_lv["size"]) == files["FPGA Bit file (Optional) 1"].stat().st_size
    man = json.loads([i for i in items if i["name"] == "manifest.json"][0]["content"])
    assert {f["name"]: f["type"] for f in man["files"]} == {"sample_v1.0.0.json": "project", "Backend_Bench_v1.0.0.json": "tester",
                                                             "front_init.txt": "i2c", "FPGA_4IN4OUT_NI1487_Universal_v10.0.0.lvbitx": "bitfile"}, man
    assert man["version"] == "1.0.0" and man["role"] == "superuser"
    index = [i for i in items if i["name"] == "Configuration Index"][0]
    assert index["mimeType"] == "application/vnd.google-apps.spreadsheet" and "ROOT" in index["parents"]
    rows = list(csv.reader(io.StringIO(index["content"])))
    assert rows[0][:4] == ["Project Code", "Project Name", "Host Name", "Version"] and rows[1][:5] == ["1ST251791", "MSIL_SVC_1.3MP", "CHE7-L24413", "1.0.0", "MSIL_SVC_1MP_DV_8CH"], rows

    # the same version again is refused (in the form, and by the program)
    cm.get_by_role("tab", name="Upload").click()
    up.locator("#cm-version").fill("1.0.0")
    for label, f in files.items():
        up.get_by_label(label, exact=True).fill(str(f))
    up.get_by_test_id("cm-upload-btn").click()
    assert "already exists for this host – use 1.0.1" in up.locator(".cm-problems").inner_text()

    # ---- import: the version is selected after the upload; Readme shown; Import asks before replacing
    cm.get_by_role("tab", name="Import").click()
    readme = cm.get_by_test_id("cm-readme")
    readme.wait_for()
    assert "basic configuration for MSIL SVC 1.3MP" in readme.inner_text()
    assert cm.get_by_test_id("cm-delete").is_disabled(), "Super user may not delete"
    page.screenshot(path=f"{OUT}/cm_import.png")
    i2c = CFG / "i2c_configuration" / "front_init.txt"
    original = i2c.read_bytes()
    i2c.write_text("changed locally")
    (CFG / "fpga_bitfile" / "FPGA_4IN4OUT_NI1487_Universal_v10.0.0.lvbitx").unlink()
    cm.get_by_test_id("cm-import").click()
    page.get_by_role("button", name="Cancel").click()
    page.wait_for_selector("[data-testid=cm-message]:has-text('Import cancelled')")
    assert i2c.read_text() == "changed locally"
    cm.get_by_test_id("cm-import").click()
    dlg = page.locator(".modal-backdrop:not(.cm-backdrop)")
    assert "front_init.txt" in dlg.inner_text()
    page.get_by_role("button", name="Replace").click()
    page.wait_for_selector("[data-testid=cm-message]:has-text('Imported 4 files')")
    assert i2c.read_bytes() == original, "restored from the store"
    assert (CFG / "fpga_bitfile" / "FPGA_4IN4OUT_NI1487_Universal_v10.0.0.lvbitx").stat().st_size == int(up_lv["size"])

    # ---- delete: Admin only; trashed on Drive, removed from the index
    cm.get_by_test_id("cm-lock").click()
    cm.get_by_label("Password").fill("admin-pass1")
    cm.get_by_test_id("cm-unlock").click()
    page.wait_for_selector("[data-testid=cm-role]:has-text('Admin')")
    cm.locator(".cm-row", has_text="1.0.0").click()
    cm.get_by_test_id("cm-delete").click()
    page.get_by_role("button", name="Delete").last.click()
    page.wait_for_selector("[data-testid=cm-message]:has-text('Deleted 1ST251791 / MSIL_SVC_1.3MP / CHE7-L24413 / 1.0.0')")
    assert not live("MSIL_SVC_1MP_DV_8CH"), "trashed"
    rows = list(csv.reader(io.StringIO(live("Configuration Index")[0]["content"])))
    assert len(rows) == 1, rows
    assert cm.locator(".cm-row", has_text="1.0.0").count() == 0
    page.keyboard.press("Escape")
    cm.wait_for(state="detached")
    b.close()

assert not errors, errors
print("config manager e2e ok")
