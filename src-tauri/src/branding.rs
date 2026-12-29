//! Branding: the application's name, subtitle and icon, read from `branding.ini`.
//!
//! Lookup order (first file found wins):
//!   1. `--branding <path>` on the command line
//!   2. `<exe folder>/branding.ini`
//!   3. `<user config dir>/branding.ini`
//!   4. `<resource dir>/branding.ini`   (installed copy)
//!
//! ```ini
//! [branding]
//! name     = Vision Studio                 ; window title, header, tray, browser tab
//! subtitle = Camera Configuration Editor   ; second line of the header
//! icon     = branding/logo.png             ; PNG, ICO, SVG, JPG, GIF or WebP; relative to this file
//! ```
//!
//! Missing keys keep the built-in defaults. The window / taskbar / tray icon needs a PNG or ICO;
//! any of the formats is shown in the app (header, start screen, browser tab).

use std::path::{Path, PathBuf};

use base64::Engine;

pub const DEFAULT_NAME: &str = "Vision Studio";
pub const DEFAULT_SUBTITLE: &str = "Camera Configuration Editor";
pub const FILE_NAME: &str = "branding.ini";
/// Largest icon file accepted (it travels to the page as a data URL).
pub const MAX_ICON_BYTES: u64 = 2 * 1024 * 1024;
const MAX_NAME: usize = 60;

