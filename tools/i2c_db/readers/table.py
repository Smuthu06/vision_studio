"""One long register table with a header row such as Addr | Name | Bits | Field | Type | Default | Description, in any
column order. Tested on DS90UB933-Q1. Also the fallback for datasheets no other reader knows (imagers, PMICs): the
result is then marked for review, because vendors differ in how they print these tables."""
import re

import pdfplumber

COLUMNS = {
    "addr": r"(reg(ister)?\s*)?(addr(ess)?|offset)\b.*|add|index|reg(ister)?\s*(#|no\.?|\(hex\))|hex addr.*",
    "bits": r"bits?(\(s\))?|bit\s*(no\.?|range|position|#|field)?",
    "field": r"(bit\s*)?field(\s*name)?|bit\s*name|function\s*name|symbol",
    "name": r"(reg(ister)?\s*)?name|register|acronym",
    "type": r"type|r/?w|access|rw|attribute|mode",
    "default": r"default(\s*value)?.*|reset(\s*value)?|por|initial value|power-?on.*",
    "desc": r"description.*|function|remarks?|comments?|definition",
}
TYPES = {"RW": "R/W", "R/W": "R/W", "RO": "R", "R": "R", "WO": "W", "W": "W", "(R/W)/SC": "(R/W)/SC", "(R/W)/S": "(R/W)/S"}


def clean(s):
    return re.sub(r"\s+", " ", re.sub(r"-\n(?=[a-z])", "-", s or "")).strip()


def header(row):
    """column name -> index, or None when the row is not a register table's header"""
    cols = {}
    for i, c in enumerate(row):
        t = clean(c).lower()
        for key, rx in COLUMNS.items():
            if key not in cols and re.fullmatch(rx, t):
                cols[key] = i
                break
    return cols if "addr" in cols and ("name" in cols or "desc" in cols or "field" in cols) and len(cols) >= 3 else None


def addresses(s):
    """'0x02', '0x10 - 0x1F', '3000h', '0x3000[7:0]' -> (first, last), or None"""
    found = re.findall(r"0x([0-9A-Fa-f]+)|\b([0-9A-Fa-f]{2,4})[hH]\b", re.sub(r"\s+", " ", s or ""))
    v = [int(a or b, 16) for a, b in found]
    if not v and re.fullmatch(r"\s*[0-9A-Fa-f]{2}([0-9A-Fa-f]{2})?\s*", s or ""):
        v = [int(s, 16)]
    return (v[0], v[-1]) if v and v[-1] >= v[0] else None


def number(s):
    t = re.sub(r"[\s_]+", "", s or "")
    for rx, base in ((r"(?:\d+'h|0x)([0-9A-Fa-f]+)", 16), (r"([0-9A-Fa-f]+)[hH]", 16), (r"(?:\d+'b|0b)([01]+)", 2), (r"([01]+)[bB]?", 2), (r"(?:\d+'d)?(\d+)", 10)):
        m = re.fullmatch(rx, t)
        if m:
            return int(m[1], base)
    return None


def bit_range(s):
    m = re.search(r"(\d+)\s*(?:[:\-–]\s*(\d+))?", s or "")
    if not m:
        return None
    a, b = int(m[1]), int(m[2] or m[1])
    return (max(a, b), min(a, b)) if max(a, b) <= 7 else None


