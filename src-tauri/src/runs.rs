//! Run folders: the backend's measurement log of one Start logging, plus what Vision Studio adds.
//!
//! ```text
//! <log root>\28_12_26_10_41_01\
//!   FrontCam_28_12_26_10_41_01.duckdb   backend: measurement_data and errors, all channels
//!   FrontCam_28_12_26_11_12_44.duckdb   the next file once the size limit is reached
//!   run.json                            Vision Studio: what ran, who, versions, status, verdict
//!   sequence_results.duckdb             Vision Studio: steps, checks, operator decisions (sequence runs)
//! ```
//!
//! Vision Studio writes run.json at Start logging ("in_progress") and replaces it at Stop, always
//! through a temporary file and a rename, so a reader never sees half a file. Review lists runs by
//! their run.json and opens the DuckDB files read-only: each file is attached to one in-memory
//! connection and views join them, so every query works across the files as if they were one.
//! This module has no UI and no Tauri types: the desktop commands, the web API and a headless
//! command line use it alike.

use duckdb::{types::ValueRef, Connection};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

pub const RUN_FILE: &str = "run.json";
pub const SEQUENCE_RESULTS: &str = "sequence_results.duckdb";
pub const RUN_SCHEMA_VERSION: u64 = 1;

// ------------------------------------------------------------------------------------ helpers

fn err<E: std::fmt::Display>(what: &str) -> impl FnOnce(E) -> String + '_ { move |e| format!("{what}: {e}") }

/// A run folder named by the caller: it must exist (the backend made it) and be a folder.
fn folder_of(folder: &str) -> Result<PathBuf, String> {
    let f = folder.trim();
    if f.is_empty() { return Err("no run folder".into()); }
    let p = PathBuf::from(f);
    if !p.is_absolute() { return Err(format!("the run folder must be a full path: {f}")); }
    if !p.is_dir() { return Err(format!("the run folder does not exist on this PC: {f}")); }
    Ok(p)
}

/// Writes `bytes` to `dir/name` through `name.tmp` and a rename (which replaces the old file).
fn write_atomic(dir: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let tmp = dir.join(format!("{name}.tmp"));
    let dst = dir.join(name);
    std::fs::write(&tmp, bytes).map_err(err(&format!("writing {}", tmp.display())))?;
    if let Err(e) = std::fs::rename(&tmp, &dst) {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("replacing {}: {e}", dst.display()));
    }
    Ok(dst)
}

fn sql_str(s: &str) -> String { format!("'{}'", s.replace('\'', "''")) }

/// "FrontCam_28_12_26_10_41_01.duckdb" → 26122810 41 01 as a sortable number (yymmddHHMMSS), if the name ends in a time.
pub fn name_time(name: &str) -> Option<u64> {
    let stem = name.strip_suffix(".duckdb")?;
    let parts: Vec<&str> = stem.rsplitn(7, '_').collect();
    if parts.len() < 6 { return None; }
    let n: Vec<u64> = parts[..6].iter().map(|p| p.parse::<u64>().ok()).collect::<Option<Vec<_>>>()?;
    let (s, mi, h, y, mo, d) = (n[0], n[1], n[2], n[3], n[4], n[5]);
    if d == 0 || d > 31 || mo == 0 || mo > 12 || h > 23 || mi > 59 || s > 60 { return None; }
    Some(((((y * 100 + mo) * 100 + d) * 100 + h) * 100 + mi) * 100 + s)
}

/// The backend's log files of a run, oldest first: by the time in their names, then by name.
pub fn log_files(dir: &Path) -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir).map(|rd| rd.flatten().map(|e| e.path())
        .filter(|p| p.is_file() && p.extension().is_some_and(|x| x.eq_ignore_ascii_case("duckdb"))
            && p.file_name().is_some_and(|n| !n.eq_ignore_ascii_case(SEQUENCE_RESULTS)))
        .collect()).unwrap_or_default();
    let key = |p: &PathBuf| {
        let n = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        (name_time(&n).unwrap_or(u64::MAX), n)
    };
    files.sort_by_key(key);
    files
}

fn value_of(v: ValueRef<'_>) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Boolean(b) => json!(b),
        ValueRef::TinyInt(i) => json!(i),
        ValueRef::SmallInt(i) => json!(i),
        ValueRef::Int(i) => json!(i),
        ValueRef::BigInt(i) => json!(i),
        ValueRef::HugeInt(i) => json!(i as f64),
        ValueRef::UTinyInt(i) => json!(i),
        ValueRef::USmallInt(i) => json!(i),
        ValueRef::UInt(i) => json!(i),
        ValueRef::UBigInt(i) => json!(i),
        ValueRef::Float(f) => if f.is_finite() { json!(f) } else { Value::Null },
        ValueRef::Double(f) => if f.is_finite() { json!(f) } else { Value::Null },
        ValueRef::Text(t) => json!(String::from_utf8_lossy(t)),
        other => json!(format!("{other:?}")),
    }
}

/// Runs `sql` and returns its rows as lists of JSON values, with the column names.
fn rows(con: &Connection, sql: &str, params: &[&dyn duckdb::ToSql]) -> Result<(Vec<String>, Vec<Vec<Value>>), String> {
    let mut st = con.prepare(sql).map_err(err("query"))?;
    let mut rs = st.query(params).map_err(err("query"))?;
    let mut out = Vec::new();
    let mut names = Vec::new();
    while let Some(r) = rs.next().map_err(err("query"))? {
        let s = r.as_ref();
        if names.is_empty() { names = s.column_names(); }
        let n = s.column_count();
        out.push((0..n).map(|i| r.get_ref(i).map(value_of).unwrap_or(Value::Null)).collect());
    }
    if names.is_empty() { names = st.column_names(); }
    Ok((names, out))
}

/// Rows as objects (column name → value).
fn objects(con: &Connection, sql: &str, params: &[&dyn duckdb::ToSql]) -> Result<Vec<Value>, String> {
    let (names, rs) = rows(con, sql, params)?;
    Ok(rs.into_iter().map(|r| Value::Object(names.iter().cloned().zip(r).collect::<Map<_, _>>())).collect())
}

