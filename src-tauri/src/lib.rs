//! Native shell for Vision Studio. All editor logic lives in the shared web UI.
//!
//! The INI file next to the executable decides how the app runs (see config.rs):
//!   mode = desktop  → the editor opens in its own window (native file dialogs)
//!   mode = web      → the embedded UI is served over HTTP and opened in the browser;
//!                     a tray icon offers "Open in browser" and "Quit"; closing the last
//!                     browser tab exits too ([web] exit_when_closed, presence.rs).

mod assistant;
mod presence;
mod branding;
mod cm;
mod drive;
mod config;
mod manual;
mod nats;
mod nats_alive;
mod snap_env;
mod projects;
mod register_db;
pub mod runs;
mod shm;
mod ui_config;
mod web;

use branding::Branding;
use config::{Config, Mode, MIN_HEIGHT, MIN_WIDTH};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use std::sync::Arc;
use tauri::{App, Manager, RunEvent, State, WebviewUrl, WebviewWindowBuilder};
use projects::{FileError, Folders, Listing, Saved};
use ui_config::{SaveError, Store, UiConfigFile};

/// Desktop mode: read ui_config.json (the Settings lists).
#[tauri::command]
fn ui_config_load(store: State<'_, Arc<Store>>) -> UiConfigFile {
    store.load(true)
}

/// The bench's own Assistant entries ([app] assistant_kb): `{path, text | null, error | null}`.
#[tauri::command]
fn assistant_kb_load(cfg: State<'_, config::Config>) -> serde_json::Value {
    assistant::load(&cfg.assistant_kb_path())
}

/// The I2C Assistant's register database ([app] register_db): the chips, or one chip's registers.
#[tauri::command(async)]
fn register_db_load(cfg: State<'_, config::Config>, device: Option<String>) -> Result<serde_json::Value, String> {
    match device {
        Some(d) => register_db::device(&cfg.register_db_path(), &d),
        None => Ok(register_db::devices(&cfg.register_db_path())),
    }
}

/// Desktop mode: save ui_config.json if it is unchanged since `base_modified`.
#[tauri::command]
fn ui_config_save(store: State<'_, Arc<Store>>, text: String, base_modified: Option<u64>) -> Result<UiConfigFile, SaveError> {
    store.save(&text, base_modified)
}
/// Desktop mode: a bench folder (`project`, `tester`, `bitfile`, `datalogger`) and its files.
#[tauri::command]
fn files_list(folders: State<'_, Arc<Folders>>, kind: String) -> Result<Listing, FileError> {
    Ok(folders.get(&kind)?.list(true))
}

#[tauri::command]
fn file_read(folders: State<'_, Arc<Folders>>, kind: String, name: String) -> Result<String, FileError> {
    folders.get(&kind)?.read(&name)
}

/// Save `<name>` in a configuration folder; refuses to replace a file unless `overwrite`.
#[tauri::command]
fn file_save(folders: State<'_, Arc<Folders>>, kind: String, name: String, text: String, overwrite: bool) -> Result<Saved, FileError> {
    folders.get(&kind)?.save(&name, &text, overwrite)
}

/// Start (tester): send `payload` as a NATS request on `subject`, return the backend's reply.
#[tauri::command]
async fn nats_request(nats: State<'_, Arc<nats::Nats>>, subject: String, payload: String) -> Result<nats::Reply, nats::Failure> {
    nats.request(&subject, payload.into_bytes()).await
}

/// Run mode: the frame-info subscriptions of the desktop window, by the page's id.
#[derive(Default)]
struct Subscriptions(std::sync::Mutex<std::collections::HashMap<u32, tauri::async_runtime::JoinHandle<()>>>);

#[derive(serde::Serialize, Clone)]
struct SubPayload {
    id: u32,
    #[serde(flatten)]
    event: nats::SubEvent,
}

/// Subscribe to `subject` (vision.frameInfo.…); events `nats-sub` {id, type, …} until unsubscribed.
#[tauri::command]
fn nats_subscribe(app: tauri::AppHandle, nats: State<'_, Arc<nats::Nats>>, subs: State<'_, Subscriptions>,
                  id: u32, subject: String) {
    use tauri::Emitter;
    let nats = nats.inner().clone();
    let task = tauri::async_runtime::spawn(async move {
        nats.subscribe_loop(&subject, |event| {
            if event != nats::SubEvent::Ping {
                let _ = app.emit("nats-sub", SubPayload { id, event });
            }
            true // stopped by nats_unsubscribe (abort)
        }).await;
    });
    if let Some(old) = subs.0.lock().unwrap_or_else(|e| e.into_inner()).insert(id, task) {
        old.abort();
    }
}

