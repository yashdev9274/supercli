#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

mod computer_link;
mod credentials;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Ready {
    #[serde(rename = "type")]
    kind: String,
    port: u16,
    protocol_version: u32,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Health {
    service: String,
    protocol_version: u32,
    status: String,
    instance_id: Option<String>,
}

struct Service {
    child: Child,
    port: u16,
    secret: String,
    credential: serde_json::Value,
    stdin: Option<ChildStdin>,
}

impl Drop for Service {
    fn drop(&mut self) {
        self.stdin.take();
        // The sidecar waits up to eight seconds for its owned agent processes.
        // Give that cleanup time to finish before the native kill fallback.
        for _ in 0..450 {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

struct ServiceState(Arc<Mutex<Option<Service>>>);
const NOVA_WEB_URL: &str = "https://nova.supercodeai.tech/app";

fn require_local_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Native access is available only in the local workspace".into());
    }
    let url = window.url().map_err(|_| "Could not verify window origin")?;
    let local = url.scheme() == "tauri" && url.host_str() == Some("localhost")
        || url.scheme() == "http" && url.host_str() == Some("tauri.localhost")
        || cfg!(debug_assertions)
            && url.scheme() == "http"
            && url.host_str() == Some("127.0.0.1")
            && url.port() == Some(1420);
    if !local {
        return Err("Native access is unavailable for this origin".into());
    }
    Ok(())
}

#[tauri::command]
async fn open_nova_web(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<(), String> {
    require_local_window(&window)?;
    show_web_workspace(&app)
}

fn show_web_workspace(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("nova-web") {
        existing.show().map_err(|_| "Could not show Nova Web")?;
        return existing
            .set_focus()
            .map_err(|_| "Could not focus Nova Web".into());
    }
    // No remote IPC capability is granted. A connection URL can only request
    // the native account-specific approval flow; credentials stay private.
    let link_app = app.clone();
    tauri::WebviewWindowBuilder::new(
        app,
        "nova-web",
        tauri::WebviewUrl::External(NOVA_WEB_URL.parse().map_err(|_| "Invalid Nova URL")?),
    )
    .title("Nova — Web workspace")
    .on_navigation(move |url| {
        if url.scheme() == "nova-computer" {
            computer_link::open(&link_app, url.clone());
            false
        } else {
            true
        }
    })
    .inner_size(1280.0, 800.0)
    .min_inner_size(760.0, 520.0)
    .build()
    .map_err(|_| "Could not open Nova Web workspace")?;
    Ok(())
}
static LAST_START_FAILURE: Mutex<Option<(Instant, u32)>> = Mutex::new(None);

#[cfg(debug_assertions)]
fn service_command() -> Result<Command, String> {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let mut command = Command::new("bun");
    command
        .current_dir(root)
        .arg("apps/supercode-cli/server/src/nova/desktop-main.ts");
    let runtime = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("resources/cua-driver")
        .join(if cfg!(target_os = "windows") {
            "cua-driver.exe"
        } else {
            "cua-driver"
        });
    if runtime.is_file() {
        command.env("CUA_DRIVER_PATH", runtime);
    }
    Ok(command)
}

#[cfg(not(debug_assertions))]
fn service_command() -> Result<Command, String> {
    let exe = std::env::current_exe().map_err(|_| "Could not locate Nova")?;
    let directory = exe
        .parent()
        .ok_or("Could not locate Nova's sidecar directory")?;
    let name = if cfg!(target_os = "windows") {
        "nova-service.exe"
    } else {
        "nova-service"
    };
    let mut command = Command::new(directory.join(name));
    command.current_dir(directory);
    // Resolve the app-owned runtime without relying on Finder's PATH or a
    // separate CuaDriver.app installation. Keep this absolute in the sidecar.
    let resources = if cfg!(target_os = "macos") {
        directory.join("../Resources")
    } else {
        directory.to_path_buf()
    };
    command.env(
        "CUA_DRIVER_PATH",
        resources
            .join("cua-driver")
            .join(if cfg!(target_os = "windows") {
                "cua-driver.exe"
            } else {
                "cua-driver"
            }),
    );
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    Ok(command)
}

fn spawn_service() -> Result<Service, String> {
    let credential = credentials::read()?;
    let mut random = [0u8; 32];
    getrandom::fill(&mut random).map_err(|_| "Could not create a service credential")?;
    let secret: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
    let mut child = service_command()?
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Could not start Nova's local service. Check the installation and retry.")?;
    let mut stdin = child.stdin.take().ok_or("Could not open service input")?;
    let stdout = child.stdout.take().ok_or("Could not open service output")?;
    if writeln!(
        stdin,
        "{}",
        serde_json::json!({ "secret": secret, "credential": credential })
    )
    .is_err()
    {
        let _ = child.kill();
        let _ = child.wait();
        return Err("Could not initialize Supercode CLI".into());
    }
    let (sender, receiver) = mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let mut line = String::new();
        let result = BufReader::new(stdout).take(4097).read_line(&mut line);
        let _ = sender.send(result.map(|_| line));
    });
    let ready = receiver
        .recv_timeout(Duration::from_secs(15))
        .ok()
        .and_then(Result::ok)
        .and_then(|line| serde_json::from_str::<Ready>(&line).ok());
    match ready {
        Some(ready) if ready.kind == "ready" && ready.protocol_version == 1 && ready.port != 0 => {
            Ok(Service {
                child,
                port: ready.port,
                secret,
                credential,
                stdin: Some(stdin),
            })
        }
        _ => {
            let _ = child.kill();
            let _ = child.wait();
            Err("Supercode CLI did not start or uses an incompatible protocol".into())
        }
    }
}

fn ensure_service(slot: &mut Option<Service>) -> Result<&mut Service, String> {
    if let Some(service) = slot.as_mut() {
        if service
            .child
            .try_wait()
            .map_err(|_| "Could not check Nova's service")?
            .is_some()
        {
            *slot = None;
        }
    }
    if slot.is_none() {
        let mut failure = LAST_START_FAILURE
            .lock()
            .map_err(|_| "Service retry state unavailable")?;
        if let Some((at, attempts)) = failure.as_ref() {
            let delay = Duration::from_millis(500 * (1_u64 << (*attempts).min(5)));
            if at.elapsed() < delay {
                return Err("Nova's service could not start. Wait a moment, then retry.".into());
            }
        }
        match spawn_service() {
            Ok(service) => {
                *slot = Some(service);
                *failure = None;
            }
            Err(error) => {
                let attempts = failure.as_ref().map_or(0, |(_, attempts)| attempts + 1);
                *failure = Some((Instant::now(), attempts));
                return Err(error);
            }
        }
    }
    slot.as_mut().ok_or_else(|| "Service unavailable".into())
}
fn service_request(
    service: &mut Service,
    method: &str,
    path: &str,
    body: Option<&str>,
) -> Result<serde_json::Value, String> {
    if service
        .child
        .try_wait()
        .map_err(|_| "Could not check Supercode CLI")?
        .is_some()
    {
        return Err("Supercode CLI stopped unexpectedly".into());
    }
    let address = SocketAddr::from(([127, 0, 0, 1], service.port));
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(2))
        .map_err(|_| "Could not connect to Supercode CLI")?;
    stream
        .set_read_timeout(Some(Duration::from_secs(20)))
        .map_err(|_| "Could not configure service connection")?;
    stream
        .set_write_timeout(Some(Duration::from_secs(2)))
        .map_err(|_| "Could not configure service connection")?;
    let body = body.unwrap_or("");
    write!(stream, "{} {} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", method, path, service.port, service.secret, body.len(), body)
        .map_err(|_| "Could not request service status")?;
    let mut response = String::new();
    stream
        .take(8_388_609)
        .read_to_string(&mut response)
        .map_err(|_| "Could not read service status")?;
    if response.len() > 8_388_608 {
        return Err("Service response was too large".into());
    }
    let (headers, body) = response
        .split_once("\r\n\r\n")
        .ok_or("Invalid service response")?;
    if !headers.starts_with("HTTP/1.1 200 ") {
        return Err("Service health request was rejected".into());
    }
    serde_json::from_str(body).map_err(|_| "Invalid service response".into())
}