// ------------------------------------------------------------------------------------ run.json

/// What the UI cannot know and the core can: this program's version, the operator (the user signed
/// in to this PC) and the git commit of the sequence file, when its folder is a git repository.
/// Fields the UI already set are kept, so the second write (Stop) does not ask git again.
pub fn enrich_run(run: &mut Value) {
    let Value::Object(m) = run else { return };
    let versions = m.entry("versions").or_insert_with(|| json!({}));
    if versions.is_object() && versions.get("visionStudio").is_none() { versions["visionStudio"] = json!(env!("CARGO_PKG_VERSION")); }
    if m.get("operator").and_then(Value::as_str).is_none_or(|o| o.trim().is_empty()) {
        if let Some(u) = std::env::var("USERNAME").ok().or_else(|| std::env::var("USER").ok()).filter(|u| !u.trim().is_empty()) {
            m.insert("operator".into(), json!(u));
        }
    }
    if let Some(Value::Object(seq)) = m.get_mut("sequence") {
        if !seq.contains_key("gitCommit") {
            let commit = match (seq.get("dir").and_then(Value::as_str), seq.get("file").and_then(Value::as_str)) {
                (Some(d), Some(f)) if !d.is_empty() && !f.is_empty() => git_commit(Path::new(d), f),
                _ => None,
            };
            seq.insert("gitCommit".into(), commit.map_or(Value::Null, |c| json!(c)));
        }
    }
}

/// The last commit of `file` in `dir` ("<hash>", or "<hash>+changes" when the file differs from it); None without git.
pub fn git_commit(dir: &Path, file: &str) -> Option<String> {
    let git = |args: &[&str]| -> Option<String> {
        let mut c = std::process::Command::new("git");
        c.arg("-C").arg(dir).args(args).stdin(std::process::Stdio::null()).stderr(std::process::Stdio::null());
        #[cfg(windows)]
        { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }   // CREATE_NO_WINDOW: no console flashes up
        let out = c.output().ok()?;
        out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
    };
    let hash = git(&["log", "-1", "--format=%H", "--", file]).filter(|h| !h.is_empty())?;
    let changed = git(&["status", "--porcelain", "--", file]).is_some_and(|s| !s.is_empty());
    Some(if changed { format!("{hash}+changes") } else { hash })
}

/// Writes run.json into the run folder (through a temporary file and a rename). `run` is the
/// whole file as Vision Studio builds it; `schemaVersion` is set here.
pub fn write_run_file(folder: &str, run: &Value) -> Result<String, String> {
    let dir = folder_of(folder)?;
    let Value::Object(mut m) = run.clone() else { return Err("run.json must be a JSON object".into()) };
    m.insert("schemaVersion".into(), json!(RUN_SCHEMA_VERSION));
    let status = m.get("status").and_then(Value::as_str).unwrap_or("");
    if !matches!(status, "in_progress" | "finished") { return Err(format!("run.json status must be in_progress or finished, not '{status}'")); }
    let text = serde_json::to_string_pretty(&Value::Object(m)).map_err(err("run.json"))? + "\n";
    Ok(write_atomic(&dir, RUN_FILE, text.as_bytes())?.display().to_string())
}

pub fn read_run_file(dir: &Path) -> Option<Value> {
    let text = std::fs::read_to_string(dir.join(RUN_FILE)).ok()?;
    serde_json::from_str::<Value>(&text).ok().filter(Value::is_object)
}

// ------------------------------------------------------------------------------------ sequence results

const RESULTS_SCHEMA: &str = "
CREATE TABLE run (sequence_id TEXT, title TEXT, version TEXT, file TEXT, git_commit TEXT, tester TEXT, operator TEXT, verdict TEXT,
                  started_at TIMESTAMP, ended_at TIMESTAMP);
CREATE TABLE steps (step_no INT, step_id TEXT, title TEXT, feature TEXT, requirement_id TEXT, cleanup BOOLEAN, status TEXT, message TEXT,
                    attempts INT, started_at TIMESTAMP, ended_at TIMESTAMP, files TEXT);
CREATE TABLE checks (step_id TEXT, name TEXT, value TEXT, value_num DOUBLE, unit TEXT, limit_text TEXT, ok BOOLEAN);
CREATE TABLE decisions (step_id TEXT, question TEXT, answer TEXT, answered_at TIMESTAMP);
";

fn s(v: &Value, k: &str) -> Option<String> {
    match v.get(k) { Some(Value::String(x)) => Some(x.clone()), Some(Value::Number(n)) => Some(n.to_string()), Some(Value::Bool(b)) => Some(b.to_string()), _ => None }
}

