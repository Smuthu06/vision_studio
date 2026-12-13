//! Web mode: exit when the last browser tab is closed (`[web] exit_when_closed`, default true).
//!
//! Every tab of the editor keeps `GET /api/presence` open (server-sent events). The server writes a
//! ping every [`PING`]; when the tab is closed the write fails and the tab is no longer counted.
//! Server-side pings keep working for hidden tabs, which browsers slow down. When no tab has
//! been open for [`GRACE`] (a reload reconnects well within it), the program exits like tray
//! Quit (which also sends `vision.close` to the backend). Before the first tab connects it never
//! exits: `open_browser = false` keeps it waiting for one.

use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const PING: Duration = Duration::from_secs(2);
pub const GRACE: Duration = Duration::from_secs(10);

#[derive(Default)]
struct State {
    open: usize,
    ever: bool,
    empty_since: Option<Instant>,
}

#[derive(Default)]
pub struct Presence {
    state: Mutex<State>,
}

/// A connected tab; dropping it (the stream ended) counts the tab as closed.
pub struct Tab(Arc<Presence>);

impl Drop for Tab {
    fn drop(&mut self) {
        let mut s = self.0.state.lock().unwrap();
        s.open = s.open.saturating_sub(1);
        if s.open == 0 {
            s.empty_since = Some(Instant::now());
        }
    }
}

impl Presence {
    pub fn open(self: &Arc<Self>) -> Tab {
        let mut s = self.state.lock().unwrap();
        s.open += 1;
        s.ever = true;
        s.empty_since = None;
        Tab(self.clone())
    }

    #[cfg(test)]
    pub fn tabs(&self) -> usize {
        self.state.lock().unwrap().open
    }

    /// True when a tab has been open and none has been for `grace`.
    pub fn all_closed_for(&self, grace: Duration, now: Instant) -> bool {
        let s = self.state.lock().unwrap();
        s.ever && s.open == 0 && s.empty_since.is_some_and(|t| now.duration_since(t) >= grace)
    }

    /// Keeps the stream of one tab open until the tab goes away (a write fails).
    pub fn serve_tab(self: &Arc<Self>, mut w: Box<dyn Write + Send>) {
        let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nCache-Control: no-cache\r\n\
                    X-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
        if w.write_all(head.as_bytes()).and_then(|_| w.write_all(b"retry: 1000\n\n")).and_then(|_| w.flush()).is_err() {
            return;
        }
        let _tab = self.open();
        while w.write_all(b": ping\n\n").and_then(|_| w.flush()).is_ok() {
            std::thread::sleep(PING);
        }
    }

    /// Exits the program (`exit`) once every tab has been closed for [`GRACE`].
    pub fn watch(self: &Arc<Self>, exit: impl Fn() + Send + 'static) {
        let me = self.clone();
        let _ = std::thread::Builder::new().name("vision-studio-presence".into()).spawn(move || loop {
            std::thread::sleep(Duration::from_millis(500));
            if me.all_closed_for(GRACE, Instant::now()) {
                eprintln!("Vision Studio: the last browser tab was closed – exiting ([web] exit_when_closed)");
                exit();
                return;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exits_only_after_a_tab_was_open_and_all_closed_for_the_grace_time() {
        let p = Arc::new(Presence::default());
        let t0 = Instant::now();
        assert!(!p.all_closed_for(GRACE, t0 + GRACE * 3), "never before the first tab");
        let a = p.open();
        let b = p.open();
        drop(a);
        assert_eq!(p.tabs(), 1);
        assert!(!p.all_closed_for(Duration::ZERO, Instant::now()), "one tab still open");
        drop(b);
        let closed = Instant::now();
        assert!(!p.all_closed_for(GRACE, closed + GRACE / 2), "a reload reconnects within the grace time");
        let c = p.open();                 // the reload
        assert!(!p.all_closed_for(GRACE, closed + GRACE * 2));
        drop(c);
        assert!(p.all_closed_for(GRACE, Instant::now() + GRACE));
    }

    #[test]
    fn a_closed_connection_ends_the_tab() {
        struct Broken(usize);
        impl Write for Broken {
            fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
                if self.0 == 0 { return Err(std::io::ErrorKind::BrokenPipe.into()); }
                self.0 -= 1;
                Ok(b.len())
            }
            fn flush(&mut self) -> std::io::Result<()> { Ok(()) }
        }
        let p = Arc::new(Presence::default());
        p.serve_tab(Box::new(Broken(3)));   // head, retry, one ping, then the tab is gone
        assert_eq!(p.tabs(), 0);
        assert!(p.all_closed_for(Duration::ZERO, Instant::now() + Duration::from_millis(1)));
    }
}
