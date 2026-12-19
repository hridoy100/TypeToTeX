//! TypeToTeX desktop app. The frontend talks to these commands through Tauri's IPC.

mod compile;
mod diagnostics;
mod error;
mod index;
mod project_config;
mod settings;
mod synctex;
mod templates;
mod toolchain;
mod watcher;
mod workspace;

use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{ipc::Response, Manager, State};

use compile::{BuildHandle, BuildOutcome, Engine};
use error::{Error, Result};
use settings::Settings;
use workspace::{Entry, Workspace};

struct AppState {
    workspace: Mutex<Option<Workspace>>,
    settings: Mutex<Settings>,
    settings_path: PathBuf,
    build: BuildHandle,
    /// Dropped (and so stopped) when another project opens.
    watcher: Mutex<Option<watcher::ProjectWatcher>>,
}

impl AppState {
    fn with_workspace<T>(&self, f: impl FnOnce(&Workspace) -> Result<T>) -> Result<T> {
        let guard = self.workspace.lock().unwrap();
        let ws = guard.as_ref().ok_or(Error::NoProject)?;
        f(ws)
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenedProject {
    root: String,
    name: String,
    tree: Vec<Entry>,
    config: project_config::ProjectConfig,
}

#[tauri::command]
fn open_project(path: String, app: tauri::AppHandle, state: State<AppState>) -> Result<OpenedProject> {
    let ws = Workspace::open(&path)?;
    let opened = OpenedProject {
        root: ws.root().display().to_string(),
        name: ws
            .root()
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "Project".into()),
        tree: ws.tree()?,
        config: project_config::load(&ws),
    };
    {
        let mut settings = state.settings.lock().unwrap();
        settings.remember_project(ws.root());
        settings.save(&state.settings_path)?;
    }
    // Watching is a convenience: if the OS refuses, the refresh button still works.
    *state.watcher.lock().unwrap() = watcher::watch(app, ws.root().to_path_buf()).ok();
    *state.workspace.lock().unwrap() = Some(ws);
    Ok(opened)
}

#[tauri::command]
fn project_tree(state: State<AppState>) -> Result<Vec<Entry>> {
    state.with_workspace(|ws| ws.tree())
}

#[tauri::command]
fn read_file(path: String, state: State<AppState>) -> Result<String> {
    state.with_workspace(|ws| ws.read(&path))
}

#[tauri::command]
fn write_file(path: String, contents: String, state: State<AppState>) -> Result<()> {
    state.with_workspace(|ws| ws.write(&path, &contents))
}

#[tauri::command]
fn create_entry(path: String, is_dir: bool, state: State<AppState>) -> Result<()> {
    state.with_workspace(|ws| ws.create(&path, is_dir))
}

#[tauri::command]
fn rename_entry(from: String, to: String, state: State<AppState>) -> Result<()> {
    state.with_workspace(|ws| ws.rename(&from, &to))
}

#[tauri::command]
fn import_files(sources: Vec<String>, dest_dir: String, state: State<AppState>) -> Result<Vec<String>> {
    let sources: Vec<PathBuf> = sources.into_iter().map(PathBuf::from).collect();
    state.with_workspace(|ws| ws.import(&sources, &dest_dir))
}

#[tauri::command]
fn delete_entry(path: String, state: State<AppState>) -> Result<()> {
    state.with_workspace(|ws| ws.delete(&path))
}

/// Raw bytes of a project file (used for the PDF), sent without JSON encoding.
#[tauri::command]
fn read_binary(path: String, state: State<AppState>) -> Result<Response> {
    let full = state.with_workspace(|ws| ws.resolve(&path))?;
    Ok(Response::new(std::fs::read(full)?))
}

#[tauri::command]
async fn compile(main_file: String, engine: Option<Engine>, quick: Option<bool>, state: State<'_, AppState>) -> Result<BuildOutcome> {
    let root = project_root(&state)?;
    let handle = state.build.clone();
    let mode = if quick.unwrap_or(false) { compile::Mode::Quick } else { compile::Mode::Full };
    tauri::async_runtime::spawn_blocking(move || compile::build(&root, &main_file, engine, mode, &handle))
        .await
        .map_err(|e| Error::Io(std::io::Error::other(e.to_string())))?
}

fn project_root(state: &State<AppState>) -> Result<PathBuf> {
    state.with_workspace(|ws| Ok(ws.root().to_path_buf()))
}

#[tauri::command]
async fn sync_to_pdf(main_file: String, file: String, line: u32, state: State<'_, AppState>) -> Result<Option<synctex::PdfSpot>> {
    let root = project_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || synctex::forward(&root, &main_file, &file, line))
        .await
        .map_err(|e| Error::Io(std::io::Error::other(e.to_string())))?
}

#[tauri::command]
async fn sync_to_source(main_file: String, page: u32, x: f64, y: f64, state: State<'_, AppState>) -> Result<Option<synctex::SourceSpot>> {
    let root = project_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || synctex::inverse(&root, &main_file, page, x, y))
        .await
        .map_err(|e| Error::Io(std::io::Error::other(e.to_string())))?
}

#[tauri::command]
fn cancel_compile(state: State<AppState>) {
    state.build.cancel();
}

#[tauri::command]
fn project_index(state: State<AppState>) -> Result<index::ProjectIndex> {
    state.with_workspace(index::scan)
}

#[tauri::command]
fn save_project_config(config: project_config::ProjectConfig, state: State<AppState>) -> Result<()> {
    state.with_workspace(|ws| project_config::save(ws, &config))
}

#[tauri::command]
async fn toolchain_status() -> toolchain::ToolchainStatus {
    tauri::async_runtime::spawn_blocking(toolchain::status).await.unwrap_or_else(|_| toolchain::ToolchainStatus {
        distribution: None,
        tools: Vec::new(),
        ready: false,
        os: "",
    })
}

#[tauri::command]
fn list_templates() -> Vec<templates::TemplateInfo> {
    templates::list()
}

#[tauri::command]
fn create_project(parent: String, name: String, template: String) -> Result<String> {
    Ok(templates::create(std::path::Path::new(&parent), &name, &template)?.display().to_string())
}

#[tauri::command]
fn get_settings(state: State<AppState>) -> Settings {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
fn save_settings(settings: Settings, state: State<AppState>) -> Result<()> {
    settings.save(&state.settings_path)?;
    *state.settings.lock().unwrap() = settings;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let settings_path = settings::settings_file(config_dir.clone());
            let settings = settings::load_with_fallback(&settings_path, &config_dir);
            app.manage(AppState {
                workspace: Mutex::new(None),
                settings: Mutex::new(settings),
                settings_path,
                build: BuildHandle::default(),
                watcher: Mutex::new(None),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_project,
            project_tree,
            read_file,
            write_file,
            create_entry,
            rename_entry,
            delete_entry,
            import_files,
            read_binary,
            compile,
            cancel_compile,
            sync_to_pdf,
            sync_to_source,
            project_index,
            save_project_config,
            toolchain_status,
            list_templates,
            create_project,
            get_settings,
            save_settings,
        ])
        .run(tauri::generate_context!())
        .expect("TypeToTeX failed to start");
}