/// Writes sequence_results.duckdb (steps, checks and the operator's decisions of a sequence run)
/// into the run folder, through a temporary file and a rename. Times are local, as the UI sends them
/// ("2026-12-28 10:41:01.123"); `results` = { run: {…}, steps: [{…, measurements: […]}], decisions: […] }.
pub fn write_sequence_results(folder: &str, results: &Value) -> Result<String, String> {
    let dir = folder_of(folder)?;
    let tmp = dir.join(format!("{SEQUENCE_RESULTS}.tmp"));
    let _ = std::fs::remove_file(&tmp);
    let _ = std::fs::remove_file(dir.join(format!("{SEQUENCE_RESULTS}.tmp.wal")));
    {
        let con = Connection::open(&tmp).map_err(err("sequence results"))?;
        con.execute_batch(RESULTS_SCHEMA).map_err(err("sequence results"))?;
        let r = results.get("run").cloned().unwrap_or(Value::Null);
        con.execute("INSERT INTO run VALUES (?, ?, ?, ?, ?, ?, ?, ?, TRY_CAST(? AS TIMESTAMP), TRY_CAST(? AS TIMESTAMP))", duckdb::params![
            s(&r, "sequenceId"), s(&r, "title"), s(&r, "version"), s(&r, "file"), s(&r, "gitCommit"), s(&r, "tester"), s(&r, "operator"),
            s(&r, "verdict"), s(&r, "startedAt"), s(&r, "endedAt")]).map_err(err("sequence results"))?;
        let empty = Vec::new();
        for (i, st) in results.get("steps").and_then(Value::as_array).unwrap_or(&empty).iter().enumerate() {
            let files = st.get("files").and_then(Value::as_array).map(|f| f.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("\n"));
            con.execute("INSERT INTO steps VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, TRY_CAST(? AS TIMESTAMP), TRY_CAST(? AS TIMESTAMP), ?)", duckdb::params![
                i as i64 + 1, s(st, "id"), s(st, "title"), s(st, "feature"), s(st, "requirementId"), st.get("cleanup").and_then(Value::as_bool).unwrap_or(false),
                s(st, "status"), s(st, "message"), st.get("attempts").and_then(Value::as_i64).unwrap_or(0), s(st, "startedAt"), s(st, "endedAt"), files])
                .map_err(err("sequence results"))?;
            for m in st.get("measurements").and_then(Value::as_array).unwrap_or(&empty) {
                con.execute("INSERT INTO checks VALUES (?, ?, ?, ?, ?, ?, ?)", duckdb::params![
                    s(st, "id"), s(m, "name"), s(m, "value"), m.get("value").and_then(Value::as_f64), s(m, "unit"), s(m, "limit"),
                    m.get("ok").and_then(Value::as_bool)]).map_err(err("sequence results"))?;
            }
        }
        for d in results.get("decisions").and_then(Value::as_array).unwrap_or(&empty) {
            con.execute("INSERT INTO decisions VALUES (?, ?, ?, TRY_CAST(? AS TIMESTAMP))", duckdb::params![
                s(d, "stepId"), s(d, "question"), s(d, "answer"), s(d, "at")]).map_err(err("sequence results"))?;
        }
        con.execute_batch("CHECKPOINT").map_err(err("sequence results"))?;
    }
    let dst = dir.join(SEQUENCE_RESULTS);
    if let Err(e) = std::fs::rename(&tmp, &dst) {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("replacing {}: {e}", dst.display()));
    }
    Ok(dst.display().to_string())
}

// ------------------------------------------------------------------------------------ the run list

/// Is a DuckDB file held open for writing by another process (the backend still logging)?
fn locked(e: &str) -> bool {
    let l = e.to_lowercase();
    l.contains("lock") || l.contains("being used by another process") || l.contains("resource temporarily unavailable")
}

/// "recording": run.json says in progress and the newest log file is still being written;
/// "incomplete": run.json says in progress but nothing writes any more (Vision Studio stopped without Stop);
/// "finished": Stop rewrote run.json.
fn run_state(dir: &Path, run: &Value) -> &'static str {
    if run.get("status").and_then(Value::as_str) == Some("finished") { return "finished"; }
    match log_files(dir).last() {
        Some(last) => match attach_probe(last) { Err(e) if locked(&e) => "recording", _ => "incomplete" },
        None => "incomplete",
    }
}

fn attach_probe(file: &Path) -> Result<(), String> {
    let con = Connection::open_in_memory().map_err(|e| e.to_string())?;
    con.execute_batch(&format!("ATTACH {} AS probe (READ_ONLY)", sql_str(&file.to_string_lossy()))).map_err(|e| e.to_string())
}

/// The runs under `root` (one folder per run, each with a run.json), newest first.
pub fn list_runs(root: &Path) -> Result<Value, String> {
    let mut out = Vec::new();
    let rd = match std::fs::read_dir(root) {
        Ok(rd) => rd,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(json!({ "root": root.display().to_string(), "exists": false, "runs": [] })),
        Err(e) => return Err(format!("reading {}: {e}", root.display())),
    };
    for e in rd.flatten() {
        let dir = e.path();
        if !dir.is_dir() { continue; }
        let Some(run) = read_run_file(&dir) else { continue };
        let files = log_files(&dir);
        let bytes: u64 = files.iter().filter_map(|f| f.metadata().ok()).map(|m| m.len()).sum();
        out.push(json!({
            "folder": dir.display().to_string(),
            "name": dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
            "state": run_state(&dir, &run),
            "logFiles": files.len(),
            "bytes": bytes,
            "hasSequenceResults": dir.join(SEQUENCE_RESULTS).is_file(),
            "run": run,
        }));
    }
    out.sort_by(|a, b| {
        let k = |v: &Value| v["run"]["startedAt"].as_str().unwrap_or("").to_string();
        k(b).cmp(&k(a)).then_with(|| b["name"].as_str().cmp(&a["name"].as_str()))
    });
    Ok(json!({ "root": root.display().to_string(), "exists": true, "runs": out }))
}

// ------------------------------------------------------------------------------------ one run, read-only

/// One opened run: its log files attached read-only to an in-memory DuckDB, with views across them.
pub struct RunDb {
    pub dir: PathBuf,
    con: Connection,
    /// one entry per file in the folder: name, size, state (ok, locked, damaged), rows, first and last time
    pub files: Vec<Value>,
}

/// The metadata column as JSON, whether it was stored as an object or as a JSON string holding JSON (double-encoded).
const META: &str = "CASE WHEN metadata IS NULL OR NOT json_valid(metadata::VARCHAR) THEN NULL \
    WHEN json_type(metadata::VARCHAR) = 'VARCHAR' THEN TRY_CAST(metadata::VARCHAR ->> '$' AS JSON) \
    ELSE metadata::VARCHAR::JSON END";

/// The frame signal of a Frame_Measurement row, told apart by its units.
const SIGNAL: &str = "CASE units WHEN 'FrameRate' THEN 'FPS' WHEN 'Height' THEN 'Height' WHEN 'Width' THEN 'Width' \
    WHEN 'FPGACounter' THEN 'Frame Counter' WHEN 'ELCounter' THEN 'EL Frame Counter' ELSE regexp_extract(measurement_type, '_([^_]*)$', 1) END";

