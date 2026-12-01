//! NATS request/reply towards the vision backend.
//!
//! Start (tester configurations) sends the complete tester JSON as a request on
//! `vision.loadTesterConfig` and shows the reply. The connection is opened on the first request
//! and reused; after a failure the next request connects again. Used by the desktop window
//! (Tauri command `nats_request`) and the web mode (`POST /api/nats/request`, local only).

use serde::Serialize;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

/// Subjects the editor may send to (the web endpoint accepts nothing else).
pub const ALLOWED_SUBJECTS: &[&str] = &["vision.loadTesterConfig"];

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Reply {
    pub subject: String,
    /// The reply payload as text (UTF-8, lossy).
    pub payload: String,
    pub elapsed_ms: u64,
    pub server: String,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Failure {
    /// connect | timeout | noResponders | request | subject
    pub kind: &'static str,
    pub message: String,
    pub server: String,
}

pub struct Nats {
    url: String,
    timeout: Duration,
    client: Mutex<Option<async_nats::Client>>,
}

impl Nats {
    pub fn new(url: &str, timeout_ms: u64) -> Self {
        Nats { url: url.to_string(), timeout: Duration::from_millis(timeout_ms), client: Mutex::new(None) }
    }

    pub fn url(&self) -> &str {
        &self.url
    }

    pub fn timeout_ms(&self) -> u64 {
        self.timeout.as_millis() as u64
    }

    fn fail(&self, kind: &'static str, message: impl Into<String>) -> Failure {
        Failure { kind, message: message.into(), server: self.url.clone() }
    }

    async fn connect(&self) -> Result<async_nats::Client, Failure> {
        let mut guard = self.client.lock().await;
        if let Some(c) = guard.as_ref() {
            if c.connection_state() == async_nats::connection::State::Connected {
                return Ok(c.clone());
            }
        }
        let opts = async_nats::ConnectOptions::new()
            .name("Vision Studio")
            .connection_timeout(self.timeout.min(Duration::from_secs(5)))
            .request_timeout(Some(self.timeout))
            .retry_on_initial_connect();
        // retry_on_initial_connect makes connect() return at once; wait for the real connection
        let client = tokio::time::timeout(self.timeout, async {
            let c = opts.connect(self.url.as_str()).await?;
            c.flush().await.map_err(|e| std::io::Error::other(e.to_string()))?;
            Ok::<_, Box<dyn std::error::Error + Send + Sync>>(c)
        })
        .await
        .map_err(|_| self.fail("connect", format!("can't reach the NATS server at {} (no answer within {} ms)", self.url, self.timeout_ms())))?
        .map_err(|e| self.fail("connect", format!("can't connect to the NATS server at {}: {e}", self.url)))?;
        *guard = Some(client.clone());
        Ok(client)
    }

    /// Request/reply: waits for the first reply on `subject`.
    pub async fn request(&self, subject: &str, payload: Vec<u8>) -> Result<Reply, Failure> {
        if !ALLOWED_SUBJECTS.contains(&subject) {
            return Err(self.fail("subject", format!("subject '{subject}' is not allowed")));
        }
        let client = self.connect().await?;
        let started = Instant::now();
        let result = tokio::time::timeout(self.timeout, client.request(subject.to_string(), payload.into())).await;
        let elapsed_ms = started.elapsed().as_millis() as u64;
        match result {
            Err(_) => Err(self.fail("timeout", format!("no reply on {subject} within {} ms", self.timeout_ms()))),
            Ok(Err(e)) => {
                use async_nats::RequestErrorKind as K;
                let (kind, msg) = match e.kind() {
                    K::NoResponders => ("noResponders", format!("nothing is listening on {subject} – is the vision backend running?")),
                    K::TimedOut => ("timeout", format!("no reply on {subject} within {} ms", self.timeout_ms())),
                    K::Other => ("request", format!("request on {subject} failed: {e}")),
                };
                if kind == "request" {
                    *self.client.lock().await = None; // connect again next time
                }
                Err(self.fail(kind, msg))
            }
            Ok(Ok(msg)) => Ok(Reply {
                subject: subject.to_string(),
                payload: String::from_utf8_lossy(&msg.payload).into_owned(),
                elapsed_ms,
                server: self.url.clone(),
            }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_other_subjects() {
        let n = Nats::new("nats://127.0.0.1:1", 200);
        let r = tauri::async_runtime::block_on(n.request("vision.other", b"{}".to_vec()));
        assert_eq!(r.unwrap_err().kind, "subject");
    }

    #[test]
    fn reports_an_unreachable_server() {
        let n = Nats::new("nats://127.0.0.1:1", 300);
        let r = tauri::async_runtime::block_on(n.request("vision.loadTesterConfig", b"{}".to_vec()));
        let e = r.unwrap_err();
        assert_eq!(e.kind, "connect", "{e:?}");
        assert!(e.message.contains("127.0.0.1:1"), "{}", e.message);
    }
}
