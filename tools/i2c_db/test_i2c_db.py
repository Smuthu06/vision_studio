"""python -m pytest tools/i2c_db   (needs reportlab). The datasheets here are made up: real ones aren't in the repository."""
import shutil
import sqlite3

import pytest

pytest.importorskip("reportlab")
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Table

import detect
import i2c_db

P = getSampleStyleSheet()["Normal"]
GRID = [("GRID", (0, 0), (-1, -1), 0.5, colors.black)]
TEXT = "This made-up document describes a device for the import tests. " * 4


def pdf(path, title, tables, footer="Rev A", pages=1):
    path.parent.mkdir(parents=True, exist_ok=True)
    flow = [Paragraph(title, P), Paragraph(TEXT, P), Paragraph(footer, P)]
    for t in tables:
        flow += [PageBreak(), Paragraph("Register map. " + TEXT, P), Table(t, style=GRID, repeatRows=1)]
    SimpleDocTemplate(str(path)).build(flow)
    return path


def imager_rows(n=12, default="00"):
    """Address, name, default and description only: one row per 8-bit register, addresses without 0x"""
    return [["Address", "Register Name", "Default", "R/W", "Description"]] + [[f"0x{0x3500 + i:04X}", f"EXPO_{i}", f"0x{default}", "RW", f"Exposure byte {i}"] for i in range(n)]


def bit_rows(n=8):
    out = [["Addr\n(Hex)", "Name", "Bits", "Field", "Type", "Default", "Description"]]
    for i in range(n):
        out += [[f"0x{i:02X}", f"CTRL{i}", "7:4", f"MODE{i}", "RW", "0x3", "Mode"], ["", "", "3:0", "Reserved", "R", "0", "Reserved"]]
    return out


@pytest.fixture
def env(tmp_path):
    db = tmp_path / "r.sqlite"
    return tmp_path / "in", db, lambda *a: i2c_db.main([*map(str, a), "--db", str(db), "--jobs", "1"]), lambda q, *x: sqlite3.connect(db).execute(q, x).fetchall()


def test_folder_tree_imager_and_pmic(env):
    d, _, run, sql = env
    pdf(d / "a" / "imager.pdf", "OX99Z10 image sensor for automotive cameras. OX99Z10", [imager_rows()])
    pdf(d / "a" / "b" / "c" / "pmic.PDF", "MAX20999 camera power management IC. MAX20999", [bit_rows()])
    (d / "a" / "notes.txt").write_text("not a PDF")
    assert run(d) == 0
    assert sorted(sql("select device,role,reg_addr_bits from device")) == [("MAX20999", "pmic", 8), ("OX99Z10", "imager", 16)]
    assert sql("select name,reset_hex,addr_hex from register where device='OX99Z10' and addr=0x3502") == [("EXPO_2", "0x00", "0x3502")]
    assert sql("select msb,lsb,name,type,default_value,reserved from field where device='MAX20999' and addr=2 order by msb desc") == [(7, 4, "MODE2", "R/W", 3, 0), (3, 0, "Reserved", "R", 0, 1)]
    assert sql("select reset_hex from register where device='MAX20999' and addr=2") == [("0x30",)]
    assert "general table reader" in sql("select issues from source where device='OX99Z10'")[0][0]


def test_bad_files_do_not_stop_the_others(env, capsys):
    d, _, run, sql = env
    pdf(d / "ok.pdf", "MAX20999 camera power management IC", [bit_rows()])
    (d / "broken.pdf").write_bytes(b"%PDF-1.4 cut off")
    pdf(d / "flyer.pdf", "MAX20888 power management brochure", [])
    assert run(d, d / "missing.pdf") == 1
    out = capsys.readouterr().out
    assert "1 imported, 0 skipped, 3 failed" in out
    assert "not a readable PDF" in out and "no register table found" in out and "not found" in out
    assert sql("select device from device") == [("MAX20999",)]


def test_same_file_is_skipped_and_force_keeps_the_review(env, capsys):
    d, _, run, sql = env
    f = pdf(d / "x.pdf", "MAX20999 power management IC", [bit_rows()])
    run(f)
    assert i2c_db.main(["--approve", "MAX20999", "--by", "Ann", "--db", str(env[1])]) == 0
    assert run(f) == 0
    assert "already imported as MAX20999" in capsys.readouterr().out
    run(f, "--force")
    assert "no change" in capsys.readouterr().out
    assert sql("select status from device")[0][0].startswith("reviewed by Ann")


