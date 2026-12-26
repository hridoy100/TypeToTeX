//! Helper mode for the TypeToTeX Chrome extension. Chrome starts this program
//! (registered by chrome.rs) and exchanges JSON messages over stdin/stdout, each
//! prefixed with its length as a native-endian u32. Requests look like
//! `{"id": 1, "cmd": "read_file", "args": {"path": "main.tex"}}` and get
//! `{"id": 1, "ok": ...}` or `{"id": 1, "err": "..."}`. The helper also sends
//! `{"event": "project-changed", "payload": [...]}` when files change on disk.
//!
//! The commands are the same ones the desktop window uses, so the extension is
//! the same editor with the same projects, settings and GitHub sign-in.

use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};

use base64::Engine as _;
use serde::de::DeserializeOwned;
use serde_json::{json, Value};

use crate::compile::{self, Engine};
use crate::error::{Error, Result};
use crate::{ai, collab, engine, github, heart, index, merge, models, p2p, project_config, settings::Settings, sync, synctex, templates, toolchain, trial, voice, AppState};

/// Chrome refuses messages from a host larger than 1 MB, so longer replies are
/// sent in parts that the extension joins back together.
const PART: usize = 512 * 1024;

/// True when Chrome started this program as the extension's helper: it passes
/// the calling extension's origin as an argument.
pub fn launched_by_browser() -> bool {
    std::env::args().skip(1).any(|a| a.starts_with("chrome-extension://"))
}

/// The same folder the desktop app keeps its settings in (Tauri's app_config_dir).
fn config_dir() -> PathBuf {
    const ID: &str = "app.typetotex.editor";
    let home = || std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_default().join(ID)
    } else if cfg!(target_os = "macos") {
        home().join("Library/Application Support").join(ID)
    } else {
        std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).unwrap_or_else(|| home().join(".config")).join(ID)
    }
}

type Out = Arc<Mutex<io::Stdout>>;

fn send(out: &Out, msg: &Value) {
    let text = msg.to_string();
    let mut out = out.lock().unwrap();
    let mut write = |v: &Value| {
        let bytes = v.to_string().into_bytes();
        let _ = out.write_all(&(bytes.len() as u32).to_ne_bytes());
        let _ = out.write_all(&bytes);
    };
    if text.len() <= PART {
        write(msg);
    } else {
        let id = msg.get("id").cloned().unwrap_or(Value::Null);
        let pieces = split_utf8(&text, PART);
        for (i, piece) in pieces.iter().enumerate() {
            write(&json!({ "id": id, "part": i, "parts": pieces.len(), "data": piece }));
        }
    }
    let _ = out.flush();
}

/// Split text into pieces of at most `max` bytes, never inside a character.
fn split_utf8(text: &str, max: usize) -> Vec<&str> {
    let mut pieces = Vec::new();
    let mut rest = text;
    while !rest.is_empty() {
        let mut cut = rest.len().min(max);
        while !rest.is_char_boundary(cut) {
            cut -= 1;
        }
        pieces.push(&rest[..cut]);
        rest = &rest[cut..];
    }
    pieces
}

fn read_message(input: &mut impl Read) -> Option<Value> {
    let mut len = [0u8; 4];
    input.read_exact(&mut len).ok()?;
    let mut body = vec![0u8; u32::from_ne_bytes(len) as usize];
    input.read_exact(&mut body).ok()?;
    serde_json::from_slice(&body).ok()
}

/// Work that must run on the main thread (native file dialogs on macOS).
type MainJob = Box<dyn FnOnce() + Send>;

