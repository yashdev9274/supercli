#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{Child, ChildStdin, Command, Stdio},
    sync::{mpsc, Mutex},
    time::Duration,
};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    Manager, WebviewUrl, WebviewWindow,
};
use url::Url;

const ORIGIN: &str = "http://127.0.0.1:47831";
const PROTOCOL: u64 = 1;
struct Service {
    child: Child,
    _input: Option<ChildStdin>,
    secret: String,
}
struct Desktop {
    service: Mutex<Service>,
}
impl Service {
    fn shutdown(&mut self) {
        self._input.take(); // EOF asks the sidecar to stop its workspace and computer workers.
        for _ in 0..60 {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl Drop for Service {
    fn drop(&mut self) {
        self.shutdown();
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Ready {
    r#type: String,
    port: u16,
    protocol_version: u64,
}

fn credential_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new("ai.supercode.nova", "web-session")
        .map_err(|_| "Secure credential storage unavailable".into())
}
fn api(secret: &str, path: &str, body: Option<Value>) -> Result<Value, String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Service client failed")?;
    let url = format!("{ORIGIN}{path}");
    let request = if let Some(value) = body {
        client.post(url).json(&value)
    } else {
        client.get(url)
    };
    request
        .header("x-nova-native", secret)
        .send()
        .and_then(|r| r.error_for_status())
        .and_then(|r| r.json())
        .map_err(|_| "Local Nova service unavailable".into())
}
fn spawn_service(app: &tauri::AppHandle) -> Result<Service, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| "Could not create service capability")?;
    let secret = URL_SAFE_NO_PAD.encode(bytes);
    let assets: PathBuf;
    let executable: PathBuf;
    let current_executable = std::env::current_exe().map_err(|_| "Executable unavailable")?;
    let bundled_executable = current_executable
        .with_file_name(format!("nova-service{}", std::env::consts::EXE_SUFFIX));
    let resources = app.path().resource_dir().map_err(|_| "Resources unavailable")?;
    // A debug .app is still a bundle: use its signed helpers and resources.
    // Only a bare `tauri dev` process should depend on the checkout.
    let macos_bundle = current_executable.parent().is_some_and(|directory| {
        directory.file_name().is_some_and(|name| name == "MacOS")
            && directory.parent().is_some_and(|contents| {
                contents.file_name().is_some_and(|name| name == "Contents")
            })
    });
    let bundled = !cfg!(debug_assertions) || macos_bundle;
    if !bundled {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        assets = root.join("../dist");
        executable = root.join(format!(
            "binaries/nova-service-{}{}",
            env!("NOVA_HOST_TARGET"),
            std::env::consts::EXE_SUFFIX
        ));
    } else {
        assets = resources.join("ui");
        executable = bundled_executable;
    }
    let logs = app
        .path()
        .app_log_dir()
        .map_err(|_| "Log directory unavailable")?;
    std::fs::create_dir_all(&logs).map_err(|_| "Log directory unavailable")?;
    let log = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(logs.join("service.log"))
        .map_err(|_| "Log file unavailable")?;
    let credential = match credential_entry()?.get_password() {
        Ok(value) => {
            serde_json::from_str::<Value>(&value).map_err(|_| "Stored credential invalid")?
        }
        Err(keyring::Error::NoEntry) => Value::Null,
        Err(_) => return Err("Could not unlock Nova credentials".into()),
    };
    let driver = if !bundled {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!(
            "binaries/cua-driver-{}{}",
            env!("NOVA_HOST_TARGET"),
            std::env::consts::EXE_SUFFIX
        ))
    } else {
        executable.with_file_name(format!("cua-driver{}", std::env::consts::EXE_SUFFIX))
    };
    let native = if !bundled {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("native/codex")
    } else {
        app.path()
            .resource_dir()
            .map_err(|_| "Resources unavailable")?
            .join("native/codex")
    };
    let runtime_path = format!(
        "{}:{}:/opt/homebrew/bin:/usr/local/bin",
        native.join("codex-path").display(),
        std::env::var("PATH").unwrap_or_else(|_| "/usr/bin:/bin".into())
    );
    let mut child = Command::new(executable)
        .env(
            "NOVA_CODEX_EXECUTABLE",
            native
                .join("bin")
                .join(format!("codex{}", std::env::consts::EXE_SUFFIX)),
        )
        .env("PATH", runtime_path)
        .env("CUA_DRIVER_PATH", driver)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::from(log))
        .spawn()
        .map_err(|_| "Packaged Nova service could not start")?;
    let mut input = child.stdin.take().ok_or("Service pipe unavailable")?;
    writeln!(
        input,
        "{}",
        json!({ "secret": secret, "assets": assets, "port": 47831, "credential": credential })
    )
    .map_err(|_| "Service bootstrap failed")?;
    let output = child.stdout.take().ok_or("Service output unavailable")?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(output);
        let mut line = String::new();
        let result = reader.read_line(&mut line).map(|_| line);
        let _ = tx.send(result);
        // Drain remaining output so the child can never block on a full pipe.
        let _ = std::io::copy(&mut reader, &mut std::io::sink());
    });
    let service = Service {
        child,
        _input: Some(input),
        secret,
    };
    let line = rx
        .recv_timeout(Duration::from_secs(15))
        .map_err(|_| "Nova service readiness timed out")?
        .map_err(|_| "Nova service disconnected")?;
    let ready: Ready =
        serde_json::from_str(&line).map_err(|_| "Invalid Nova readiness response")?;
    if ready.r#type != "ready" || ready.port != 47831 || ready.protocol_version != PROTOCOL {
        return Err("Incompatible Nova service".into());
    }
    api(&service.secret, "/desktop/health", None)?;
    Ok(service)
}
fn trusted_origin(label: &str, url: &Url) -> bool {
    label == "main"
        && url.origin().ascii_serialization() == ORIGIN
        && url.username().is_empty()
        && url.password().is_none()
}
fn embedded_navigation_allowed(url: &Url) -> bool {
    if trusted_origin("main", url) {
        return true;
    }
    // WKWebView sends iframe loads through on_navigation too. Match the
    // shared BrowserPane's live-view allowlist so its iframe stays in Nova.
    url.scheme() == "https"
        && matches!(url.host_str(), Some("www.browserbase.com" | "browserbase.com"))
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(
            url.path(),
            "/devtools/inspector.html"
                | "/devtools-fullscreen/inspector.html"
                // Browserbase redirects its documented fullscreen URL here.
                | "/devtools-fullscreen-compiled/index.html"
        )
}
fn trusted(window: &WebviewWindow) -> Result<(), String> {
    if !trusted_origin(window.label(), &window.url().map_err(|_| "Invalid window")?) {
        return Err("Native capability denied".into());
    }
    Ok(())
}
fn app_command_script(id: &str) -> String {
    let detail = serde_json::to_string(id).expect("menu command id must serialize");
    format!("window.dispatchEvent(new CustomEvent('nova:app-command',{{detail:{detail}}}));")
}
fn external_url(value: &str) -> Result<Url, String> {
    if value.len() > 8192 {
        return Err("Invalid external URL".into());
    }
    let url = Url::parse(value).map_err(|_| "Invalid external URL")?;
    let local_login = url.scheme() == "http"
        && url.host_str() == Some("nova.localhost")
        && matches!(url.port(), Some(3000 | 3003))
        && url.path() == "/desktop/start"
        && url.fragment().is_none()
        && url.query_pairs().count() == 1
        && url.query_pairs().any(|(key, value)| {
            key == "state"
                && value.len() == 43
                && value
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
        });
    if local_login && url.username().is_empty() && url.password().is_none() {
        return Ok(url);
    }
    if url.scheme() != "https"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Only HTTPS links may open externally".into());
    }
    Ok(url)
}
fn open_url(value: &str) -> Result<(), String> {
    let url = external_url(value)?;
    #[cfg(target_os = "macos")]
    let mut command = Command::new("/usr/bin/open");
    #[cfg(target_os = "windows")]
    let mut command = Command::new("explorer.exe");
    #[cfg(target_os = "linux")]
    let mut command = Command::new("xdg-open");
    command
        .arg(url.as_str())
        .spawn()
        .map_err(|_| "Could not open system browser")?;
    Ok(())
}
#[tauri::command]
fn open_external(window: WebviewWindow, url: String) -> Result<(), String> {
    trusted(&window)?;
    open_url(&url)
}
#[tauri::command]
async fn choose_folder(
    window: WebviewWindow,
    app: tauri::AppHandle,
) -> Result<Option<Value>, String> {
    trusted(&window)?;
    let folder = rfd::AsyncFileDialog::new()
        .set_title("Open project in Nova")
        .pick_folder()
        .await;
    let Some(folder) = folder else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Desktop>();
        let service = state.service.lock().map_err(|_| "Service unavailable")?;
        api(
            &service.secret,
            "/native/grant",
            Some(json!({ "path": folder.path() })),
        )
        .map(Some)
    })
    .await
    .map_err(|_| "Folder grant failed")?
}
#[tauri::command]
fn computer_permissions(window: WebviewWindow) -> Result<Value, String> {
    trusted(&window)?;
    #[cfg(target_os = "macos")]
    {
        #[link(name = "ApplicationServices", kind = "framework")]
        extern "C" { fn AXIsProcessTrusted() -> bool; }
        #[link(name = "CoreGraphics", kind = "framework")]
        extern "C" { fn CGPreflightScreenCaptureAccess() -> bool; }
        // Read-only checks: macOS grants remain an explicit user action.
        Ok(unsafe { json!({ "accessibility": AXIsProcessTrusted(), "screenRecording": CGPreflightScreenCaptureAccess() }) })
    }
    #[cfg(not(target_os = "macos"))]
    { Ok(json!({ "accessibility": null, "screenRecording": null })) }
}

