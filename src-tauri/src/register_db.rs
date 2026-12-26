//! The I2C Assistant's register database: `[app] register_db` (default `i2c_registers.sqlite` next to the INI),
//! made from datasheet PDFs by tools/i2c_db. Opened read-only for each request, so the import program can
//! update it while Vision Studio runs. A missing file is normal.

use rusqlite::{params, Connection, OpenFlags, Row};
use serde_json::{json, Value};
use std::path::Path;

fn open(path: &Path) -> rusqlite::Result<Connection> {
    let c = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    c.busy_timeout(std::time::Duration::from_secs(5))?;
    Ok(c)
}

fn rows(c: &Connection, sql: &str, device: Option<&str>, f: impl Fn(&Row) -> rusqlite::Result<Value>) -> rusqlite::Result<Vec<Value>> {
    let mut q = c.prepare(sql)?;
    let r = match device {
        Some(d) => q.query_map(params![d], |r| f(r))?.collect(),
        None => q.query_map([], |r| f(r))?.collect(),
    };
    r
}

fn text(r: &Row, i: usize) -> rusqlite::Result<String> {
    Ok(r.get::<_, Option<String>>(i)?.unwrap_or_default())
}
fn int(r: &Row, i: usize) -> rusqlite::Result<Option<i64>> {
    r.get(i)
}
fn list(s: String) -> Vec<String> {
    s.split(',').map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect()
}

/// The chips: `{"path", "devices": […], "error", "missing"}`
pub fn devices(path: &Path) -> Value {
    let shown = path.display().to_string();
    if !path.is_file() {
        return json!({ "path": shown, "devices": [], "error": null, "missing": true });
    }
    let read = || -> rusqlite::Result<Vec<Value>> {
        rows(&open(path)?, "select device,vendor,role,document,status,reg_addr_bits,i2c_write_addresses,i2c_7bit_addresses,address_selected_by,\
            (select count(*) from register r where r.device=d.device and not reserved) from device d order by device", None, |r| {
            Ok(json!({ "device": text(r, 0)?, "vendor": text(r, 1)?, "role": text(r, 2)?, "document": text(r, 3)?, "status": text(r, 4)?,
                "regAddrBits": int(r, 5)?.unwrap_or(8), "i2cWrite": list(text(r, 6)?), "i2c7bit": list(text(r, 7)?), "selectedBy": text(r, 8)?, "registers": int(r, 9)? }))
        })
    };
    match read() {
        Ok(d) => json!({ "path": shown, "devices": d, "error": null, "missing": false }),
        Err(e) => json!({ "path": shown, "devices": [], "error": format!("Cannot read {shown}: {e}"), "missing": false }),
    }
}