fn health(service: &mut Service) -> Result<Health, String> {
    let result: Health = serde_json::from_value(service_request(service, "GET", "/health", None)?)
        .map_err(|_| "Invalid service response")?;
    if result.service != "supercode-nova-desktop"
        || result.protocol_version != 1
        || result.status != "ready"
    {
        return Err("Incompatible service response".into());
    }
    Ok(result)
}

#[tauri::command]
async fn graphql_request(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, ServiceState>,
    query: String,
    variables: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    require_local_window(&window)?;
    if query.is_empty() || query.len() > 16_384 {
        return Err("Invalid GraphQL query".into());
    }
    let body = serde_json::json!({ "query": query, "variables": variables.unwrap_or_else(|| serde_json::json!({})) }).to_string();
    if body.len() > 8 * 1024 * 1024 {
        return Err("GraphQL request is too large".into());
    }
    let state = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut service = state.lock().map_err(|_| "Service state unavailable")?;
        let service = ensure_service(&mut service)?;
        let result = service_request(service, "POST", "/graphql", Some(&body))?;
        let current = service_request(service, "GET", "/credentials", None)?;
        let credential = current
            .get("credential")
            .ok_or("Invalid credential state")?;
        if credential != &service.credential {
            credentials::save(credential)?;
            service.credential = credential.clone();
        }
        Ok(result)
    })
    .await
    .map_err(|_| "Service request failed")?
}