/// macOS treats a program inside an .app bundle as an app that is starting up,
/// and shows the spinning "launching" cursor until it checks in. The helper has
/// no windows, so tell macOS it is a background process right away.
#[cfg(target_os = "macos")]
mod mac {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy};

    fn set(policy: NSApplicationActivationPolicy, activate: bool) {
        if let Some(mtm) = MainThreadMarker::new() {
            let app = NSApplication::sharedApplication(mtm);
            app.setActivationPolicy(policy);
            if activate {
                #[allow(deprecated)]
                app.activateIgnoringOtherApps(true);
            }
        }
    }

    pub fn background() {
        set(NSApplicationActivationPolicy::Prohibited, false);
        if let Some(mtm) = MainThreadMarker::new() {
            NSApplication::sharedApplication(mtm).finishLaunching();
        }
    }

    /// While a file dialog is open the helper needs to be a (Dock-less) app in front.
    pub fn for_dialog() {
        set(NSApplicationActivationPolicy::Accessory, true);
    }
}

/// Keep a process without windows out of the Dock.
pub(crate) fn stay_in_background() {
    #[cfg(target_os = "macos")]
    mac::background();
}

/// Serve the extension until Chrome closes the connection.
pub fn run() {
    stay_in_background();
    let state = Arc::new(AppState::load(config_dir()));
    let out: Out = Arc::new(Mutex::new(io::stdout()));
    let (main_tx, main_rx) = mpsc::channel::<Option<MainJob>>();

    let live = state.live.clone();
    let reader_tx = main_tx.clone();
    std::thread::spawn(move || {
        let mut input = io::stdin().lock();
        while let Some(msg) = read_message(&mut input) {
            let id = msg.get("id").cloned().unwrap_or(Value::Null);
            let cmd = msg.get("cmd").and_then(Value::as_str).unwrap_or_default().to_string();
            let args = msg.get("args").cloned().unwrap_or_else(|| json!({}));
            let (state, out) = (state.clone(), out.clone());
            let reply_out = out.clone();
            let reply = move |result: Result<Value>| {
                send(&reply_out, &match result {
                    Ok(v) => json!({ "id": id, "ok": v }),
                    Err(e) => json!({ "id": id, "err": e.to_string() }),
                })
            };
            if matches!(cmd.as_str(), "pick_folder" | "pick_files") {
                let _ = reader_tx.send(Some(Box::new(move || reply(dialog(&cmd, &args)))));
            } else {
                // Each request on its own thread, so a long compile doesn't hold up
                // others (Stop, typing, file reads).
                std::thread::spawn(move || reply(dispatch(&state, &out, &cmd, args)));
            }
        }
        let _ = reader_tx.send(None);
    });

    while let Ok(Some(job)) = main_rx.recv() {
        job();
    }
    // Chrome closed the connection: stop any build and leave.
    live.stop();
    std::process::exit(0);
}

fn dialog(cmd: &str, args: &Value) -> Result<Value> {
    #[cfg(target_os = "macos")]
    mac::for_dialog();
    let result = show_dialog(cmd, args);
    #[cfg(target_os = "macos")]
    mac::background();
    result
}

fn show_dialog(cmd: &str, args: &Value) -> Result<Value> {
    let title = args.get("title").and_then(Value::as_str).unwrap_or("TypeToTeX");
    let dialog = rfd::FileDialog::new().set_title(title);
    let paths: Vec<PathBuf> = match cmd {
        "pick_folder" => dialog.pick_folder().into_iter().collect(),
        _ if args.get("folders").and_then(Value::as_bool) == Some(true) => dialog.pick_folders().unwrap_or_default(),
        _ => match args.get("extension").and_then(Value::as_str) {
            Some(e) => dialog.add_filter(e.to_uppercase(), &[e]).pick_file().into_iter().collect(),
            None => dialog.pick_files().unwrap_or_default(),
        },
    };
    let paths: Vec<String> = paths.into_iter().map(|p| p.display().to_string()).collect();
    Ok(if cmd == "pick_folder" { json!(paths.first()) } else { json!(paths) })
}

fn arg<T: DeserializeOwned>(args: &Value, key: &str) -> Result<T> {
    serde_json::from_value(args.get(key).cloned().unwrap_or(Value::Null)).map_err(|e| Error::Io(io::Error::other(format!("bad argument {key}: {e}"))))
}

