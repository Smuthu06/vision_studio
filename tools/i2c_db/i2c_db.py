#!/usr/bin/env python3
"""Reads register maps from datasheet PDFs into the I2C Assistant's database.

  python i2c_db.py max96717f.pdf                      one datasheet
  python i2c_db.py D:\\datasheets                      every PDF in the folder and all folders below it
  python i2c_db.py D:\\datasheets --db S:\\vision\\i2c_registers.sqlite
  python i2c_db.py D:\\datasheets --dry-run            read and report, change nothing
  python i2c_db.py --list                             the chips in the database
  python i2c_db.py --review MAX96717F                 what to compare with the datasheet before --approve

A chip that is already in the database is replaced; the other chips stay as they are. A PDF that was already
imported is skipped. A file that can't be read never stops the others. See README.md."""
import argparse
import concurrent.futures as cf
import hashlib
import json
import os
import sys
import traceback
from pathlib import Path

import detect
from readers import gmsl, table, ti
from store import Database

READERS = {"gmsl": gmsl.read, "ti": ti.read, "table": table.read}
ROLES = ("serializer", "deserializer", "imager", "pmic", "other")
CURATED = ("role", "vendor", "i2c", "spaces", "port_paged", "rules", "recipes")   # knowledge kept from import to import
MIN_REGISTERS = 5


def find_pdfs(paths):
    out, missing = [], []
    for p in map(Path, paths):
        if p.is_dir():
            out += sorted(q for q in p.rglob("*") if q.is_file() and q.suffix.lower() == ".pdf" and not q.name.startswith(("~$", "._")))
        elif p.is_file():
            out.append(p)
        else:
            missing.append(p)
    seen, uniq = set(), []
    for p in out:
        r = p.resolve()
        if r not in seen:
            seen.add(r)
            uniq.append(p)
    return uniq, missing


def checks(registers):
    """Problems a reader can't notice while reading. -> list of texts"""
    out, seen = [], set()
    for r in registers:
        k = (r.get("space", "main"), r["addr"])
        if k in seen:
            out.append(f"{k[0]} {k[1]} is there twice")
        seen.add(k)
        used = set()
        for f in r["fields"]:
            bits = set(range(f["lsb"], f["msb"] + 1))
            if bits & used:
                out.append(f"{k[0]} {k[1]} {r['name']}: bits of {f['name']} overlap another field")
            used |= bits
            if f["default"] is not None and f["default"] >= 1 << len(bits):
                out.append(f"{k[0]} {k[1]} {r['name']}: default of {f['name']} doesn't fit")
    return out


def extract(path, info):
    """Runs in a worker process. -> pack registers and issues"""
    try:
        r = READERS[info["reader"]](path, info)
        r["issues"] += checks(r["registers"])
        return r
    except Exception:
        return {"error": traceback.format_exc(limit=-2)}


def load_configs(paths):
    out = {}
    for p in map(Path, paths or []):
        for f in sorted(p.glob("*.json")) if p.is_dir() else [p]:
            c = json.loads(f.read_text(encoding="utf-8"))
            if "device" not in c:
                raise SystemExit(f"{f}: no \"device\"")
            out[c["device"]] = {k: c[k] for k in CURATED if k in c}
    return out


def review_count(regs):
    return sum(bool(r.get("review")) for r in regs) + sum(bool(f["review"]) for r in regs for f in r["fields"])