def read(path, info):
    regs, issues, prev, cols = {}, [], None, None
    cur, went_on = None, False
    with pdfplumber.open(path) as pdf:
        for n in range(info["first"], len(pdf.pages) + 1):
            if n > info["last"] and not went_on:
                break                             # past the last page with a header: only while the table goes on
            went_on = False
            page = pdf.pages[n - 1]
            for t in page.extract_tables():
                h = header(t[0])
                if h:
                    cols, rows, prev = h, t[1:], None
                    width = len(t[0])
                elif cols and regs and len(t[0]) == width and (addresses(t[0][cols["addr"]]) or not clean(t[0][cols["addr"]])) and cur and n - cur["page"] <= 1:
                    rows = t                      # the table goes on without repeating its header
                else:
                    continue
                went_on = True
                for r in rows:
                    get = lambda k: r[cols[k]] if k in cols else None
                    if clean(get("addr")):
                        a = addresses(get("addr"))
                        if not a:
                            if clean(get("bits")) or clean(get("name")):
                                issues.append(f"p{n} odd address {clean(get('addr'))!r}")
                            continue
                        prev = None
                        if a[0] in regs:          # addressed again: more bits of the same register
                            cur = regs[a[0]]
                        else:
                            nm = clean(get("name")) or (clean(get("field")) if "bits" not in cols else "") or f"0x{a[0]:02X}"
                            cur = regs[a[0]] = {"a": a[0], "b": a[1], "name": nm, "page": n, "fields": [], "review": []}
                    if cur is None:
                        continue
                    if "bits" in cols and get("bits") is None:
                        continue                  # one merged cell: a reserved range
                    b = bit_range(get("bits")) if "bits" in cols else (7, 0)
                    if not b:
                        if prev and any(clean(x) for x in r):   # row split by a page break
                            prev["description"] = clean(prev["description"] + "\n" + (get("desc") or ""))
                        elif clean(get("bits")):
                            issues.append(f"p{n} 0x{cur['a']:02X} bits {clean(get('bits'))!r} not read (only bits 0-7)")
                        continue
                    notes = []
                    typ, dflt = get("type"), get("default")
                    if typ is None and "type" in cols and prev:
                        typ, dflt = prev["type"], None
                        notes.append("type/default cell merged with row above")
                    name = clean((get("field") or (cur["name"] if "field" not in cols else "")).replace("_\n", "_"))
                    desc = get("desc") or ""
                    if "(VDDIO)" in name:         # a subscript that lands in the wrong place in the text
                        name = "VDDIO " + ("Control" if "Control" in name else "MODE")
                        desc = re.sub(r"\n\(VDDIO\)", "", desc).replace("V voltage", "VDDIO voltage").replace(": V =", ": VDDIO =")
                        notes.append("subscript text repaired")
                    hi, lo = b
                    d = number(dflt)
                    if d is not None and d >= 1 << (hi - lo + 1):
                        notes.append(f"printed default {clean(dflt)} exceeds {hi - lo + 1}-bit field")
                        if hi == 7 and lo > 0 and d < 256 and not d & ((1 << lo) - 1):
                            d >>= lo
                            notes.append(f"interpreted as whole-byte value: field=0x{d:02X}")
                        else:
                            d = None
                    if d is None and clean(dflt) and not any("exceeds" in x for x in notes):
                        notes.append(f"default printed as {clean(dflt)!r}")
                    if re.search(r"self-clearing", desc, re.I) and not re.search("NOT self", desc):
                        notes.append("description says self-clearing but TYPE is plain R/W")
                    t0 = clean(typ)
                    prev = {"msb": hi, "lsb": lo, "name": name or cur["name"], "type": TYPES.get(t0.upper(), t0 or None), "default": d, "default_printed": dflt,
                            "description": clean(desc), "reserved": name.lower() in ("rsvd", "reserved"), "review": notes}
                    cur["fields"].append(prev)
            page.close()
    out = []
    for r in sorted(regs.values(), key=lambda r: r["a"]):
        fs = sorted(r["fields"], key=lambda f: -f["msb"])
        bits = [b for f in fs for b in range(f["lsb"], f["msb"] + 1)]
        if len(bits) != len(set(bits)):
            r["review"].append("bits overlap")
        # a merged default cell counts for both rows: only the last one is open
        if any(f["default"] is None for f in fs) and len(bits) == len(set(bits)):
            for f, g in zip(fs, fs[1:]):
                if g["default"] is None and f["review"] and any("interpreted as whole-byte" in x for x in f["review"]) and g["lsb"] == 0:
                    g["default"] = 0
        whole = fs and None not in [f["default"] for f in fs] and sorted(bits) == list(range(8))
        reserved = (not fs and re.match("reserved|rsvd", r["name"], re.I) is not None) or bool(fs and all(f["reserved"] for f in fs))
        if fs and sorted(bits) != list(range(8)):
            r["review"].append(f"bits covered: {sorted(bits)}")
        out.append({"a": r["a"], "b": r["b"], "name": r["name"], "page": r["page"], "reserved": reserved,
                    "reset": f"0x{sum(f['default'] << f['lsb'] for f in fs):02X}" if whole else None, "review": r["review"], "fields": fs})
    w = 4 if any(r["b"] > 0xFF for r in out) else 2
    return {"registers": [{"addr": f"0x{r.pop('a'):0{w}X}", "addr_end": f"0x{r.pop('b'):0{w}X}", **r} for r in out], "issues": issues}