fn to_json<T: serde::Serialize>(v: T) -> Result<Value> {
    serde_json::to_value(v).map_err(|e| Error::Io(io::Error::other(e.to_string())))
}

fn signed_in(state: &AppState) -> Result<github::Account> {
    github::load_account(&state.account_path).ok_or_else(|| Error::GitHub("Sign in to GitHub first.".into()))
}

fn root(state: &AppState) -> Result<PathBuf> {
    state.with_workspace(|ws| Ok(ws.root().to_path_buf()))
}

fn save_account(path: &Path, token: String) -> Result<String> {
    let login = github::Api::new(token.clone()).login()?;
    github::save_account(path, &github::Account { token, login: login.clone() })?;
    Ok(login)
}

fn dispatch(state: &AppState, out: &Out, cmd: &str, a: Value) -> Result<Value> {
    match cmd {
        "open_project" => {
            let out = out.clone();
            to_json(state.open(&arg::<String>(&a, "path")?, move |changed| send(&out, &json!({ "event": "project-changed", "payload": changed })))?)
        }
        "project_tree" => to_json(state.with_workspace(|ws| ws.tree())?),
        "read_file" => to_json(state.with_workspace(|ws| ws.read(&arg::<String>(&a, "path")?))?),
        "write_file" => to_json(state.with_workspace(|ws| ws.write(&arg::<String>(&a, "path")?, &arg::<String>(&a, "contents")?))?),
        "save_file" => to_json(state.with_workspace(|ws| ws.save(&arg::<String>(&a, "path")?, &arg::<String>(&a, "contents")?, &arg::<String>(&a, "expected")?))?),
        "merge_text" => to_json(merge::merge(&arg::<String>(&a, "base")?, &arg::<String>(&a, "mine")?, &arg::<String>(&a, "theirs")?)),
        "create_entry" => to_json(state.with_workspace(|ws| ws.create(&arg::<String>(&a, "path")?, arg(&a, "isDir")?))?),
        "rename_entry" => to_json(state.with_workspace(|ws| ws.rename(&arg::<String>(&a, "from")?, &arg::<String>(&a, "to")?))?),
        "delete_entry" => to_json(state.with_workspace(|ws| ws.delete(&arg::<String>(&a, "path")?))?),
        "import_files" => {
            let sources: Vec<PathBuf> = arg::<Vec<String>>(&a, "sources")?.into_iter().map(PathBuf::from).collect();
            to_json(state.with_workspace(|ws| ws.import(&sources, &arg::<String>(&a, "destDir")?))?)
        }
        // Bytes travel as base64; the extension turns them back into an ArrayBuffer.
        "read_binary" => {
            let full = state.with_workspace(|ws| ws.resolve(&arg::<String>(&a, "path")?))?;
            Ok(json!({ "$bytes": base64::engine::general_purpose::STANDARD.encode(std::fs::read(full)?) }))
        }
        "compile" => {
            let mode = compile::Mode::parse(arg::<Option<String>>(&a, "mode")?.as_deref(), arg(&a, "file")?);
            to_json(compile::build(&root(state)?, &arg::<String>(&a, "mainFile")?, arg::<Option<Engine>>(&a, "engine")?, mode, &state.build)?)
        }
        "trial" => to_json(trial::run(
            &root(state)?,
            &arg::<String>(&a, "mainFile")?,
            arg::<Option<Engine>>(&a, "engine")?,
            &arg(&a, "overrides")?,
            arg::<Option<String>>(&a, "document")?.as_deref(),
            std::time::Duration::from_millis(arg(&a, "limitMs")?),
        )?),
        "tex_sources" => to_json(state.with_workspace(trial::sources)?),
        "write_binary" => to_json(state.with_workspace(|ws| ws.add_binary(&arg::<String>(&a, "path")?, &arg::<String>(&a, "contents")?))?),
        "ai_request" => {
            let url = arg::<String>(&a, "url")?;
            let work = ai::request(arg(&a, "id")?, &url, arg(&a, "body")?, |chunk| send(out, &json!({ "event": "ai-chunk", "payload": chunk })));
            to_json(tauri::async_runtime::block_on(work)?)
        }
        "ai_cancel" => {
            ai::cancel(&arg::<String>(&a, "id")?);
            Ok(Value::Null)
        }
        "engine_info" => to_json(engine::info()),
        "engine_start" => to_json(engine::start(&arg::<String>(&a, "id")?)?),
        "engine_stop" => {
            engine::stop();
            Ok(Value::Null)
        }
        "voice_list" => to_json(voice::list()?),
        "voice_speak" => to_json(voice::speak(&arg::<String>(&a, "text")?, &arg::<String>(&a, "voice")?, &arg::<String>(&a, "language")?, arg(&a, "speed")?)?),
        "voice_stop" => {
            voice::stop();
            Ok(Value::Null)
        }
        "heart_status" => to_json(heart::status()),
        "heart_file" => Ok(json!({ "$bytes": base64::engine::general_purpose::STANDARD.encode(heart::file(&arg::<String>(&a, "name")?)?) })),
        "heart_speak" => Ok(json!({ "$bytes": base64::engine::general_purpose::STANDARD.encode(heart::speak(&arg::<Vec<i32>>(&a, "tokens")?, arg(&a, "speed")?)?) })),
        "model_download" => to_json(crate::download_model(&arg::<String>(&a, "id")?, |p| send(out, &json!({ "event": "model-progress", "payload": p })))?),
        "model_stop_download" => {
            models::stop_download(&arg::<String>(&a, "id")?);
            Ok(Value::Null)
        }
        "model_add" => to_json(crate::own_models::add(&arg::<PathBuf>(&a, "path")?)?),
        "model_delete" => to_json(crate::delete_model(&arg::<String>(&a, "id")?)?),
        "cancel_compile" => {
            state.build.cancel();
            Ok(Value::Null)
        }
        "live_preview" => to_json(state.live.run(&root(state)?, &arg(&a, "request")?)?),
        "live_stop" => {
            state.live.stop();
            Ok(Value::Null)
        }
        "clean_build" => to_json(compile::clean(&root(state)?)?),
        "sync_to_pdf" => to_json(synctex::forward(
            &root(state)?,
            &arg::<String>(&a, "mainFile")?,
            &arg::<String>(&a, "file")?,
            arg(&a, "line")?,
            arg::<Option<String>>(&a, "pdf")?.as_deref(),
        )?),
        "sync_to_source" => to_json(synctex::inverse(
            &root(state)?,
            &arg::<String>(&a, "mainFile")?,
            arg(&a, "page")?,
            arg(&a, "x")?,
            arg(&a, "y")?,
            arg::<Option<String>>(&a, "pdf")?.as_deref(),
        )?),
        "project_index" => to_json(state.with_workspace(index::scan)?),
        "save_project_config" => to_json(state.with_workspace(|ws| project_config::save(ws, &arg(&a, "config")?))?),
        "toolchain_status" => to_json(toolchain::status()),
        "list_templates" => to_json(templates::list()),
        "create_project" => to_json(
            templates::create(Path::new(&arg::<String>(&a, "parent")?), &arg::<String>(&a, "name")?, &arg::<String>(&a, "template")?)?
                .display()
                .to_string(),
        ),
        "get_settings" => to_json(state.settings.lock().unwrap().clone()),
        "save_settings" => {
            let settings: Settings = arg(&a, "settings")?;
            settings.save(&state.settings_path)?;
            *state.settings.lock().unwrap() = settings;
            Ok(Value::Null)
        }
        "github_status" => to_json(state.github_status()),
        "github_start_login" => to_json(github::start_device_flow()?),
        "github_finish_login" => {
            let token = github::finish_device_flow(&arg::<String>(&a, "deviceCode")?, arg(&a, "interval")?, arg(&a, "expiresIn")?)?;
            to_json(save_account(&state.account_path, token)?)
        }
        "github_use_token" => to_json(save_account(&state.account_path, arg::<String>(&a, "token")?.trim().to_string())?),
        "github_sign_out" => to_json(github::forget_account(&state.account_path)?),
        "github_repos" => to_json(github::Api::new(signed_in(state)?.token).repos()?),
        "github_create_repo" => to_json(github::Api::new(signed_in(state)?.token).create_repo(&arg::<String>(&a, "name")?, arg(&a, "private")?)?),
        "github_link" => to_json(state.with_workspace(|ws| sync::new_link(ws, arg(&a, "owner")?, arg(&a, "repo")?, arg(&a, "branch")?))?),
        "github_unlink" => to_json(state.with_workspace(sync::remove_link)?),
        "github_sync" => to_json(collab::sync(&state.collab(), &arg::<Option<sync::Together>>(&a, "together")?.unwrap_or_default())?),
        "together_start" => {
            let out = out.clone();
            let links = state.links.clone();
            to_json(tauri::async_runtime::block_on(links.start(move |event| send(&out, &json!({ "event": "together", "payload": event }))))?)
        }
        "together_meet" => {
            state.links.meet(&arg::<Vec<p2p::Address>>(&a, "people")?);
            Ok(Value::Null)
        }
        "together_send" => {
            state.links.send(arg::<Option<String>>(&a, "to")?.as_deref(), arg(&a, "data")?);
            Ok(Value::Null)
        }
        "together_stop" => {
            state.links.stop();
            Ok(Value::Null)
        }
        "collab" => collab::dispatch(&state.collab(), &arg::<String>(&a, "cmd")?, a.get("args").unwrap_or(&Value::Null)),
        "reveal" => {
            reveal(Path::new(&arg::<String>(&a, "path")?))?;
            Ok(Value::Null)
        }
        "host_info" => Ok(json!({ "version": env!("CARGO_PKG_VERSION") })),
        other => Err(Error::Io(io::Error::other(format!("unknown command {other}")))),
    }
}