def run(a):
    files, missing = find_pdfs(a.paths)
    result = []                                       # (state, file, text)
    for m in missing:
        result.append(("failed", m, "file or folder not found"))
    if not files and not missing:
        print("No PDF files found.")
        return 1
    print(f"{len(files)} PDF file{'s' if len(files) != 1 else ''}. Database: {Path(a.db).resolve()}")
    configs = load_configs(a.config)
    target = a.db
    if a.dry_run and not os.path.exists(a.db):
        target = ":memory:"
    db = Database(target)
    jobs = {}                                         # device -> job
    for f in files:
        try:
            sha = hashlib.sha256(f.read_bytes()).hexdigest()
            known = db.by_hash(sha)
            if known and not a.force and known["device"] not in configs:
                result.append(("skipped", f, f"already imported as {known['device']}"))
                continue
            info = detect.inspect(str(f))
        except (detect.NotReadable, OSError) as e:
            result.append(("failed", f, str(e)))
            continue
        if a.device:
            info["device"] = a.device
        if not info["device"]:
            result.append(("failed", f, "no part number found on the first pages. Give it with --device"))
            continue
        if not info["reader"]:
            result.append(("failed", f, f"{info['device']}: no register table found"))
            continue
        dev = info["device"]
        cfg = {**db.config(dev), **configs.get(dev, {})}
        info.update({k: v for k, v in cfg.items() if k in ("role", "vendor", "i2c", "spaces", "port_paged")})
        if a.role:
            info["role"] = cfg["role"] = a.role
        job = {"file": f, "sha": sha, "info": info, "config": cfg}
        other = jobs.get(dev)
        if other:                                     # two PDFs of one chip in the folder: the newer revision wins
            new, old = info["date"], other["info"]["date"]
            keep, drop = (job, other) if new and old and tuple(new) > tuple(old) else (other, job)
            jobs[dev] = keep
            result.append(("skipped", drop["file"], f"{dev}: {keep['info']['document'] or keep['file'].name} is used instead"))
        else:
            jobs[dev] = job
    for dev, job in list(jobs.items()):               # an older revision than the one in the database
        s, d = db.source(dev), job["info"]["date"]
        if s and s["doc_year"] and d and tuple(d) < (s["doc_year"], s["doc_month"]) and not a.force:
            result.append(("skipped", job["file"], f"{dev}: the database has a newer revision ({s['doc_month']}/{s['doc_year']}). Use --force to go back"))
            del jobs[dev]

    saved = False
    workers = max(1, min(a.jobs or os.cpu_count() or 1, len(jobs) or 1))
    pool = cf.ProcessPoolExecutor(workers) if workers > 1 else None
    submit = (lambda *x: pool.submit(extract, *x)) if pool else run_now
    try:
        todo = {}
        for dev, job in sorted(jobs.items(), key=lambda j: j[1]["info"]["first"] - j[1]["info"]["last"]):   # longest first
            i = job["info"]
            print(f"  reading {dev} ({job['file'].name}, pages {i['first']}-{i['last']})", flush=True)
            todo[submit(str(job["file"]), i)] = (dev, job)
        for done in cf.as_completed(todo):
            dev, job = todo[done]
            info, f, r = job["info"], job["file"], done.result()
            if "error" in r:
                result.append(("failed", f, f"{dev}: the reader stopped\n{r['error']}"))
                continue
            regs = r["registers"]
            live = [x for x in regs if not x["reserved"]]
            if len(live) < MIN_REGISTERS or sum(len(x["fields"]) for x in live) < MIN_REGISTERS:
                result.append(("failed", f, f"{dev}: only {len(live)} registers found, so this layout isn't supported yet"))
                continue
            overlaps = [x for x in checks(regs) if "twice" in x]
            if overlaps:
                result.append(("failed", f, f"{dev}: {overlaps[0]}"))
                continue
            before = db.db.execute("select count(*) from register where device=? and not reserved", (dev,)).fetchone()[0]
            count = sum(int(x["addr_end"], 16) - int(x["addr"], 16) + 1 for x in live)
            if before and count < 0.9 * before and not a.force:
                result.append(("failed", f, f"{dev}: only {count} registers read, the database has {before}. Kept the old data. Use --force to replace it anyway"))
                continue
            if info["reader"] == "table":
                r["issues"].insert(0, "read with the general table reader: compare it with the datasheet before relying on it")
            wide = max(int(x["addr_end"], 16) for x in regs) > 0xFF
            cfg, prev = job["config"], db.source(dev)
            pack = {"device": dev, "vendor": info["vendor"], "role": info["role"], "document": info["document"], "reg_addr_bits": 16 if wide else 8, "reg_data_bits": 8,
                    "i2c": info["i2c"], "registers": regs, "rules": cfg.get("rules", []), "recipes": cfg.get("recipes", [])}
            text = f"{dev} ({info['role']}): {count} registers, {sum(len(x['fields']) for x in regs)} bit fields"
            notes = []
            if prev and prev["sha256"] != job["sha"] and (pack["rules"] or pack["recipes"]):
                notes.append("rules and sequences were kept from the earlier datasheet: check them against this one")
            if info["role"] == "other":
                notes.append("role not recognised: set it with --role")
            if not info["i2c"]["address_8bit_write_options"]:
                notes.append("I2C address not found")
            if review_count(regs):
                notes.append(f"{review_count(regs)} entries flagged for review")
            if not a.dry_run:
                if not saved:
                    db.backup()
                    saved = True
                d = db.write(pack, {"file": f.name, "sha256": job["sha"], "reader": info["reader"], "first": info["first"], "last": info["last"], "date": info["date"], "issues": r["issues"], "config": cfg})
                text += ", new" if d["new"] else ", no change" if not (d["added"] or d["removed"] or d["changed"]) else \
                    f", updated: {len(d['added'])} added, {len(d['removed'])} removed, {len(d['changed'])} changed"
            result.append(("read" if a.dry_run else "imported", f, "\n".join([text] + notes)))
            if a.verbose:
                for x in r["issues"]:
                    print(f"    {dev}: {x}")
    finally:
        if pool:
            pool.shutdown(cancel_futures=True)
        db.close()

    print()
    for state in ("imported", "read", "skipped", "failed"):
        for s, f, text in result:
            if s == state:
                head, *more = text.split("\n")
                print(f"{state.upper():9}{Path(f).name}: {head}")
                for m in more:
                    print(f"         {m}")
    bad = sum(s == "failed" for s, *_ in result)
    print(f"\n{sum(s in ('imported', 'read') for s, *_ in result)} {'read, nothing saved (dry run)' if a.dry_run else 'imported'}, {sum(s == 'skipped' for s, *_ in result)} skipped, {bad} failed")
    return 1 if bad else 0