#[tauri::command]
fn nats_unsubscribe(subs: State<'_, Subscriptions>, id: u32) {
    if let Some(task) = subs.0.lock().unwrap_or_else(|e| e.into_inner()).remove(&id) {
        task.abort(); // drops the subscriber, which unsubscribes
    }
}

/// The NATS server and timeout from the INI (shown next to Start).
#[tauri::command]
fn nats_info(nats: State<'_, Arc<nats::Nats>>) -> serde_json::Value {
    serde_json::json!({ "url": nats.url(), "timeoutMs": nats.timeout_ms(), "topic": nats.prefix() })
}

/// Loading screen: does the NATS server answer? The editor opens only then.
#[tauri::command]
async fn nats_alive(cfg: State<'_, Config>) -> Result<serde_json::Value, String> {
    let urls = cfg.nats_monitor_urls();
    tauri::async_runtime::spawn_blocking(move || nats_alive::check(&urls)).await.map_err(|e| e.to_string())
}

/// Close on the loading screen (desktop mode) when there is no NATS server.
#[tauri::command]
fn app_quit(app: tauri::AppHandle) { app.exit(0); }

/// Help › Info: application version, support form and backend platforms.
#[tauri::command]
fn app_info(cfg: State<'_, Config>) -> serde_json::Value {
    cfg.app_info()
}

/// Help › Support (desktop mode): the INI's form in the default browser. The page cannot pass a link.
#[tauri::command]
fn support_open(cfg: State<'_, Config>) -> Result<(), String> {
    if cfg.support_url.is_empty() { return Err("No support form yet: set [help] support_url in the INI file".into()); }
    open::that_detached(&cfg.support_url).map_err(|e| format!("Could not open the default browser: {e}"))
}

/// Help › User manual (desktop mode): open the manual of language `code` in the default browser.
#[tauri::command]
fn manual_open(manuals: State<'_, Arc<manual::Manuals>>, code: String) -> Result<(), String> {
    manuals.inner().open_in_browser(&code)
}

/// Image Display (desktop mode): the current frame of the backend's shared memory, as
/// width, height (u32 LE) + RGBA; no frame → width = height = 0 + the reason (UTF-8).
/// `sizes`: candidate [width, height] from the tester configuration. With `camera_model` and
/// `channel` (camera wall): that channel's own memory, `<shared_memory>_<cameraModel>_<channel>`.
/// Always a raw Response (not a Result), so the frame reaches the page as bytes, never as JSON.
#[tauri::command]
async fn shm_read(app: tauri::AppHandle, sizes: Vec<(u32, u32)>, camera_model: Option<String>, channel: Option<String>) -> tauri::ipc::Response {
    let prefix = app.state::<Config>().shared_memory.clone();
    let name = match (camera_model, channel) {
        (Some(cam), Some(ch)) => shm::channel_name(&prefix, &cam, &ch),
        _ => Ok(prefix),
    };
    let bytes = tauri::async_runtime::spawn_blocking(move || match name.and_then(|name| shm::read(&name, &sizes)) {
        Ok(frame) => frame.into_bytes(),
        Err(msg) => shm::error_bytes(&msg),
    })
    .await
    .unwrap_or_else(|e| shm::error_bytes(&e.to_string()));
    tauri::ipc::Response::new(bytes)
}

use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

/// Config Manager (shared configuration store on Google Drive): one entry point, see cm.rs.
#[tauri::command]
async fn cm_call(cm: State<'_, Arc<cm::ConfigManager>>, op: String, args: serde_json::Value) -> Result<serde_json::Value, String> {
    let cm = cm.inner().clone();
    tauri::async_runtime::spawn_blocking(move || cm.call(&op, &args)).await.map_err(|e| e.to_string())?
}

/// Review: run folders (run.json, the backend's DuckDB log), see runs.rs. `root` is [logging] root.
pub struct LogRoot(pub std::path::PathBuf);

#[tauri::command]
async fn review_call(root: State<'_, Arc<LogRoot>>, op: String, args: serde_json::Value) -> Result<serde_json::Value, String> {
    let root = root.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runs::call(&root.0, &op, &args)).await.map_err(|e| e.to_string())?
}

