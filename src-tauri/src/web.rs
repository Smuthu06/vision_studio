//! Web mode: serves the UI that is embedded in the executable over plain HTTP,
//! so any browser can use Vision Studio. Apart from the /api routes, no files are read from disk.

use crate::manual::Manuals;
use crate::nats::Nats;
use crate::projects::{FileError, Folders};
use crate::ui_config::{SaveError, Store, MAX_BYTES};
use std::io::Read;
use std::sync::Arc;
use std::thread;
use tauri::{AppHandle, Runtime};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

/// Start the server on a background thread. Returns an error message if the
/// address cannot be bound (e.g. the port is already in use).
#[allow(clippy::too_many_arguments)]
pub fn serve<R: Runtime>(app: AppHandle<R>, host: &str, port: u16, store: Arc<Store>, folders: Arc<Folders>, nats: Arc<Nats>, manuals: Arc<Manuals>, shm_name: String, brand: Arc<crate::branding::Branding>, cm: Arc<crate::cm::ConfigManager>, assistant_kb: std::path::PathBuf, register_db: std::path::PathBuf, log_root: std::path::PathBuf, app_info: serde_json::Value, monitor_urls: Vec<String>,
    presence: Arc<crate::presence::Presence>) -> Result<(), String> {
    let addr = if host.contains(':') && !host.starts_with('[') { format!("[{host}]:{port}") } else { format!("{host}:{port}") };
    let server = Server::http(&addr).map_err(|e| format!("Could not start the web server on {addr}: {e}"))?;
    thread::Builder::new()
        .name("vision-studio-web".into())
        .spawn(move || {
            for request in server.incoming_requests() {
                let path = request.url().split('?').next().unwrap_or("").to_string();
                if let Some(op) = path.strip_prefix("/api/cm/") {
                    handle_cm(&cm, op, request);
                } else if let Some(op) = path.strip_prefix("/api/review/") {
                    // DuckDB queries can take a while on a long run: off this loop
                    let (op, root) = (op.to_string(), log_root.clone());
                    let _ = thread::Builder::new().name("vision-studio-review".into()).spawn(move || handle_review(&root, &op, request));
                } else if path == "/api/branding" {
                    // name, subtitle and icon (data URL): every PC that can open the editor
                    let _ = request.respond(json_response(200, &brand.to_json()));
                } else if path == "/api/app-info" {
                    // Help › Info and Support: version, support form, backend platforms
                    let _ = request.respond(json_response(200, &app_info));
                } else if path == "/api/nats-alive" {
                    // loading screen; can wait a second for a server that is off: not on this loop
                    let urls = monitor_urls.clone();
                    let _ = thread::Builder::new().name("vision-studio-alive".into()).spawn(move || {
                        let _ = request.respond(json_response(200, &crate::nats_alive::check(&urls)));
                    });
                } else if path == "/api/assistant-kb" {
                    // the bench's own Assistant entries: read-only, for every PC that can open the editor
                    let _ = request.respond(json_response(200, &crate::assistant::load(&assistant_kb)));
                } else if path == "/api/i2c-db" || path.starts_with("/api/i2c-db/") {
                    // the I2C Assistant's chips, or one chip's registers: read-only, for every PC that can open the editor
                    let _ = request.respond(match path.strip_prefix("/api/i2c-db/") {
                        None => json_response(200, &crate::register_db::devices(&register_db)),
                        Some(d) => match crate::register_db::device(&register_db, d) {
                            Ok(v) => json_response(200, &v),
                            Err(e) => json_response(500, &serde_json::json!({ "error": e })),
                        },
                    });
                } else if path == "/api/ui-config" {
                    handle_ui_config(&store, request);
                } else if path == "/api/image" {
                    let response = image_response(&request);
                    let _ = request.respond(response);
                } else if path == "/api/shm" {
                    let response = shm_response(&request, &shm_name);
                    let _ = request.respond(response);
                } else if path == "/api/presence" {
                    // own thread: open while the tab is; [web] exit_when_closed counts the open tabs
                    let presence = presence.clone();
                    let _ = thread::Builder::new().name("vision-studio-presence-tab".into())
                        .spawn(move || presence.serve_tab(request.into_writer()));
                } else if path == "/api/nats/subscribe" {
                    // own thread: the stream stays open while the page listens
                    let nats = nats.clone();
                    let _ = thread::Builder::new().name("vision-studio-nats-sub".into()).spawn(move || handle_subscribe(&nats, request));
                } else if path == "/api/nats" || path == "/api/nats/request" {
                    // own thread: a request may wait for the backend's reply up to the timeout
                    let nats = nats.clone();
                    let _ = thread::Builder::new().name("vision-studio-nats".into()).spawn(move || handle_nats(&nats, &path, request));
                } else if let Some(code) = path.strip_prefix("/api/manual/") {
                    // read-only documentation: served to every PC that can open the editor
                    let head = request.method() == &Method::Head;
                    let response = if head || request.method() == &Method::Get {
                        let range = request.headers().iter().find(|h| h.field.equiv("Range")).map(|h| h.value.as_str().to_string());
                        manuals.response(code, head, range.as_deref())
                    } else {
                        Response::from_data(b"Method not allowed".to_vec()).with_status_code(StatusCode(405))
                    };
                    let _ = request.respond(response);
                } else if let Some(rest) = path.strip_prefix("/api/files/") {
                    let rest = rest.to_string();
                    handle_files(&folders, &rest, request);
                } else {
                    handle(&app, request);
                }
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).expect("valid header")
}

/// Map a request path to an embedded asset path ("/" → "index.html").
pub fn asset_path(url: &str) -> Option<String> {
    let path = url.split(['?', '#']).next().unwrap_or("/");
    let path = path.trim_start_matches('/');
    if path.split('/').any(|seg| seg == "..") {
        return None;
    }
    Some(if path.is_empty() { "index.html".to_string() } else { path.to_string() })
}

/// Saving is allowed only from the PC running Vision Studio: loopback peer
/// address and a loopback Host header (guards against DNS rebinding).
/// Loopback, including IPv4-mapped IPv6 (::ffff:127.0.0.1) as seen on dual-stack sockets.
pub fn is_loopback_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V6(v6) => v6.is_loopback() || v6.to_ipv4_mapped().is_some_and(|v4| v4.is_loopback()),
        v4 => v4.is_loopback(),
    }
}

