//! The vision backend's live image: a named shared memory (Windows file mapping, default
//! `Local\SharedImageMemory`) holding one frame of 32-bit pixels, `0xAARRGGBB` per pixel
//! (bytes B, G, R, A in memory), row after row, no header. Width and height are not in the
//! memory: they come from the tester configuration of the virtual channel shown.
//!
//! Camera wall (Open bench): one mapping per selected channel, named
//! `<shared_memory>_<cameraModel>_<channel>` (see [`channel_name`]), same layout.
//!
//! Read-only: the mapping is opened, copied and closed on every read, so Vision Studio never
//! keeps it alive when the backend re-creates it for another image size.
//!
//! Not on Windows (tests and CI only): the "shared memory" is the file `<dir>/<name>` with `\`
//! replaced by `_`, where `<dir>` is `$VS_SHM_DIR` or `/dev/shm`.

/// A frame ready for a canvas: RGBA, 4 bytes per pixel.
#[derive(Debug)]
pub struct Frame {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

impl Frame {
    /// What the page receives: width and height (u32, little endian), then the RGBA bytes.
    pub fn into_bytes(self) -> Vec<u8> {
        let mut out = Vec::with_capacity(8 + self.rgba.len());
        out.extend_from_slice(&self.width.to_le_bytes());
        out.extend_from_slice(&self.height.to_le_bytes());
        out.extend_from_slice(&self.rgba);
        out
    }
}

/// "No frame": width = height = 0, then the reason as UTF-8 (desktop reader).
pub fn error_bytes(msg: &str) -> Vec<u8> {
    let mut out = vec![0u8; 8];
    out.extend_from_slice(msg.as_bytes());
    out
}

/// Largest frame accepted: 16384 × 16384 pixels.
const MAX_SIDE: u32 = 16384;
/// Windows maps memory in pages, so the size it reports is rounded up to a page.
const PAGE: usize = 4096;

/// Picks the image size for a mapping of `available` bytes: the first candidate whose pixels fill
/// the mapping (up to the page rounding), otherwise the first one that fits.
pub fn choose_size(sizes: &[(u32, u32)], available: usize) -> Result<(u32, u32), String> {
    let valid: Vec<(u32, u32)> = sizes.iter().copied()
        .filter(|&(w, h)| (1..=MAX_SIDE).contains(&w) && (1..=MAX_SIDE).contains(&h)).collect();
    if valid.is_empty() {
        return Err("the tester configuration has no image width and height for this virtual channel".into());
    }
    let need = |(w, h): (u32, u32)| w as usize * h as usize * 4;
    if let Some(s) = valid.iter().copied().find(|&s| need(s) <= available && available - need(s) < PAGE) {
        return Ok(s);
    }
    if let Some(s) = valid.iter().copied().find(|&s| need(s) <= available) {
        return Ok(s);
    }
    let (w, h) = valid[0];
    Err(format!("the shared memory holds {available} bytes, but {w} × {h} pixels need {} bytes – check the image size in the tester configuration", need((w, h))))
}

/// BGRA (0xAARRGGBB little endian) → RGBA, fully opaque.
pub fn bgra_to_rgba(src: &[u8]) -> Vec<u8> {
    let (pixels, _) = src.as_chunks::<4>();
    let mut out = Vec::with_capacity(pixels.len() * 4);
    for &[b, g, r, _] in pixels {
        out.extend_from_slice(&[r, g, b, 255]);
    }
    out
}

/// Name of one channel's shared memory on the camera wall: `<prefix>_<cameraModel>_<channel>`.
/// The two names come from the page, so anything that could reach another object is refused.
pub fn channel_name(prefix: &str, camera_model: &str, channel: &str) -> Result<String, String> {
    let ok = |s: &str| !s.is_empty() && s.len() <= 128
        && s.chars().all(|c| !c.is_control() && !c.is_whitespace() && !matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '.'));
    if !ok(camera_model) || !ok(channel) {
        return Err(format!("'{camera_model}' / '{channel}' can't be part of a shared memory name"));
    }
    let prefix = prefix.trim();
    if prefix.is_empty() {
        return Err("no shared memory name: set [image] shared_memory in the INI file".into());
    }
    Ok(format!("{prefix}_{camera_model}_{channel}"))
}

