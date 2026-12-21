//! NATS towards the vision backend.
//!
//! * Request/reply: Start sends the complete tester JSON on `vision.loadTesterConfig`; the Run
//!   mode controls send their commands (connect, logging, monitoring, pulse). Desktop: Tauri
//!   command `nats_request`; web mode: `POST /api/nats/request` (local only).
//! * Subscriptions: the frame information on `vision.frameInfo.<cameraModel>.<channel>`. The
//!   backend publishes it for every frame; a subscription keeps the latest message per subject
//!   and hands them over at most every 100 ms, so the editor redraws ≤ 10 times a second however
//!   fast the cameras run. Desktop: `nats_subscribe` + `nats-messages` events; web mode:
//!   `GET /api/nats/subscribe?subject=…` (server-sent events, local only).
//!
//! The connection is opened on first use and reused; after a failure it is opened again.
//!
//! Topic prefix: the editor names every subject with the first token `vision`; the INI's
//! `[Topic Name] topic` replaces that token on the wire (`xyz.channel.connect`), and received
//! subjects are mapped back. The allow-lists below are therefore written with `vision`.

use futures_util::StreamExt;
use serde::Serialize;
use std::collections::BTreeMap;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

/// Subjects the editor may send requests to (anything else is refused).
/// Keep in step with TOPIC in src/core/vision.ts (unit-tested there).
pub const ALLOWED_SUBJECTS: &[&str] = &[
    "vision.loadTesterConfig",
    "vision.channel.connect",
    "vision.logging.startStop",
    "vision.logging.pauseResume",
    "vision.channel.i2cCheck",
    "vision.start.pulse",
    "vision.stop.pulse",
    "vision.set.pulse.configuration",
    "vision.channel.getFirstFrame",
    "vision.channel.getVoltage",
    "vision.channel.getCurrent",
    "vision.channel.sendI2CFile",
    "vision.channel.sendI2C",
    "vision.channel.powerEnable",
    "vision.channel.powerDisable",
    "vision.measurements.query_measurements",
    "vision.channel.frameGrab",
    "vision.image.refresh", "vision.show.imageDisplay",
    "vision.image.getELInfo",
    "vision.image.saveEL",
    "vision.healthCheck",
    "vision.stop",
    "vision.close",
    "vision.channel.flashFW",
    "vision.errorInfo.frameErrorMonitoring",
    "vision.channel.fusaCheck",
    "vision.faultInjection.setEmbeddedLineFault",
    "vision.faultInjection.setI2CFault",
    "vision.channel.selection",
];

/// Camera flashing progress: vision.cameraflash.progress and vision.cameraflash.complete.
pub const FLASH_SUBJECT: &str = "vision.cameraflash.*";

/// Subscriptions are allowed on vision.frameInfo.<cameraModel>.<channel or *> and on
/// vision.cameraflash.* only.
pub fn subscription_allowed(subject: &str) -> bool {
    if subject == FLASH_SUBJECT {
        return true;
    }
    let t: Vec<&str> = subject.split('.').collect();
    t.len() == 4
        && t[0] == "vision"
        && t[1] == "frameInfo"
        && t[2..].iter().all(|x| !x.is_empty() && !x.contains(|c: char| c.is_whitespace() || c == '>'))
        && !t[2].contains('*')
}

/// A received message (payload as UTF-8 text, lossy).
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Msg {
    pub subject: String,
    pub payload: String,
}

/// What a subscription reports.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SubEvent {
    /// Subscribed (again, after a reconnect).
    Listening,
    /// Can't subscribe right now; tries again every 2 s.
    Error { message: String },
    /// The latest message of each subject since the last batch.
    Messages { messages: Vec<Msg> },
    /// Nothing happened for 15 s (lets web mode notice a closed browser tab).
    Ping,
}

pub const BATCH_EVERY: Duration = Duration::from_millis(100);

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

/// The first token of every subject as the editor writes it; replaced by the INI's topic prefix.
pub const LOGICAL_PREFIX: &str = "vision";

