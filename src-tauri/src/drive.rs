//! Google Drive API v3 client for the Config Manager: service account sign-in (JWT bearer grant,
//! RS256) and the few calls the store needs. All calls carry `supportsAllDrives=true`: the store is
//! a folder in a **Shared drive** (a service account has no storage of its own, so it cannot own
//! files in someone's My Drive).
//!
//! Blocking (ureq); call from a worker thread.

use std::io::Read;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine;
use serde::{Deserialize, Serialize};

pub const FOLDER_MIME: &str = "application/vnd.google-apps.folder";
pub const SHEET_MIME: &str = "application/vnd.google-apps.spreadsheet";
const SCOPE: &str = "https://www.googleapis.com/auth/drive";
const FIELDS: &str = "id,name,mimeType,size,modifiedTime,md5Checksum,webViewLink,parents,trashed";
/// Largest file the store moves (an FPGA bit file is far below this).
pub const MAX_FILE: u64 = 512 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize)]
pub struct ServiceKey {
    pub client_email: String,
    pub private_key: String,
    #[serde(default)]
    pub token_uri: String,
    #[serde(default, rename = "type")]
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DriveFile {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub mime_type: String,
    #[serde(default, deserialize_with = "num_or_str", skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub modified_time: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub md5_checksum: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub web_view_link: Option<String>,
    #[serde(default, skip_serializing)]
    pub parents: Vec<String>,
}

impl DriveFile {
    pub fn is_folder(&self) -> bool {
        self.mime_type == FOLDER_MIME
    }
}

fn num_or_str<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<u64>, D::Error> {
    let v = Option::<serde_json::Value>::deserialize(d)?;
    Ok(match v {
        Some(serde_json::Value::String(s)) => s.parse().ok(),
        Some(serde_json::Value::Number(n)) => n.as_u64(),
        _ => None,
    })
}

pub struct Drive {
    key: ServiceKey,
    signer: ring::signature::RsaKeyPair,
    api: String,
    token_url: String,
    agent: ureq::Agent,
    token: Mutex<Option<(String, Instant)>>,
}

/// Escape a value for a Drive query string literal ('…').
pub fn q_escape(v: &str) -> String {
    v.replace('\\', "\\\\").replace('\'', "\\'")
}

fn b64url(data: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(data)
}

fn pem_body(pem: &str) -> Result<Vec<u8>, String> {
    let body: String = pem.lines().filter(|l| !l.starts_with("-----")).collect::<Vec<_>>().join("");
    base64::engine::general_purpose::STANDARD
        .decode(body.trim())
        .map_err(|e| format!("the private key in the key file is not valid ({e})"))
}

pub const XLSX_MIME: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/// A Google Sheet shared as "Anyone with the link", as .xlsx, without signing in.
pub fn public_sheet_xlsx(sheet_id: &str, base: &str) -> Result<Vec<u8>, String> {
    let url = format!("{}/spreadsheets/d/{}/export?format=xlsx", base.trim_end_matches('/'), sheet_id);
    let direct = bypass_proxy(&host_of(&url), &std::env::var("NO_PROXY").or_else(|_| std::env::var("no_proxy")).unwrap_or_default());
    let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(15)).timeout_read(Duration::from_secs(120)).try_proxy_from_env(!direct).build();
    let r = agent.get(&url).call().map_err(|e| match e {
        ureq::Error::Status(code, _) if code == 401 || code == 403 || code == 404 =>
            format!("Google did not give out the sheet (HTTP {code}): share it as \"Anyone with the link can view\", or share it with the Config Manager's service account"),
        e => http_error("Downloading the Google Sheet", e),
    })?;
    let mut out = Vec::new();
    r.into_reader().take(MAX_FILE + 1).read_to_end(&mut out).map_err(|e| format!("Downloading the Google Sheet: {e}"))?;
    if !out.starts_with(b"PK") {
        return Err("Google answered with a sign-in page instead of the sheet: it is not shared publicly. Share it as \"Anyone with the link can view\", or share it with the Config Manager's service account.".into());
    }
    Ok(out)
}

/// The host of an http(s) URL.
pub fn host_of(url: &str) -> String {
    let rest = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    let auth = rest.split(['/', '?', '#']).next().unwrap_or("");
    let auth = auth.rsplit_once('@').map(|(_, h)| h).unwrap_or(auth);
    if let Some(v6) = auth.strip_prefix('[') {
        return v6.split(']').next().unwrap_or("").to_ascii_lowercase();
    }
    auth.split(':').next().unwrap_or("").to_ascii_lowercase()
}

