use crate::{ensure_service, service_request, ServiceState};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Manager;
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

static APPROVING: AtomicBool = AtomicBool::new(false);

fn connection_code(url: &tauri::Url) -> Option<String> {
    if url.scheme() != "nova-computer"
        || url.host_str() != Some("connect")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || !["", "/"].contains(&url.path())
        || url.fragment().is_some()
    {
        return None;
    }
    let pairs: Vec<_> = url.query_pairs().collect();
    if pairs.len() != 1 || pairs[0].0 != "code" {
        return None;
    }
    let code = &pairs[0].1;
    (code.len() == 43
        && code
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'))
    .then(|| code.to_string())
}

fn connect(app: tauri::AppHandle, code: String) -> Result<(), String> {
    let state = app.state::<ServiceState>().0.clone();
    let body = serde_json::json!({ "code": code }).to_string();
    let preview = {
        let mut slot = state.lock().map_err(|_| "Service unavailable")?;
        service_request(
            ensure_service(&mut slot)?,
            "POST",
            "/computer/link-preview",
            Some(&body),
        )?
    };
    let approval = preview
        .get("approvalId")
        .and_then(|v| v.as_str())
        .ok_or("Invalid connection request")?;
    let account = preview
        .get("account")
        .and_then(|v| v.as_str())
        .ok_or("Invalid connection account")?;
    let origin = preview
        .get("origin")
        .and_then(|v| v.as_str())
        .ok_or("Invalid connection origin")?;
    let account: String = account.chars().filter(|c| !c.is_control()).collect();
    let allowed = app.dialog().message(format!(
        "Allow Nova web account {account} at {origin} to use this Mac?\n\nThis allows that account to read application windows and perform computer actions through Nova while computer use is enabled. Your Nova desktop login stays unchanged.\n\nYou can stop computer use or disconnect this Mac in Nova web settings."
    )).title("Allow Nova to use this Mac?").buttons(MessageDialogButtons::OkCancelCustom("Allow".into(), "Don’t allow".into())).blocking_show();
    if !allowed {
        return Ok(());
    }
    let body = serde_json::json!({ "approvalId": approval }).to_string();
    {
        let mut slot = state.lock().map_err(|_| "Service unavailable")?;
        service_request(
            ensure_service(&mut slot)?,
            "POST",
            "/computer/link-approve",
            Some(&body),
        )?;
    }
    request_accessibility();
    app.dialog().message("This Mac is connected. Return to Nova web settings. If macOS asks for Accessibility access, allow Nova, then enable computer use.")
        .title("Mac connected").blocking_show();
    Ok(())
}

fn handle(app: &tauri::AppHandle, urls: Vec<tauri::Url>) {
    let Some(code) = urls.iter().find_map(connection_code) else {
        return;
    };
    if APPROVING.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = connect(app.clone(), code) {
            app.dialog().message(format!("Could not connect this Mac: {error}. Request access again from Nova web settings."))
                .title("Mac connection unavailable").blocking_show();
        }
        APPROVING.store(false, Ordering::SeqCst);
    });
}

pub fn open(app: &tauri::AppHandle, url: tauri::Url) {
    handle(app, vec![url]);
}

pub fn setup(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    app.deep_link().register_all()?;
    let handle_app = app.clone();
    app.deep_link()
        .on_open_url(move |event| handle(&handle_app, event.urls()));
    if let Some(urls) = app.deep_link().get_current()? {
        handle(app, urls);
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn request_accessibility() {
    use std::ffi::c_void;
    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        static kAXTrustedCheckOptionPrompt: *const c_void;
        fn AXIsProcessTrustedWithOptions(options: *const c_void) -> bool;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        static kCFBooleanTrue: *const c_void;
        fn CFDictionaryCreate(
            allocator: *const c_void,
            keys: *const *const c_void,
            values: *const *const c_void,
            count: isize,
            key_callbacks: *const c_void,
            value_callbacks: *const c_void,
        ) -> *const c_void;
        fn CFRelease(value: *const c_void);
    }
    // The native GUI app requests its own TCC permission, after explicit consent.
    unsafe {
        let keys = [kAXTrustedCheckOptionPrompt];
        let values = [kCFBooleanTrue];
        let options = CFDictionaryCreate(
            std::ptr::null(),
            keys.as_ptr(),
            values.as_ptr(),
            1,
            std::ptr::null(),
            std::ptr::null(),
        );
        if !options.is_null() {
            AXIsProcessTrustedWithOptions(options);
            CFRelease(options);
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn request_accessibility() {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_connection_links_with_a_single_random_code() {
        let code = "a".repeat(43);
        assert_eq!(
            connection_code(
                &tauri::Url::parse(&format!("nova-computer://connect?code={code}")).unwrap()
            ),
            Some(code.clone())
        );
        for value in [
            format!("https://connect?code={code}"),
            format!("nova-computer://other?code={code}"),
            format!("nova-computer://connect?code={code}&origin=https://evil.example"),
            format!("nova-computer://connect?code={code}&code={code}"),
            "nova-computer://connect?code=short".into(),
        ] {
            assert!(connection_code(&tauri::Url::parse(&value).unwrap()).is_none());
        }
    }
}