/// A valid topic prefix: one NATS token (letters, digits, `-`, `_`).
pub fn valid_prefix(p: &str) -> bool {
    !p.is_empty() && p.len() <= 64 && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// `vision.channel.connect` → `<prefix>.channel.connect` (other subjects unchanged).
pub fn to_wire(prefix: &str, subject: &str) -> String {
    match subject.split_once('.') {
        Some((LOGICAL_PREFIX, rest)) => format!("{prefix}.{rest}"),
        _ => subject.to_string(),
    }
}

/// `<prefix>.frameInfo.x.y` → `vision.frameInfo.x.y` (other subjects unchanged).
pub fn from_wire(prefix: &str, subject: &str) -> String {
    match subject.split_once('.') {
        Some((first, rest)) if first == prefix => format!("{LOGICAL_PREFIX}.{rest}"),
        _ => subject.to_string(),
    }
}

pub struct Nats {
    url: String,
    timeout: Duration,
    prefix: String,
    client: Mutex<Option<async_nats::Client>>,
}

impl Nats {
    pub fn new(url: &str, timeout_ms: u64, prefix: &str) -> Self {
        let prefix = if valid_prefix(prefix) { prefix } else { LOGICAL_PREFIX };
        Nats { url: url.to_string(), timeout: Duration::from_millis(timeout_ms), prefix: prefix.to_string(), client: Mutex::new(None) }
    }

    /// The first token of every subject on the wire (INI `[Topic Name] topic`).
    pub fn prefix(&self) -> &str {
        &self.prefix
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
        let subject = &to_wire(&self.prefix, subject);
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

impl Nats {
    /// Runs a subscription until `sink` returns false (the receiver is gone).
    pub async fn subscribe_loop(&self, subject: &str, mut sink: impl FnMut(SubEvent) -> bool) {
        if !subscription_allowed(subject) {
            sink(SubEvent::Error { message: format!("subject '{subject}' is not allowed") });
            return;
        }
        let subject = &to_wire(&self.prefix, subject);
        loop {
            let sub = match self.connect().await {
                Err(f) => Err(f.message),
                Ok(client) => client.subscribe(subject.to_string()).await
                    .map_err(|e| format!("can't subscribe to {subject}: {e}")),
            };
            let mut sub = match sub {
                Err(message) => {
                    if !sink(SubEvent::Error { message }) {
                        return;
                    }
                    *self.client.lock().await = None;
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    continue;
                }
                Ok(s) => s,
            };
            if !sink(SubEvent::Listening) {
                return;
            }
            let mut latest: BTreeMap<String, String> = BTreeMap::new();
            let mut tick = tokio::time::interval(BATCH_EVERY);
            let mut quiet = 0u32;
            loop {
                tokio::select! {
                    m = sub.next() => match m {
                        Some(m) => { latest.insert(from_wire(&self.prefix, &m.subject), String::from_utf8_lossy(&m.payload).into_owned()); }
                        None => break, // connection closed for good: subscribe again
                    },
                    _ = tick.tick() => {
                        let event = if !latest.is_empty() {
                            quiet = 0;
                            let messages = std::mem::take(&mut latest).into_iter().map(|(subject, payload)| Msg { subject, payload }).collect();
                            Some(SubEvent::Messages { messages })
                        } else {
                            quiet += 1;
                            quiet.is_multiple_of(150).then_some(SubEvent::Ping)
                        };
                        if let Some(e) = event {
                            if !sink(e) {
                                let _ = sub.unsubscribe().await;
                                return;
                            }
                        }
                    }
                }
            }
            if !sink(SubEvent::Error { message: "the connection to the NATS server was closed".into() }) {
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn swaps_the_topic_prefix_on_the_wire() {
        assert_eq!(to_wire("xyz", "vision.channel.connect"), "xyz.channel.connect");
        assert_eq!(to_wire("vision", "vision.channel.connect"), "vision.channel.connect");
        assert_eq!(to_wire("xyz", "vision.frameInfo.cam.*"), "xyz.frameInfo.cam.*");
        assert_eq!(to_wire("xyz", "visionx.a"), "visionx.a");
        assert_eq!(from_wire("xyz", "xyz.frameInfo.cam.front"), "vision.frameInfo.cam.front");
        assert_eq!(from_wire("xyz", "other.frameInfo.cam.front"), "other.frameInfo.cam.front");
        assert!(valid_prefix("lab_2-vision") && !valid_prefix("") && !valid_prefix("a.b") && !valid_prefix("a b") && !valid_prefix("*"));
        assert_eq!(Nats::new("nats://x", 100, "a.b").prefix(), "vision", "an invalid prefix falls back to vision");
        assert_eq!(Nats::new("nats://x", 100, "xyz").prefix(), "xyz");
    }

    #[test]
    fn refuses_other_subjects() {
        let n = Nats::new("nats://127.0.0.1:1", 200, "vision");
        let r = tauri::async_runtime::block_on(n.request("vision.other", b"{}".to_vec()));
        assert_eq!(r.unwrap_err().kind, "subject");
    }

    #[test]
    fn allows_frame_info_subscriptions_only() {
        assert!(subscription_allowed("vision.frameInfo.sample.*"));
        assert!(subscription_allowed("vision.frameInfo.sample.front"));
        assert!(!subscription_allowed("vision.frameInfo.*.*"));
        assert!(!subscription_allowed("vision.frameInfo.>"));
        assert!(!subscription_allowed("vision.frameInfo.sample.front.extra"));
        assert!(!subscription_allowed("vision.channel.connect"));
        assert!(subscription_allowed("vision.cameraflash.*"));
        assert!(!subscription_allowed("vision.cameraflash.>"));
        assert!(!subscription_allowed("vision.*"));
        assert!(!subscription_allowed("vision.frameInfo.my camera.*"));
    }

    #[test]
    fn a_subscription_reports_an_unreachable_server_and_stops_when_asked() {
        let n = Nats::new("nats://127.0.0.1:1", 300, "vision");
        let mut seen = Vec::new();
        tauri::async_runtime::block_on(n.subscribe_loop("vision.frameInfo.sample.*", |e| { seen.push(e); false }));
        assert!(matches!(&seen[..], [SubEvent::Error { message }] if message.contains("127.0.0.1:1")), "{seen:?}");
        let mut seen = Vec::new();
        tauri::async_runtime::block_on(n.subscribe_loop("vision.other.x.y", |e| { seen.push(e); true }));
        assert!(matches!(&seen[..], [SubEvent::Error { message }] if message.contains("not allowed")), "{seen:?}");
    }

    #[test]
    fn reports_an_unreachable_server() {
        let n = Nats::new("nats://127.0.0.1:1", 300, "vision");
        let r = tauri::async_runtime::block_on(n.request("vision.loadTesterConfig", b"{}".to_vec()));
        let e = r.unwrap_err();
        assert_eq!(e.kind, "connect", "{e:?}");
        assert!(e.message.contains("127.0.0.1:1"), "{}", e.message);
    }
}