pub fn is_local(peer_is_loopback: bool, host_header: Option<&str>) -> bool {
    let Some(host) = host_header else { return false };
    let name = if let Some(rest) = host.strip_prefix('[') {
        rest.split(']').next().unwrap_or("")
    } else {
        host.rsplit_once(':').map(|(h, _)| h).unwrap_or(host)
    };
    peer_is_loopback && matches!(name.to_ascii_lowercase().as_str(), "localhost" | "127.0.0.1" | "::1")
}

fn json_response(status: u16, body: &impl serde::Serialize) -> Response<std::io::Cursor<Vec<u8>>> {
    Response::from_data(serde_json::to_vec(body).unwrap_or_default())
        .with_status_code(StatusCode(status))
        .with_header(header("Content-Type", "application/json"))
        .with_header(header("Cache-Control", "no-store"))
}

fn handle_ui_config(store: &Store, mut request: Request) {
    let peer_loopback = request.remote_addr().map(|a| is_loopback_ip(a.ip())).unwrap_or(false);
    let host = request.headers().iter().find(|h| h.field.equiv("Host")).map(|h| h.value.as_str().to_string());
    let local = is_local(peer_loopback, host.as_deref());
    let response = match *request.method() {
        Method::Get | Method::Head => json_response(200, &store.load(local)),
        Method::Put => {
            // custom header → browsers must preflight cross-site requests, which we never approve
            let marked = request.headers().iter().any(|h| h.field.equiv("X-Vision-Studio"));
            if !local || !marked {
                json_response(403, &SaveError { kind: "forbidden".into(),
                    message: "Settings can only be changed on the PC running Vision Studio".into(), current: None })
            } else {
                let mut body = Vec::new();
                let read = request.as_reader().take(MAX_BYTES as u64 + 1024).read_to_end(&mut body);
                #[derive(serde::Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct Put { text: String, base_modified: Option<u64> }
                match read.ok().and_then(|_| serde_json::from_slice::<Put>(&body).ok()) {
                    None => json_response(400, &SaveError { kind: "invalid".into(), message: "Malformed request".into(), current: None }),
                    Some(p) => match store.save(&p.text, p.base_modified) {
                        Ok(f) => json_response(200, &f),
                        Err(e) => json_response(match e.kind.as_str() { "conflict" => 409, "invalid" => 400, _ => 500 }, &e),
                    },
                }
            }
        }
        _ => json_response(405, &SaveError { kind: "invalid".into(), message: "Method not allowed".into(), current: None }),
    };
    let _ = request.respond(response);
}