#[tauri::command]
async fn open_computer_permission_settings(window: WebviewWindow, permission: String) -> Result<(), String> {
    trusted(&window)?;
    let pane = match permission.as_str() {
        "accessibility" => "Privacy_Accessibility",
        "screen-recording" => "Privacy_ScreenCapture",
        _ => return Err("Unknown computer permission".into()),
    };
    #[cfg(target_os = "macos")]
    {
        let permission = permission.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            use std::ffi::c_void;
            #[link(name = "ApplicationServices", kind = "framework")]
            extern "C" {
                fn AXIsProcessTrustedWithOptions(options: *const c_void) -> bool;
                static kAXTrustedCheckOptionPrompt: *const c_void;
            }
            #[link(name = "CoreGraphics", kind = "framework")]
            extern "C" { fn CGRequestScreenCaptureAccess() -> bool; }
            #[link(name = "CoreFoundation", kind = "framework")]
            extern "C" {
                static kCFBooleanTrue: *const c_void;
                fn CFDictionaryCreate(allocator: *const c_void, keys: *const *const c_void, values: *const *const c_void, count: isize, key_callbacks: *const c_void, value_callbacks: *const c_void) -> *const c_void;
                fn CFRelease(value: *const c_void);
            }
            // These APIs register the requesting app with TCC and show the
            // system prompt. Opening the settings pane alone does neither.
            unsafe {
                if permission == "accessibility" {
                    let keys = [kAXTrustedCheckOptionPrompt];
                    let values = [kCFBooleanTrue];
                    let options = CFDictionaryCreate(std::ptr::null(), keys.as_ptr(), values.as_ptr(), 1, std::ptr::null(), std::ptr::null());
                    if options.is_null() { return Err("Could not request Accessibility access".into()); }
                    AXIsProcessTrustedWithOptions(options);
                    CFRelease(options);
                } else {
                    CGRequestScreenCaptureAccess();
                }
            }
            Ok(())
        }).await.map_err(|_| "Could not request macOS permission")??;
        Command::new("/usr/bin/open")
            .arg(format!("x-apple.systempreferences:com.apple.preference.security?{pane}"))
            .spawn()
            .map_err(|_| "Could not open System Settings")?;
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    { let _ = pane; Err("Open your operating system's privacy settings to grant computer permissions".into()) }
}

