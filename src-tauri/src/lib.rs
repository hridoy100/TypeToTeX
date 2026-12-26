//! TypeToTeX desktop app. The frontend talks to these commands through Tauri's IPC.

mod ai;
mod chrome;
mod collab;
mod compile;
mod diagnostics;
pub mod engine;
mod error;
mod github;
mod heart;
pub mod host;
mod index;
mod live;
mod mend;
mod merge;
mod models;
mod own_models;
mod p2p;
mod project_config;
mod review;
mod settings;
mod suggest;
mod sync;
mod synctex;
mod templates;
mod toolchain;
mod trial;
mod voice;
mod watcher;
mod workspace;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{ipc::Response, Manager, State};

use compile::{BuildHandle, BuildOutcome, Engine};
use error::{Error, Result};
use settings::Settings;
use workspace::{Entry, Workspace};

struct AppState {
    workspace: Mutex<Option<Workspace>>,
    settings: Mutex<Settings>,
    settings_path: PathBuf,
    /// Where the GitHub sign-in is kept.
    account_path: PathBuf,
    build: BuildHandle,
    live: Arc<live::Live>,
    links: Arc<p2p::Links>,
    /// Dropped (and so stopped) when another project opens.
    watcher: Mutex<Option<watcher::ProjectWatcher>>,
}

impl AppState {
    /// Fresh state using the settings and sign-in stored in `config_dir`.
    fn load(config_dir: PathBuf) -> AppState {
        let settings_path = settings::settings_file(config_dir.clone());
        let settings = settings::load_with_fallback(&settings_path, &config_dir);
        AppState {
            workspace: Mutex::new(None),
            settings: Mutex::new(settings),
            settings_path,
            account_path: github::account_file(&config_dir),
            build: BuildHandle::default(),
            live: Arc::default(),
            links: Arc::default(),
            watcher: Mutex::new(None),
        }
    }

    /// Open a project folder and start watching it; `on_change` gets changed paths.
    fn open(&self, path: &str, on_change: impl Fn(Vec<String>) + Send + 'static) -> Result<OpenedProject> {
        let ws = Workspace::open(path)?;
        self.live.stop();
        self.links.stop();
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
            let mut settings = self.settings.lock().unwrap();
            settings.remember_project(ws.root());
            settings.save(&self.settings_path)?;
        }
        // Watching is a convenience: if the OS refuses, the refresh button still works.
        *self.watcher.lock().unwrap() = watcher::watch(ws.root().to_path_buf(), on_change).ok();
        *self.workspace.lock().unwrap() = Some(ws);
        Ok(opened)
    }

    fn collab(&self) -> collab::Ctx {
        collab::Ctx { account: github::load_account(&self.account_path), workspace: self.workspace.lock().unwrap().clone() }
    }

    fn github_status(&self) -> GitHubStatus {
        let ctx = self.collab();
        GitHubStatus {
            login: ctx.account.map(|a| a.login),
            device_flow: github::client_id().is_some(),
            // The window doesn't need the list of every file.
            link: ctx.workspace.as_ref().and_then(sync::load_link).map(|l| sync::Link { files: Default::default(), ..l }),
        }
    }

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
    use tauri::Emitter;
    state.open(&path, move |changed| {
        let _ = app.emit("project-changed", changed);
    })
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

/// Save an edit that started from `expected`; false if the file has changed on disk since.
#[tauri::command]
fn save_file(path: String, contents: String, expected: String, state: State<AppState>) -> Result<bool> {
    state.with_workspace(|ws| ws.save(&path, &contents, &expected))
}

