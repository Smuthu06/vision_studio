"""Works out what a datasheet is: part number, role, vendor, revision, I2C addresses, register pages and reader."""
import re
from collections import Counter

import pypdfium2

HEX = r"0x[0-9A-Fa-f]+"
PART = re.compile(r"\b(DS\d{2}[A-Z]{2}\d{3}[A-Z]?(?:-Q1)?|MAX\d{4,5}[A-Z]?|TPS\d{4,6}[A-Z]*(?:-Q1)?|LP\d{4,5}[A-Z]*(?:-Q1)?"
                  r"|OV\d{4,5}[A-Z]?|OX\d{2}[A-Z]\d{0,2}[A-Z]?|IMX\d{3,4}[A-Z]*|AR\d{4}[A-Z]*|[A-Z]{2,5}\d{3,6}[A-Z]{0,3}(?:-Q1)?)\b")
NOT_PART = re.compile(r"^(AEC|ISO|SNL|SLY|SPR|SCA|RFC|IEC|JESD|EN|USB|CSI|TI|REV|IPC|JEDEC|ANSI|HBM|CDM)\w*", re.I)
MONTHS = {m: i for i, m in enumerate("JANUARY FEBRUARY MARCH APRIL MAY JUNE JULY AUGUST SEPTEMBER OCTOBER NOVEMBER DECEMBER".split(), 1)}


class NotReadable(Exception):
    """The PDF can't be imported; the message says why."""


def page_texts(path):
    try:
        doc = pypdfium2.PdfDocument(path)
    except pypdfium2.PdfiumError as e:
        raise NotReadable("the PDF is password protected" if "password" in str(e).lower() else f"not a readable PDF ({e})") from e
    try:
        out = [p.get_textpage().get_text_range().replace("\ufffe", "").replace("\r\n", "\n") for p in doc]
    finally:
        doc.close()
    if sum(len(t.strip()) for t in out) < 40 * max(1, len(out)):
        raise NotReadable("the pages have no text (scanned?). Run OCR on the PDF first, or get the original")
    return out


def part_number(texts):
    count = Counter(m for m in PART.findall(texts[0]) if not NOT_PART.match(m))
    if not count:
        count = Counter(m for t in texts[:3] for m in PART.findall(t) if not NOT_PART.match(m))
    if not count:
        return None
    best = max(count.values())
    return next(p for p in count if count[p] == best)   # on a tie: the one printed first


def vendor_of(texts):
    t = " ".join(texts[:2] + texts[-2:])
    for name, words in (("Texas Instruments", ("Texas Instruments", "ti.com", "SNLS", "SLVS")), ("Analog Devices", ("Analog Devices", "analog.com")),
                        ("Maxim Integrated", ("Maxim Integrated", "maximintegrated")), ("OmniVision", ("OmniVision", "OMNIVISION")),
                        ("onsemi", ("onsemi", "ON Semiconductor")), ("Sony", ("Sony",))):
        if any(w in t for w in words):
            return name
    return ""


def role_of(texts):
    t = re.sub(r"\s+", " ", " ".join(texts[:2]))
    if re.search(r"converts [^.]{0,40}serial inputs? to", t):
        return "deserializer"
    m = re.search(r"\b(deserializer|serializer|image sensor|cmos sensor|power management|pmic)\b", t, re.I)
    word = m[1].lower() if m else ""
    return {"deserializer": "deserializer", "serializer": "serializer"}.get(word) or ("imager" if "sensor" in word else "pmic" if word else "other")


def document_of(texts):
    """-> (text shown to the user, (year, month) or None)"""
    t = texts[0] + "\n" + texts[-1]
    m = re.search(r"\b(S[A-Z]{3}\d{3}[A-Z]?)\b[^\n]*?\b([A-Z]{3,9}) (\d{4})\s*$", t, re.M)
    if m and m[2] in MONTHS:
        return f"{m[1]} ({m[2].title()} {m[3]})", (int(m[3]), MONTHS[m[2]])
    m = re.search(r"(\d{2}-\d{4,6}); (Rev \w+); (\d{1,2})/(\d{2})", t)
    if m:
        return f"{m[1]} {m[2]}, {m[3]}/{m[4]}", (2000 + int(m[4]), int(m[3]))
    m = re.search(r"\bRev(?:ision)?\.? ?([A-Z0-9][\w.]*)", t)
    return (f"Rev {m[1]}" if m else ""), None


