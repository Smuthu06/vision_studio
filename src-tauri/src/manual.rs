//! Help › User manual: the manuals, opened in the default web browser.
//!
//! They live in `[app] manual_dir` (default `manual` next to the INI file; the build scripts copy
//! `docs/user manual/html/` there): `<code>.html` per language plus `images/` and `fonts/`.
//! Serving a page fills in this installation's values – the application name, subtitle and logo
//! (branding.ini), the program / INI file name (the exe's name) and the NATS topic prefix (INI) –
//! so the manual reads like the program the user has. An installation with only the older PDFs
//! still gets those.
//!
//! * Desktop mode: a loopback-only HTTP server (started on first use, random port) serves the
//!   manuals, and the default browser is pointed at it. Opening the PDF file itself would
//!   start the default *PDF* program instead, which isn't necessarily a browser.
//! * Web mode: the web server serves `GET /api/manual/<code>` and the page opens a new tab.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tiny_http::{Header, Method, Response, Server, StatusCode};

/// Language code → PDF file name. Keep in step with `MANUALS` in src/platform.ts
/// (a unit test there checks both lists and the files in docs/user manual).
pub const MANUALS: &[(&str, &str)] = &[
    ("en", "Vision_Studio_User_Manual_EN.pdf"),
    ("zh-CN", "Vision_Studio_User_Manual_ZH-CN.pdf"),
    ("de", "Vision_Studio_Benutzerhandbuch_DE.pdf"),
    ("pt-BR", "Vision_Studio_Manual_do_Usuario_PT-BR.pdf"),
    ("es-MX", "Vision_Studio_Manual_de_Usuario_ES-MX.pdf"),
];

pub fn file_name(code: &str) -> Option<&'static str> {
    MANUALS.iter().find(|(c, _)| *c == code).map(|(_, f)| *f)
}

/// The token in each HTML manual that the program's values replace (see docs/user manual/source/build.py).
pub const FILL_TOKEN: &str = "/*VS_BRANDING*/null";

/// This installation's values for the manuals: `{"name","subtitle","icon","exe","topic","branded"}`.
pub fn fill_json(name: &str, subtitle: &str, icon: Option<&str>, exe: &str, topic: &str) -> String {
    let branded = name != crate::branding::DEFAULT_NAME || subtitle != crate::branding::DEFAULT_SUBTITLE || icon.is_some();
    serde_json::json!({ "name": name, "subtitle": subtitle, "icon": icon, "exe": exe, "topic": topic, "branded": branded })
        .to_string()
        .replace("</", "<\\/") // never ends the <script> it sits in
}

pub struct Manuals {
    dir: PathBuf,
    /// fill_json(...) of this installation; None = the defaults stay.
    fill: Option<String>,
    /// Port of the desktop mode's loopback server, once started.
    port: Mutex<Option<u16>>,
}

impl Manuals {
    /// The manuals as built (default name, logo and topic); the program uses `with_fill`.
    #[cfg_attr(not(test), allow(dead_code))]
    pub fn new(dir: PathBuf) -> Self {
        Manuals { dir, fill: None, port: Mutex::new(None) }
    }

    pub fn with_fill(dir: PathBuf, fill: String) -> Self {
        Manuals { dir, fill: Some(fill), port: Mutex::new(None) }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Path of the manual for `code` (the HTML manual, else the PDF), or a message for the user.
    pub fn path(&self, code: &str) -> Result<PathBuf, String> {
        let name = file_name(code).ok_or_else(|| format!("There is no user manual for the language '{code}'"))?;
        let html = self.dir.join(format!("{code}.html"));
        if html.is_file() {
            return Ok(html);
        }
        let path = self.dir.join(name);
        if path.is_file() {
            Ok(path)
        } else {
            Err(format!("The user manual {code}.html ({name}) is not installed. Expected it in {} ([app] manual_dir in the INI file).",
                self.dir.display()))
        }
    }

    /// A file of the HTML manuals: images/<name> or fonts/<name> (plain names only).
    fn asset(&self, rest: &str) -> Option<(PathBuf, &'static str)> {
        let (folder, name) = rest.split_once('/')?;
        if !matches!(folder, "images" | "fonts") || name.is_empty() || name.starts_with('.')
            || !name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')) {
            return None;
        }
        let mime = match name.rsplit('.').next()?.to_ascii_lowercase().as_str() {
            "jpg" | "jpeg" => "image/jpeg",
            "png" => "image/png",
            "woff2" => "font/woff2",
            _ => return None,
        };
        let path = self.dir.join(folder).join(name);
        path.is_file().then_some((path, mime))
    }

    /// Desktop mode: open the manual in the default browser.
    pub fn open_in_browser(self: &Arc<Self>, code: &str) -> Result<(), String> {
        self.path(code)?;
        let port = {
            let mut port = self.port.lock().map_err(|_| "The user manual server failed")?;
            match *port {
                Some(p) => p,
                None => *port.insert(self.start_server()?),
            }
        };
        open::that_detached(format!("http://127.0.0.1:{port}/manual/{code}"))
            .map_err(|e| format!("Could not open the default browser: {e}"))
    }