/// Combine two edits of the same text. No project needed.
#[tauri::command]
fn merge_text(base: String, mine: String, theirs: String) -> Vec<merge::Chunk> {
    merge::merge(&base, &mine, &theirs)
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
async fn compile(main_file: String, engine: Option<Engine>, mode: Option<String>, file: Option<String>, state: State<'_, AppState>) -> Result<BuildOutcome> {
    let root = project_root(&state)?;
    let handle = state.build.clone();
    let mode = compile::Mode::parse(mode.as_deref(), file);
    tauri::async_runtime::spawn_blocking(move || compile::build(&root, &main_file, engine, mode, &handle))
        .await
        .map_err(|e| Error::Io(std::io::Error::other(e.to_string())))?
}

/// Typeset unsaved text for the live preview.
#[tauri::command]
async fn live_preview(request: live::Request, state: State<'_, AppState>) -> Result<live::Outcome> {
    let root = project_root(&state)?;
    let live = state.live.clone();
    blocking(move || live.run(&root, &request)).await
}

#[tauri::command]
async fn live_stop(state: State<'_, AppState>) -> Result<()> {
    let live = state.live.clone();
    blocking(move || {
        live.stop();
        Ok(())
    })
    .await
}

/// Typeset once with some files replaced, or a made-up `document`, writing nothing the user sees.
#[tauri::command]
async fn trial(
    main_file: String,
    engine: Option<Engine>,
    overrides: std::collections::HashMap<String, String>,
    document: Option<String>,
    limit_ms: u64,
    state: State<'_, AppState>,
) -> Result<trial::TrialOutcome> {
    let root = project_root(&state)?;
    let limit = std::time::Duration::from_millis(limit_ms);
    tauri::async_runtime::spawn_blocking(move || trial::run(&root, &main_file, engine, &overrides, document.as_deref(), limit))
        .await
        .map_err(|e| Error::Io(std::io::Error::other(e.to_string())))?
}

#[tauri::command]
async fn tex_sources(state: State<'_, AppState>) -> Result<trial::Sources> {
    state.with_workspace(trial::sources)
}

/// Save a new file from base64, such as a pasted picture.
#[tauri::command]
fn write_binary(path: String, contents: String, state: State<AppState>) -> Result<()> {
    state.with_workspace(|ws| ws.add_binary(&path, &contents))
}

/// Ask a model server on this computer; the reply also arrives in pieces as "ai-chunk" events.
#[tauri::command]
async fn ai_request(id: String, url: String, body: Option<String>, app: tauri::AppHandle) -> Result<ai::Reply> {
    use tauri::Emitter;
    ai::request(id, &url, body, |chunk| {
        let _ = app.emit("ai-chunk", chunk);
    })
    .await
}

#[tauri::command]
fn ai_cancel(id: String) {
    ai::cancel(&id);
}

// ---------- The built-in model engine ----------

#[tauri::command]
async fn engine_info() -> Result<engine::Info> {
    blocking(|| Ok(engine::info())).await
}

#[tauri::command]
async fn engine_start(id: String) -> Result<String> {
    blocking(move || engine::start(&id)).await
}

#[tauri::command]
async fn engine_stop() -> Result<()> {
    blocking(|| {
        engine::stop();
        Ok(())
    })
    .await
}

#[tauri::command]
async fn voice_list() -> Result<Vec<voice::Voice>> {
    blocking(voice::list).await
}

#[tauri::command]
async fn voice_speak(text: String, voice: String, language: String, speed: f64) -> Result<bool> {
    blocking(move || voice::speak(&text, &voice, &language, speed)).await
}

#[tauri::command]
fn voice_stop() {
    voice::stop();
}

#[tauri::command]
async fn heart_status() -> Result<models::Status> {
    blocking(|| Ok(heart::status())).await
}

#[tauri::command]
async fn heart_file(name: String) -> Result<Response> {
    blocking(move || Ok(Response::new(heart::file(&name)?))).await
}

#[tauri::command]
async fn heart_speak(tokens: Vec<i32>, speed: f32) -> Result<Response> {
    blocking(move || Ok(Response::new(heart::speak(&tokens, speed)?))).await
}

#[tauri::command]
async fn model_download(id: String, app: tauri::AppHandle) -> Result<()> {
    use tauri::Emitter;
    blocking(move || {
        download_model(&id, |p| {
            let _ = app.emit("model-progress", p);
        })
    })
    .await
}

#[tauri::command]
fn model_stop_download(id: String) {
    models::stop_download(&id);
}

#[tauri::command]
async fn model_add(path: PathBuf) -> Result<own_models::Status> {
    blocking(move || own_models::add(&path)).await
}

#[tauri::command]
async fn model_delete(id: String) -> Result<()> {
    blocking(move || delete_model(&id)).await
}

fn download_model(id: &str, on_progress: impl Fn(models::Progress)) -> Result<()> {
    if id == heart::id() {
        heart::download(on_progress)
    } else {
        models::download(id, on_progress)
    }
}

fn delete_model(id: &str) -> Result<()> {
    if id == heart::id() {
        return heart::delete();
    }
    engine::stop_model(id);
    if own_models::is_own(id) {
        own_models::remove(id)
    } else {
        models::delete(id)
    }
}

fn project_root(state: &State<AppState>) -> Result<PathBuf> {
    state.with_workspace(|ws| Ok(ws.root().to_path_buf()))
}

#[tauri::command]
async fn clean_build(state: State<'_, AppState>) -> Result<()> {
    let root = project_root(&state)?;
    compile::clean(&root)
}

#[tauri::command]
async fn sync_to_pdf(main_file: String, file: String, line: u32, pdf: Option<String>, state: State<'_, AppState>) -> Result<Option<synctex::PdfSpot>> {
    let root = project_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || synctex::forward(&root, &main_file, &file, line, pdf.as_deref()))
        .await
        .map_err(|e| Error::Io(std::io::Error::other(e.to_string())))?
}