/// No proxy for this PC and for hosts listed in NO_PROXY (`example.com`, `.example.com`, `*`).
pub fn bypass_proxy(host: &str, no_proxy: &str) -> bool {
    if matches!(host, "localhost" | "127.0.0.1" | "::1") || host.starts_with("127.") {
        return true;
    }
    no_proxy.split(',').map(|e| e.trim().trim_start_matches("*.").trim_start_matches('.').to_ascii_lowercase()).filter(|e| !e.is_empty()).any(|e| {
        let e = e.split(':').next().unwrap_or("").to_string();
        e == "*" || host == e || host.ends_with(&format!(".{e}"))
    })
}

/// Turn a ureq error into a message a user can act on.
fn http_error(what: &str, e: ureq::Error) -> String {
    match e {
        ureq::Error::Status(code, r) => {
            let body = r.into_string().unwrap_or_default();
            let msg = serde_json::from_str::<serde_json::Value>(&body)
                .ok()
                .and_then(|j| {
                    j.pointer("/error/message").and_then(|m| m.as_str()).map(String::from)
                        .or_else(|| j.get("error_description").and_then(|m| m.as_str()).map(String::from))
                        .or_else(|| j.get("error").and_then(|m| m.as_str()).map(String::from))
                })
                .unwrap_or_else(|| body.chars().take(300).collect());
            let hint = match code {
                401 => " – check the service account key file",
                403 => " – share the store's Shared drive with the service account (Content manager)",
                404 => " – check root_folder_id and that the service account can see the folder",
                _ => "",
            };
            format!("{what}: Google Drive answered {code}: {msg}{hint}")
        }
        ureq::Error::Transport(t) => format!("{what}: cannot reach Google Drive ({t}) – check the network / proxy"),
    }
}