#[tauri::command]
async fn start_local_codex(window: WebviewWindow, app: tauri::AppHandle) -> Result<Value, String> {
    trusted(&window)?;
    let folder = rfd::AsyncFileDialog::new()
        .set_title("Choose a local agent workspace")
        .pick_folder()
        .await
        .ok_or("Workspace selection cancelled")?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Desktop>();
        let service = state.service.lock().map_err(|_| "Service unavailable")?;
        api(
            &service.secret,
            "/native/codex",
            Some(json!({ "path": folder.path() })),
        )
    })
    .await
    .map_err(|_| "Could not start local Codex")?
}

#[tauri::command]
async fn capture_screen(window: WebviewWindow) -> Result<Option<String>, String> {
    trusted(&window)?;
    #[cfg(target_os = "macos")]
    return tauri::async_runtime::spawn_blocking(|| {
        let mut nonce = [0u8; 16];
        getrandom::fill(&mut nonce).map_err(|_| "Could not start screen capture")?;
        let directory =
            std::env::temp_dir().join(format!("nova-capture-{}", URL_SAFE_NO_PAD.encode(nonce)));
        std::fs::create_dir(&directory).map_err(|_| "Could not prepare screen capture")?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&directory, std::fs::Permissions::from_mode(0o700))
                .map_err(|_| "Could not protect capture directory")?;
        }
        let path = directory.join("screen.jpg");
        let result = (|| {
            let status = Command::new("/usr/sbin/screencapture")
                .args(["-i", "-x", "-t", "jpg"])
                .arg(&path)
                .status()
                .map_err(|_| "Could not start native screen capture")?;
            if !status.success() || !path.exists() {
                return Ok(None);
            }
            if std::fs::metadata(&path)
                .map_err(|_| "Capture unavailable")?
                .len()
                > 10 * 1024 * 1024
            {
                return Err("Screen capture is too large".into());
            }
            let bytes = std::fs::read(&path).map_err(|_| "Capture unavailable")?;
            Ok(Some(
                base64::engine::general_purpose::STANDARD.encode(bytes),
            ))
        })();
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_dir(&directory);
        result
    })
    .await
    .map_err(|_| "Screen capture failed")?;
    #[cfg(not(target_os = "macos"))]
    Err("Native screen capture is currently supported on macOS".into())
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") { let _ = window.show(); let _ = window.set_focus(); }
        }))
        .invoke_handler(tauri::generate_handler![
            choose_folder,
            open_external,
            capture_screen,
            computer_permissions,
            open_computer_permission_settings,
            start_local_codex
        ])
        .setup(|app| {
            let service = spawn_service(app.handle()).map_err(|message| {
                rfd::MessageDialog::new()
                    .set_title("Nova could not start")
                    .set_description(&message)
                    .set_level(rfd::MessageLevel::Error)
                    .show();
                std::io::Error::other(message)
            })?;
            let url = Url::parse(&format!("{ORIGIN}/bootstrap?key={}", service.secret))?;
            app.manage(Desktop {
                service: Mutex::new(service),
            });
            let menu = Menu::with_items(
                app,
                &[
                    &Submenu::with_items(
                        app,
                        "Nova",
                        true,
                        &[
                            &PredefinedMenuItem::about(app, Some("About Nova"), None)?,
                            &PredefinedMenuItem::separator(app)?,
                            &MenuItem::with_id(app, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?,
                        &PredefinedMenuItem::quit(app, None)?,
                        ],
                    )?,
                    &Submenu::with_items(app, "File", true, &[&MenuItem::with_id(app, "new-thread", "New Thread", true, Some("CmdOrCtrl+N"))?])?,
                    &Submenu::with_items(
                        app,
                        "Go",
                        true,
                        &[
                            &MenuItem::with_id(app, "command-menu", "Command Menu", true, Some("CmdOrCtrl+K"))?,
                            &PredefinedMenuItem::separator(app)?,
                            &MenuItem::with_id(app, "toggle-sidebar", "Toggle Sidebar", true, Some("CmdOrCtrl+B"))?,
                            &MenuItem::with_id(app, "toggle-workspace", "Toggle Workspace", true, Some("CmdOrCtrl+Alt+B"))?,
                            &MenuItem::with_id(app, "new-branch-thread", "New Branch Thread", true, Some("CmdOrCtrl+Shift+T"))?,
                            &PredefinedMenuItem::separator(app)?,
                            &MenuItem::with_id(app, "automations", "Automations", true, Some("CmdOrCtrl+Shift+A"))?,
                            &MenuItem::with_id(app, "pull-requests", "Pull Requests", true, Some("CmdOrCtrl+P"))?,
                            &MenuItem::with_id(app, "connections", "Connections", true, Some("CmdOrCtrl+Shift+C"))?,
                            &MenuItem::with_id(app, "home", "Home", true, Some("CmdOrCtrl+Shift+H"))?,
                            &MenuItem::with_id(app, "models", "Models", true, Some("CmdOrCtrl+Shift+M"))?,
                        ],
                    )?,
                    &Submenu::with_items(
                        app,
                        "Edit",
                        true,
                        &[
                            &PredefinedMenuItem::undo(app, None)?,
                            &PredefinedMenuItem::redo(app, None)?,
                            &PredefinedMenuItem::separator(app)?,
                            &PredefinedMenuItem::cut(app, None)?,
                            &PredefinedMenuItem::copy(app, None)?,
                            &PredefinedMenuItem::paste(app, None)?,
                            &PredefinedMenuItem::select_all(app, None)?,
                        ],
                    )?,
                    &Submenu::with_items(
                        app,
                        "View",
                        true,
                        &[
                            &MenuItem::with_id(app, "reload", "Reload", true, Some("CmdOrCtrl+R"))?,
                            &PredefinedMenuItem::fullscreen(app, None)?,
                        ],
                    )?,
                    &Submenu::with_items(
                        app,
                        "Window",
                        true,
                        &[
                            &PredefinedMenuItem::minimize(app, None)?,
                            &PredefinedMenuItem::close_window(app, None)?,
                        ],
                    )?,
                ],
            )?;
            app.set_menu(menu)?;
            tauri::WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("Nova")
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .inner_size(1440.0, 960.0)
                .min_inner_size(900.0, 600.0)
                .on_navigation(|url| {
                    if embedded_navigation_allowed(url) {
                        return true;
                    }
                    let _ = open_url(url.as_str());
                    false
                })
                .on_new_window(|url, _| {
                    let _ = open_url(url.as_str());
                    tauri::webview::NewWindowResponse::Deny
                })
                .build()?;
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let mut saved = credential_entry()
                    .ok()
                    .and_then(|entry| entry.get_password().ok())
                    .and_then(|value| serde_json::from_str(&value).ok())
                    .unwrap_or(Value::Null);
                loop {
                    std::thread::sleep(Duration::from_secs(3));
                    let state = handle.state::<Desktop>();
                    let Ok(mut service) = state.service.lock() else {
                        break;
                    };
                    if matches!(service.child.try_wait(), Ok(Some(_))) {
                        // Never replay agent actions. Restart only the transport and reload persisted UI state.
                        match spawn_service(&handle) {
                            Ok(next) => {
                                *service = next;
                                if let Some(window) = handle.get_webview_window("main") {
                                    if let Ok(url) = Url::parse(&format!(
                                        "{ORIGIN}/bootstrap?key={}",
                                        service.secret
                                    )) {
                                        let _ = window.navigate(url);
                                    }
                                }
                            }
                            Err(_) => break,
                        }
                    }
                    if let Ok(value) = api(&service.secret, "/native/credential", None) {
                        let credential = value.get("credential").cloned().unwrap_or(Value::Null);
                        if credential != saved {
                            if let Ok(entry) = credential_entry() {
                                let result = if credential.is_null() {
                                    entry.delete_credential().or_else(|e| {
                                        if matches!(e, keyring::Error::NoEntry) {
                                            Ok(())
                                        } else {
                                            Err(e)
                                        }
                                    })
                                } else {
                                    entry.set_password(&credential.to_string())
                                };
                                if result.is_ok() {
                                    saved = credential;
                                }
                            }
                        }
                    }
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main"
                && matches!(event, tauri::WindowEvent::CloseRequested { .. })
            {
                window.app_handle().exit(0);
            }
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if id == "reload" {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.reload();
                }
                return;
            }
            let script = match id {
                "new-thread" => Some("window.history.pushState(null, '', '/app');window.dispatchEvent(new PopStateEvent('popstate'));".to_string()),
                "settings" => Some("window.history.pushState(null, '', '/settings');window.dispatchEvent(new PopStateEvent('popstate'));".to_string()),
                "command-menu" => Some(app_command_script("command-menu")),
                "toggle-sidebar" => Some(app_command_script("toggle-sidebar")),
                "toggle-workspace" => Some(app_command_script("toggle-workspace")),
                "new-branch-thread" => Some(app_command_script("new-branch-thread")),
                "automations" => Some(app_command_script("automations")),
                "pull-requests" => Some(app_command_script("pulls")),
                "connections" => Some(app_command_script("connections")),
                "home" => Some(app_command_script("home")),
                "models" => Some(app_command_script("models")),
                _ => None,
            };
            if let (Some(script), Some(window)) = (script, app.get_webview_window("main")) {
                if trusted(&window).is_ok() {
                    let _ = window.eval(script);
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("Nova Desktop initialization failed");
    app.run(|app, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            if let Some(state) = app.try_state::<Desktop>() {
                if let Ok(mut service) = state.service.lock() {
                    if let Ok(value) = api(&service.secret, "/native/credential", None) {
                        if let Ok(entry) = credential_entry() {
                            if value["credential"].is_null() {
                                let _ = entry.delete_credential();
                            } else {
                                let _ = entry.set_password(&value["credential"].to_string());
                            }
                        }
                    }
                    service.shutdown();
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn browserbase_live_views_stay_embedded_without_native_capabilities() {
        for host in ["www.browserbase.com", "browserbase.com"] {
            for path in [
                "devtools/inspector.html",
                "devtools-fullscreen/inspector.html",
                "devtools-fullscreen-compiled/index.html",
            ] {
                let url = Url::parse(&format!(
                    "https://{host}/{path}?wss=test"
                )).unwrap();
                assert!(embedded_navigation_allowed(&url));
                assert!(!trusted_origin("main", &url));
            }
        }
        assert!(embedded_navigation_allowed(&Url::parse(
            &format!("{ORIGIN}/app")
        ).unwrap()));
    }
    #[test]
    fn other_remote_navigation_still_leaves_the_app() {
        for value in [
            "https://github.com/login/oauth/authorize?state=123",
            "https://www.browserbase.com/login",
            "https://www.browserbase.com/devtools/other.html",
            "https://www.browserbase.com/devtools-fullscreen-compiled/other.html",
            "https://evil.test/devtools-fullscreen-compiled/index.html",
            "https://www.browserbase.com.evil.test/devtools/inspector.html",
            "https://evil.test/devtools/inspector.html",
            "http://www.browserbase.com/devtools/inspector.html",
            "https://www.browserbase.com:444/devtools/inspector.html",
            "https://user:pass@www.browserbase.com/devtools/inspector.html",
            "http://user@127.0.0.1:47831/app",
            "javascript:alert(1)",
            "file:///etc/passwd",
        ] {
            assert!(!embedded_navigation_allowed(&Url::parse(value).unwrap()), "{value}");
        }
    }
    #[test]
    fn native_commands_require_the_exact_main_window_origin() {
        assert!(trusted_origin("main", &Url::parse(ORIGIN).unwrap()));
        for origin in [
            "https://nova.supercodeai.tech",
            "http://127.0.0.1:47832",
            "http://localhost:47831",
            "http://user@127.0.0.1:47831",
        ] {
            assert!(!trusted_origin("main", &Url::parse(origin).unwrap()));
        }
        assert!(!trusted_origin("other", &Url::parse(ORIGIN).unwrap()));
    }
    #[test]
    fn external_links_reject_privileged_schemes_and_credentials() {
        for url in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "http://example.com",
            "https://a:b@example.com",
            "nova://token",
        ] {
            assert!(external_url(url).is_err());
        }
        assert!(external_url("https://github.com/login/oauth/authorize?state=123").is_ok());
    }
}