def test_a_new_revision_replaces_only_that_chip(env, capsys):
    d, db, run, sql = env
    pdf(d / "other.pdf", "OX99Z10 image sensor", [imager_rows()])
    pdf(d / "old.pdf", "MAX20999 power management IC", [bit_rows()], "19-100001; Rev 0; 1/24")
    run(d)
    i2c_db.main(["--approve", "MAX20999", "--by", "Ann", "--db", str(db)])
    con = sqlite3.connect(db)
    con.execute("insert into device_config values('MAX20999','{\"rules\":[{\"text\":\"Wait 5 ms\",\"page\":3}]}') on conflict(device) do update set config=excluded.config")
    con.commit()
    other = sql("select * from register where device='OX99Z10' order by addr")
    rows = bit_rows(10)
    rows[1][3] = "SPEED"
    new = pdf(d / "new.pdf", "MAX20999 power management IC", [rows], "19-100001; Rev 1; 6/25")
    capsys.readouterr()
    assert run(new) == 0
    out = capsys.readouterr().out
    assert "updated: 2 added, 0 removed, 1 changed" in out and "check them against this one" in out
    assert sql("select status from device where device='MAX20999'")[0][0].startswith("draft")     # reviewed was the old one
    assert sql("select text from rule where device='MAX20999'") == [("Wait 5 ms",)]
    assert sql("select * from register where device='OX99Z10' order by addr") == other
    assert (db.parent / "r.sqlite.bak").exists()
    assert run(d / "old.pdf") == 0                                                               # older again: not used
    assert "newer revision" in capsys.readouterr().out
    assert sql("select count(*) from register where device='MAX20999'") == [(10,)]


def test_two_revisions_in_one_folder_newest_wins(env):
    d, _, run, sql = env
    pdf(d / "1_new.pdf", "MAX20999 power management IC", [bit_rows(9)], "19-100001; Rev 1; 6/25")
    pdf(d / "2_old.pdf", "MAX20999 power management IC", [bit_rows(8)], "19-100001; Rev 0; 1/24")
    run(d)
    assert sql("select document,(select count(*) from register) from device") == [("19-100001 Rev 1, 6/25", 9)]


def test_far_fewer_registers_keeps_the_old_data(env, capsys):
    d, _, run, sql = env
    run(pdf(d / "a.pdf", "MAX20999 power management IC", [bit_rows(20)]))
    short = pdf(d / "b.pdf", "MAX20999 power management IC", [bit_rows(9)])
    assert run(short) == 1
    assert "Kept the old data" in capsys.readouterr().out
    assert sql("select count(*) from register") == [(20,)]
    assert run(short, "--force") == 0
    assert sql("select count(*) from register") == [(9,)]


def test_dry_run_changes_nothing(env):
    d, db, run, sql = env
    f = pdf(d / "a.pdf", "MAX20999 power management IC", [bit_rows()])
    assert run(f, "--dry-run") == 0 and not db.exists()
    run(f)
    before = db.read_bytes()
    assert run(f, "--dry-run", "--force") == 0 and db.read_bytes() == before


def test_a_database_from_before_device_config_keeps_its_rules(env):
    d, db, run, sql = env
    f = pdf(d / "a.pdf", "MAX20999 power management IC", [bit_rows()])
    run(f)
    con = sqlite3.connect(db)
    con.executescript("drop table device_config; drop table source; insert into rule values('MAX20999','Wait 5 ms',3);"
                      "insert into recipe values(1,'MAX20999','Start','Always','','datasheet',4,'draft'); insert into recipe_step values(1,1,2,'0x02','0x30','0xF0','mode');")
    con.close()
    run(f)
    assert sql("select text from rule") == [("Wait 5 ms",)]
    assert sql("select r.name,s.addr_hex,s.value_hex,s.mask_hex from recipe r join recipe_step s on s.recipe_id=r.id") == [("Start", "0x02", "0x30", "0xF0")]


def test_table_that_goes_on_without_a_header(env):
    d, _, run, sql = env
    rows = bit_rows(12)
    run(pdf(d / "a.pdf", "MAX20999 power management IC", [rows[:13], rows[13:]]))
    assert sql("select count(*),(select count(*) from field) from register") == [(12, 24)]


def test_values_and_addresses():
    from readers.table import addresses, bit_range, number
    assert [number(x) for x in ("0x1F", "1Fh", "8'h1F", "5'b11111", "101", "31d", "—")] == [31, 31, 31, 31, 5, None, None]
    assert [addresses(x) for x in ("0x10-0x1F", "3000h", "3000", "Reserved")] == [(16, 31), (0x3000, 0x3000), (0x3000, 0x3000), None]
    assert [bit_range(x) for x in ("7:4", "[3:0]", "5", "15:8")] == [(7, 4), (3, 0), (5, 5), None]


def test_role_and_part_number():
    t = ["DS90UB999-Q1 FPD-Link III Deserializer Hub\nWorks with the DS90UB953-Q1 serializer. DS90UB999-Q1 is AEC-Q100 qualified"]
    assert (detect.part_number(t), detect.role_of(t)) == ("DS90UB999-Q1", "deserializer")
    assert detect.part_number(["AEC-Q100 qualified, ISO26262"]) is None


def test_review_lists_flagged_entries_by_page(env, capsys):
    d, db, run, sql = env
    rows = bit_rows()
    rows[5][5] = "0x1F"                                   # CTRL2 bits 7:4: doesn't fit four bits
    run(pdf(d / "a.pdf", "MAX20999 power management IC", [rows]))
    capsys.readouterr()
    assert i2c_db.main(["--review", "MAX20999", "--db", str(db)]) == 0
    out = capsys.readouterr().out
    assert "page 2: 0x02 CTRL2 [7:4] MODE2: printed default 0x1F exceeds 4-bit field" in out and "1 entries" in out
    assert sql("select status from device")[0][0].startswith("draft")
