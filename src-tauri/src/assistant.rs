//! The bench's own Assistant entries: `[app] assistant_kb` (default `assistant_kb.json` next to the INI).
//! Read-only; the UI merges them with the built-in knowledge base. A missing file is normal.

use std::path::Path;

/// Largest file read (a knowledge base of a few hundred entries is well below it).
pub const MAX_BYTES: u64 = 4 * 1024 * 1024;

/// `{"path": "<absolute path>", "text": "<file>" | null, "error": "<why not read>" | null}`
pub fn load(path: &Path) -> serde_json::Value {
    let shown = path.display().to_string();
    let (text, error) = match std::fs::metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (None, None),
        Err(e) => (None, Some(format!("Cannot read {shown}: {e}"))),
        Ok(m) if !m.is_file() => (None, Some(format!("{shown} is not a file"))),
        Ok(m) if m.len() > MAX_BYTES => (None, Some(format!("{shown} is larger than {} MB", MAX_BYTES / 1024 / 1024))),
        Ok(_) => match std::fs::read(path) {
            Ok(bytes) => {
                let t = String::from_utf8_lossy(&bytes);
                (Some(t.strip_prefix('\u{feff}').unwrap_or(&t).to_string()), None)
            }
            Err(e) => (None, Some(format!("Cannot read {shown}: {e}"))),
        },
    };
    serde_json::json!({ "path": shown, "text": text, "error": error })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_file_is_not_an_error_and_a_file_is_read_without_bom() {
        let dir = std::env::temp_dir().join(format!("vs-assistant-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("assistant_kb.json");
        let v = load(&p);
        assert!(v["text"].is_null() && v["error"].is_null(), "{v}");
        std::fs::write(&p, "\u{feff}{\"entries\":[]}").unwrap();
        assert_eq!(load(&p)["text"], "{\"entries\":[]}");
        assert!(load(&dir)["error"].as_str().unwrap().contains("not a file"));
        std::fs::remove_dir_all(&dir).ok();
    }
}