/// Percent-decode a URL path segment (file names may contain spaces etc.).
pub fn decode_segment(seg: &str) -> Option<String> {
    let b = seg.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// GET /api/files/<kind>                → folder listing (kind: project, tester, bitfile, datalogger)
/// GET /api/files/<kind>/<name>         → file text
/// PUT /api/files/<kind>/<name>?overwrite=1  {text}  → save (only this PC; project / tester)
fn handle_files(folders: &Folders, rest: &str, request: Request) {
    let (kind, name) = match rest.split_once('/') { Some((k, n)) => (k, Some(n)), None => (rest, None) };
    match folders.get(kind) {
        Ok(dir) => handle_folder(dir, name, request),
        Err(e) => { let _ = request.respond(json_response(404, &e)); }
    }
}

fn handle_folder(projects: &crate::projects::ProjectDir, name: Option<&str>, mut request: Request) {
    let peer_loopback = request.remote_addr().map(|a| is_loopback_ip(a.ip())).unwrap_or(false);
    let host = request.headers().iter().find(|h| h.field.equiv("Host")).map(|h| h.value.as_str().to_string());
    let local = is_local(peer_loopback, host.as_deref());
    let err = |status: u16, e: FileError| json_response(status, &e);
    let status_of = |e: &FileError| match e.kind.as_str() { "exists" => 409, "invalid" => 400, "notFound" => 404, "forbidden" => 403, _ => 500 };
    let name = name.map(decode_segment);
    let overwrite = request.url().split_once('?').map(|(_, q)| q.split('&').any(|kv| kv == "overwrite=1")).unwrap_or(false);
    let response = match (request.method().clone(), name) {
        (Method::Get | Method::Head, None) => json_response(200, &projects.list(local)),
        (Method::Get | Method::Head, Some(Some(n))) => match projects.read(&n) {
            Ok(text) => Response::from_data(text.into_bytes())
                .with_header(header("Content-Type", "application/json; charset=utf-8"))
                .with_header(header("Cache-Control", "no-store")),
            Err(e) => err(status_of(&e), e),
        },
        (Method::Put, Some(Some(n))) => {
            let marked = request.headers().iter().any(|h| h.field.equiv("X-Vision-Studio"));
            if !local || !marked {
                err(403, FileError::new("forbidden", "Configurations can only be saved on the PC running Vision Studio"))
            } else {
                let mut body = Vec::new();
                let read = request.as_reader().take(crate::projects::MAX_BYTES as u64 + 1024).read_to_end(&mut body);
                #[derive(serde::Deserialize)]
                struct Put { text: String }
                match read.ok().and_then(|_| serde_json::from_slice::<Put>(&body).ok()) {
                    None => err(400, FileError::new("invalid", "Malformed request")),
                    Some(p) => match projects.save(&n, &p.text, overwrite) {
                        Ok(s) => json_response(200, &s),
                        Err(e) => err(status_of(&e), e),
                    },
                }
            }
        }
        (_, Some(None)) => err(400, FileError::new("invalid", "Malformed file name")),
        _ => err(405, FileError::new("invalid", "Method not allowed")),
    };
    let _ = request.respond(response);
}

/// GET /api/nats → server and timeout; POST /api/nats/request {subject, payload} → reply.
/// Only from the PC running Vision Studio (like saving).
fn handle_nats(nats: &Nats, path: &str, mut request: Request) {
    let peer_loopback = request.remote_addr().map(|a| is_loopback_ip(a.ip())).unwrap_or(false);
    let host = request.headers().iter().find(|h| h.field.equiv("Host")).map(|h| h.value.as_str().to_string());
    let local = is_local(peer_loopback, host.as_deref());
    let marked = request.headers().iter().any(|h| h.field.equiv("X-Vision-Studio"));
    let fail = |status: u16, kind: &'static str, message: &str| {
        json_response(status, &crate::nats::Failure { kind, message: message.to_string(), server: nats.url().to_string() })
    };
    let response = match (request.method().clone(), path) {
        (Method::Get, "/api/nats") => json_response(200, &serde_json::json!({ "url": nats.url(), "timeoutMs": nats.timeout_ms(), "topic": nats.prefix() })),
        (Method::Post, "/api/nats/request") if !local || !marked => fail(403, "forbidden", "Start works only on the PC running Vision Studio"),
        (Method::Post, "/api/nats/request") => {
            #[derive(serde::Deserialize)]
            struct Req { subject: String, payload: String }
            let mut body = Vec::new();
            let read = request.as_reader().take(16 * 1024 * 1024).read_to_end(&mut body);
            match read.ok().and_then(|_| serde_json::from_slice::<Req>(&body).ok()) {
                None => fail(400, "request", "Malformed request"),
                Some(r) => match tauri::async_runtime::block_on(nats.request(&r.subject, r.payload.into_bytes())) {
                    Ok(reply) => json_response(200, &reply),
                    // 200 with the failure ({kind, message}): no reply is an answer, not an HTTP error
                    // (the health check fails quietly every 5 minutes while no backend runs)
                    Err(e) => json_response(200, &e),
                },
            }
        }
        _ => fail(405, "request", "Method not allowed"),
    };
    let _ = request.respond(response);
}