/// One chip's registers, sequences and notes: `{"device", "registers", "recipes", "rules"}`
pub fn device(path: &Path, name: &str) -> Result<Value, String> {
    let read = || -> rusqlite::Result<Value> {
        let c = open(path)?;
        let tx = c.unchecked_transaction()?; // all of it from one state of the file
        let mut fields: std::collections::HashMap<(String, i64), Vec<Value>> = std::collections::HashMap::new();
        for f in rows(&tx, "select space,addr,msb,lsb,name,type,default_value,description,decode,reserved,review from field where device=?1 order by space,addr,msb desc", Some(name), |r| {
            Ok(json!([text(r, 0)?, int(r, 1)?, { "msb": int(r, 2)?, "lsb": int(r, 3)?, "name": text(r, 4)?, "type": r.get::<_, Option<String>>(5)?, "def": int(r, 6)?,
                "description": text(r, 7)?, "decode": text(r, 8)?, "reserved": int(r, 9)? == Some(1), "review": text(r, 10)? }]))
        })? {
            fields.entry((f[0].as_str().unwrap_or_default().to_string(), f[1].as_i64().unwrap_or(-1))).or_default().push(f[2].clone());
        }
        let mut registers = rows(&tx, "select space,addr,addr_hex,name,reset_hex,page,reserved,block,port_paged,description,review from register where device=?1 order by space<>'main',space,addr", Some(name), |r| {
            Ok(json!({ "space": text(r, 0)?, "addr": int(r, 1)?, "hex": text(r, 2)?, "name": text(r, 3)?, "reset": r.get::<_, Option<String>>(4)?, "page": int(r, 5)?,
                "reserved": int(r, 6)? == Some(1), "block": text(r, 7)?, "portPaged": int(r, 8)? == Some(1), "description": text(r, 9)?, "review": text(r, 10)? }))
        })?;
        for r in &mut registers {
            let k = (r["space"].as_str().unwrap_or_default().to_string(), r["addr"].as_i64().unwrap_or(-1));
            r["fields"] = Value::Array(fields.remove(&k).unwrap_or_default());
        }
        let mut recipes = rows(&tx, "select id,name,used_when,conditions,page,status from recipe where device=?1 order by id", Some(name), |r| {
            Ok(json!({ "id": int(r, 0)?, "name": text(r, 1)?, "when": text(r, 2)?, "conditions": text(r, 3)?, "page": int(r, 4)?, "status": text(r, 5)?, "steps": [] }))
        })?;
        let steps = rows(&tx, "select recipe_id,addr_hex,value_hex,mask_hex,note from recipe_step where recipe_id in (select id from recipe where device=?1) order by recipe_id,step", Some(name), |r| {
            Ok(json!([int(r, 0)?, { "addr": text(r, 1)?, "value": text(r, 2)?, "mask": text(r, 3)?, "note": text(r, 4)? }]))
        })?;
        for r in &mut recipes {
            r["steps"] = Value::Array(steps.iter().filter(|s| s[0] == r["id"]).map(|s| s[1].clone()).collect());
        }
        let rules = rows(&tx, "select text,page from rule where device=?1 order by rowid", Some(name), |r| Ok(json!({ "text": text(r, 0)?, "page": int(r, 1)? })))?;
        Ok(json!({ "device": name, "registers": registers, "recipes": recipes, "rules": rules }))
    };
    read().map_err(|e| format!("Cannot read {}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_damaged_and_filled_database() {
        let dir = std::env::temp_dir().join(format!("vs-regdb-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("i2c_registers.sqlite");
        assert_eq!(devices(&p)["missing"], true);
        assert!(!p.exists(), "reading never creates the file");
        std::fs::write(&p, "not a database, just some text that is long enough to be looked at").unwrap();
        assert!(devices(&p)["error"].as_str().unwrap().contains("Cannot read"));
        std::fs::remove_file(&p).unwrap();
        let c = Connection::open(&p).unwrap();
        c.execute_batch("create table device(device,vendor,role,document,reg_addr_bits int,reg_data_bits int,i2c_write_addresses,i2c_7bit_addresses,address_selected_by,status);
            create table register(device,addr int,addr_hex,name,reset_hex,page int,reserved int,block,retained_in_sleep int,review,space,port_paged int,description);
            create table field(device,addr int,msb int,lsb int,name,type,default_value int,description,reserved int,review,decode,space);
            create table rule(device,text,page int); create table recipe(id integer primary key,device,name,used_when,conditions,basis,page int,status);
            create table recipe_step(recipe_id int,step int,addr int,addr_hex,value_hex,mask_hex,note);
            insert into device values('X1','V','serializer','Rev A',8,8,'0x80, 0x84','0x40, 0x42','strap','draft');
            insert into register values('X1',1,'0x01','A','0x05',3,0,null,null,'','main',0,''),('X1',1,'0x01','B',null,4,0,'i',null,'','indirect 0',1,'d');
            insert into field values('X1',1,7,4,'HI','R/W',0,'x',0,'','','main'),('X1',1,3,0,'LO',null,5,'y',1,'','','main'),('X1',1,7,0,'Z','R',null,'',0,'','','indirect 0');
            insert into rule values('X1','r',9); insert into recipe values(7,'X1','n','w','',null,5,'draft'); insert into recipe_step values(7,1,1,'0x01','0x10','0xF0','s');").unwrap();
        let d = devices(&p);
        assert_eq!(d["devices"][0]["i2cWrite"], json!(["0x80", "0x84"]));
        assert_eq!(d["devices"][0]["registers"], 2);
        let x = device(&p, "X1").unwrap();
        assert_eq!(x["registers"][0]["fields"].as_array().unwrap().len(), 2);
        assert_eq!(x["registers"][1]["fields"][0]["name"], "Z");
        assert_eq!(x["registers"][1]["portPaged"], true);
        assert_eq!(x["recipes"][0]["steps"][0]["mask"], "0xF0");
        assert_eq!(device(&p, "' or 1=1 --").unwrap()["registers"], json!([]));
        drop(c);
        std::fs::remove_dir_all(&dir).ok();
    }
}
