//! Registering TypeToTeX as the Chrome extension's helper ("native messaging
//! host"). Chrome starts the registered program when the extension asks for it
//! and talks to it over stdin/stdout (see host.rs). Everything is written in the
//! user's own folders (or HKCU on Windows), so it needs no admin rights.

use serde::Serialize;
use std::path::{Path, PathBuf};

pub const HOST_NAME: &str = "app.typetotex.host";

/// IDs of the TypeToTeX extension: the one built from this repository (its ID
/// is fixed by the "key" in extension/manifest.json).
pub const EXTENSION_IDS: &[&str] = &["noiggeoaafkkbbbdnclfmppfjkohfkon"];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// Browsers the helper is registered with.
    pub browsers: Vec<String>,
    pub extension_id: &'static str,
}

/// The manifest Chrome reads to find and trust the helper.
pub fn manifest(exe: &Path) -> serde_json::Value {
    serde_json::json!({
        "name": HOST_NAME,
        "description": "TypeToTeX helper: compiles with your local TeX for the TypeToTeX Chrome extension",
        "path": exe.display().to_string(),
        "type": "stdio",
        "allowed_origins": EXTENSION_IDS.iter().map(|id| format!("chrome-extension://{id}/")).collect::<Vec<_>>(),
    })
}

/// Per-user NativeMessagingHosts folders of Chromium-based browsers, with names.
#[cfg(not(windows))]
fn host_dirs() -> Vec<(&'static str, PathBuf)> {
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else { return Vec::new() };
    let base = if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else {
        std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".config"))
    };
    let browsers: &[(&str, &str)] = if cfg!(target_os = "macos") {
        &[
            ("Chrome", "Google/Chrome"),
            ("Chrome Beta", "Google/Chrome Beta"),
            ("Chromium", "Chromium"),
            ("Brave", "BraveSoftware/Brave-Browser"),
            ("Edge", "Microsoft Edge"),
            ("Arc", "Arc/User Data"),
        ]
    } else {
        &[
            ("Chrome", "google-chrome"),
            ("Chrome Beta", "google-chrome-beta"),
            ("Chromium", "chromium"),
            ("Brave", "BraveSoftware/Brave-Browser"),
            ("Edge", "microsoft-edge"),
        ]
    };
    browsers.iter().map(|(name, dir)| (*name, base.join(dir).join("NativeMessagingHosts"))).collect()
}

/// Register the helper with every installed Chromium-based browser.
#[cfg(not(windows))]
pub fn install(exe: &Path) -> std::io::Result<Vec<String>> {
    let body = serde_json::to_vec_pretty(&manifest(exe)).unwrap_or_default();
    let mut done = Vec::new();
    for (name, dir) in host_dirs() {
        // Only browsers that are installed (their profile folder exists).
        if !dir.parent().is_some_and(|p| p.is_dir()) {
            continue;
        }
        std::fs::create_dir_all(&dir)?;
        let file = dir.join(format!("{HOST_NAME}.json"));
        if std::fs::read(&file).ok().as_deref() != Some(&body[..]) {
            std::fs::write(&file, &body)?;
        }
        done.push(name.to_string());
    }
    Ok(done)
}

#[cfg(not(windows))]
pub fn status() -> Status {
    let browsers = host_dirs()
        .into_iter()
        .filter(|(_, dir)| dir.join(format!("{HOST_NAME}.json")).is_file())
        .map(|(name, _)| name.to_string())
        .collect();
    Status { browsers, extension_id: EXTENSION_IDS[0] }
}

#[cfg(windows)]
const REG_KEYS: &[(&str, &str)] = &[
    ("Chrome", r"HKCU\Software\Google\Chrome\NativeMessagingHosts\app.typetotex.host"),
    ("Edge", r"HKCU\Software\Microsoft\Edge\NativeMessagingHosts\app.typetotex.host"),
    ("Brave", r"HKCU\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\app.typetotex.host"),
];

/// On Windows the manifest is a file anywhere, pointed to from the registry.
#[cfg(windows)]
pub fn install(exe: &Path) -> std::io::Result<Vec<String>> {
    use std::os::windows::process::CommandExt;
    let dir = std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_default().join("TypeToTeX");
    std::fs::create_dir_all(&dir)?;
    let file = dir.join(format!("{HOST_NAME}.json"));
    std::fs::write(&file, serde_json::to_vec_pretty(&manifest(exe)).unwrap_or_default())?;
    let mut done = Vec::new();
    for (name, key) in REG_KEYS {
        let ok = std::process::Command::new("reg")
            .args(["add", key, "/ve", "/t", "REG_SZ", "/d"])
            .arg(&file)
            .arg("/f")
            .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
            .status()
            .is_ok_and(|s| s.success());
        if ok {
            done.push(name.to_string());
        }
    }
    Ok(done)
}

#[cfg(windows)]
pub fn status() -> Status {
    use std::os::windows::process::CommandExt;
    let browsers = REG_KEYS
        .iter()
        .filter(|(_, key)| {
            std::process::Command::new("reg")
                .args(["query", key, "/ve"])
                .creation_flags(0x0800_0000)
                .output()
                .is_ok_and(|o| o.status.success())
        })
        .map(|(name, _)| name.to_string())
        .collect();
    Status { browsers, extension_id: EXTENSION_IDS[0] }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manifest_names_the_host_and_extension() {
        let m = manifest(Path::new("/Applications/TypeToTeX.app/Contents/MacOS/TypeToTeX"));
        assert_eq!(m["name"], HOST_NAME);
        assert_eq!(m["type"], "stdio");
        assert_eq!(m["allowed_origins"][0], "chrome-extension://noiggeoaafkkbbbdnclfmppfjkohfkon/");
    }
}