/// Reads the current frame of the shared memory `name`, sized by the first fitting candidate.
pub fn read(name: &str, sizes: &[(u32, u32)]) -> Result<Frame, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("no shared memory name: set [image] shared_memory in the INI file".into());
    }
    platform::with_bytes(name, |bytes| {
        let (width, height) = choose_size(sizes, bytes.len())?;
        let n = width as usize * height as usize * 4;
        Ok(Frame { width, height, rgba: bgra_to_rgba(&bytes[..n]) })
    })
}

#[cfg(windows)]
mod platform {
    use std::ffi::c_void;

    type Handle = *mut c_void;
    const FILE_MAP_READ: u32 = 0x0004;
    const ERROR_FILE_NOT_FOUND: i32 = 2;
    const ERROR_ACCESS_DENIED: i32 = 5;

    #[repr(C)]
    #[allow(non_snake_case)]
    struct MemoryBasicInformation {
        BaseAddress: *mut c_void,
        AllocationBase: *mut c_void,
        AllocationProtect: u32,
        #[cfg(target_pointer_width = "64")]
        PartitionId: u16,
        RegionSize: usize,
        State: u32,
        Protect: u32,
        Type: u32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn OpenFileMappingW(desired_access: u32, inherit_handle: i32, name: *const u16) -> Handle;
        fn MapViewOfFile(mapping: Handle, desired_access: u32, offset_high: u32, offset_low: u32, bytes: usize) -> *mut c_void;
        fn UnmapViewOfFile(base: *const c_void) -> i32;
        fn CloseHandle(handle: Handle) -> i32;
        fn VirtualQuery(address: *const c_void, buffer: *mut MemoryBasicInformation, length: usize) -> usize;
    }

    /// Closes the view and the handle however the read ends.
    struct Mapping { handle: Handle, view: *mut c_void }
    impl Drop for Mapping {
        fn drop(&mut self) {
            unsafe {
                if !self.view.is_null() { UnmapViewOfFile(self.view); }
                if !self.handle.is_null() { CloseHandle(self.handle); }
            }
        }
    }