/// Show a folder in Finder, Explorer or the file manager.
fn reveal(path: &Path) -> Result<()> {
    let mut cmd = if cfg!(target_os = "macos") {
        let mut c = std::process::Command::new("open");
        c.arg("-R").arg(path);
        c
    } else if cfg!(windows) {
        let mut c = std::process::Command::new("explorer");
        c.arg(path);
        c
    } else {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(path);
        c
    };
    cmd.spawn()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_long_text_on_character_boundaries() {
        let text = "aé".repeat(10);
        let pieces = split_utf8(&text, 4);
        assert!(pieces.iter().all(|p| p.len() <= 4));
        assert_eq!(pieces.concat(), text);
    }

    #[test]
    fn reads_length_prefixed_messages() {
        let body = br#"{"id":1,"cmd":"host_info"}"#;
        let mut bytes = (body.len() as u32).to_ne_bytes().to_vec();
        bytes.extend_from_slice(body);
        let msg = read_message(&mut &bytes[..]).unwrap();
        assert_eq!(msg["cmd"], "host_info");
        assert!(read_message(&mut &b""[..]).is_none());
    }

    #[test]
    fn serves_a_project() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("main.tex"), "\\documentclass{article}\\begin{document}Hi\\end{document}").unwrap();
        let state = AppState::load(dir.path().join("config"));
        let out: Out = Arc::new(Mutex::new(io::stdout()));
        let opened = dispatch(&state, &out, "open_project", json!({ "path": dir.path().display().to_string() })).unwrap();
        assert_eq!(opened["tree"][0]["name"], "main.tex");
        let text = dispatch(&state, &out, "read_file", json!({ "path": "main.tex" })).unwrap();
        assert!(text.as_str().unwrap().contains("Hi"));
        dispatch(&state, &out, "write_file", json!({ "path": "main.tex", "contents": "changed" })).unwrap();
        let bytes = dispatch(&state, &out, "read_binary", json!({ "path": "main.tex" })).unwrap();
        assert_eq!(bytes["$bytes"], "Y2hhbmdlZA==");
        assert!(dispatch(&state, &out, "nope", json!({})).is_err());
    }
}
