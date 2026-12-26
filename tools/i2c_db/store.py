"""The register database (SQLite). All chips share the same tables; `device` says which chip a row belongs to.

Everything of one chip is replaced in one transaction, so the Assistant never sees half an update, and the other
chips are never touched. `space` separates registers that share an address: main, or an indirect block.
port_paged = 1: the register exists once per RX port, selected first (0x4C on TI deserializers)."""
import datetime
import json
import os
import shutil
import sqlite3

TABLES = """
create table if not exists device(device primary key,vendor,role,document,reg_addr_bits int,reg_data_bits int,i2c_write_addresses,i2c_7bit_addresses,address_selected_by,status);
create table if not exists register(device,addr int,addr_hex,name,reset_hex,page int,reserved int,block,retained_in_sleep int,review,space,port_paged int,description,primary key(device,space,addr));
create table if not exists field(device,addr int,msb int,lsb int,name,type,default_value int,description,reserved int,review,decode,space,primary key(device,space,addr,msb));
create table if not exists rule(device,text,page int);
create table if not exists recipe(id integer primary key,device,name,used_when,conditions,basis,page int,status);
create table if not exists recipe_step(recipe_id int,step int,addr int,addr_hex,value_hex,mask_hex,note);
create virtual table if not exists search using fts5(device,addr_hex,register,field,description,page unindexed,block,decode,space unindexed,tokenize='porter');
create index if not exists field_name on field(name);
create table if not exists source(device primary key,file,sha256,imported_at,reader,first_page int,last_page int,doc_year int,doc_month int,issues);
create table if not exists device_config(device primary key,config);
"""
DRAFT = "draft - not engineer reviewed"


def now():
    return datetime.datetime.now().astimezone().isoformat(timespec="seconds")


