//! Config Manager: versioned test configurations in one shared store on Google Drive.
//!
//! Store layout (under `[config_manager] root_folder_id`, the "Configuration" folder):
//!
//! ```text
//! Configuration/
//!   <Project Code>/<Project Name>/<Host Name>/<Version>/<Description>/
//!       <project, tester, I2C and FPGA bit files>, Readme.txt, manifest.json
//!   Users/roles.json            salted PBKDF2 hashes of the Super user and Admin passwords
//!   Configuration Index         Google Sheet, one row per upload (for Looker Studio)
//! ```
//!
//! Roles: no password = User (browse, import); Super user = + upload; Admin = + delete, passwords.
//! The password lock guards the buttons; who can reach the store at all is decided by who has the
//! service account key file.

use std::collections::HashMap;
use std::num::NonZeroU32;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::drive::{Drive, DriveFile, SHEET_MIME};
use crate::projects::Folders;

pub const USERS: &str = "Users";
pub const ROLES_FILE: &str = "roles.json";
pub const README: &str = "Readme.txt";
pub const MANIFEST: &str = "manifest.json";
pub const INDEX_SHEET: &str = "Configuration Index";
const PBKDF2_ITERATIONS: u32 = 150_000;
const MIN_PASSWORD: usize = 6;
const TREE_DEPTH: usize = 7;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    User,
    Superuser,
    Admin,
}

pub struct Settings {
    pub credentials: Option<PathBuf>,
    pub root_folder: String,
    pub api_base: String,
    pub token_url: String,
    pub index: bool,
    pub app_name: String,
    /// https://docs.google.com (public sheet export; changed only by tests)
    pub sheets_base: String,
}

pub struct ConfigManager {
    settings: Settings,
    folders: Arc<Folders>,
    drive: Mutex<Option<Arc<Drive>>>,
    roles: Mutex<Option<(Option<Roles>, Instant)>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Hash {
    salt: String,
    hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Roles {
    schema: u32,
    iterations: u32,
    admin: Hash,
    superuser: Hash,
    #[serde(default, rename = "updatedAt")]
    updated_at: String,
}

// ------------------------------------------------------------------------------------------ helpers
fn b64(d: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(d)
}

fn hash_password(pw: &str, iterations: u32) -> Hash {
    use ring::rand::SecureRandom;
    let mut salt = [0u8; 16];
    let _ = ring::rand::SystemRandom::new().fill(&mut salt);
    let mut out = [0u8; 32];
    ring::pbkdf2::derive(ring::pbkdf2::PBKDF2_HMAC_SHA256, NonZeroU32::new(iterations).unwrap_or(NonZeroU32::MIN), &salt, pw.as_bytes(), &mut out);
    Hash { salt: b64(&salt), hash: b64(&out) }
}

fn check_password(pw: &str, h: &Hash, iterations: u32) -> bool {
    let d = |s: &str| base64::engine::general_purpose::STANDARD.decode(s).unwrap_or_default();
    let (salt, hash) = (d(&h.salt), d(&h.hash));
    !hash.is_empty()
        && ring::pbkdf2::verify(ring::pbkdf2::PBKDF2_HMAC_SHA256, NonZeroU32::new(iterations.max(1)).unwrap_or(NonZeroU32::MIN), &salt, pw.as_bytes(), &hash).is_ok()
}

/// UTC "2026-12-07T09:44:02Z" (no chrono).
pub fn utc_now() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) as i64;
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // civil from days (Howard Hinnant)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

fn this_pc() -> String {
    std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).unwrap_or_default()
}

/// A Drive folder / file name that is also a valid Windows name (it is imported to disk).
pub fn check_name(label: &str, v: &str) -> Result<String, String> {
    let t = v.trim();
    let bad = |c: char| matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control();
    if t.is_empty() {
        return Err(format!("{label} is empty"));
    }
    if t.chars().count() > 100 {
        return Err(format!("{label} is longer than 100 characters"));
    }
    if t.chars().any(bad) {
        return Err(format!("{label} '{t}' may not contain / \\ : * ? \" < > |"));
    }
    if t.ends_with('.') || t == ".." {
        return Err(format!("{label} '{t}' may not end with a dot"));
    }
    if t.eq_ignore_ascii_case(USERS) {
        return Err(format!("{label} may not be '{USERS}' (reserved)"));
    }
    Ok(t.to_string())
}