/// The application's name, subtitle and icon (branding.ini). Also gives the calling window the
/// branding icon (the pop-out window is created by the page, so it asks for it here).
#[tauri::command]
fn branding_info(window: tauri::WebviewWindow, b: State<'_, Arc<Branding>>) -> serde_json::Value {
    if let Some(icon) = b.native_icon() {
        let _ = window.set_icon(icon);
    }
    b.to_json()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    snap_env::fix(); // Linux: started from a snap terminal (VS Code snap) → restart without its GTK paths
    let args: Vec<String> = std::env::args().collect();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        // the main window closes: the pop-out image window goes too, so the app exits (and closes the backend)
        .on_window_event(|w, e| {
            if w.label() == "main" && matches!(e, tauri::WindowEvent::Destroyed) {
                if let Some(p) = w.app_handle().get_webview_window("popout") {
                    let _ = p.destroy();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![ui_config_load, ui_config_save, assistant_kb_load, register_db_load, files_list, file_read, file_save, nats_request, nats_info, nats_alive, app_quit, nats_subscribe, nats_unsubscribe, manual_open, app_info, support_open, shm_read, branding_info, cm_call, review_call])
        .setup(move |app| {
            let mut extra = Vec::new();
            if let Ok(d) = app.path().app_config_dir() { extra.push(d); }
            if let Ok(d) = app.path().resource_dir() { extra.push(d); }
            let cfg = config::load(&args, &extra);
            let brand = Arc::new(branding::load(&args, &extra));
            match &brand.source {
                Some(p) => eprintln!("{}: branding from {}", brand.name, p.display()),
                None => eprintln!("{}: no branding.ini found, using the built-in name and icon", brand.name),
            }
            app.manage(brand.clone());
            match &cfg.source {
                Some(p) => eprintln!("Vision Studio: using {}", p.display()),
                None => eprintln!("Vision Studio: no INI file found, using defaults"),
            }
            let store = Arc::new(Store::new(cfg.ui_config_path()));
            eprintln!("Vision Studio: dropdown lists in {}", store.path().display());
            app.manage(store);
            let folders = Arc::new(cfg.folders());
            eprintln!("Vision Studio: project configurations in {}", folders.project.dir().display());
            eprintln!("Vision Studio: tester configurations in {}", folders.tester.dir().display());
            let cm = Arc::new(cm::ConfigManager::new(cm::Settings {
                credentials: cfg.cm_credentials_path(),
                root_folder: cfg.cm_root_folder.clone(),
                api_base: cfg.cm_api_base.clone(),
                token_url: cfg.cm_token_url.clone(),
                index: cfg.cm_index,
                app_name: format!("{} {}", brand.name, env!("CARGO_PKG_VERSION")),
                sheets_base: std::env::var("VISION_STUDIO_SHEETS_BASE").unwrap_or_else(|_| "https://docs.google.com".into()),
            }, folders.clone()));
            match cfg.cm_credentials_path() {
                Some(p) => eprintln!("{}: Config Manager store {} (key {})", brand.name, cfg.cm_root_folder, p.display()),
                None => eprintln!("{}: Config Manager not set up ([config_manager] in the INI)", brand.name),
            }
            app.manage(cm);
            app.manage(folders);
            eprintln!("Vision Studio: test runs (Review) in {}", cfg.log_root_path().display());
            app.manage(Arc::new(LogRoot(cfg.log_root_path())));
            eprintln!("Vision Studio: NATS server {} (timeout {} ms), topics {}.*", cfg.nats_url, cfg.nats_timeout_ms, cfg.topic_prefix);
            app.manage(Arc::new(nats::Nats::new(&cfg.nats_url, cfg.nats_timeout_ms, &cfg.topic_prefix)));
            app.manage(Subscriptions::default());
            // the manuals read like this installation: name, subtitle, logo, exe / INI name, NATS topic
            let exe_stem = std::env::current_exe().ok().and_then(|p| p.file_stem().map(|s| s.to_string_lossy().into_owned()))
                .filter(|s| !s.is_empty() && s != "vision-studio").unwrap_or_else(|| "VisionStudio".into());
            let icon = brand.to_json()["icon"].as_str().map(String::from);
            let manuals = Arc::new(manual::Manuals::with_fill(cfg.manual_dir_path(),
                manual::fill_json(&brand.name, &brand.subtitle, icon.as_deref(), &exe_stem, &cfg.topic_prefix)));
            eprintln!("Vision Studio: user manuals in {}", manuals.dir().display());
            eprintln!("Vision Studio: live image from shared memory {}", cfg.shared_memory);
            app.manage(manuals);
            match cfg.mode {
                Mode::Desktop => open_desktop_window(app, &cfg, &brand)?,
                Mode::Web => start_web_mode(app, &cfg, &brand)?,
            }
            if !brand.warnings.is_empty() {
                let file = brand.source.as_ref().map(|p| p.display().to_string()).unwrap_or_else(|| "the command line".into());
                app.dialog()
                    .message(format!("Some branding settings in {file} were ignored:\n\n• {}", brand.warnings.join("\n• ")))
                    .title(format!("{} branding", brand.name))
                    .kind(MessageDialogKind::Warning)
                    .show(|_| {});
            }
            if !cfg.warnings.is_empty() {
                let file = cfg.source.as_ref().map(|p| p.display().to_string()).unwrap_or_else(|| "the command line".into());
                app.dialog()
                    .message(format!("Some settings in {file} were ignored:\n\n• {}", cfg.warnings.join("\n• ")))
                    .title(format!("{} configuration", brand.name))
                    .kind(MessageDialogKind::Warning)
                    .show(|_| {});
            }
            app.manage(cfg);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Vision Studio");

    app.run(|handle, event| match event {
        // Web mode has no window: keep running until "Quit" is chosen in the tray.
        RunEvent::ExitRequested { api, code, .. } => {
            let web = handle.try_state::<Config>().map(|c| c.mode == Mode::Web).unwrap_or(false);
            if web && code.is_none() {
                api.prevent_exit();
            }
        }
        // Vision Studio closes: tell the backend to close too (vision.close {}), for at most 3 s.
        RunEvent::Exit => close_backend(handle),
        _ => {}
    });
}

fn close_backend(handle: &tauri::AppHandle) {
    let Some(n) = handle.try_state::<Arc<nats::Nats>>() else { return };
    let n = n.inner().clone();
    let r = tauri::async_runtime::block_on(async move {
        tokio::time::timeout(std::time::Duration::from_secs(3), n.request("vision.close", b"{}".to_vec())).await
    });
    match r {
        Ok(Ok(reply)) => eprintln!("Vision Studio: closing – backend replied on {}: {}", reply.subject, reply.payload),
        Ok(Err(f)) => eprintln!("Vision Studio: closing – vision.close not delivered: {}", f.message),
        Err(_) => eprintln!("Vision Studio: closing – no reply to vision.close within 3 s"),
    }
}

fn open_desktop_window(app: &mut App, cfg: &Config, brand: &Branding) -> tauri::Result<()> {
    let mut w = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title(&brand.name)
        .inner_size(cfg.width, cfg.height)
        .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
        .center()
        .maximized(cfg.maximized)
        .background_color(tauri::window::Color(11, 27, 58, 255)) // the loading screen's colour: no white flash before it
        .disable_drag_drop_handler(); // let the page handle dropped JSON files
    if let Some(icon) = brand.native_icon() {
        w = w.icon(icon)?;
    }
    w.build()?;
    Ok(())
}

fn start_web_mode(app: &mut App, cfg: &Config, brand: &Branding) -> tauri::Result<()> {
    let name = brand.name.clone();
    let url = cfg.url();
    let store = app.state::<Arc<Store>>().inner().clone();
    let folders = app.state::<Arc<Folders>>().inner().clone();
    let nats = app.state::<Arc<nats::Nats>>().inner().clone();
    let manuals = app.state::<Arc<manual::Manuals>>().inner().clone();
    let presence = Arc::new(presence::Presence::default());
    if let Err(msg) = web::serve(app.handle().clone(), &cfg.host, cfg.port, store, folders, nats, manuals, cfg.shared_memory.clone(), app.state::<Arc<Branding>>().inner().clone(), app.state::<Arc<cm::ConfigManager>>().inner().clone(), cfg.assistant_kb_path(), cfg.register_db_path(), cfg.log_root_path(), cfg.app_info(), cfg.nats_monitor_urls(), presence.clone()) {
        let handle = app.handle().clone();
        app.dialog()
            .message(format!("{msg}\n\nChange [web] port in the INI file (or close the program using it) and start {name} again."))
            .title(format!("{name} – web mode"))
            .kind(MessageDialogKind::Error)
            .show(move |_| handle.exit(1));
        return Ok(());
    }
    eprintln!("{name}: web mode on {url}");
    if cfg.exit_when_closed {
        // closing the last browser tab closes the program, like Quit in the tray
        let handle = app.handle().clone();
        presence.watch(move || handle.exit(0));
    }

    let open_item = MenuItem::with_id(app, "open", format!("Open {name} in browser"), true, None::<&str>)?;
    let addr_item = MenuItem::with_id(app, "addr", format!("Serving {url}"), false, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", format!("Quit {name}"), true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&addr_item, &open_item, &PredefinedMenuItem::separator(app)?, &quit_item])?;
    let tray_url = url.clone();
    let mut tray = TrayIconBuilder::with_id("vision-studio")
        .tooltip(format!("{name} – web mode – {url}"))
        .menu(&menu)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "open" => { let _ = open::that_detached(&tray_url); }
            "quit" => app.exit(0),
            _ => {}
        });
    if let Some(icon) = brand.native_icon().or_else(|| app.default_window_icon().cloned()) {
        tray = tray.icon(icon);
    }
    if let Err(e) = tray.build(app) {
        // e.g. a Linux desktop without a status tray: the server keeps running
        eprintln!("Vision Studio: tray icon unavailable ({e}); stop the program to quit web mode");
    }

    if cfg.open_browser {
        if let Err(e) = open::that_detached(&url) {
            eprintln!("Vision Studio: could not open a browser ({e}); open {url} manually");
        }
    }
    Ok(())
}