impl RunDb {
    pub fn open(folder: &str) -> Result<RunDb, String> {
        let dir = folder_of(folder)?;
        let con = Connection::open_in_memory().map_err(err("DuckDB"))?;
        con.execute_batch("SET threads = 2;").map_err(err("DuckDB"))?;
        let mut files = Vec::new();
        let mut md = Vec::new();
        let mut errs = Vec::new();
        for (i, f) in log_files(&dir).iter().enumerate() {
            let name = f.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let size = f.metadata().map(|m| m.len()).unwrap_or(0);
            let alias = format!("f{i}");
            let mut info = json!({ "name": name, "bytes": size, "kind": "log", "order": i });
            match con.execute_batch(&format!("ATTACH {} AS {alias} (READ_ONLY)", sql_str(&f.to_string_lossy()))) {
                Err(e) => {
                    let e = e.to_string();
                    info["state"] = json!(if locked(&e) { "locked" } else { "damaged" });
                    info["message"] = json!(e);
                }
                Ok(()) => {
                    let tables: Vec<String> = rows(&con, "SELECT table_name FROM duckdb_tables() WHERE database_name = ?", &[&alias])
                        .map(|(_, r)| r.into_iter().filter_map(|x| x[0].as_str().map(str::to_string)).collect()).unwrap_or_default();
                    if tables.iter().any(|t| t == "measurement_data") {
                        md.push(format!("SELECT {i} AS file_no, timestamp, measurement_type, measurement_value, status, units, dut_id, device, metadata, record, row_counter FROM {alias}.measurement_data"));
                        match objects(&con, &format!("SELECT count(*)::BIGINT AS rows, strftime(min(timestamp), '%Y-%m-%d %H:%M:%S') AS first, strftime(max(timestamp), '%Y-%m-%d %H:%M:%S') AS last FROM {alias}.measurement_data"), &[]) {
                            Ok(r) => { if let Some(Value::Object(o)) = r.into_iter().next() { for (k, v) in o { info[k] = v; } } info["state"] = json!("ok"); }
                            Err(e) => { info["state"] = json!("damaged"); info["message"] = json!(e); }
                        }
                    } else {
                        info["state"] = json!("damaged");
                        info["message"] = json!("no measurement_data table");
                    }
                    if tables.iter().any(|t| t == "errors") { errs.push(format!("SELECT {i} AS file_no, * FROM {alias}.errors")); }
                }
            }
            files.push(info);
        }
        for (name, kind) in [(RUN_FILE, "run"), (SEQUENCE_RESULTS, "results")] {
            let p = dir.join(name);
            if let Ok(m) = p.metadata() { files.push(json!({ "name": name, "bytes": m.len(), "kind": kind, "state": "ok" })); }
        }
        // listed in run.json at Stop but gone now
        if let Some(listed) = read_run_file(&dir).and_then(|r| r.get("logFiles").cloned()).and_then(|v| v.as_array().cloned()) {
            for n in listed.iter().filter_map(Value::as_str) {
                if !files.iter().any(|f| f["name"].as_str() == Some(n)) {
                    files.push(json!({ "name": n, "bytes": 0, "kind": "log", "state": "missing", "message": "listed in run.json at Stop, not in the folder now" }));
                }
            }
        }
        let empty_md = "SELECT NULL::INT AS file_no, NULL::TIMESTAMP AS timestamp, NULL::TEXT AS measurement_type, NULL::DOUBLE AS measurement_value, NULL::TEXT AS status, \
            NULL::TEXT AS units, NULL::TEXT AS dut_id, NULL::TEXT AS device, NULL::TEXT AS metadata, NULL::TEXT AS record, NULL::BIGINT AS row_counter WHERE false";
        let md_sql = if md.is_empty() { empty_md.to_string() } else { md.join(" UNION ALL BY NAME ") };
        let err_sql = if errs.is_empty() { "SELECT NULL::INT AS file_no, NULL::TIMESTAMP AS timestamp, NULL::TEXT AS message WHERE false".to_string() } else { errs.join(" UNION ALL BY NAME ") };
        con.execute_batch(&format!("
            CREATE TEMP VIEW md AS {md_sql};
            CREATE TEMP VIEW m0 AS SELECT file_no, row_counter, timestamp AS ts, epoch_ms(timestamp) AS ms, record, measurement_type AS mt,
                measurement_value::DOUBLE AS v, status, units, nullif(coalesce(nullif(device, ''), nullif(dut_id, '')), '') AS dev,
                CASE WHEN record = 'Frame_Measurement' THEN {SIGNAL} END AS sig, {META} AS meta FROM md;
            CREATE TEMP VIEW m AS SELECT *,
                CASE WHEN record = 'Frame_Measurement' THEN rtrim(left(mt, greatest(length(mt) - length(sig) - 1, 0)), '_') ELSE coalesce(dev, '') END AS channel,
                CASE WHEN record = 'Frame_Measurement' THEN sig
                     WHEN dev IS NOT NULL AND starts_with(mt, dev || '_') THEN substr(mt, length(dev) + 2) ELSE mt END AS name
                FROM m0;
            CREATE TEMP VIEW frames AS SELECT file_no, row_counter, ts, ms, channel, name AS signal, v FROM m WHERE record = 'Frame_Measurement';
            CREATE TEMP VIEW logerrors AS {err_sql};
        ")).map_err(err("opening the run"))?;
        Ok(RunDb { dir, con, files })
    }

    /// Per channel: frames, fps, image size, drops by the FPGA and EL frame counters; I2C and error totals.
    pub fn overview(&self) -> Result<Value, String> {
        let range = objects(&self.con, "SELECT min(ms) AS first, max(ms) AS last, count(*)::BIGINT AS rows FROM m", &[])?;
        let channels = objects(&self.con, "
            SELECT channel,
                count(*) FILTER (WHERE signal = 'FPS')::BIGINT AS frames,
                round(avg(v) FILTER (WHERE signal = 'FPS'), 2) AS fps_avg, min(v) FILTER (WHERE signal = 'FPS') AS fps_min, max(v) FILTER (WHERE signal = 'FPS') AS fps_max,
                mode(v) FILTER (WHERE signal = 'Width') AS width, mode(v) FILTER (WHERE signal = 'Height') AS height,
                min(ms) AS first, max(ms) AS last
            FROM frames GROUP BY channel ORDER BY channel", &[])?;
        let drops = self.drop_totals()?;
        let channels: Vec<Value> = channels.into_iter().map(|mut c| {
            let ch = c["channel"].as_str().unwrap_or("").to_string();
            for (sig, key) in [("Frame Counter", "fpga_drops"), ("EL Frame Counter", "el_drops")] {
                let d = drops.iter().find(|d| d["channel"].as_str() == Some(&ch) && d["signal"].as_str() == Some(sig));
                c[key] = d.map(|d| d["dropped"].clone()).unwrap_or(json!(0));
                c[format!("{key}_gaps")] = d.map(|d| d["gaps"].clone()).unwrap_or(json!(0));
            }
            c
        }).collect();
        let i2c = objects(&self.con, "
            SELECT record, count(*)::BIGINT AS rows, count(*) FILTER (WHERE status = 'Failed')::BIGINT AS failed, count(DISTINCT channel)::BIGINT AS channels
            FROM m WHERE record LIKE 'I2C_%' GROUP BY record ORDER BY record", &[])?;
        let counters = objects(&self.con, "
            SELECT channel, name, arg_min(v, ms) AS first, arg_max(v, ms) AS last, arg_max(v, ms) - arg_min(v, ms) AS increase
            FROM m WHERE record = 'I2C_Error_Count' GROUP BY channel, name ORDER BY channel, name", &[])?;
        let temps = objects(&self.con, "
            SELECT channel, name, any_value(units) AS units, min(v) AS min, max(v) AS max, round(avg(v), 2) AS avg,
                any_value(TRY_CAST(meta -> '$.config' ->> 'Min Limit' AS DOUBLE)) AS min_limit, any_value(TRY_CAST(meta -> '$.config' ->> 'Max Limit' AS DOUBLE)) AS max_limit
            FROM m WHERE record = 'I2C_Temperature' GROUP BY channel, name ORDER BY channel, name", &[])?;
        let errors = objects(&self.con, "SELECT count(*)::BIGINT AS n FROM logerrors", &[])?;
        Ok(json!({
            "range": range.into_iter().next().unwrap_or(Value::Null),
            "channels": channels, "i2c": i2c, "errorCounters": counters, "temperatures": temps,
            "logErrors": errors.first().map(|e| e["n"].clone()).unwrap_or(json!(0)),
            "files": self.files,
        }))
    }

    /// The short result of a run for the run list.
    pub fn summary(&self) -> Result<Value, String> {
        let o = self.overview()?;
        let sum = |k: &str| o["channels"].as_array().map(|a| a.iter().filter_map(|c| c[k].as_i64()).sum::<i64>()).unwrap_or(0);
        let failed: i64 = o["i2c"].as_array().map(|a| a.iter().filter_map(|r| r["failed"].as_i64()).sum()).unwrap_or(0);
        let bad_files = self.files.iter().filter(|f| matches!(f["state"].as_str(), Some("damaged" | "missing"))).count();
        Ok(json!({
            "channels": o["channels"].as_array().map(|a| a.iter().map(|c| c["channel"].clone()).collect::<Vec<_>>()).unwrap_or_default(),
            "frames": sum("frames"), "drops": sum("fpga_drops").max(sum("el_drops")), "failedI2c": failed,
            "logErrors": o["logErrors"], "range": o["range"], "badFiles": bad_files,
        }))
    }

    fn drop_totals(&self) -> Result<Vec<Value>, String> {
        objects(&self.con, "
            WITH c AS (SELECT channel, signal, v - lag(v) OVER (PARTITION BY channel, signal ORDER BY ts, file_no, row_counter) AS d
                       FROM frames WHERE signal IN ('Frame Counter', 'EL Frame Counter'))
            SELECT channel, signal, count(*) FILTER (WHERE d > 1)::BIGINT AS gaps, coalesce(sum(d - 1) FILTER (WHERE d > 1), 0)::BIGINT AS dropped
            FROM c GROUP BY channel, signal", &[])
    }

    /// Frame drops: each jump of a channel's FPGA or EL frame counter (the newest `limit`), with totals.
    pub fn drops(&self, limit: i64) -> Result<Value, String> {
        let events = objects(&self.con, "
            WITH c AS (SELECT channel, signal, ts, ms, v, lag(v) OVER (PARTITION BY channel, signal ORDER BY ts, file_no, row_counter) AS p, file_no
                       FROM frames WHERE signal IN ('Frame Counter', 'EL Frame Counter'))
            SELECT ms, strftime(ts, '%Y-%m-%d %H:%M:%S.%g') AS time, channel, signal, p::BIGINT AS before, v::BIGINT AS after, (v - p - 1)::BIGINT AS dropped, file_no
            FROM c WHERE v - p > 1 ORDER BY ms LIMIT ?", &[&limit])?;
        Ok(json!({ "totals": self.drop_totals()?, "events": events }))
    }

    /// Frame signals over time, `points` buckets per channel and signal (avg, min, max), between `from` and `to` (ms; optional).
    pub fn frame_series(&self, points: i64, from: Option<i64>, to: Option<i64>) -> Result<Value, String> {
        self.series("frames", "signal", "TRUE", points, from, to)
    }

    /// Temperatures over time, like frame_series.
    pub fn temperature_series(&self, points: i64, from: Option<i64>, to: Option<i64>) -> Result<Value, String> {
        self.series("m", "name", "record = 'I2C_Temperature'", points, from, to)
    }

    fn series(&self, view: &str, key: &str, filter: &str, points: i64, from: Option<i64>, to: Option<i64>) -> Result<Value, String> {
        let points = points.clamp(10, 4000);
        let (lo, hi) = (from.unwrap_or(i64::MIN), to.unwrap_or(i64::MAX));
        let sql = format!("
            WITH f AS (SELECT channel, {key} AS k, ms, v FROM {view} WHERE {filter} AND ms BETWEEN ? AND ?),
            r AS (SELECT min(ms) AS a, max(ms) AS b FROM f)
            SELECT channel, k, least(floor((ms - r.a) * ? / greatest(r.b - r.a, 1)), ? - 1)::BIGINT AS bucket,
                min(ms) AS ms, avg(v) AS avg, min(v) AS min, max(v) AS max, count(*)::BIGINT AS n
            FROM f, r GROUP BY ALL ORDER BY channel, k, bucket");
        let (_, rs) = rows(&self.con, &sql, &[&lo, &hi, &points, &points])?;
        let mut out: Vec<Value> = Vec::new();
        for r in rs {
            let (ch, k) = (r[0].clone(), r[1].clone());
            let point = json!([r[3], r[4], r[5], r[6]]);
            match out.last_mut() {
                Some(s) if s["channel"] == ch && s["name"] == k => s["points"].as_array_mut().unwrap().push(point),
                _ => out.push(json!({ "channel": ch, "name": k, "points": [point] })),
            }
        }
        Ok(json!({ "series": out, "columns": ["ms", "avg", "min", "max"] }))
    }

    /// Rows of one I2C record type (newest first), with the useful parts of their metadata.
    pub fn i2c_rows(&self, record: &str, channel: Option<&str>, limit: i64, offset: i64) -> Result<Value, String> {
        if !matches!(record, "I2C_RegisterMonitor" | "I2C_Error_Count" | "I2C_Temperature" | "I2C_Transaction") {
            return Err(format!("unknown record type {record}"));
        }
        let ch = channel.unwrap_or("").to_string();
        let extra = match record {
            "I2C_Transaction" => "meta ->> '$.\"slave address\"' AS slave, (meta -> '$.registers')::VARCHAR AS registers, meta ->> '$.\"read data\"' AS read_data, meta ->> '$.mode' AS mode, json_array_length(meta -> '$.raw_data')::BIGINT AS events",
            "I2C_Temperature" => "units, meta ->> '$.command' AS command, meta ->> '$.response' AS response",
            _ => "meta ->> '$.command' AS command, meta ->> '$.response' AS response, meta -> '$.config' ->> 'Link Options' AS link",
        };
        let total = objects(&self.con, "SELECT count(*)::BIGINT AS n FROM m WHERE record = ? AND (? = '' OR channel = ?)", &[&record, &ch, &ch])?;
        let (cols, rs) = rows(&self.con, &format!("
            SELECT strftime(ts, '%Y-%m-%d %H:%M:%S.%g') AS time, channel, name, v AS value, status, {extra}
            FROM m WHERE record = ? AND (? = '' OR channel = ?) ORDER BY ts DESC, file_no DESC, row_counter DESC LIMIT ? OFFSET ?"),
            &[&record, &ch, &ch, &limit.clamp(1, 5000), &offset.max(0)])?;
        Ok(json!({ "total": total.first().map(|t| t["n"].clone()).unwrap_or(json!(0)), "columns": cols, "rows": rs }))
    }

    /// The logger's error messages of all files (their columns vary), oldest first.
    pub fn log_errors(&self, limit: i64) -> Result<Value, String> {
        let (cols, rs) = rows(&self.con, "SELECT * EXCLUDE (file_no) REPLACE (strftime(timestamp, '%Y-%m-%d %H:%M:%S.%g') AS timestamp) FROM logerrors ORDER BY 1 LIMIT ?", &[&limit.clamp(1, 10000)])
            .or_else(|_| rows(&self.con, "SELECT * EXCLUDE (file_no) FROM logerrors LIMIT ?", &[&limit.clamp(1, 10000)]))?;
        Ok(json!({ "columns": cols, "rows": rs }))
    }

    /// What Vision Studio wrote about a sequence run (sequence_results.duckdb), or null for a manual session.
    pub fn sequence(&self) -> Result<Value, String> {
        let p = self.dir.join(SEQUENCE_RESULTS);
        if !p.is_file() { return Ok(Value::Null); }
        self.con.execute_batch(&format!("ATTACH IF NOT EXISTS {} AS seqres (READ_ONLY)", sql_str(&p.to_string_lossy()))).map_err(err("sequence results"))?;
        let t = |c: &str| format!("strftime({c}, '%Y-%m-%d %H:%M:%S') AS {c}");
        Ok(json!({
            "run": objects(&self.con, &format!("SELECT * REPLACE ({}, {}) FROM seqres.run", t("started_at"), t("ended_at")), &[])?.into_iter().next().unwrap_or(Value::Null),
            "steps": objects(&self.con, &format!("SELECT * REPLACE ({}, {}) FROM seqres.steps ORDER BY step_no", t("started_at"), t("ended_at")), &[])?,
            "checks": objects(&self.con, "SELECT * FROM seqres.checks", &[])?,
            "decisions": objects(&self.con, &format!("SELECT * REPLACE ({}) FROM seqres.decisions", t("answered_at")), &[])?,
        }))
    }
}

/// One Review request, as the desktop command and the web API send it: { op, folder, … }.
pub fn call(root: &Path, op: &str, args: &Value) -> Result<Value, String> {
    let folder = args.get("folder").and_then(Value::as_str).unwrap_or("");
    let num = |k: &str, d: i64| args.get(k).and_then(Value::as_i64).unwrap_or(d);
    let opt = |k: &str| args.get(k).and_then(Value::as_i64);
    match op {
        "list" => list_runs(args.get("root").and_then(Value::as_str).filter(|r| !r.trim().is_empty()).map(Path::new).unwrap_or(root)),
        "writeRun" => {
            let mut run = args.get("run").cloned().unwrap_or(Value::Null);
            enrich_run(&mut run);
            write_run_file(folder, &run).map(|p| json!({ "path": p, "run": run }))
        }
        "writeSequenceResults" => write_sequence_results(folder, args.get("results").unwrap_or(&Value::Null)).map(|p| json!({ "path": p })),
        "logFiles" => folder_of(folder).map(|d| json!(log_files(&d).iter().filter_map(|f| f.file_name().map(|n| n.to_string_lossy().into_owned())).collect::<Vec<_>>())),
        "summary" => RunDb::open(folder)?.summary(),
        "overview" => {
            let db = RunDb::open(folder)?;
            let mut o = db.overview()?;
            o["run"] = read_run_file(&db.dir).unwrap_or(Value::Null);
            o["state"] = json!(if o["run"].is_object() { run_state(&db.dir, &o["run"]) } else { "finished" });
            Ok(o)
        }
        "frames" => RunDb::open(folder)?.frame_series(num("points", 600), opt("from"), opt("to")),
        "temperatures" => RunDb::open(folder)?.temperature_series(num("points", 400), opt("from"), opt("to")),
        "drops" => RunDb::open(folder)?.drops(num("limit", 500)),
        "i2c" => RunDb::open(folder)?.i2c_rows(args.get("record").and_then(Value::as_str).unwrap_or(""), args.get("channel").and_then(Value::as_str),
            num("limit", 200), num("offset", 0)),
        "errors" => RunDb::open(folder)?.log_errors(num("limit", 2000)),
        "files" => Ok(json!(RunDb::open(folder)?.files)),
        "sequence" => RunDb::open(folder)?.sequence(),
        _ => Err(format!("unknown Review request '{op}'")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("vs-runs-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    const SCHEMA: &str = "CREATE SEQUENCE seq_measurement_counter;
        CREATE TABLE measurement_data (uuid TEXT, timestamp TIMESTAMP, measurement_type TEXT, measurement_value REAL, status TEXT, units TEXT,
            socket_id INT, dut_id TEXT, device TEXT, serial_number TEXT, attachments TEXT, metadata JSON, record TEXT, measurement_template TEXT,
            row_counter BIGINT DEFAULT nextval('seq_measurement_counter'));
        CREATE TABLE errors (timestamp TIMESTAMP, message TEXT);";

    /// A log file with `frames` frames of channels CH0 and CH1 starting at second `t0`; CH1 skips counter value `skip`.
    fn log_file(dir: &Path, name: &str, t0: u32, frames: u32, first_counter: u32, skip: Option<u32>) {
        let con = Connection::open(dir.join(name)).unwrap();
        con.execute_batch(SCHEMA).unwrap();
        let mut n1 = first_counter;
        for i in 0..frames {
            let ts = format!("2026-12-28 10:{:02}:{:02}.{:03}", (t0 + i / 30) / 60, (t0 + i / 30) % 60, (i % 30) * 33);
            for ch in ["CH0", "CH1"] {
                let n = if ch == "CH0" { first_counter + i } else { n1 };
                for (sig, unit, v) in [("FPS", "FrameRate", 30.0), ("Height", "Height", 960.0), ("Width", "Width", 1280.0),
                                       ("Frame Counter", "FPGACounter", n as f64), ("EL Frame Counter", "ELCounter", n as f64)] {
                    con.execute("INSERT INTO measurement_data (timestamp, measurement_type, measurement_value, status, units, dut_id, device, metadata, record)
                                 VALUES (?, ?, ?, 'Passed', ?, '', '', '{\"FPS\": 30}', 'Frame_Measurement')",
                                duckdb::params![ts, format!("{ch}_{sig}"), v, unit]).unwrap();
                }
            }
            n1 += if skip == Some(n1 + 1) { 2 } else { 1 };
        }
        con.execute("INSERT INTO measurement_data (timestamp, measurement_type, measurement_value, status, units, dut_id, device, metadata, record)
                     VALUES ('2026-12-28 10:00:01', 'CH0_FRAME_COUNTER_None', 51, 'Failed', '', 'CH0', 'CH0', '{\"command\": \"0x6D\", \"response\": \"0x33\"}', 'I2C_RegisterMonitor')", []).unwrap();
        // double-encoded metadata: a JSON string holding JSON
        con.execute("INSERT INTO measurement_data (timestamp, measurement_type, measurement_value, status, units, dut_id, device, metadata, record)
                     VALUES ('2026-12-28 10:00:01', 'MSIL_SVC_CH1_I2C_Transaction', 0, 'Skipped', '', 'CH1', 'CH1', ?, 'I2C_Transaction')",
                    [serde_json::to_string(&serde_json::to_string(&json!({"slave address": 108, "read data": 77, "raw_data": [1, 2, 3]})).unwrap()).unwrap()]).unwrap();
        con.execute("INSERT INTO errors VALUES ('2026-12-28 10:00:02', 'CH1: frame counter jumped')", []).unwrap();
    }

    #[test]
    fn name_times_sort_files() {
        assert_eq!(name_time("Ch0_28_12_26_10_41_01.duckdb"), Some(261228104101));
        assert_eq!(name_time("My_Cam_01_01_27_00_00_00.duckdb"), Some(270101000000));
        assert_eq!(name_time("notes.duckdb"), None);
        let d = tmp("order");
        for n in ["A_28_12_26_11_00_00.duckdb", "A_28_12_26_10_59_59.duckdb", "A_01_01_27_00_00_00.duckdb", SEQUENCE_RESULTS, "run.json"] {
            std::fs::write(d.join(n), b"x").unwrap();
        }
        let names: Vec<String> = log_files(&d).iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect();
        assert_eq!(names, ["A_28_12_26_10_59_59.duckdb", "A_28_12_26_11_00_00.duckdb", "A_01_01_27_00_00_00.duckdb"]);
    }

    #[test]
    fn run_file_is_replaced_whole() {
        let d = tmp("runfile");
        let f = d.display().to_string();
        write_run_file(&f, &json!({ "status": "in_progress", "mode": "manual" })).unwrap();
        assert_eq!(read_run_file(&d).unwrap()["status"], "in_progress");
        write_run_file(&f, &json!({ "status": "finished", "verdict": "passed" })).unwrap();
        let r = read_run_file(&d).unwrap();
        assert_eq!((r["status"].as_str(), r["schemaVersion"].as_u64()), (Some("finished"), Some(1)));
        assert!(!d.join("run.json.tmp").exists());
        assert!(write_run_file(&f, &json!({ "status": "maybe" })).is_err());
        assert!(write_run_file("relative/path", &json!({ "status": "finished" })).is_err());
        assert!(write_run_file(&d.join("nope").display().to_string(), &json!({ "status": "finished" })).is_err());
    }

    #[test]
    fn opens_split_files_as_one_run() {
        let d = tmp("open");
        log_file(&d, "Cam_28_12_26_10_00_00.duckdb", 0, 60, 1, None);
        log_file(&d, "Cam_28_12_26_10_00_02.duckdb", 2, 60, 61, Some(100));   // row_counter restarts; CH1 loses frame 100
        std::fs::write(d.join("Cam_28_12_26_10_00_04.duckdb"), b"not a database").unwrap();
        let f = d.display().to_string();
        write_run_file(&f, &json!({ "status": "finished", "startedAt": "2026-12-28 10:00:00", "logFiles": ["Cam_28_12_26_10_00_00.duckdb", "Cam_28_12_26_10_00_09.duckdb"] })).unwrap();
        let db = RunDb::open(&f).unwrap();
        let states: Vec<(&str, &str)> = db.files.iter().map(|x| (x["name"].as_str().unwrap(), x["state"].as_str().unwrap())).collect();
        assert!(states.contains(&("Cam_28_12_26_10_00_04.duckdb", "damaged")), "{states:?}");
        assert!(states.contains(&("Cam_28_12_26_10_00_09.duckdb", "missing")), "{states:?}");
        let o = db.overview().unwrap();
        let ch: Vec<&Value> = o["channels"].as_array().unwrap().iter().collect();
        assert_eq!(ch.len(), 2);
        assert_eq!((ch[0]["channel"].as_str(), ch[0]["frames"].as_i64(), ch[0]["fpga_drops"].as_i64()), (Some("CH0"), Some(120), Some(0)));
        assert_eq!((ch[1]["channel"].as_str(), ch[1]["fpga_drops"].as_i64(), ch[1]["el_drops"].as_i64()), (Some("CH1"), Some(1), Some(1)));
        assert_eq!(ch[1]["width"].as_f64(), Some(1280.0));
        let drops = db.drops(10).unwrap();
        assert_eq!(drops["events"].as_array().unwrap().len(), 2, "{drops}");
        assert_eq!(drops["events"][0]["before"].as_i64(), Some(99));
        let reg = db.i2c_rows("I2C_RegisterMonitor", Some("CH0"), 10, 0).unwrap();
        assert_eq!(reg["total"].as_i64(), Some(2));
        let tx = db.i2c_rows("I2C_Transaction", None, 10, 0).unwrap();
        let cols: Vec<&str> = tx["columns"].as_array().unwrap().iter().map(|c| c.as_str().unwrap()).collect();
        let row = &tx["rows"][0];
        assert_eq!(row[cols.iter().position(|c| *c == "slave").unwrap()].as_str(), Some("108"), "double-encoded metadata is parsed: {tx}");
        assert_eq!(row[cols.iter().position(|c| *c == "channel").unwrap()].as_str(), Some("CH1"));
        let s = db.frame_series(20, None, None).unwrap();
        assert!(s["series"].as_array().unwrap().iter().any(|x| x["channel"] == "CH1" && x["name"] == "FPS"));
        assert_eq!(db.log_errors(10).unwrap()["rows"].as_array().unwrap().len(), 2);
        let sum = db.summary().unwrap();
        assert_eq!((sum["frames"].as_i64(), sum["drops"].as_i64(), sum["failedI2c"].as_i64(), sum["badFiles"].as_u64()), (Some(240), Some(1), Some(2), Some(2)));
    }

    #[test]
    fn lists_runs_and_their_state() {
        let root = tmp("list");
        let a = root.join("28_12_26_10_00_00");
        let b = root.join("28_12_26_11_00_00");
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        std::fs::create_dir_all(root.join("no_run_json")).unwrap();
        log_file(&a, "Cam_28_12_26_10_00_00.duckdb", 0, 3, 1, None);
        write_run_file(&a.display().to_string(), &json!({ "status": "finished", "startedAt": "2026-12-28 10:00:00" })).unwrap();
        log_file(&b, "Cam_28_12_26_11_00_00.duckdb", 0, 3, 1, None);
        write_run_file(&b.display().to_string(), &json!({ "status": "in_progress", "startedAt": "2026-12-28 11:00:00" })).unwrap();
        let l = list_runs(&root).unwrap();
        let runs = l["runs"].as_array().unwrap();
        assert_eq!(runs.len(), 2);
        assert_eq!((runs[0]["name"].as_str(), runs[0]["state"].as_str()), (Some("28_12_26_11_00_00"), Some("incomplete")));
        assert_eq!(runs[1]["state"].as_str(), Some("finished"));
        // "recording" (another process still writes the newest file) is checked by the e2e suite: DuckDB locks per process
        assert_eq!(list_runs(&root.join("missing")).unwrap()["exists"], json!(false));
    }

    #[test]
    fn sequence_results_round_trip() {
        let d = tmp("seq");
        let f = d.display().to_string();
        write_sequence_results(&f, &json!({
            "run": { "sequenceId": "smoke", "title": "Smoke", "version": "1.0.0", "verdict": "failed", "startedAt": "2026-12-28 10:00:00.000", "endedAt": "2026-12-28 10:01:00.000" },
            "steps": [{ "id": "log", "title": "Start logging", "feature": "Logging", "status": "passed", "message": "", "attempts": 1, "measurements": [],
                        "startedAt": "2026-12-28 10:00:00.000", "endedAt": "2026-12-28 10:00:01.000", "files": [] },
                      { "id": "look", "title": "Look", "feature": "OperatorPrompt", "status": "failed", "message": "operator: fail", "attempts": 1,
                        "measurements": [{ "name": "answer", "value": "fail", "unit": "", "limit": "pass", "ok": false }], "files": [] }],
            "decisions": [{ "stepId": "look", "question": "Image sharp?", "answer": "fail", "at": "2026-12-28 10:00:30.000" }],
        })).unwrap();
        log_file(&d, "Cam_28_12_26_10_00_00.duckdb", 0, 2, 1, None);
        let db = RunDb::open(&f).unwrap();
        let s = db.sequence().unwrap();
        assert_eq!(s["run"]["verdict"], "failed");
        assert_eq!(s["steps"].as_array().unwrap().len(), 2);
        assert_eq!(s["decisions"][0]["answer"], "fail");
        assert_eq!(s["checks"][0]["ok"], json!(false));
        assert!(db.files.iter().any(|x| x["kind"] == "results"));
        // written again (a second sequence end): replaced, not added to
        write_sequence_results(&f, &json!({ "run": {}, "steps": [], "decisions": [] })).unwrap();
        assert!(!d.join(format!("{SEQUENCE_RESULTS}.tmp")).exists());
    }
}
