//! Is the NATS server running? The program does not open its editor before it is.
//!
//! The question goes to the server's monitoring page (GET http://<server>:8222/varz, NATS option `-m 8222`),
//! like the LabVIEW controller does. `[nats] monitor_url` gives another address; empty = no check.

use std::time::Duration;

const TIMEOUT: Duration = Duration::from_millis(1000);

/// The monitoring pages of `[nats] url` when the INI gives none: port 8222 of every server.
pub fn default_urls(nats_url: &str) -> Vec<String> {
    nats_url.split(',').filter_map(|u| {
        let rest = u.trim().split_once("://").map_or(u.trim(), |(_, r)| r);
        let rest = rest.rsplit_once('@').map_or(rest, |(_, r)| r); // user:password@
        let rest = rest.split('/').next().unwrap_or("");
        let host = if rest.starts_with('[') { rest.split_inclusive(']').next().unwrap_or("") } else { rest.split(':').next().unwrap_or("") };
        (!host.is_empty()).then(|| format!("http://{host}:8222/varz"))
    }).collect()
}

fn ask(url: &str) -> Result<serde_json::Value, String> {
    // never through a proxy: the server is on this PC or the bench's network
    let agent = ureq::AgentBuilder::new().timeout_connect(TIMEOUT).timeout(TIMEOUT).try_proxy_from_env(false).build();
    match agent.get(url).call() {
        Ok(r) if r.status() == 200 => Ok(r.into_json().unwrap_or(serde_json::Value::Null)),
        Ok(r) => Err(format!("HTTP {}", r.status())),
        Err(ureq::Error::Status(code, _)) => Err(format!("HTTP {code}")),
        Err(ureq::Error::Transport(t)) => Err(t.to_string()),
    }
}

/// `{required, alive, url, version, error}`; one of several servers is enough. Blocks up to a second per server.
pub fn check(urls: &[String]) -> serde_json::Value {
    let mut error = String::new();
    for url in urls {
        match ask(url) {
            Ok(v) => return serde_json::json!({ "required": true, "alive": true, "url": url, "version": v["version"] }),
            Err(e) => error = e,
        }
    }
    serde_json::json!({ "required": !urls.is_empty(), "alive": urls.is_empty(), "url": urls.join(", "), "error": error })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monitoring_page_of_each_server() {
        assert_eq!(default_urls("nats://127.0.0.1:4222"), ["http://127.0.0.1:8222/varz"]);
        assert_eq!(default_urls("nats://me:pw@bench-pc:4222, tls://backup,[::1]:4222"),
            ["http://bench-pc:8222/varz", "http://backup:8222/varz", "http://[::1]:8222/varz"]);
    }

    fn server(status: u16, body: &'static str) -> String {
        let s = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let url = format!("http://{}/varz", s.server_addr());
        std::thread::spawn(move || for r in s.incoming_requests() { let _ = r.respond(tiny_http::Response::from_string(body).with_status_code(status)); });
        url
    }

    #[test]
    fn alive_only_with_a_200() {
        let (up, broken) = (server(200, r#"{"version":"2.10.7"}"#), server(503, ""));
        let closed = { let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap(); format!("http://{}/varz", l.local_addr().unwrap()) };
        let v = check(std::slice::from_ref(&up));
        assert_eq!((v["alive"].as_bool(), v["version"].as_str()), (Some(true), Some("2.10.7")));
        for bad in [&broken, &closed] {
            let v = check(std::slice::from_ref(bad));
            assert_eq!((v["required"].as_bool(), v["alive"].as_bool()), (Some(true), Some(false)), "{v}");
            assert!(!v["error"].as_str().unwrap().is_empty());
        }
        assert_eq!(check(&[closed, up])["alive"], true, "one of several is enough");
        let off = check(&[]);
        assert_eq!((off["required"].as_bool(), off["alive"].as_bool()), (Some(false), Some(true)));
    }
}