#[tauri::command]
async fn service_status(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, ServiceState>,
) -> Result<Health, String> {
    require_local_window(&window)?;
    let state = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut service = state.lock().map_err(|_| "Service state unavailable")?;
        match health(ensure_service(&mut service)?) {
            Ok(status) => Ok(status),
            Err(error) => {
                *service = None;
                Err(error)
            }
        }
    })
    .await
    .map_err(|_| "Service request failed")?
}

#[tauri::command]
async fn open_project(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: tauri::State<'_, ServiceState>,
) -> Result<Option<serde_json::Value>, String> {
    require_local_window(&window)?;
    let state = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // The webview cannot supply a path. Only the native picker grants a root.
        let Some(folder) = app
            .dialog()
            .file()
            .set_title("Choose a project to share with Nova")
            .blocking_pick_folder()
        else {
            return Ok(None);
        };
        let path = folder.into_path().map_err(|_| "Choose a local folder")?;
        let path = path.to_str().ok_or("Project path is not valid UTF-8")?;
        let body = serde_json::json!({ "path": path }).to_string();
        let mut service = state.lock().map_err(|_| "Service state unavailable")?;
        let response = service_request(
            ensure_service(&mut service)?,
            "POST",
            "/projects/grant",
            Some(&body),
        )?;
        Ok(response.get("project").cloned())
    })
    .await
    .map_err(|_| "Could not open the project picker")?
}

#[tauri::command]
async fn start_local_task(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: tauri::State<'_, ServiceState>,
    session_id: String,
    content: String,
    model: String,
) -> Result<Option<serde_json::Value>, String> {
    require_local_window(&window)?;
    if content.len() > 32_000 || session_id.len() > 128 || model.len() > 128 {
        return Err("Local task exceeds limits".into());
    }
    let state = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let body = serde_json::json!({ "sessionId": session_id, "content": content, "model": model }).to_string();
        let preview = {
            let mut slot = state.lock().map_err(|_| "Service state unavailable")?;
            service_request(ensure_service(&mut slot)?, "POST", "/local-tasks/preview", Some(&body))?
        };
        let id = preview.get("id").and_then(|value| value.as_str()).ok_or("Invalid task preview")?;
        let path = preview.get("path").and_then(|value| value.as_str()).ok_or("Invalid task workspace")?;
        let model = preview.get("model").and_then(|value| value.as_str()).ok_or("Invalid task model")?;
        let content = preview.get("content").and_then(|value| value.as_str()).ok_or("Invalid task content")?;
        let description = format!("Run local Codex using your existing ChatGPT login?\n\nWorkspace: {path}\nModel: {model}\n\nCodex's read-only sandbox can read files accessible to your account beyond this project. File writes and permission escalation requests are denied. External integrations are disabled.\n\nTask: {}", content.chars().take(1600).collect::<String>());
        let approved = app.dialog().message(description).title("Allow read-only local Codex task?")
            .buttons(tauri_plugin_dialog::MessageDialogButtons::OkCancel).blocking_show();
        if !approved { return Ok(None); }
        let body = serde_json::json!({ "previewId": id }).to_string();
        let mut slot = state.lock().map_err(|_| "Service state unavailable")?;
        service_request(ensure_service(&mut slot)?, "POST", "/local-tasks/start", Some(&body)).map(Some)
    }).await.map_err(|_| "Local task approval failed")?
}