/// POST /api/cm/<op> {args} → the Config Manager's answer ({"ok":true,"value":…} or {"ok":false,"error":…}).
/// Only from the PC running Vision Studio: it reads and writes that PC's configuration folders.
fn handle_cm(cm: &crate::cm::ConfigManager, op: &str, mut request: Request) {
    let peer_loopback = request.remote_addr().map(|a| is_loopback_ip(a.ip())).unwrap_or(false);
    let host = request.headers().iter().find(|h| h.field.equiv("Host")).map(|h| h.value.as_str().to_string());
    let local = is_local(peer_loopback, host.as_deref());
    let marked = request.headers().iter().any(|h| h.field.equiv("X-Vision-Studio"));
    let response = if request.method() != &Method::Post {
        json_response(405, &serde_json::json!({ "ok": false, "error": "Method not allowed" }))
    } else if !local || !marked {
        json_response(403, &serde_json::json!({ "ok": false, "error": "The Config Manager works only on the PC running the program" }))
    } else {
        let mut body = Vec::new();
        let read = request.as_reader().take(1024 * 1024).read_to_end(&mut body);
        match read.ok().and_then(|_| serde_json::from_slice::<serde_json::Value>(&body).ok()) {
            None => json_response(400, &serde_json::json!({ "ok": false, "error": "Malformed request" })),
            Some(args) => match cm.call(op, &args) {
                Ok(v) => json_response(200, &serde_json::json!({ "ok": true, "value": v })),
                Err(e) => json_response(200, &serde_json::json!({ "ok": false, "error": e })),
            },
        }
    };
    let _ = request.respond(response);
}