    fn start_server(self: &Arc<Self>) -> Result<u16, String> {
        let me = Arc::clone(self);
        let server = Server::http("127.0.0.1:0").map_err(|e| format!("Could not serve the user manual: {e}"))?;
        let port = server.server_addr().to_ip().map(|a| a.port()).ok_or("Could not serve the user manual")?;
        std::thread::Builder::new()
            .name("vision-studio-manual".into())
            .spawn(move || {
                for request in server.incoming_requests() {
                    let path = request.url().split('?').next().unwrap_or("").to_string();
                    let code = path.strip_prefix("/manual/").map(str::to_string); // <code>, images/…, fonts/…
                    let response = match (request.method(), code) {
                        (Method::Get | Method::Head, Some(code)) => me.response(&code, request.method() == &Method::Head),
                        _ => text_response(404, "Not found"),
                    };
                    let _ = request.respond(response);
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(port)
    }

    /// `rest` = a language code (the manual, with this installation's values filled in) or an
    /// images/ or fonts/ file of the HTML manuals. A missing manual gives a short HTML page that says so.
    pub fn response(&self, rest: &str, head_only: bool) -> Response<std::io::Cursor<Vec<u8>>> {
        let body = |b: Vec<u8>| if head_only { Vec::new() } else { b };
        if rest.contains('/') {
            return match self.asset(rest).and_then(|(p, mime)| std::fs::read(p).ok().map(|b| (b, mime))) {
                Some((bytes, mime)) => Response::from_data(body(bytes))
                    .with_header(header("Content-Type", mime))
                    .with_header(header("Cache-Control", "max-age=3600"))
                    .with_header(header("X-Content-Type-Options", "nosniff")),
                None => text_response(404, "Not found"),
            };
        }
        let code = rest;
        let result = self.path(code).and_then(|p| std::fs::read(&p).map(|b| (p, b)).map_err(|e| format!("Could not read {}: {e}", rest)));
        if let Ok((p, bytes)) = &result {
            if p.extension().is_some_and(|e| e == "html") {
                let mut page = String::from_utf8_lossy(bytes).into_owned();
                if let Some(fill) = &self.fill {
                    page = page.replacen(FILL_TOKEN, fill, 1);
                }
                return Response::from_data(body(page.into_bytes()))
                    .with_header(header("Content-Type", "text/html; charset=utf-8"))
                    .with_header(header("Cache-Control", "no-cache"))
                    .with_header(header("X-Content-Type-Options", "nosniff"));
            }
        }
        match result.map(|(_, b)| b) {
            Ok(bytes) => {
                let name = file_name(code).unwrap_or("manual.pdf");
                Response::from_data(if head_only { Vec::new() } else { bytes })
                    .with_header(header("Content-Type", "application/pdf"))
                    .with_header(header("Content-Disposition", &format!("inline; filename=\"{name}\"")))
                    .with_header(header("Cache-Control", "no-cache"))
                    .with_header(header("X-Content-Type-Options", "nosniff"))
            }
            Err(message) => {
                let page = format!("<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>User manual not found</title></head>\
                    <body style=\"font-family:sans-serif;margin:3em;max-width:44em\"><h2>Vision Studio – user manual not found</h2><p>{}</p></body></html>",
                    escape(&message));
                Response::from_data(if head_only { Vec::new() } else { page.into_bytes() })
                    .with_header(header("Content-Type", "text/html; charset=utf-8"))
                    .with_status_code(StatusCode(404))
            }
        }
    }
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).expect("valid header")
}

fn text_response(status: u16, text: &str) -> Response<std::io::Cursor<Vec<u8>>> {
    Response::from_data(text.as_bytes().to_vec()).with_status_code(StatusCode(status))
}

fn escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_languages_map_to_files() {
        assert_eq!(file_name("de"), Some("Vision_Studio_Benutzerhandbuch_DE.pdf"));
        assert_eq!(file_name("../secret"), None);
        assert_eq!(file_name("Vision_Studio_User_Manual_EN.pdf"), None);
    }

    #[test]
    fn html_manual_gets_this_installations_values() {
        let dir = std::env::temp_dir().join(format!("vs-manual-html-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("images")).unwrap();
        std::fs::write(dir.join("en.html"), format!("<script id=\"vs-branding\" type=\"application/json\">{FILL_TOKEN}</script><img src=\"images/a.jpg\">")).unwrap();
        std::fs::write(dir.join("images").join("a.jpg"), b"jpeg").unwrap();
        let fill = fill_json("CTP </script>", "", Some("data:image/png;base64,AA"), "CTP_UI", "ctp");
        assert!(!fill.contains("</"), "{fill}");
        let v: serde_json::Value = serde_json::from_str(&fill.replace("<\\/", "</")).unwrap();
        assert_eq!((v["exe"].as_str(), v["topic"].as_str(), v["branded"].as_bool()), (Some("CTP_UI"), Some("ctp"), Some(true)));
        let m = Manuals::with_fill(dir.clone(), fill.clone());
        let r = m.response("en", false);
        assert_eq!(r.status_code(), StatusCode(200));
        let page = String::from_utf8(r.into_reader().into_inner()).unwrap();
        assert!(page.contains(&fill) && !page.contains(FILL_TOKEN), "{page}");
        assert_eq!(m.response("images/a.jpg", false).status_code(), StatusCode(200));
        for bad in ["images/../en.html", "images/", "other/a.jpg", "images/a.exe", "fonts/.x.woff2"] {
            assert_eq!(m.response(bad, false).status_code(), StatusCode(404), "{bad}");
        }
        // the defaults: nothing filled in
        assert!(!fill_json("Vision Studio", "Camera Configuration Editor", None, "VisionStudio", "vision").contains("\"branded\":true"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn reports_a_missing_manual_with_its_folder() {
        let dir = std::env::temp_dir().join(format!("vs-manual-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let m = Manuals::new(dir.clone());
        let err = m.path("en").unwrap_err();
        assert!(err.contains("en.html") && err.contains("Vision_Studio_User_Manual_EN.pdf") && err.contains("manual_dir"), "{err}");
        assert_eq!(m.response("en", false).status_code(), StatusCode(404));

        std::fs::write(dir.join("Vision_Studio_User_Manual_EN.pdf"), b"%PDF-1.7 test").unwrap();
        assert_eq!(m.path("en").unwrap(), dir.join("Vision_Studio_User_Manual_EN.pdf"));
        let r = m.response("en", false);
        assert_eq!(r.status_code(), StatusCode(200));
        assert_eq!(r.data_length(), Some(13));
        assert_eq!(m.response("xx", false).status_code(), StatusCode(404));
        std::fs::remove_dir_all(&dir).ok();
    }

    /// Desktop mode end to end: the loopback server serves the PDF and the "browser" is started
    /// with its address. A stand-in xdg-open records the address instead of opening a browser.
    #[cfg(target_os = "linux")]
    #[test]
    fn opens_the_manual_in_the_default_browser() {
        use std::io::Read;
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("vs-manual-open-{}", std::process::id()));
        let bin = dir.join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(dir.join("Vision_Studio_User_Manual_ZH-CN.pdf"), b"%PDF-1.7 zh").unwrap();
        let log = dir.join("opened.txt");
        let opener = bin.join("xdg-open");
        std::fs::write(&opener, format!("#!/bin/sh\necho \"$1\" > '{}'\n", log.display())).unwrap();
        std::fs::set_permissions(&opener, std::fs::Permissions::from_mode(0o755)).unwrap();
        let path = format!("{}:{}", bin.display(), std::env::var("PATH").unwrap_or_default());
        // SAFETY: no other test reads or writes the environment.
        #[allow(unused_unsafe)]
        unsafe { std::env::set_var("PATH", path) };

        let m = Arc::new(Manuals::new(dir.clone()));
        assert!(m.open_in_browser("de").unwrap_err().contains("not installed"));
        m.open_in_browser("zh-CN").unwrap();
        let mut url = String::new();
        for _ in 0..50 {
            url = std::fs::read_to_string(&log).unwrap_or_default().trim().to_string();
            if !url.is_empty() { break; }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        assert!(url.starts_with("http://127.0.0.1:") && url.ends_with("/manual/zh-CN"), "{url}");

        let addr = url.trim_start_matches("http://").split('/').next().unwrap().to_string();
        let mut s = std::net::TcpStream::connect(&addr).unwrap();
        std::io::Write::write_all(&mut s, b"GET /manual/zh-CN HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
        let mut reply = String::new();
        s.read_to_string(&mut reply).unwrap();
        assert!(reply.starts_with("HTTP/1.0 200") && reply.contains("application/pdf") && reply.ends_with("%PDF-1.7 zh"), "{reply}");

        // a second manual reuses the same server
        std::fs::remove_file(&log).ok();
        std::fs::write(dir.join("Vision_Studio_User_Manual_EN.pdf"), b"%PDF en").unwrap();
        m.open_in_browser("en").unwrap();
        for _ in 0..50 {
            if log.exists() { break; }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        let again = std::fs::read_to_string(&log).unwrap();
        assert!(again.trim().starts_with(&format!("http://{addr}/manual/en")), "{again}");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn the_repository_has_every_manual() {
        let docs = Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/user manual");
        for (code, name) in MANUALS {
            assert!(docs.join(name).is_file(), "missing manual for {code}: {name}");
            // the HTML manual Help opens: built by docs/user manual/source/build.py, with the fill-in token
            let html = std::fs::read_to_string(docs.join("html").join(format!("{code}.html"))).unwrap_or_default();
            assert!(html.contains(FILL_TOKEN) && html.contains("data-vs=\"topic\"") && html.contains("images/logo.png"),
                "docs/user manual/html/{code}.html missing or not built: run build.py --html");
        }
        assert!(docs.join("html/images/logo.png").is_file() && docs.join("html/fonts").is_dir());
    }
}