def run_now(*x):
    f = cf.Future()
    f.set_result(extract(*x))
    return f


def main(argv=None):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="replace")      # a Windows console without Unicode
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("paths", nargs="*", help="PDF files and folders")
    ap.add_argument("--db", default="i2c_registers.sqlite", help="database file (default: i2c_registers.sqlite in this folder)")
    ap.add_argument("--dry-run", action="store_true", help="read and report, but change nothing")
    ap.add_argument("--force", action="store_true", help="import again, also an older revision or one with far fewer registers")
    ap.add_argument("--device", help="part number, when it isn't found in the PDF (one PDF only)")
    ap.add_argument("--role", choices=ROLES, help="kind of chip, when it isn't recognised (one PDF only)")
    ap.add_argument("--config", action="append", metavar="JSON", help="your own rules, sequences and names for a chip: a file, or a folder of them")
    ap.add_argument("--jobs", type=int, help="PDFs read at the same time (default: one per CPU core)")
    ap.add_argument("-v", "--verbose", action="store_true", help="list every irregularity found in the PDFs")
    ap.add_argument("--list", action="store_true", help="show the chips in the database")
    ap.add_argument("--remove", metavar="DEVICE", help="delete one chip from the database")
    ap.add_argument("--review", metavar="DEVICE", help="list the entries of a chip to compare with the datasheet, by page")
    ap.add_argument("--approve", metavar="DEVICE", help="mark a chip as reviewed by an engineer (with --by)")
    ap.add_argument("--by", metavar="NAME")
    a = ap.parse_args(argv)
    if a.list or a.remove or a.approve or a.review:
        if not os.path.exists(a.db):
            ap.error(f"{a.db} not found")
        db = Database(a.db)
        name = a.remove or a.approve or a.review
        if name and not any(d["device"] == name for d in db.devices()):
            ap.error(f"{name} is not in {a.db}")
        if a.review:
            rows = db.flagged(name)
            for page, space, addr, reg, bits, field, note, *_ in rows:
                where = f"{addr} {reg}" + (f" [{bits}] {field}" if bits != "" else "") + (f" ({space})" if space != "main" else "")
                print(f"page {page}: {where}: {note}")
            print(f"\n{name}: {len(rows)} entries to compare with the datasheet")
            db.close()
            return 0
        if a.remove:
            db.backup()
            db.remove(name)
        if a.approve:
            if not a.by:
                ap.error("--approve needs --by NAME")
            db.approve(name, a.by)
        for d in db.devices():
            print(f"{d['role']:13}{d['device']:15}{d['registers']:5} registers {d['fields']:5} fields  {d['document']}  [{d['status']}]")
        db.close()
        return 0
    if not a.paths:
        ap.error("give a PDF file or a folder")
    if (a.device or a.role) and len(find_pdfs(a.paths)[0]) != 1:
        ap.error("--device and --role work with one PDF at a time")
    return run(a)


if __name__ == "__main__":
    sys.exit(main())