#[tauri::command]
async fn sync_to_source(main_file: String, page: u32, x: f64, y: f64, pdf: Option<String>, state: State<'_, AppState>) -> Result<Option<synctex::SourceSpot>> {
    let root = project_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || synctex::inverse(&root, &main_file, page, x, y, pdf.as_deref()))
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

// ---------- GitHub ----------

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitHubStatus {
    /// Signed-in user, if any.
    pub(crate) login: Option<String>,
    /// Whether "Sign in with GitHub" (device flow) is available in this build.
    pub(crate) device_flow: bool,
    /// The open project's repository link, if it has one.
    pub(crate) link: Option<sync::Link>,
}

fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> impl std::future::Future<Output = Result<T>> {
    async move { tauri::async_runtime::spawn_blocking(f).await.map_err(|e| Error::GitHub(e.to_string()))? }
}

fn signed_in(state: &AppState) -> Result<github::Account> {
    github::load_account(&state.account_path).ok_or_else(|| Error::GitHub("Sign in to GitHub first.".into()))
}

#[tauri::command]
fn github_status(state: State<AppState>) -> GitHubStatus {
    state.github_status()
}

#[tauri::command]
async fn github_start_login() -> Result<github::DeviceCode> {
    blocking(github::start_device_flow).await
}

#[tauri::command]
async fn github_finish_login(device_code: String, interval: u64, expires_in: u64, state: State<'_, AppState>) -> Result<String> {
    let path = state.account_path.clone();
    blocking(move || {
        let token = github::finish_device_flow(&device_code, interval, expires_in)?;
        let login = github::Api::new(token.clone()).login()?;
        github::save_account(&path, &github::Account { token, login: login.clone() })?;
        Ok(login)
    })
    .await
}

#[tauri::command]
async fn github_use_token(token: String, state: State<'_, AppState>) -> Result<String> {
    let path = state.account_path.clone();
    blocking(move || {
        let token = token.trim().to_string();
        let login = github::Api::new(token.clone()).login()?;
        github::save_account(&path, &github::Account { token, login: login.clone() })?;
        Ok(login)
    })
    .await
}