    pub fn with_bytes<T>(name: &str, f: impl FnOnce(&[u8]) -> Result<T, String>) -> Result<T, String> {
        let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
        let mut m = Mapping { handle: std::ptr::null_mut(), view: std::ptr::null_mut() };
        m.handle = unsafe { OpenFileMappingW(FILE_MAP_READ, 0, wide.as_ptr()) };
        if m.handle.is_null() {
            let e = std::io::Error::last_os_error();
            return Err(match e.raw_os_error() {
                Some(ERROR_FILE_NOT_FOUND) => format!("the shared memory {name} does not exist yet – the backend has not written an image"),
                Some(ERROR_ACCESS_DENIED) => format!("access to the shared memory {name} was denied – it must be readable by this user"),
                _ => format!("can't open the shared memory {name}: {e}"),
            });
        }
        // size 0 = the whole mapping
        m.view = unsafe { MapViewOfFile(m.handle, FILE_MAP_READ, 0, 0, 0) };
        if m.view.is_null() {
            return Err(format!("can't map the shared memory {name}: {}", std::io::Error::last_os_error()));
        }
        let mut info: MemoryBasicInformation = unsafe { std::mem::zeroed() };
        let got = unsafe { VirtualQuery(m.view, &mut info, std::mem::size_of::<MemoryBasicInformation>()) };
        if got == 0 {
            return Err(format!("can't read the size of the shared memory {name}: {}", std::io::Error::last_os_error()));
        }
        let bytes = unsafe { std::slice::from_raw_parts(m.view as *const u8, info.RegionSize) };
        f(bytes)
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn path(name: &str) -> std::path::PathBuf {
        let dir = std::env::var_os("VS_SHM_DIR").map(std::path::PathBuf::from).unwrap_or_else(|| "/dev/shm".into());
        dir.join(name.replace('\\', "_"))
    }

    pub fn with_bytes<T>(name: &str, f: impl FnOnce(&[u8]) -> Result<T, String>) -> Result<T, String> {
        let p = path(name);
        match std::fs::read(&p) {
            Ok(bytes) => f(&bytes),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound =>
                Err(format!("the shared memory {name} does not exist yet – the backend has not written an image")),
            Err(e) => Err(format!("can't read the shared memory {name} ({}): {e}", p.display())),
        }
    }
}

/// Parses `1632x1290,1824x1536` (web mode query) into candidate sizes.
pub fn parse_sizes(s: &str) -> Vec<(u32, u32)> {
    s.split(',').filter_map(|p| {
        let (w, h) = p.trim().split_once(['x', 'X'])?;
        Some((w.trim().parse().ok()?, h.trim().parse().ok()?))
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_size_that_fills_the_mapping() {
        // 640 × 480 × 4 = 1 228 800 bytes = exactly 300 pages
        assert_eq!(choose_size(&[(1632, 1290), (640, 480)], 1_228_800), Ok((640, 480)));
        // page rounding: 641 × 480 × 4 = 1 230 720 → 1 232 896 bytes reported
        assert_eq!(choose_size(&[(641, 480)], 1_232_896), Ok((641, 480)));
        // none fills it: the first that fits
        assert_eq!(choose_size(&[(4000, 4000), (320, 240), (100, 100)], 1_228_800), Ok((320, 240)));
        assert!(choose_size(&[(1632, 1290)], 1_228_800).unwrap_err().contains("8421120 bytes"));
        assert!(choose_size(&[(0, 480)], 1_228_800).is_err());
        assert!(choose_size(&[], 1_228_800).is_err());
    }

    #[test]
    fn converts_argb_words_to_rgba() {
        // 0xFF102030 little endian = 30 20 10 FF → R 0x10, G 0x20, B 0x30
        let px = 0xFF10_2030u32.to_le_bytes();
        assert_eq!(bgra_to_rgba(&px), vec![0x10, 0x20, 0x30, 255]);
        // alpha is forced opaque
        assert_eq!(bgra_to_rgba(&0x0010_2030u32.to_le_bytes())[3], 255);
    }

    #[test]
    fn reports_no_frame_in_band() {
        let b = error_bytes("not yet");
        assert_eq!(&b[..8], &[0; 8]);
        assert_eq!(std::str::from_utf8(&b[8..]).unwrap(), "not yet");
    }

    #[test]
    fn names_channel_memories() {
        assert_eq!(channel_name("Local\\SharedImageMemory", "SVS", "front").unwrap(), "Local\\SharedImageMemory_SVS_front");
        assert_eq!(channel_name(" Global\\Img ", "Cam-1", "CH0_In").unwrap(), "Global\\Img_Cam-1_CH0_In");
        for (cam, ch) in [("", "a"), ("a", ""), ("a\\b", "c"), ("a", "b c"), ("../x", "c"), ("a", "b.c"), ("a", "b/c")] {
            assert!(channel_name("Local\\X", cam, ch).is_err(), "{cam} / {ch}");
        }
        assert!(channel_name("  ", "a", "b").is_err());
    }

    #[test]
    fn parses_sizes() {
        assert_eq!(parse_sizes("1632x1290, 1824X1536,bad,10x"), vec![(1632, 1290), (1824, 1536)]);
    }

    #[cfg(not(windows))]
    #[test]
    fn reads_the_emulated_mapping() {
        let dir = std::env::temp_dir().join(format!("vs-shm-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::env::set_var("VS_SHM_DIR", &dir);
        let mut data = Vec::new();
        for i in 0..(4 * 2) { data.extend_from_slice(&(0xFF00_0000u32 | i).to_le_bytes()); }
        std::fs::write(dir.join("Local_TestImage"), &data).unwrap();
        std::fs::write(dir.join("Local_TestImage_SVS_front"), &data).unwrap();
        let name = channel_name("Local\\TestImage", "SVS", "front").unwrap();
        assert_eq!(read(&name, &[(4, 2)]).unwrap().width, 4);
        let f = read("Local\\TestImage", &[(4, 2)]).unwrap();
        assert_eq!((f.width, f.height, f.rgba.len()), (4, 2, 32));
        assert_eq!(&f.rgba[4..8], &[0, 0, 1, 255]);
        let bytes = f.into_bytes();
        assert_eq!(&bytes[..8], &[4, 0, 0, 0, 2, 0, 0, 0]);
        assert!(read("Local\\Missing", &[(4, 2)]).unwrap_err().contains("does not exist"));
        std::fs::remove_dir_all(&dir).ok();
    }
}