/// POST /api/review/<op> {args} → Review's answer ({"ok":true,"value":…} or {"ok":false,"error":…}), see runs.rs.
/// Only from the PC running Vision Studio: run folders are that PC's (the backend runs there too).
fn handle_review(root: &std::path::Path, op: &str, mut request: Request) {
    let peer_loopback = request.remote_addr().map(|a| is_loopback_ip(a.ip())).unwrap_or(false);
    let host = request.headers().iter().find(|h| h.field.equiv("Host")).map(|h| h.value.as_str().to_string());
    let local = is_local(peer_loopback, host.as_deref());
    let marked = request.headers().iter().any(|h| h.field.equiv("X-Vision-Studio"));
    let response = if request.method() != &Method::Post {
        json_response(405, &serde_json::json!({ "ok": false, "error": "Method not allowed" }))
    } else if !local || !marked {
        json_response(403, &serde_json::json!({ "ok": false, "error": "Test runs open only on the PC running the program" }))
    } else {
        let mut body = Vec::new();
        let read = request.as_reader().take(64 * 1024 * 1024).read_to_end(&mut body);
        match read.ok().and_then(|_| serde_json::from_slice::<serde_json::Value>(&body).ok()) {
            None => json_response(400, &serde_json::json!({ "ok": false, "error": "Malformed request" })),
            Some(args) => match crate::runs::call(root, op, &args) {
                Ok(v) => json_response(200, &serde_json::json!({ "ok": true, "value": v })),
                Err(e) => json_response(200, &serde_json::json!({ "ok": false, "error": e })),
            },
        }
    };
    let _ = request.respond(response);
}

/// GET /api/image?path=<file> – an image the vision backend saved (Image Display of a virtual
/// channel). Read-only, only from the PC running Vision Studio, only image files, at most 128 MB.
fn image_response(request: &Request) -> Response<std::io::Cursor<Vec<u8>>> {
    let peer_loopback = request.remote_addr().map(|a| is_loopback_ip(a.ip())).unwrap_or(false);
    let host = request.headers().iter().find(|h| h.field.equiv("Host")).map(|h| h.value.as_str().to_string());
    let text = |status: u16, msg: String| Response::from_data(msg.into_bytes()).with_status_code(StatusCode(status))
        .with_header(Header::from_bytes(&b"Content-Type"[..], &b"text/plain; charset=utf-8"[..]).expect("header"));
    if request.method() != &Method::Get {
        return text(405, "Method not allowed".into());
    }
    if !is_local(peer_loopback, host.as_deref()) {
        return text(403, "Images are shown only on the PC running Vision Studio".into());
    }
    let path = request.url().split_once('?').map(|(_, q)| q).unwrap_or("").split('&')
        .find_map(|kv| kv.strip_prefix("path=")).and_then(decode_segment).unwrap_or_default();
    let ext = std::path::Path::new(&path).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let mime = match ext.as_str() {
        "bmp" => "image/bmp", "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", "gif" => "image/gif", "webp" => "image/webp",
        _ => return text(400, format!("not an image file: {path}")),
    };
    match std::fs::metadata(&path) {
        Ok(m) if m.is_file() && m.len() <= 128 * 1024 * 1024 => match std::fs::read(&path) {
            Ok(bytes) => Response::from_data(bytes)
                .with_header(Header::from_bytes(&b"Content-Type"[..], mime.as_bytes()).expect("header"))
                .with_header(Header::from_bytes(&b"Cache-Control"[..], &b"no-store"[..]).expect("header")),
            Err(e) => text(500, format!("can't read {path}: {e}")),
        },
        Ok(m) if m.is_file() => text(413, format!("{path} is larger than 128 MB")),
        _ => text(404, format!("{path} was not found on this PC")),
    }
}

