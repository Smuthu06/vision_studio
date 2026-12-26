# Register database for the I2C Assistant

`i2c_db.py` reads the register maps out of datasheet PDFs and stores them in one SQLite file, which the
I2C Assistant (F2, second tab) reads. Works on Windows and Linux, offline, without AI.

```
pip install -r requirements.txt

python i2c_db.py max96717f.pdf                       one datasheet
python i2c_db.py D:\datasheets                       every PDF in the folder and all folders below it
python i2c_db.py D:\datasheets --dry-run             read and report, change nothing
python i2c_db.py D:\datasheets --db D:\VisionStudio\i2c_registers.sqlite
python i2c_db.py --list                              chips in the database
```

Vision Studio looks for the file at `[app] register_db` in its INI (default: `i2c_registers.sqlite` next to
the INI). It can stay open during an import: choose **Try again**, or close and reopen the Assistant.

## What happens on an import

* Part number, role, revision, I2C addresses and register pages are found in the PDF. If the part number or
  role isn't found, give it with `--device` or `--role` (one PDF at a time).
* A chip that is already there is replaced in one step. Other chips aren't touched. The file as it was before
  is kept as `<database>.bak`.
* A PDF that was imported before is skipped. With two revisions of a chip, the newer one is used. `--force`
  overrides both.
* If a new PDF gives far fewer registers than the database has (under 90 %), the old data stays.
* A file that can't be read is reported and the others go on. The exit code is then 1.

## Supported datasheets

| Reader | Datasheets | Tested on |
|---|---|---|
| `gmsl` | Analog Devices / Maxim GMSL2 | MAX96717F, MAX96716A, MAX9296A |
| `ti` | Texas Instruments, one table per register or with a Page column | DS90UB934, DS90UB953, DS90UB954 |
| `table` | One long table with a header row (address, name, bits, default, description) | DS90UB933 |

The `table` reader is also the fallback for imagers and PMICs. It has only been tried on made-up ones, and
vendors print these tables differently, so compare its result with the datasheet. It reads 8-bit registers.
Scanned PDFs need OCR first. For another layout, add a reader in `readers/` with `read(path, info)`.

## Review

Imported chips are marked "Not reviewed yet" in the Assistant. List the entries the
importer was unsure about, with their PDF pages, compare them with the datasheet, then approve the chip:

```
python i2c_db.py --review MAX96717F
python i2c_db.py --approve MAX96717F --by "A. Engineer"
```

A later import that changes the chip makes it "Not reviewed yet" again.

## Your own rules and sequences

Datasheet tables don't hold start-up order or workarounds. Put them in a JSON file per chip and add
`--config <file or folder>`. They are stored in the database and kept on later imports.

```json
{
  "device": "MAX96717F", "role": "serializer",
  "rules": [{ "text": "Wait 5 ms after power-up", "page": 12 }],
  "recipes": [{ "name": "Example", "when": "Always", "conditions": [], "page": 12, "status": "draft",
    "steps": [{ "reg": "0x0001", "value": "0x01", "mask": "0x03", "note": "what it does" }] }]
}
```

Optional: `vendor`, `i2c`, `spaces` (names of indirect register blocks) and `port_paged` (address ranges that
exist once per RX port, e.g. `[["0x4D", "0x7F"]]`).

## Tables

All chips share the same tables; the column `device` tells them apart: `device`, `register`, `field`, `rule`,
`recipe`, `recipe_step`, `search` (full text), `source` (which PDF, when, what was noticed), `device_config`.
Look a register up by device, `space` and address: indirect blocks reuse the addresses of the main map.

Databases and datasheets are not in the repository: they hold the vendors' text. Tests:
`pip install pytest reportlab`, then `python -m pytest tools/i2c_db`.