/// 1.0.0, 2.10.3, 1.0.0-rc1
pub fn check_version(v: &str) -> Result<String, String> {
    let t = v.trim();
    let (core, pre) = t.split_once('-').map(|(c, p)| (c, Some(p))).unwrap_or((t, None));
    let parts: Vec<&str> = core.split('.').collect();
    let num = |p: &&str| !p.is_empty() && p.len() <= 6 && p.chars().all(|c| c.is_ascii_digit()) && (p.len() == 1 || !p.starts_with('0'));
    let pre_ok = pre.is_none_or(|p| !p.is_empty() && p.len() <= 20 && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '.'));
    if parts.len() == 3 && parts.iter().all(num) && pre_ok {
        Ok(t.to_string())
    } else {
        Err(format!("Version '{t}' must look like 1.0.0 (major.minor.patch, optionally -rc1)"))
    }
}

/// A test sequence (docs/sequences.md): sequenceId + steps. A saved run result has both too, but also a "kind".
fn is_sequence(j: &Value) -> bool {
    j.get("sequenceId").is_some() && j.get("steps").is_some_and(Value::is_array) && j.get("kind").is_none()
}

/// What a file is, for Import: from manifest.json, else from its name / content.
pub fn classify(name: &str, peek: impl FnOnce() -> Option<Vec<u8>>) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".lvbitx") || lower.ends_with(".bit") {
        return "bitfile";
    }
    if lower.ends_with(".txt") {
        return "i2c";
    }
    if lower.ends_with(".json") {
        if let Some(Ok(j)) = peek().map(|b| serde_json::from_slice::<Value>(&b)) {
            // first: a sequence also names its "tester" (and may name a "project")
            if is_sequence(&j) {
                return "sequence";
            }
            if j.get("project").is_some() {
                return "project";
            }
            if j.get("cameraTester").is_some() || j.get("tester").is_some() {
                return "tester";
            }
        }
    }
    "other"
}

fn is_meta(name: &str) -> bool {
    let l = name.to_ascii_lowercase();
    l == MANIFEST || (l.starts_with("readme") && l.ends_with(".txt"))
}

pub fn csv_line(cells: &[String]) -> String {
    cells.iter().map(|c| if c.contains([',', '"', '\n', '\r']) { format!("\"{}\"", c.replace('"', "\"\"")) } else { c.clone() }).collect::<Vec<_>>().join(",")
}