/// GET /api/shm?sizes=1632x1290,1824x1536[&camera=SVS&channel=front] → the backend's live image (shared memory) as width,
/// height (u32 LE) + RGBA, or `{"error": "…"}` (JSON, status 200) when there is no frame to show.
/// Only from the PC running Vision Studio: the memory is on this PC.
fn shm_response(request: &Request, name: &str) -> Response<std::io::Cursor<Vec<u8>>> {
    let peer_loopback = request.remote_addr().map(|a| is_loopback_ip(a.ip())).unwrap_or(false);
    let host = request.headers().iter().find(|h| h.field.equiv("Host")).map(|h| h.value.as_str().to_string());
    let text = |status: u16, msg: String| Response::from_data(msg.into_bytes()).with_status_code(StatusCode(status))
        .with_header(Header::from_bytes(&b"Content-Type"[..], &b"text/plain; charset=utf-8"[..]).expect("header"));
    if request.method() != &Method::Get {
        return text(405, "Method not allowed".into());
    }
    if !is_local(peer_loopback, host.as_deref()) {
        return text(403, "The live image is shown only on the PC running Vision Studio".into());
    }
    let query = request.url().split_once('?').map(|(_, q)| q).unwrap_or("");
    let param = |key: &str| query.split('&').find_map(|kv| kv.strip_prefix(key)).and_then(decode_segment);
    let sizes = param("sizes=").unwrap_or_default();
    // camera wall: one channel's own memory, <shared_memory>_<cameraModel>_<channel>
    let name = match (param("camera="), param("channel=")) {
        (Some(cam), Some(ch)) => crate::shm::channel_name(name, &cam, &ch),
        _ => Ok(name.to_string()),
    };
    match name.and_then(|name| crate::shm::read(&name, &crate::shm::parse_sizes(&sizes))) {
        Ok(frame) => Response::from_data(frame.into_bytes())
            .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/octet-stream"[..]).expect("header"))
            .with_header(Header::from_bytes(&b"Cache-Control"[..], &b"no-store"[..]).expect("header")),
        // not an HTTP error: waiting for the backend's first image is normal (no console noise)
        Err(msg) => Response::from_data(serde_json::json!({ "error": msg }).to_string().into_bytes())
            .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).expect("header"))
            .with_header(Header::from_bytes(&b"Cache-Control"[..], &b"no-store"[..]).expect("header")),
    }
}

/// GET /api/nats/subscribe?subject=vision.frameInfo.<cameraModel>.<channel|*> → server-sent
/// events, one `data:` line per SubEvent (JSON). Only from the PC running Vision Studio.
/// Written straight to the socket: tiny_http's chunked encoder would hold back small events.
fn handle_subscribe(nats: &Nats, request: Request) {
    let peer_loopback = request.remote_addr().map(|a| is_loopback_ip(a.ip())).unwrap_or(false);
    let host = request.headers().iter().find(|h| h.field.equiv("Host")).map(|h| h.value.as_str().to_string());
    let subject = request.url().split_once('?').map(|(_, q)| q).unwrap_or("").split('&')
        .find_map(|kv| kv.strip_prefix("subject=")).and_then(decode_segment).unwrap_or_default();
    let fail = |status: u16, kind: &'static str, message: String| {
        json_response(status, &crate::nats::Failure { kind, message, server: nats.url().to_string() })
    };
    if request.method() != &Method::Get {
        let _ = request.respond(fail(405, "request", "Method not allowed".into()));
        return;
    }
    if !is_local(peer_loopback, host.as_deref()) {
        let _ = request.respond(fail(403, "forbidden", "Live data is shown only on the PC running Vision Studio".into()));
        return;
    }
    if !crate::nats::subscription_allowed(&subject) {
        let _ = request.respond(fail(400, "subject", format!("subject '{subject}' is not allowed")));
        return;
    }
    let mut w = request.into_writer();
    let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nCache-Control: no-cache\r\n\
                X-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
    if w.write_all(head.as_bytes()).and_then(|_| w.flush()).is_err() {
        return;
    }
    tauri::async_runtime::block_on(nats.subscribe_loop(&subject, |event| {
        let text = match &event {
            crate::nats::SubEvent::Ping => ": ping\n\n".to_string(),
            e => format!("data: {}\n\n", serde_json::to_string(e).unwrap_or_default()),
        };
        w.write_all(text.as_bytes()).and_then(|_| w.flush()).is_ok() // false: the page went away
    }));
}