#[tauri::command]
async fn preview_legacy_settings(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, ServiceState>,
) -> Result<serde_json::Value, String> {
    require_local_window(&window)?;
    if !cfg!(target_os = "macos") {
        return Err("Legacy Swift preference import is available on macOS".into());
    }
    let state = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // Read one known, nonsecret preference. Never enumerate the domain or its credentials.
        let output = Command::new("/usr/bin/defaults")
            .args(["read", "ai.supercode.desktop", "selectedModel"])
            .output()
            .map_err(|_| "Could not read Supercode Desktop preferences")?;
        if !output.status.success() || output.stdout.len() > 1024 {
            return Err("No supported legacy model preference was found".into());
        }
        let model =
            String::from_utf8(output.stdout).map_err(|_| "Invalid legacy model preference")?;
        let body = serde_json::json!({ "defaultModel": model.trim() }).to_string();
        let mut slot = state.lock().map_err(|_| "Service state unavailable")?;
        service_request(
            ensure_service(&mut slot)?,
            "POST",
            "/preferences/import-preview",
            Some(&body),
        )
    })
    .await
    .map_err(|_| "Legacy preference preview failed")?
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app
                .get_webview_window("nova-web")
                .or_else(|| app.get_webview_window("main"))
            {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.manage(ServiceState(Arc::new(Mutex::new(None))));
            computer_link::setup(app.handle())?;
            // Web is the full account workspace. The local main window remains
            // available for native project tools and offline diagnostics.
            if let Err(error) = show_web_workspace(app.handle()) {
                eprintln!("[nova/web] {error}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            service_status,
            graphql_request,
            open_project,
            start_local_task,
            preview_legacy_settings,
            open_nova_web
        ])
        .run(tauri::generate_context!())
        .expect("could not run Nova desktop");
}

#[cfg(all(test, debug_assertions))]
mod tests {
    use super::*;

    #[test]
    fn starts_and_authenticates_the_cli_service() {
        let mut service = spawn_service().expect("start local CLI service");
        let result = health(&mut service).expect("authenticate local CLI service");
        assert_eq!(result.protocol_version, 1);
        assert_eq!(result.status, "ready");
        let body = serde_json::json!({ "query": "{ __typename }", "variables": {} }).to_string();
        let result = service_request(&mut service, "POST", "/graphql", Some(&body))
            .expect("execute GraphQL through the CLI");
        assert_eq!(result["data"]["__typename"], "Query");
    }

    #[test]
    fn restarts_a_dead_child_without_reusing_its_instance_or_secret() {
        let mut slot = Some(spawn_service().expect("start service"));
        let previous = health(slot.as_mut().unwrap()).unwrap().instance_id;
        let secret = slot.as_ref().unwrap().secret.clone();
        slot.as_mut().unwrap().child.kill().unwrap();
        slot.as_mut().unwrap().child.wait().unwrap();
        let service = ensure_service(&mut slot).expect("replace dead service");
        assert_ne!(health(service).unwrap().instance_id, previous);
        assert_ne!(service.secret, secret);
    }
}