#[tauri::command]
fn github_sign_out(state: State<AppState>) -> Result<()> {
    github::forget_account(&state.account_path)
}

#[tauri::command]
async fn github_repos(state: State<'_, AppState>) -> Result<Vec<github::RepoInfo>> {
    let account = signed_in(&state)?;
    blocking(move || github::Api::new(account.token).repos()).await
}

#[tauri::command]
async fn github_create_repo(name: String, private: bool, state: State<'_, AppState>) -> Result<github::RepoInfo> {
    let account = signed_in(&state)?;
    blocking(move || github::Api::new(account.token).create_repo(&name, private)).await
}

#[tauri::command]
fn github_link(owner: String, repo: String, branch: String, state: State<AppState>) -> Result<sync::Link> {
    state.with_workspace(|ws| sync::new_link(ws, owner, repo, branch))
}

#[tauri::command]
fn github_unlink(state: State<AppState>) -> Result<()> {
    state.with_workspace(sync::remove_link)
}

#[tauri::command]
async fn github_sync(together: Option<sync::Together>, state: State<'_, AppState>) -> Result<sync::SyncReport> {
    let ctx = state.collab();
    blocking(move || collab::sync(&ctx, &together.unwrap_or_default())).await
}

/// Live editing with co-authors: see p2p.rs. Returns where this app can be reached.
#[tauri::command]
async fn together_start(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<p2p::Address> {
    use tauri::Emitter;
    let links = state.links.clone();
    links
        .start(move |event| {
            let _ = app.emit("together", event);
        })
        .await
}

#[tauri::command]
fn together_meet(people: Vec<p2p::Address>, state: State<AppState>) {
    state.links.meet(&people);
}

#[tauri::command]
fn together_send(to: Option<String>, data: String, state: State<AppState>) {
    state.links.send(to.as_deref(), data);
}

#[tauri::command]
fn together_stop(state: State<AppState>) {
    state.links.stop();
}

/// Sharing, presence, conflicts and review comments: see collab::dispatch.
#[tauri::command]
async fn collab(cmd: String, args: serde_json::Value, state: State<'_, AppState>) -> Result<serde_json::Value> {
    let ctx = state.collab();
    blocking(move || collab::dispatch(&ctx, &cmd, &args)).await
}

#[tauri::command]
fn chrome_status() -> chrome::Status {
    chrome::status()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            app.manage(AppState::load(config_dir));
            // Let the Chrome extension start this app as its helper. Only writes small
            // files in the user's own browser folders, so it needs no admin rights.
            if let Ok(exe) = std::env::current_exe() {
                let _ = chrome::install(&exe);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_project,
            project_tree,
            read_file,
            write_file,
            save_file,
            merge_text,
            create_entry,
            rename_entry,
            delete_entry,
            import_files,
            read_binary,
            compile,
            cancel_compile,
            live_preview,
            live_stop,
            trial,
            tex_sources,
            write_binary,
            ai_request,
            ai_cancel,
            engine_info,
            engine_start,
            engine_stop,
            voice_list,
            voice_speak,
            voice_stop,
            heart_status,
            heart_file,
            heart_speak,
            model_download,
            model_stop_download,
            model_add,
            model_delete,
            clean_build,
            sync_to_pdf,
            sync_to_source,
            project_index,
            save_project_config,
            toolchain_status,
            list_templates,
            create_project,
            get_settings,
            save_settings,
            github_status,
            github_start_login,
            github_finish_login,
            github_use_token,
            github_sign_out,
            github_repos,
            github_create_repo,
            github_link,
            github_unlink,
            github_sync,
            together_start,
            together_meet,
            together_send,
            together_stop,
            collab,
            chrome_status,
        ])
        .build(tauri::generate_context!())
        .expect("TypeToTeX failed to start")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<AppState>().live.stop();
                engine::stop();
            }
        });
}