def i2c_of(texts):
    """8-bit write and 7-bit addresses from the strap table: a CFG0 map, or rows holding both forms."""
    for n, t in enumerate(texts, 1):
        i = t.find("CFG0 Input Map")
        if i >= 0 and re.search(HEX, t[i:]):
            j = t.find("CFG1 Input Map", i)
            w = sorted({int(x, 16) for x in re.findall(r"0x[0-9A-Fa-f]{2}\b", t[i:j if j > 0 else None])})
            w = [x for x in w if x % 2 == 0 and 0x10 <= x <= 0xEE]
            if w:
                return address_info(w, "CFG0 strap", n)
    for n, t in enumerate(texts, 1):
        if not re.search(r"\bIDX\b|7-bit|8-bit|slave address|device address", t, re.I):
            continue
        hits = []
        for line in t.split("\n"):
            if re.search(r"[µu]s\b|kHz", line):
                continue
            m = re.search(r"\b0x([0-9A-Fa-f]{2})\s+0x([0-9A-Fa-f]{2})\b", line)
            if m:
                a, b = sorted((int(m[1], 16), int(m[2], 16)))
                if b == 2 * a and 8 <= a <= 0x77 and b not in hits:
                    hits.append(b)
        if len(hits) >= 2:
            more = [int(b, 16) for line in (texts[n].split("\n") if n < len(texts) else [])     # the table's rest on the next page
                    for a, b in re.findall(r"\b0x([0-9A-Fa-f]{2})\s+0x([0-9A-Fa-f]{2})\b", line)
                    if int(b, 16) == 2 * int(a, 16) and "V(" in line]
            return address_info(sorted(set(hits + more)), "IDX strap" if "IDX" in t else "strap", n)
    return address_info([], "", None)


def address_info(write, by, page):
    return {"address_8bit_write_options": [f"0x{a:02X}" for a in write], "address_7bit_options": [f"0x{a >> 1:02X}" for a in write],
            "selected_by": by, "page": page}


def pages_with(texts, *patterns):
    return [n for n, t in enumerate(texts, 1) if any(re.search(p, t) for p in patterns)]


def register_pages(texts):
    """-> (reader name, first page, last page)"""
    summary = pages_with(texts, r"ADDRESS\s+(RESET\s+)?NAME\s+MSB")
    detail = pages_with(texts, r"BITFIELD\s+BITS\s+DESCRIPTION")
    if summary and detail:
        return "gmsl", min(summary), max(summary + detail)
    ti = pages_with(texts, r"(?i)Bit\s+Field\s+Type\s+(Default|Reset)\s+Description", r"(?i)\bPage\s+Addr\s*\(hex\)\s+Register Name\s+Bit")
    if ti:
        return "ti", min(ti), max(ti)
    # one long table: any page that has the words of a register table's header and some addresses
    table = [n for n, t in enumerate(texts, 1)
             if re.search(r"(?i)\b(addr|address|offset|register)\b", t) and re.search(r"(?i)\b(default|reset|r/w|access|type)\b", t)
             and re.search(r"(?i)\b(description|function|bits?|name)\b", t) and len(re.findall(r"0x[0-9A-Fa-f]{2,4}\b|\b[0-9A-Fa-f]{2,4}h\b", t)) >= 2]
    return ("table", min(table), max(table)) if table else (None, 0, 0)


def inspect(path):
    texts = page_texts(path)
    reader, first, last = register_pages(texts)
    doc, date = document_of(texts)
    return {"device": part_number(texts), "vendor": vendor_of(texts), "role": role_of(texts), "document": doc, "date": date,
            "i2c": i2c_of(texts), "reader": reader, "first": first, "last": last, "pages": len(texts)}


if __name__ == "__main__":
    import json
    import sys
    for p in sys.argv[1:]:
        print(json.dumps(inspect(p), ensure_ascii=False))