impl Drive {
    pub fn new(key_json: &str, api_base: &str, token_url: &str) -> Result<Drive, String> {
        let key: ServiceKey = serde_json::from_str(key_json).map_err(|e| format!("the key file is not a service account key ({e})"))?;
        if !key.kind.is_empty() && key.kind != "service_account" {
            return Err(format!("the key file is a '{}' key; a service account key (type service_account) is needed", key.kind));
        }
        let der = pem_body(&key.private_key)?;
        let signer = ring::signature::RsaKeyPair::from_pkcs8(&der).map_err(|e| format!("the private key in the key file cannot be used ({e})"))?;
        let token_url = if !token_url.is_empty() { token_url.to_string() } else if !key.token_uri.is_empty() { key.token_uri.clone() } else { "https://oauth2.googleapis.com/token".into() };
        // HTTPS_PROXY / HTTP_PROXY from the environment, except for hosts in NO_PROXY and this PC
        let direct = [api_base, token_url.as_str()].iter().all(|u| bypass_proxy(&host_of(u), &std::env::var("NO_PROXY").or_else(|_| std::env::var("no_proxy")).unwrap_or_default()));
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(15))
            .timeout_read(Duration::from_secs(120))
            .try_proxy_from_env(!direct)
            .build();
        Ok(Drive { key, signer, api: api_base.trim_end_matches('/').to_string(), token_url, agent, token: Mutex::new(None) })
    }

    pub fn account(&self) -> &str {
        &self.key.client_email
    }

    fn jwt(&self) -> Result<String, String> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_secs();
        let header = b64url(br#"{"alg":"RS256","typ":"JWT"}"#);
        let claims = b64url(serde_json::json!({ "iss": self.key.client_email, "scope": SCOPE, "aud": self.token_url, "iat": now, "exp": now + 3600 }).to_string().as_bytes());
        let input = format!("{header}.{claims}");
        let mut sig = vec![0u8; self.signer.public().modulus_len()];
        self.signer
            .sign(&ring::signature::RSA_PKCS1_SHA256, &ring::rand::SystemRandom::new(), input.as_bytes(), &mut sig)
            .map_err(|_| "signing the sign-in request failed".to_string())?;
        Ok(format!("{input}.{}", b64url(&sig)))
    }

    fn token(&self) -> Result<String, String> {
        let mut t = self.token.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((tok, until)) = t.as_ref() {
            if Instant::now() < *until {
                return Ok(tok.clone());
            }
        }
        let r = self.agent.post(&self.token_url)
            .send_form(&[("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer"), ("assertion", &self.jwt()?)])
            .map_err(|e| http_error("Signing in to Google", e))?;
        #[derive(Deserialize)]
        struct Tok { access_token: String, #[serde(default)] expires_in: u64 }
        let tok: Tok = r.into_json().map_err(|e| format!("Signing in to Google: unexpected answer ({e})"))?;
        let life = if tok.expires_in > 120 { tok.expires_in - 60 } else { 300 };
        *t = Some((tok.access_token.clone(), Instant::now() + Duration::from_secs(life)));
        Ok(tok.access_token)
    }

    fn auth(&self) -> Result<String, String> {
        Ok(format!("Bearer {}", self.token()?))
    }

    pub fn get(&self, id: &str) -> Result<DriveFile, String> {
        let url = format!("{}/drive/v3/files/{}", self.api, id);
        self.agent.get(&url).set("Authorization", &self.auth()?)
            .query("fields", FIELDS).query("supportsAllDrives", "true")
            .call().map_err(|e| http_error("Reading a store folder", e))?
            .into_json().map_err(|e| e.to_string())
    }

    /// Files and folders directly in `parent` (not trashed), all pages.
    pub fn children(&self, parent: &str) -> Result<Vec<DriveFile>, String> {
        let url = format!("{}/drive/v3/files", self.api);
        let q = format!("'{}' in parents and trashed = false", q_escape(parent));
        let fields = format!("nextPageToken,files({FIELDS})");
        let mut out = Vec::new();
        let mut page: Option<String> = None;
        loop {
            let mut req = self.agent.get(&url).set("Authorization", &self.auth()?)
                .query("q", &q).query("fields", &fields).query("pageSize", "1000").query("orderBy", "folder,name")
                .query("supportsAllDrives", "true").query("includeItemsFromAllDrives", "true").query("corpora", "allDrives");
            if let Some(p) = &page {
                req = req.query("pageToken", p);
            }
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct List { #[serde(default)] files: Vec<DriveFile>, next_page_token: Option<String> }
            let l: List = req.call().map_err(|e| http_error("Listing the store", e))?.into_json().map_err(|e| e.to_string())?;
            out.extend(l.files);
            match l.next_page_token { Some(p) if !p.is_empty() => page = Some(p), _ => break }
        }
        Ok(out)
    }

    pub fn create_folder(&self, parent: &str, name: &str) -> Result<DriveFile, String> {
        let url = format!("{}/drive/v3/files", self.api);
        self.agent.post(&url).set("Authorization", &self.auth()?)
            .query("fields", FIELDS).query("supportsAllDrives", "true")
            .send_json(serde_json::json!({ "name": name, "mimeType": FOLDER_MIME, "parents": [parent] }))
            .map_err(|e| http_error(&format!("Creating folder '{name}'"), e))?
            .into_json().map_err(|e| e.to_string())
    }

    /// The folder `name` in `parent`, created when missing.
    pub fn ensure_folder(&self, parent: &str, name: &str) -> Result<DriveFile, String> {
        if let Some(f) = self.children(parent)?.into_iter().find(|f| f.is_folder() && f.name == name) {
            return Ok(f);
        }
        self.create_folder(parent, name)
    }

    /// Upload a new file (resumable upload: one session, then the bytes).
    /// `mime_type` = the file's type; `as_type` = store as another type (CSV → Google Sheet).
    pub fn upload(&self, parent: &str, name: &str, mime_type: &str, as_type: Option<&str>, data: &[u8]) -> Result<DriveFile, String> {
        let url = format!("{}/upload/drive/v3/files", self.api);
        let mut meta = serde_json::json!({ "name": name, "parents": [parent] });
        if let Some(t) = as_type {
            meta["mimeType"] = t.into();
        }
        self.resumable(self.agent.post(&url), meta, mime_type, data, name)
    }

    /// Replace a file's content (same resumable flow, PATCH).
    pub fn update_content(&self, id: &str, mime_type: &str, data: &[u8], name: &str) -> Result<DriveFile, String> {
        let url = format!("{}/upload/drive/v3/files/{}", self.api, id);
        self.resumable(self.agent.request("PATCH", &url), serde_json::json!({}), mime_type, data, name)
    }

    fn resumable(&self, start: ureq::Request, meta: serde_json::Value, mime_type: &str, data: &[u8], name: &str) -> Result<DriveFile, String> {
        let what = format!("Uploading '{name}'");
        let r = start.set("Authorization", &self.auth()?)
            .query("uploadType", "resumable").query("supportsAllDrives", "true").query("fields", FIELDS)
            .set("X-Upload-Content-Type", mime_type).set("X-Upload-Content-Length", &data.len().to_string())
            .send_json(meta).map_err(|e| http_error(&what, e))?;
        let session = r.header("Location").ok_or_else(|| format!("{what}: Google Drive gave no upload address"))?.to_string();
        self.agent.put(&session).set("Authorization", &self.auth()?).set("Content-Type", mime_type)
            .send_bytes(data).map_err(|e| http_error(&what, e))?
            .into_json().map_err(|e| e.to_string())
    }

    pub fn download(&self, id: &str, name: &str) -> Result<Vec<u8>, String> {
        let url = format!("{}/drive/v3/files/{}", self.api, id);
        let r = self.agent.get(&url).set("Authorization", &self.auth()?)
            .query("alt", "media").query("supportsAllDrives", "true")
            .call().map_err(|e| http_error(&format!("Downloading '{name}'"), e))?;
        let mut out = Vec::new();
        r.into_reader().take(MAX_FILE + 1).read_to_end(&mut out).map_err(|e| format!("Downloading '{name}': {e}"))?;
        if out.len() as u64 > MAX_FILE {
            return Err(format!("Downloading '{name}': larger than 512 MB"));
        }
        Ok(out)
    }

    /// Export a Google Docs Editors file (e.g. a Google Sheet as .xlsx).
    pub fn export_bytes(&self, id: &str, mime: &str, what: &str) -> Result<Vec<u8>, String> {
        let url = format!("{}/drive/v3/files/{}/export", self.api, id);
        let r = self.agent.get(&url).set("Authorization", &self.auth()?).query("mimeType", mime)
            .call().map_err(|e| http_error(what, e))?;
        let mut out = Vec::new();
        r.into_reader().take(MAX_FILE + 1).read_to_end(&mut out).map_err(|e| format!("{what}: {e}"))?;
        Ok(out)
    }

    /// A Google Sheet as CSV (its first sheet).
    pub fn export_csv(&self, id: &str) -> Result<String, String> {
        let url = format!("{}/drive/v3/files/{}/export", self.api, id);
        self.agent.get(&url).set("Authorization", &self.auth()?).query("mimeType", "text/csv")
            .call().map_err(|e| http_error("Reading the index sheet", e))?
            .into_string().map_err(|e| e.to_string())
    }

    /// Move to the trash (recoverable from Drive for 30 days), not a permanent delete.
    pub fn trash(&self, id: &str, name: &str) -> Result<(), String> {
        let url = format!("{}/drive/v3/files/{}", self.api, id);
        self.agent.request("PATCH", &url).set("Authorization", &self.auth()?)
            .query("supportsAllDrives", "true")
            .send_json(serde_json::json!({ "trashed": true }))
            .map_err(|e| http_error(&format!("Deleting '{name}'"), e))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_values_are_escaped() {
        assert_eq!(q_escape(r"it's a\b"), r"it\'s a\\b");
    }

    #[test]
    fn rejects_keys_that_are_not_service_account_keys() {
        assert!(Drive::new("{}", "http://x", "").is_err());
        let e = Drive::new(r#"{"type":"authorized_user","client_email":"a","private_key":"x"}"#, "http://x", "").err().unwrap();
        assert!(e.contains("service account"), "{e}");
        let e = Drive::new(r#"{"type":"service_account","client_email":"a","private_key":"-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n"}"#, "http://x", "").err().unwrap();
        assert!(e.contains("cannot be used"), "{e}");
    }

    #[test]
    fn proxy_bypass() {
        assert_eq!(host_of("http://127.0.0.1:5000/token"), "127.0.0.1");
        assert_eq!(host_of("https://user@www.GoogleAPIs.com"), "www.googleapis.com");
        assert_eq!(host_of("http://[::1]:80/x"), "::1");
        assert!(bypass_proxy("127.0.0.1", ""));
        assert!(bypass_proxy("localhost", ""));
        assert!(!bypass_proxy("www.googleapis.com", "corp.local,.intra"));
        assert!(bypass_proxy("www.googleapis.com", "corp.local, .googleapis.com"));
        assert!(bypass_proxy("oauth2.googleapis.com", "*.googleapis.com"));
        assert!(bypass_proxy("anything", "*"));
    }

    #[test]
    fn sizes_come_as_strings() {
        let f: DriveFile = serde_json::from_str(r#"{"id":"1","name":"a","mimeType":"x","size":"42"}"#).unwrap();
        assert_eq!(f.size, Some(42));
    }
}
