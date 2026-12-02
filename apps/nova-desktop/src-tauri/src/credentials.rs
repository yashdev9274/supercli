const SERVICE: &str = "ai.supercode.nova.desktop";
const ACCOUNT: &str = "device-session";

fn entry() -> Result<keyring::Entry, String> {
    if !cfg!(any(target_os = "macos", target_os = "windows")) {
        return Err("Secure credential storage is supported on macOS and Windows".into());
    }
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(|_| "Credential store unavailable".into())
}

pub fn read() -> Result<serde_json::Value, String> {
    // Native integration tests must never open the real account's credential store.
    if cfg!(test) {
        return Ok(serde_json::Value::Null);
    }
    match entry()?.get_password() {
        Ok(value) => serde_json::from_str(&value)
            .map_err(|_| "Stored Nova login is invalid; sign out and retry".into()),
        Err(keyring::Error::NoEntry) => Ok(serde_json::Value::Null),
        Err(_) => Err("Allow Nova to access its OS credential store, then retry".into()),
    }
}

pub fn save(value: &serde_json::Value) -> Result<(), String> {
    if cfg!(test) {
        return Ok(());
    }
    let entry = entry()?;
    if value.is_null() {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("Could not remove Nova's stored login".into()),
        }
    } else {
        entry
            .set_password(&value.to_string())
            .map_err(|_| "Could not save Nova's login in the OS credential store".into())
    }
}