#[derive(Debug, Clone)]
pub struct Branding {
    pub name: String,
    pub subtitle: String,
    /// The icon file (resolved against the INI's folder) and its bytes, when it could be read.
    pub icon: Option<Icon>,
    /// The picture at the top of Help › Info (None = the built-in banner).
    pub banner: Option<Icon>,
    /// The branding.ini that was used (None = built-in defaults).
    pub source: Option<PathBuf>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct Icon {
    pub path: PathBuf,
    pub mime: &'static str,
    pub bytes: Vec<u8>,
}

impl Default for Branding {
    fn default() -> Self {
        Branding { name: DEFAULT_NAME.into(), subtitle: DEFAULT_SUBTITLE.into(), icon: None, banner: None, source: None, warnings: Vec::new() }
    }
}

fn mime_of(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_string_lossy().to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "ico" => Some("image/x-icon"),
        "svg" => Some("image/svg+xml"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

impl Branding {
    /// Apply a branding.ini's text; `dir` is the folder relative icon paths are resolved against.
    pub fn apply_ini(&mut self, text: &str, name: &str, dir: &Path) {
        let mut section = String::new();
        for (n, line) in text.lines().enumerate() {
            let line = line.trim().trim_start_matches('\u{feff}');
            if line.is_empty() || line.starts_with(';') || line.starts_with('#') {
                continue;
            }
            let at = format!("{name} line {}", n + 1);
            if line.starts_with('[') {
                match line.find(']') {
                    Some(end) => section = line[1..end].trim().to_ascii_lowercase(),
                    None => self.warnings.push(format!("{at}: malformed section header '{line}'")),
                }
                continue;
            }
            let Some((k, v)) = line.split_once('=') else {
                self.warnings.push(format!("{at}: expected 'key = value', found '{line}'"));
                continue;
            };
            let key = k.trim().to_ascii_lowercase();
            let value = crate::config::clean_value(v);
            match (section.as_str(), key.as_str()) {
                ("branding", "name") | ("branding", "app_name") => match clean_text(&value) {
                    Some(v) => self.name = v,
                    None => self.warnings.push(format!("{at}: invalid name '{value}' – 1 to {MAX_NAME} characters; using '{}'", self.name)),
                },
                ("branding", "subtitle") => self.subtitle = clean_text(&value).unwrap_or_default(), // empty = no second line
                ("branding", "banner") => {
                    self.banner = None;
                    if !value.is_empty() {
                        let p = PathBuf::from(&value);
                        match read_icon(&if p.is_absolute() { p } else { dir.join(p) }) {
                            Ok(i) => self.banner = Some(i),
                            Err(e) => self.warnings.push(format!("{at}: banner {e}; using the built-in banner")),
                        }
                    }
                }
                ("branding", "icon") => {
                    if value.is_empty() {
                        self.icon = None;
                    } else {
                        let p = PathBuf::from(&value);
                        let p = if p.is_absolute() { p } else { dir.join(p) };
                        match read_icon(&p) {
                            Ok(i) => self.icon = Some(i),
                            Err(e) => self.warnings.push(format!("{at}: icon {e}; using the built-in icon")),
                        }
                    }
                }
                ("build", _) => {} // read by scripts/build-branding.mjs when building, not here
                ("branding", _) => self.warnings.push(format!("{at}: unknown key '{key}' (use name, subtitle, icon, banner)")),
                _ => self.warnings.push(format!("{at}: '{key}' outside [branding]")),
            }
        }
    }

    /// The branding for the page: `{"name","subtitle","icon": data URL or null, "source"}`.
    pub fn to_json(&self) -> serde_json::Value {
        serde_json::json!({
            "name": self.name,
            "subtitle": self.subtitle,
            "icon": self.icon.as_ref().map(data_url),
            "banner": self.banner.as_ref().map(data_url),
            "source": self.source.as_ref().map(|p| p.display().to_string()),
        })
    }

    /// The window / taskbar / tray icon (PNG or ICO only).
    pub fn native_icon(&self) -> Option<tauri::image::Image<'static>> {
        let i = self.icon.as_ref()?;
        if i.mime != "image/png" && i.mime != "image/x-icon" {
            return None;
        }
        tauri::image::Image::from_bytes(&i.bytes).ok().map(|im| im.to_owned())
    }
}

fn data_url(i: &Icon) -> String {
    format!("data:{};base64,{}", i.mime, base64::engine::general_purpose::STANDARD.encode(&i.bytes))
}

fn clean_text(v: &str) -> Option<String> {
    let t: String = v.chars().filter(|c| !c.is_control()).collect::<String>().trim().to_string();
    (!t.is_empty() && t.chars().count() <= MAX_NAME).then_some(t)
}

fn read_icon(path: &Path) -> Result<Icon, String> {
    let mime = mime_of(path).ok_or_else(|| format!("'{}' – use a .png, .ico, .svg, .jpg, .gif or .webp file", path.display()))?;
    let meta = std::fs::metadata(path).map_err(|e| format!("'{}' not found ({e})", path.display()))?;
    if meta.len() > MAX_ICON_BYTES {
        return Err(format!("'{}' is larger than 2 MB", path.display()));
    }
    let bytes = std::fs::read(path).map_err(|e| format!("'{}' could not be read ({e})", path.display()))?;
    if matches!(mime, "image/png" | "image/x-icon") && tauri::image::Image::from_bytes(&bytes).is_err() {
        return Err(format!("'{}' is not a valid {} file", path.display(), if mime == "image/png" { "PNG" } else { "ICO" }));
    }
    Ok(Icon { path: path.to_path_buf(), mime, bytes })
}

pub fn branding_arg(args: &[String]) -> Option<PathBuf> {
    let mut it = args.iter();
    while let Some(a) = it.next() {
        if a == "--branding" {
            return it.next().map(PathBuf::from);
        }
        if let Some(v) = a.strip_prefix("--branding=") {
            return Some(PathBuf::from(v));
        }
    }
    None
}

pub fn candidates(args: &[String], exe: Option<&Path>, extra_dirs: &[PathBuf]) -> Vec<PathBuf> {
    if let Some(p) = branding_arg(args) {
        return vec![p];
    }
    let mut out = Vec::new();
    if let Some(dir) = exe.and_then(Path::parent) {
        out.push(dir.join(FILE_NAME));
    }
    for d in extra_dirs {
        out.push(d.join(FILE_NAME));
    }
    out.dedup();
    out
}

/// Defaults → the first branding.ini found.
pub fn load(args: &[String], extra_dirs: &[PathBuf]) -> Branding {
    let mut b = Branding::default();
    let exe = std::env::current_exe().ok();
    let explicit = branding_arg(args).is_some();
    for path in candidates(args, exe.as_deref(), extra_dirs) {
        match std::fs::read_to_string(&path) {
            Ok(text) => {
                let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                let dir = path.parent().map(Path::to_path_buf).unwrap_or_default();
                b.apply_ini(&text, &name, &dir);
                b.source = Some(path);
                break;
            }
            Err(e) if explicit => b.warnings.push(format!("Could not read {}: {e}. Using the built-in branding.", path.display())),
            Err(_) => {}
        }
    }
    if let Some(i) = &b.icon {
        if !matches!(i.mime, "image/png" | "image/x-icon") {
            b.warnings.push(format!("{}: shown in the app, but the window and taskbar icon needs a PNG or ICO file", i.path.display()));
        }
    }
    b
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = include_str!("../../config/branding.ini");

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("vs-branding-{}-{}", std::process::id(), rand_suffix()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }
    fn rand_suffix() -> u128 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos() }

    #[test]
    fn shipped_file_is_valid() {
        // config/branding.ini may carry a site's own name and icon: it only has to be valid
        let mut b = Branding::default();
        b.apply_ini(SAMPLE, FILE_NAME, Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../config")));
        assert!(b.warnings.is_empty(), "{:?}", b.warnings);
        assert!(!b.name.is_empty());
    }

    #[test]
    fn empty_values_give_the_defaults() {
        let mut b = Branding::default();
        b.apply_ini("[branding]\nicon =\n", FILE_NAME, Path::new("."));
        assert!(b.warnings.is_empty(), "{:?}", b.warnings);
        assert_eq!((b.name.as_str(), b.subtitle.as_str()), (DEFAULT_NAME, DEFAULT_SUBTITLE));
        assert!(b.icon.is_none());
    }

    #[test]
    fn reads_name_subtitle_and_a_relative_icon() {
        let d = tmp();
        std::fs::create_dir_all(d.join("img")).unwrap();
        std::fs::write(d.join("img/logo.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>").unwrap();
        let mut b = Branding::default();
        b.apply_ini("\u{feff}[Branding]\r\nName = \"ACME Camera Lab\" ; ours\r\nsubtitle =\r\nicon = img/logo.svg\r\nbanner = img/logo.svg\r\n", FILE_NAME, &d);
        assert!(b.warnings.is_empty(), "{:?}", b.warnings);
        assert_eq!(b.name, "ACME Camera Lab");
        assert_eq!(b.subtitle, "");
        let j = b.to_json();
        assert!(j["icon"].as_str().unwrap().starts_with("data:image/svg+xml;base64,"));
        assert!(j["banner"].as_str().unwrap().starts_with("data:image/svg+xml;base64,"));
        assert!(b.native_icon().is_none(), "SVG is not a window icon");
    }

    #[test]
    fn bad_values_keep_defaults_and_warn() {
        let d = tmp();
        std::fs::write(d.join("x.png"), b"not a png").unwrap();
        std::fs::write(d.join("x.bmp"), b"BM").unwrap();
        let mut b = Branding::default();
        b.apply_ini("[branding]\nname =\nicon = missing.png\nicon = x.png\nicon = x.bmp\ncolour = red\n[app]\nname = x\n", FILE_NAME, &d);
        assert_eq!(b.name, DEFAULT_NAME);
        assert!(b.icon.is_none());
        assert_eq!(b.warnings.len(), 6, "{:?}", b.warnings);
    }

    #[test]
    fn png_icon_becomes_the_window_icon() {
        let d = tmp();
        let png = std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/icons/32x32.png")).unwrap();
        std::fs::write(d.join("logo.png"), png).unwrap();
        let mut b = Branding::default();
        b.apply_ini("[branding]\nicon = logo.png\n", FILE_NAME, &d);
        assert!(b.warnings.is_empty(), "{:?}", b.warnings);
        assert!(b.native_icon().is_some());
    }

    #[test]
    fn lookup_order() {
        let exe = Path::new("/opt/vs/VisionStudio.exe");
        let c = candidates(&[], Some(exe), &[PathBuf::from("/home/u/.config/vs")]);
        assert_eq!(c, vec![PathBuf::from("/opt/vs/branding.ini"), PathBuf::from("/home/u/.config/vs/branding.ini")]);
        let c = candidates(&["x".into(), "--branding".into(), "D:/b.ini".into()], Some(exe), &[]);
        assert_eq!(c, vec![PathBuf::from("D:/b.ini")]);
    }
}