class Database:
    def __init__(self, path):
        self.path = path
        existed = os.path.exists(path)
        self.db = sqlite3.connect(path, timeout=30, isolation_level=None)
        self.db.row_factory = sqlite3.Row
        have = {r[0] for r in self.db.execute("select name from sqlite_master")}
        if existed and have and not {"device", "register", "field"} <= have:
            raise SystemExit(f"{path} is a SQLite file, but not a register database")
        self.db.executescript(TABLES)

    def close(self):
        self.db.close()

    def backup(self):
        if self.db.execute("select count(*) from device").fetchone()[0]:
            shutil.copy2(self.path, self.path + ".bak")

    def devices(self):
        return self.db.execute(
            "select d.*,s.file,s.imported_at,(select count(*) from register r where r.device=d.device and not reserved) registers,"
            "(select count(*) from field f where f.device=d.device) fields from device d left join source s on s.device=d.device order by d.role,d.device").fetchall()

    def source(self, device):
        return self.db.execute("select * from source where device=?", (device,)).fetchone()

    def by_hash(self, sha):
        return self.db.execute("select * from source where sha256=?", (sha,)).fetchone()

    def config(self, device):
        r = self.db.execute("select config from device_config where device=?", (device,)).fetchone()
        if r:
            return json.loads(r[0])
        d = self.db.execute("select * from device where device=?", (device,)).fetchone()
        return self._config_from_tables(d) if d else {}

    def _config_from_tables(self, d):
        """A database made before device_config existed: keep its rules and sequences."""
        q = lambda sql, *x: [dict(r) for r in self.db.execute(sql, x)]
        split = lambda s: [x for x in (s or "").split(", ") if x]
        out = {"role": d["role"], "vendor": d["vendor"], "i2c": {"address_8bit_write_options": split(d["i2c_write_addresses"]),
               "address_7bit_options": split(d["i2c_7bit_addresses"]), "selected_by": d["address_selected_by"], "page": None},
               "rules": q("select text,page from rule where device=? order by rowid", d["device"]), "recipes": []}
        for r in q("select * from recipe where device=? order by id", d["device"]):
            out["recipes"].append({"name": r["name"], "when": r["used_when"], "conditions": [r["conditions"]] if r["conditions"] else [], "basis": r["basis"], "page": r["page"], "status": r["status"],
                                   "steps": q("select addr_hex reg,value_hex value,mask_hex mask,note from recipe_step where recipe_id=? order by step", r["id"])})
        paged = [r["addr"] for r in q("select addr from register where device=? and port_paged and space='main' order by addr", d["device"])]
        if paged:
            out["port_paged"] = [[hex(a), hex(a)] for a in paged]
        return out

    def snapshot(self, device):
        """What was read from the PDF, for comparing two imports."""
        q = lambda sql: [tuple(r) for r in self.db.execute(sql, (device,))]
        return {"registers": {(r[0], r[1]): r[2:] for r in q("select space,addr,name,reset_hex,reserved,port_paged from register where device=?")},
                "fields": {(r[0], r[1], r[2]): r[3:] for r in q("select space,addr,msb,lsb,name,type,default_value,description,decode from field where device=?")}}

    def delete(self, device):
        for t in ("register", "field", "rule", "search", "source", "device"):
            self.db.execute(f"delete from {t} where device=?", (device,))
        self.db.execute("delete from recipe_step where recipe_id in (select id from recipe where device=?)", (device,))
        self.db.execute("delete from recipe where device=?", (device,))

    def write(self, pack, source):
        """Replaces one chip in one transaction. -> {added, removed, changed, before}"""
        n, i, w = pack["device"], pack["i2c"], 2 if pack["reg_addr_bits"] == 8 else 4
        x = self.db.execute
        x("begin immediate")
        try:
            before = self.snapshot(n)
            old = x("select status,document from device where device=?", (n,)).fetchone()
            self.delete(n)
            for r in pack["registers"]:
                sp, first, last = r.get("space", "main"), int(r["addr"], 16), int(r["addr_end"], 16)
                for a in range(first, last + 1):
                    x("insert into register values(?,?,?,?,?,?,?,?,?,?,?,?,?)", (n, a, f"0x{a:0{w}X}", r["name"], r.get("reset"), r["page"], r["reserved"], r.get("block"),
                      r.get("retained_in_sleep"), "; ".join(r.get("review", [])), sp, r.get("port_paged", False), r.get("description", "")))
                for f in r["fields"]:
                    x("insert into field values(?,?,?,?,?,?,?,?,?,?,?,?)", (n, first, f["msb"], f["lsb"], f["name"], f["type"], f["default"], f["description"], f["reserved"],
                      "; ".join(f["review"]), f.get("decode", ""), sp))
                    if not f["reserved"]:
                        x("insert into search values(?,?,?,?,?,?,?,?,?)", (n, r["addr"], r["name"], f["name"], f["description"], r["page"], r.get("block") or "", f.get("decode", ""), sp))
            for r in pack.get("rules", []):
                x("insert into rule values(?,?,?)", (n, r["text"], r["page"]))
            for r in pack.get("recipes", []):
                k = x("insert into recipe(device,name,used_when,conditions,basis,page,status) values(?,?,?,?,?,?,?)",
                      (n, r["name"], r["when"], "; ".join(r["conditions"]), r.get("basis", "datasheet"), r["page"], r["status"])).lastrowid
                for j, s in enumerate(r.get("steps") or [{"reg": a, "value": v, "mask": "0xFF", "note": ""} for a, v in r["writes"]], 1):
                    x("insert into recipe_step values(?,?,?,?,?,?,?)", (k, j, int(s["reg"], 16), s["reg"], s["value"], s["mask"], s["note"]))
            after = self.snapshot(n)
            same = before == after and old is not None
            x("insert into device values(?,?,?,?,?,?,?,?,?,?)", (n, pack["vendor"], pack["role"], pack["document"], pack["reg_addr_bits"], pack["reg_data_bits"],
              ", ".join(i["address_8bit_write_options"]), ", ".join(i["address_7bit_options"]), i["selected_by"], old["status"] if same else DRAFT))   # a review holds only for what was reviewed
            year, month = source["date"] or (None, None)
            x("insert into source values(?,?,?,?,?,?,?,?,?,?)", (n, source["file"], source["sha256"], now(), source["reader"], source["first"], source["last"], year, month, json.dumps(source["issues"], ensure_ascii=False)))
            if source.get("config"):
                x("insert or replace into device_config values(?,?)", (n, json.dumps(source["config"], ensure_ascii=False)))
            x("commit")
        except BaseException:
            x("rollback")
            raise
        b, a = before["registers"], after["registers"]
        changed = {k for k in a.keys() & b.keys() if a[k] != b[k]} | {k[:2] for k in after["fields"].keys() | before["fields"].keys()
                   if k[:2] in a and k[:2] in b and after["fields"].get(k) != before["fields"].get(k)}
        return {"added": a.keys() - b.keys(), "removed": b.keys() - a.keys(), "changed": changed, "new": old is None}

    def remove(self, device):
        self.db.execute("begin immediate")
        self.delete(device)
        self.db.execute("delete from device_config where device=?", (device,))
        self.db.execute("commit")

    def flagged(self, device):
        """Entries to compare with the datasheet, in page order: (page, space, address, register, bits, field, note)"""
        return [tuple(r) for r in self.db.execute(
            "select page,space,addr_hex,name,'' bits,'' field,review,addr,8 msb from register where device=:d and review<>'' union all "
            "select r.page,r.space,r.addr_hex,r.name,case when f.msb=f.lsb then f.msb else f.msb||':'||f.lsb end,f.name,f.review,f.addr,f.msb from field f "
            "join register r on r.device=f.device and r.space=f.space and r.addr=f.addr where f.device=:d and f.review<>'' order by 1,2,8,9 desc", {"d": device})]

    def approve(self, device, name):
        return self.db.execute("update device set status=? where device=?", (f"reviewed by {name}, {datetime.date.today().isoformat()}", device)).rowcount