fn handle<R: Runtime>(app: &AppHandle<R>, request: Request) {
    let method = request.method().clone();
    if method != Method::Get && method != Method::Head {
        let _ = request.respond(Response::from_string("Method not allowed").with_status_code(StatusCode(405)));
        return;
    }
    let Some(path) = asset_path(request.url()) else {
        let _ = request.respond(Response::from_string("Bad request").with_status_code(StatusCode(400)));
        return;
    };
    let resolver = app.asset_resolver();
    // Tauri's resolver falls back to index.html for unknown paths. That is right for
    // client-side routes, but a missing *file* (it has an extension) must be a 404.
    let shell = resolver.get("index.html".into()).map(|a| a.bytes);
    let asset = resolver.get(path.clone())
        .filter(|a| !(names_file(&path) && shell.as_deref() == Some(a.bytes.as_slice())));
    let response = match asset {
        Some(asset) => {
            let cache = if path.ends_with(".html") || path == "index.html" { "no-cache" } else { "public, max-age=3600" };
            let mut r = Response::from_data(if method == Method::Head { Vec::new() } else { asset.bytes })
                .with_header(header("Content-Type", &asset.mime_type))
                .with_header(header("Cache-Control", cache))
                .with_header(header("X-Content-Type-Options", "nosniff"));
            if let Some(csp) = asset.csp_header {
                r = r.with_header(header("Content-Security-Policy", &csp));
            }
            r
        }
        None => Response::from_string("Not found").with_status_code(StatusCode(404)),
    };
    let _ = request.respond(response);
}

/// True when `path` names a file (has an extension) other than the app shell itself.
pub fn names_file(path: &str) -> bool {
    let last = path.rsplit('/').next().unwrap_or("");
    last.contains('.') && path != "index.html"
}

#[cfg(test)]
mod tests {
    use super::{asset_path, decode_segment, is_local, is_loopback_ip, names_file};

    #[test]
    fn mapped_loopback_counts_as_local() {
        assert!(is_loopback_ip("::ffff:127.0.0.1".parse().unwrap()));
        assert!(is_loopback_ip("::1".parse().unwrap()));
        assert!(!is_loopback_ip("::ffff:192.168.1.5".parse().unwrap()));
    }

    #[test]
    fn decodes_file_names() {
        assert_eq!(decode_segment("Front%20Cam_v1.0.0.json").as_deref(), Some("Front Cam_v1.0.0.json"));
        assert_eq!(decode_segment("a%2F..%2Fb.json").as_deref(), Some("a/../b.json")); // rejected later by valid_name
        assert_eq!(decode_segment("bad%zz"), None);
    }

    #[test]
    fn only_this_pc_may_save() {
        assert!(is_local(true, Some("localhost:8080")));
        assert!(is_local(true, Some("127.0.0.1:8080")));
        assert!(is_local(true, Some("[::1]:8080")));
        assert!(!is_local(false, Some("localhost:8080")));      // another PC
        assert!(!is_local(true, Some("evil.example:8080")));    // DNS rebinding
        assert!(!is_local(true, None));
    }

    #[test]
    fn distinguishes_files_from_client_routes() {
        assert!(names_file("missing.png"));
        assert!(names_file("assets/app.js"));
        assert!(!names_file("index.html"));
        assert!(!names_file("settings")); // client-side route → app shell is fine
    }

    #[test]
    fn maps_paths_safely() {
        assert_eq!(asset_path("/").as_deref(), Some("index.html"));
        assert_eq!(asset_path("/?x=1").as_deref(), Some("index.html"));
        assert_eq!(asset_path("/assets/index-abc.js").as_deref(), Some("assets/index-abc.js"));
        assert_eq!(asset_path("/../secret.txt"), None);
        assert_eq!(asset_path("/assets/../../x"), None);
    }
}