pub fn csv_parse(text: &str) -> Vec<Vec<String>> {
    let (mut rows, mut row, mut cell, mut q) = (Vec::new(), Vec::new(), String::new(), false);
    let mut it = text.chars().peekable();
    while let Some(c) = it.next() {
        match (q, c) {
            (true, '"') if it.peek() == Some(&'"') => { cell.push('"'); it.next(); }
            (true, '"') => q = false,
            (true, c) => cell.push(c),
            (false, '"') => q = true,
            (false, ',') => row.push(std::mem::take(&mut cell)),
            (false, '\r') => {}
            (false, '\n') => { row.push(std::mem::take(&mut cell)); rows.push(std::mem::take(&mut row)); }
            (false, c) => cell.push(c),
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows
}

const INDEX_HEADER: [&str; 11] = ["Project Code", "Project Name", "Host Name", "Version", "Description", "Files", "Uploaded (UTC)", "Uploaded from", "Readme", "Folder link", "Folder ID"];

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadReq {
    #[serde(default)]
    pub password: String,
    pub project_code: String,
    pub project_name: String,
    pub host_name: String,
    pub description: String,
    pub version: String,
    #[serde(default)]
    pub readme: String,
    #[serde(default)]
    pub files: HashMap<String, Vec<String>>,
}

const SLOTS: [(&str, &str, bool); 5] = [("project", "Project Configuration", true), ("tester", "Tester Configuration", true), ("i2c", "I2C Configuration", true), ("bitfile", "FPGA Bit file", false), ("sequence", "Test Sequence", false)];

/// The checked upload: fields and files (slot, path, name, bytes). No Drive access.
#[allow(clippy::type_complexity)]
pub fn check_upload(r: &UploadReq) -> Result<([String; 5], Vec<(String, PathBuf, String, Vec<u8>)>), String> {
    let mut errs = Vec::new();
    let mut field = |label: &str, v: &str| check_name(label, v).map_err(|e| errs.push(e)).unwrap_or_default();
    let code = field("Project Code", &r.project_code);
    let name = field("Project Name", &r.project_name);
    let host = field("Host Name", &r.host_name);
    let desc = field("Description", &r.description);
    let version = check_version(&r.version).map_err(|e| errs.push(e)).unwrap_or_default();
    let mut files = Vec::new();
    let mut names: HashMap<String, String> = HashMap::new();
    for (slot, label, required) in SLOTS {
        let paths: Vec<&String> = r.files.get(slot).map(|v| v.iter().filter(|p| !p.trim().is_empty()).collect()).unwrap_or_default();
        if required && paths.is_empty() {
            errs.push(format!("{label}: choose at least one file"));
        }
        for p in paths {
            let path = PathBuf::from(p.trim());
            let fname = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            match std::fs::metadata(&path) {
                Ok(m) if m.is_file() && m.len() <= crate::drive::MAX_FILE => {}
                Ok(m) if m.is_file() => { errs.push(format!("{label}: {fname} is larger than 512 MB")); continue; }
                _ => { errs.push(format!("{label}: file not found: {}", path.display())); continue; }
            }
            if is_meta(&fname) {
                errs.push(format!("{label}: '{fname}' is a reserved name (Readme / manifest)"));
                continue;
            }
            if let Some(other) = names.insert(fname.to_ascii_lowercase(), label.to_string()) {
                errs.push(format!("{label}: '{fname}' is already chosen for {other} – file names must differ"));
                continue;
            }
            let bytes = match std::fs::read(&path) { Ok(b) => b, Err(e) => { errs.push(format!("{label}: {}: {e}", path.display())); continue; } };
            if slot == "project" || slot == "tester" {
                let key = if slot == "project" { "project" } else { "cameraTester" };
                match serde_json::from_slice::<Value>(&bytes) {
                    Ok(j) if j.get(key).is_some() || (slot == "tester" && j.get("tester").is_some()) => {}
                    Ok(_) => errs.push(format!("{label}: {fname} is not a {slot} configuration (no \"{key}\" key)")),
                    Err(e) => errs.push(format!("{label}: {fname} is not valid JSON ({e})")),
                }
            }
            if slot == "sequence" {
                match serde_json::from_slice::<Value>(&bytes) {
                    Ok(j) if is_sequence(&j) => {}
                    Ok(_) => errs.push(format!("{label}: {fname} is not a test sequence (no \"sequenceId\" and \"steps\")")),
                    Err(e) => errs.push(format!("{label}: {fname} is not valid JSON ({e})")),
                }
            }
            files.push((slot.to_string(), path, fname, bytes));
        }
    }
    if !errs.is_empty() {
        return Err(errs.join("\n"));
    }
    Ok(([code, name, host, version, desc], files))
}

// ------------------------------------------------------------------------------------------ manager
impl ConfigManager {
    pub fn new(settings: Settings, folders: Arc<Folders>) -> Self {
        ConfigManager { settings, folders, drive: Mutex::new(None), roles: Mutex::new(None) }
    }

    fn drive(&self) -> Result<Arc<Drive>, String> {
        let mut d = self.drive.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(x) = d.as_ref() {
            return Ok(x.clone());
        }
        let Some(path) = &self.settings.credentials else {
            return Err("The Config Manager is not set up: in the INI, [config_manager] credentials = <service account key file> and root_folder_id = <Drive folder ID>".into());
        };
        if self.settings.root_folder.is_empty() {
            return Err("The Config Manager is not set up: [config_manager] root_folder_id (the ID from the store folder's Drive link) is missing in the INI".into());
        }
        let text = std::fs::read_to_string(path).map_err(|e| format!("The service account key file {} cannot be read ({e})", path.display()))?;
        let drive = Arc::new(Drive::new(&text, &self.settings.api_base, &self.settings.token_url).map_err(|e| format!("{}: {e}", path.display()))?);
        *d = Some(drive.clone());
        Ok(drive)
    }

    fn root(&self) -> &str {
        &self.settings.root_folder
    }

    // ---- roles
    fn load_roles(&self, d: &Drive, fresh: bool) -> Result<Option<Roles>, String> {
        let mut c = self.roles.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((r, at)) = c.as_ref() {
            if !fresh && at.elapsed() < Duration::from_secs(60) {
                return Ok(r.clone());
            }
        }
        let users = d.children(self.root())?.into_iter().find(|f| f.is_folder() && f.name == USERS);
        let roles = match users {
            None => None,
            Some(u) => match d.children(&u.id)?.into_iter().find(|f| f.name == ROLES_FILE) {
                None => None,
                Some(f) => Some(serde_json::from_slice::<Roles>(&d.download(&f.id, ROLES_FILE)?).map_err(|e| format!("{USERS}/{ROLES_FILE} in the store is damaged ({e}); an Admin must set the passwords again"))?),
            },
        };
        *c = Some((roles.clone(), Instant::now()));
        Ok(roles)
    }

    fn role_of(&self, d: &Drive, password: &str) -> Result<Role, String> {
        if password.is_empty() {
            return Ok(Role::User);
        }
        let Some(r) = self.load_roles(d, false)? else {
            return Err("No passwords are set for this store yet: open Passwords and set them".into());
        };
        if check_password(password, &r.admin, r.iterations) {
            Ok(Role::Admin)
        } else if check_password(password, &r.superuser, r.iterations) {
            Ok(Role::Superuser)
        } else {
            Err("Wrong password".into())
        }
    }

    fn need(&self, d: &Drive, password: &str, min: Role) -> Result<Role, String> {
        let role = self.role_of(d, password)?;
        let ok = match min { Role::User => true, Role::Superuser => role != Role::User, Role::Admin => role == Role::Admin };
        if ok { Ok(role) } else {
            Err(match min { Role::Admin => "Only an Admin can do this – enter the Admin password", _ => "Uploading needs the Super user or Admin password" }.into())
        }
    }

    // ---- operations
    pub fn call(&self, op: &str, args: &Value) -> Result<Value, String> {
        let s = |k: &str| args.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        match op {
            "status" => self.status(),
            "tree" => self.tree(),
            "readme" => self.readme(&s("id")),
            "login" => {
                let d = self.drive()?;
                let _ = self.load_roles(&d, true);
                Ok(json!({ "role": self.role_of(&d, &s("password"))? }))
            }
            "localFiles" => Ok(self.local_files()),
            "import" => self.import(&s("id"), args.get("overwrite").and_then(Value::as_bool).unwrap_or(false), false),
            // what Import would do: each file's type and target folder (from the INI), nothing written
            "importPlan" => self.import(&s("id"), false, true),
            "upload" => {
                let r: UploadReq = serde_json::from_value(args.clone()).map_err(|e| format!("Malformed upload request ({e})"))?;
                self.upload(&r)
            }
            "delete" => self.delete(&s("password"), &s("id")),
            "setPasswords" => self.set_passwords(&s("password"), &s("admin"), &s("superuser")),
            // File › Convert Sheet to Project: a Google Sheet (or an .xlsx kept on Drive) as .xlsx bytes
            "sheetXlsx" => self.sheet_xlsx(&s("id")),
            _ => Err(format!("Unknown Config Manager operation '{op}'")),
        }
    }

    fn status(&self) -> Result<Value, String> {
        let d = self.drive()?;
        let root = d.get(self.root())?;
        if !root.is_folder() {
            return Err(format!("root_folder_id points at '{}', which is not a folder", root.name));
        }
        let roles = self.load_roles(&d, true)?;
        Ok(json!({ "account": d.account(), "root": { "id": root.id, "name": root.name, "link": root.web_view_link }, "passwordsSet": roles.is_some() }))
    }

    fn node(&self, d: &Drive, f: DriveFile, depth: usize) -> Result<Value, String> {
        let mut v = json!({ "id": f.id, "name": f.name, "folder": f.is_folder(), "size": f.size, "modified": f.modified_time, "link": f.web_view_link });
        if f.is_folder() {
            let kids = if depth < TREE_DEPTH { d.children(&f.id)? } else { Vec::new() };
            let mut out = Vec::with_capacity(kids.len());
            for k in kids {
                out.push(self.node(d, k, depth + 1)?);
            }
            v["children"] = Value::Array(out);
        }
        Ok(v)
    }

    fn tree(&self) -> Result<Value, String> {
        let d = self.drive()?;
        let root = d.get(self.root())?;
        let mut kids = Vec::new();
        for k in d.children(&root.id)? {
            if (k.is_folder() && k.name == USERS) || (k.mime_type == SHEET_MIME && k.name == INDEX_SHEET) {
                continue; // store internals
            }
            kids.push(self.node(&d, k, 1)?);
        }
        Ok(json!({ "id": root.id, "name": root.name, "folder": true, "children": kids, "link": root.web_view_link }))
    }

    /// All files under a folder (recursively), with their folder path below it.
    fn files_under(&self, d: &Drive, id: &str, path: &str, out: &mut Vec<(String, DriveFile)>, depth: usize) -> Result<(), String> {
        for f in d.children(id)? {
            if f.is_folder() {
                if depth < TREE_DEPTH {
                    self.files_under(d, &f.id, &format!("{path}{}/", f.name), out, depth + 1)?;
                }
            } else {
                out.push((path.to_string(), f));
            }
        }
        Ok(())
    }

    fn readme(&self, id: &str) -> Result<Value, String> {
        let d = self.drive()?;
        let mut files = Vec::new();
        self.files_under(&d, id, "", &mut files, 0)?;
        let Some((path, f)) = files.into_iter().find(|(_, f)| { let l = f.name.to_ascii_lowercase(); l.starts_with("readme") && l.ends_with(".txt") }) else {
            return Ok(json!({ "text": null }));
        };
        let bytes = d.download(&f.id, &f.name)?;
        let text = String::from_utf8_lossy(&bytes[..bytes.len().min(256 * 1024)]).trim_start_matches('\u{feff}').to_string();
        Ok(json!({ "text": text, "name": format!("{path}{}", f.name) }))
    }

    fn dest_dir(&self, kind: &str) -> Option<PathBuf> {
        self.folders.get(kind).ok().map(|f| f.dir().to_path_buf())
    }

    fn local_files(&self) -> Value {
        let mut out = serde_json::Map::new();
        for (kind, exts) in [("project", &[".json"][..]), ("tester", &[".json"]), ("sequence", &[".json"]), ("i2c", &[".txt"]), ("bitfile", &[".lvbitx", ".bit"])] {
            let mut list = Vec::new();
            if let Some(dir) = self.dest_dir(kind) {
                if let Ok(rd) = std::fs::read_dir(&dir) {
                    for e in rd.flatten() {
                        let n = e.file_name().to_string_lossy().into_owned();
                        if e.path().is_file() && exts.iter().any(|x| n.to_ascii_lowercase().ends_with(x)) {
                            list.push(e.path().display().to_string());
                        }
                    }
                }
                list.sort();
                out.insert(format!("{kind}Dir"), json!(dir.display().to_string()));
            }
            out.insert(kind.into(), json!(list));
        }
        Value::Object(out)
    }

    /// Copy the files under `id` into this PC's folders set in the INI ([app] project_dir, tester_dir,
    /// i2c_dir, bitfile_dir). `dry_run`: only report the plan.
    fn import(&self, id: &str, overwrite: bool, dry_run: bool) -> Result<Value, String> {
        let d = self.drive()?;
        let mut files = Vec::new();
        self.files_under(&d, id, "", &mut files, 0)?;
        // manifest.json: name → type
        let mut types: HashMap<String, String> = HashMap::new();
        for (_, f) in files.iter().filter(|(_, f)| f.name.eq_ignore_ascii_case(MANIFEST)) {
            if let Ok(j) = serde_json::from_slice::<Value>(&d.download(&f.id, MANIFEST)?) {
                for e in j.get("files").and_then(Value::as_array).into_iter().flatten() {
                    if let (Some(n), Some(t)) = (e.get("name").and_then(Value::as_str), e.get("type").and_then(Value::as_str)) {
                        types.insert(n.to_string(), t.to_string());
                    }
                }
            }
        }
        let mut plan = Vec::new(); // (file, type, target)
        let mut skipped = Vec::new();
        let mut cache: HashMap<String, Vec<u8>> = HashMap::new();
        for (path, f) in files.iter().filter(|(_, f)| !is_meta(&f.name)) {
            let kind = match types.get(&f.name) {
                Some(t) => t.clone(),
                None => {
                    let mut got = None;
                    let k = classify(&f.name, || { got = d.download(&f.id, &f.name).ok(); got.clone() });
                    if let Some(b) = got { cache.insert(f.id.clone(), b); }
                    k.to_string()
                }
            };
            if check_name("File name", &f.name).is_err() {
                skipped.push(json!({ "name": format!("{path}{}", f.name), "why": "name not allowed on Windows" }));
                continue;
            }
            match self.dest_dir(&kind) {
                Some(dir) if kind != "datalogger" => plan.push((f.clone(), kind, dir.join(&f.name))),
                _ => skipped.push(json!({ "name": format!("{path}{}", f.name), "why": "not a project, tester, sequence, I2C or FPGA bit file" })),
            }
        }
        if plan.is_empty() && !dry_run {
            return Err("Nothing to import: no project, tester, sequence, I2C or FPGA bit files under the selected folder".into());
        }
        if dry_run {
            let folders: serde_json::Map<String, Value> = ["project", "tester", "sequence", "i2c", "bitfile"].iter()
                .filter_map(|k| self.dest_dir(k).map(|d| (k.to_string(), json!(d.display().to_string())))).collect();
            let files: Vec<Value> = plan.iter().map(|(f, k, t)| json!({ "name": f.name, "type": k, "path": t.display().to_string(), "folder": t.parent().map(|p| p.display().to_string()), "exists": t.exists(), "size": f.size })).collect();
            return Ok(json!({ "plan": files, "skipped": skipped, "folders": folders }));
        }
        let conflicts: Vec<Value> = plan.iter().filter(|(_, _, t)| t.exists()).map(|(f, k, t)| json!({ "name": f.name, "type": k, "path": t.display().to_string() })).collect();
        if !conflicts.is_empty() && !overwrite {
            return Ok(json!({ "conflicts": conflicts }));
        }
        let mut done = Vec::new();
        for (f, kind, target) in plan {
            let bytes = match cache.remove(&f.id) { Some(b) => b, None => d.download(&f.id, &f.name)? };
            if let Some(dir) = target.parent() {
                std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
            }
            write_atomic(&target, &bytes)?;
            done.push(json!({ "name": f.name, "type": kind, "path": target.display().to_string(), "size": bytes.len() }));
        }
        Ok(json!({ "imported": done, "skipped": skipped }))
    }

    fn upload(&self, r: &UploadReq) -> Result<Value, String> {
        let d = self.drive()?;
        let role = self.need(&d, &r.password, Role::Superuser)?;
        let ([code, name, host, version, desc], files) = check_upload(r)?;
        let c = d.ensure_folder(self.root(), &code)?;
        let n = d.ensure_folder(&c.id, &name)?;
        let h = d.ensure_folder(&n.id, &host)?;
        if d.children(&h.id)?.iter().any(|f| f.is_folder() && f.name.eq_ignore_ascii_case(&version)) {
            return Err(format!("Version {version} already exists for {code} / {name} / {host}. Use a new version number (an Admin can delete the old one first)."));
        }
        let v = d.create_folder(&h.id, &version)?;
        let result = (|| -> Result<(DriveFile, Vec<Value>), String> {
            let leaf = d.create_folder(&v.id, &desc)?;
            let mut listed = Vec::new();
            for (slot, _, fname, bytes) in &files {
                let mime = if fname.to_ascii_lowercase().ends_with(".json") { "application/json" } else if fname.to_ascii_lowercase().ends_with(".txt") { "text/plain" } else { "application/octet-stream" };
                let up = d.upload(&leaf.id, fname, mime, None, bytes)?;
                let sha = ring::digest::digest(&ring::digest::SHA256, bytes);
                listed.push(json!({ "name": fname, "type": slot, "size": bytes.len(), "sha256": sha.as_ref().iter().map(|b| format!("{b:02x}")).collect::<String>(), "id": up.id }));
            }
            let readme = if r.readme.trim().is_empty() { format!("{name} {version} – {desc}") } else { r.readme.replace("\r\n", "\n").replace('\n', "\r\n") };
            d.upload(&leaf.id, README, "text/plain", None, readme.as_bytes())?;
            let manifest = json!({
                "schema": 1, "projectCode": code, "projectName": name, "hostName": host, "description": desc, "version": version,
                "uploadedAt": utc_now(), "uploadedFrom": this_pc(), "role": role, "application": self.settings.app_name, "files": listed,
            });
            d.upload(&leaf.id, MANIFEST, "application/json", None, serde_json::to_string_pretty(&manifest).unwrap_or_default().as_bytes())?;
            Ok((leaf, listed))
        })();
        let (leaf, listed) = match result {
            Ok(x) => x,
            Err(e) => {
                // no half-uploaded version left behind
                let _ = d.trash(&v.id, &version);
                return Err(format!("{e}\nNothing was kept: the incomplete version {version} was removed."));
            }
        };
        let mut warnings = Vec::new();
        if self.settings.index {
            let first = r.readme.lines().find(|l| !l.trim().is_empty()).unwrap_or("").trim().to_string();
            let link = v.web_view_link.clone().unwrap_or_default();
            let row = vec![code.clone(), name.clone(), host.clone(), version.clone(), desc.clone(),
                files.iter().map(|f| f.2.clone()).collect::<Vec<_>>().join("; "), utc_now(), this_pc(), first, link, v.id.clone()];
            if let Err(e) = self.update_index(&d, |rows| rows.push(row)) {
                warnings.push(format!("The upload is complete, but the {INDEX_SHEET} sheet was not updated: {e}"));
            }
        }
        Ok(json!({ "path": format!("{code}/{name}/{host}/{version}/{desc}"), "versionId": v.id, "folderId": leaf.id, "files": listed, "warnings": warnings }))
    }

    /// Read the index sheet (CSV), change its rows, write it back (created when missing).
    fn update_index(&self, d: &Drive, change: impl FnOnce(&mut Vec<Vec<String>>)) -> Result<(), String> {
        let existing = d.children(self.root())?.into_iter().find(|f| f.mime_type == SHEET_MIME && f.name == INDEX_SHEET);
        let mut rows = match &existing {
            Some(f) => csv_parse(&d.export_csv(&f.id)?),
            None => Vec::new(),
        };
        if rows.first().map(|r| r.first().map(String::as_str) != Some(INDEX_HEADER[0])).unwrap_or(true) {
            rows.insert(0, INDEX_HEADER.iter().map(|s| s.to_string()).collect());
        }
        change(&mut rows);
        let csv = rows.iter().map(|r| csv_line(r)).collect::<Vec<_>>().join("\r\n") + "\r\n";
        match existing {
            Some(f) => d.update_content(&f.id, "text/csv", csv.as_bytes(), INDEX_SHEET)?,
            None => d.upload(self.root(), INDEX_SHEET, "text/csv", Some(SHEET_MIME), csv.as_bytes())?,
        };
        Ok(())
    }

    fn delete(&self, password: &str, id: &str) -> Result<Value, String> {
        let d = self.drive()?;
        self.need(&d, password, Role::Admin)?;
        if id.is_empty() || id == self.root() {
            return Err("The store's root folder cannot be deleted".into());
        }
        let f = d.get(id)?;
        if f.name == USERS && f.parents.iter().any(|p| p == self.root()) {
            return Err("The Users folder holds the passwords and cannot be deleted".into());
        }
        // index rows: the versions inside what is deleted
        let mut gone = vec![f.id.clone()];
        if f.is_folder() {
            let mut stack = vec![f.id.clone()];
            while let Some(x) = stack.pop() {
                for k in d.children(&x)?.into_iter().filter(|k| k.is_folder()) {
                    gone.push(k.id.clone());
                    stack.push(k.id);
                }
            }
        }
        d.trash(&f.id, &f.name)?;
        let mut warnings = Vec::new();
        if self.settings.index {
            let col = INDEX_HEADER.len() - 1;
            if let Err(e) = self.update_index(&d, |rows| rows.retain(|r| !r.get(col).is_some_and(|v| gone.contains(v)))) {
                warnings.push(format!("Deleted, but the {INDEX_SHEET} sheet was not updated: {e}"));
            }
        }
        Ok(json!({ "deleted": f.name, "warnings": warnings }))
    }

    fn sheet_xlsx(&self, id: &str) -> Result<Value, String> {
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            return Err("That is not a Google Sheets link".into());
        }
        let via_drive = (|| -> Result<(Vec<u8>, String), String> {
            let d = self.drive()?;
            let f = d.get(id)?;
            let bytes = if f.mime_type == SHEET_MIME {
                d.export_bytes(id, crate::drive::XLSX_MIME, "Exporting the Google Sheet")?
            } else if f.name.to_ascii_lowercase().ends_with(".xlsx") || f.mime_type == crate::drive::XLSX_MIME {
                d.download(id, &f.name)?
            } else {
                return Err(format!("'{}' is not a Google Sheet or .xlsx file", f.name));
            };
            Ok((bytes, f.name))
        })();
        let (bytes, name, how) = match via_drive {
            Ok((b, n)) => (b, n, "drive"),
            Err(drive_err) => match crate::drive::public_sheet_xlsx(id, &self.settings.sheets_base) {
                Ok(b) => (b, String::new(), "public"),
                Err(pub_err) => return Err(format!("{pub_err}\n(Through the Config Manager's Drive access: {drive_err})")),
            },
        };
        Ok(json!({ "name": name, "via": how, "data": b64(&bytes) }))
    }

    fn set_passwords(&self, current: &str, admin: &str, superuser: &str) -> Result<Value, String> {
        let d = self.drive()?;
        let existing = self.load_roles(&d, true)?;
        if existing.is_some() {
            self.need(&d, current, Role::Admin)?;
        }
        if admin.chars().count() < MIN_PASSWORD || superuser.chars().count() < MIN_PASSWORD {
            return Err(format!("Passwords need at least {MIN_PASSWORD} characters"));
        }
        if admin == superuser {
            return Err("The Admin and Super user passwords must differ".into());
        }
        let roles = Roles { schema: 1, iterations: PBKDF2_ITERATIONS, admin: hash_password(admin, PBKDF2_ITERATIONS), superuser: hash_password(superuser, PBKDF2_ITERATIONS), updated_at: utc_now() };
        let text = serde_json::to_string_pretty(&roles).map_err(|e| e.to_string())?;
        let users = d.ensure_folder(self.root(), USERS)?;
        match d.children(&users.id)?.into_iter().find(|f| f.name == ROLES_FILE) {
            Some(f) => d.update_content(&f.id, "application/json", text.as_bytes(), ROLES_FILE)?,
            None => d.upload(&users.id, ROLES_FILE, "application/json", None, text.as_bytes())?,
        };
        *self.roles.lock().unwrap_or_else(|e| e.into_inner()) = Some((Some(roles), Instant::now()));
        Ok(json!({ "ok": true, "first": existing.is_none() }))
    }
}

fn write_atomic(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = target.with_extension(format!("{}.cm-tmp", target.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default()));
    std::fs::write(&tmp, bytes).map_err(|e| format!("{}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, target).map_err(|e| { let _ = std::fs::remove_file(&tmp); format!("{}: {e}", target.display()) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions() {
        for ok in ["1.0.0", "10.2.33", "1.0.0-rc1"] { assert!(check_version(ok).is_ok(), "{ok}"); }
        for bad in ["1.0", "v1.0.0", "01.0.0", "1.0.0-", "1..0", "a.b.c", ""] { assert!(check_version(bad).is_err(), "{bad}"); }
    }

    #[test]
    fn names() {
        assert_eq!(check_name("x", " MSIL_SVC_1.3MP ").unwrap(), "MSIL_SVC_1.3MP");
        for bad in ["", "a/b", "a:b", "x.", "Users", "users"] { assert!(check_name("x", bad).is_err(), "{bad}"); }
    }

    #[test]
    fn passwords_hash_and_verify() {
        let h = hash_password("secret-1", 1000);
        assert!(check_password("secret-1", &h, 1000));
        assert!(!check_password("secret-2", &h, 1000));
        assert_ne!(hash_password("secret-1", 1000).salt, h.salt, "salted");
    }

    #[test]
    fn classify_files() {
        assert_eq!(classify("a.lvbitx", || None), "bitfile");
        assert_eq!(classify("DES.txt", || None), "i2c");
        assert_eq!(classify("p.json", || Some(br#"{"project":{}}"#.to_vec())), "project");
        assert_eq!(classify("t.json", || Some(br#"{"cameraTester":{}}"#.to_vec())), "tester");
        assert_eq!(classify("s.json", || Some(br#"{"sequenceId":"A","tester":"b","project":"c","steps":[]}"#.to_vec())), "sequence", "not a tester or project");
        assert_eq!(classify("r.json", || Some(br#"{"kind":"vision-studio.sequence-result","sequenceId":"A","steps":[]}"#.to_vec())), "other", "a run result is not a sequence");
        assert_eq!(classify("x.json", || Some(b"{}".to_vec())), "other");
        assert_eq!(classify("x.pdf", || None), "other");
    }

    #[test]
    fn csv_round_trip() {
        let rows = vec![vec!["a".to_string(), "b,c".into(), "say \"hi\"".into(), "two\nlines".into()], vec!["".into(), "x".into()]];
        let text = rows.iter().map(|r| csv_line(r)).collect::<Vec<_>>().join("\r\n") + "\r\n";
        assert_eq!(csv_parse(&text), rows);
    }

    #[test]
    fn utc_format() {
        let t = utc_now();
        assert_eq!(t.len(), 20);
        assert!(t.starts_with("20") && t.ends_with('Z'), "{t}");
    }

    #[test]
    fn upload_checks() {
        let dir = std::env::temp_dir().join(format!("vs-cm-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("p.json");
        std::fs::write(&p, br#"{"project":{}}"#).unwrap();
        let t = dir.join("t.json");
        std::fs::write(&t, br#"{"project":{}}"#).unwrap(); // wrong kind
        let i = dir.join("DES.txt");
        std::fs::write(&i, b"x").unwrap();
        let mut files = HashMap::new();
        files.insert("project".to_string(), vec![p.display().to_string()]);
        files.insert("tester".to_string(), vec![t.display().to_string()]);
        files.insert("i2c".to_string(), vec![i.display().to_string(), i.display().to_string()]);
        files.insert("sequence".to_string(), vec![p.display().to_string().replace("p.json", "q.json")]);
        std::fs::write(dir.join("q.json"), br#"{"project":{}}"#).unwrap();
        let r = UploadReq { password: String::new(), project_code: "1ST251791".into(), project_name: "MSIL".into(), host_name: "CHE7".into(), description: "DV_8CH".into(), version: "1.0".into(), readme: String::new(), files };
        let e = check_upload(&r).unwrap_err();
        assert!(e.contains("Version '1.0'"), "{e}");
        assert!(e.contains("not a tester configuration"), "{e}");
        assert!(e.contains("already chosen"), "{e}");
        assert!(e.contains("not a test sequence"), "{e}");
        assert!(!e.contains("FPGA"), "the bit file is optional: {e}");
    }
}
