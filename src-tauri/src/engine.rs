//! The model engine that comes with the app: llama.cpp's server, started when an AI feature
//! needs it. It listens on this computer only, behind a key that never leaves this process.
//!
//! It runs under a small guard, this program started with `--model-engine`, which stops it when
//! the app's end of a pipe closes: also when the app crashes or is ended from outside.

use serde::Serialize;
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::error::Result;
use crate::models::{self, failed};
use crate::own_models;

/// The argument that starts this program as the guard.
const GUARD: &str = "--model-engine";
/// Room for a request and its answer, in tokens.
const CONTEXT: &str = "8192";
/// Without a request for this many seconds, the engine lets go of the model's memory.
const IDLE: &str = "300";

struct Running {
    model: String,
    port: u16,
    key: String,
    guard: Child,
    /// The end of what it printed, to say why it stopped.
    log: Arc<Mutex<VecDeque<String>>>,
}

impl Drop for Running {
    fn drop(&mut self) {
        // Closing its input makes the guard end the engine.
        drop(self.guard.stdin.take());
        let _ = self.guard.wait();
    }
}

static RUNNING: Mutex<Option<Running>> = Mutex::new(None);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    /// Whether this app came with an engine that this computer can run.
    pub available: bool,
    /// The computer's memory, in GB.
    pub memory: u64,
    pub models: Vec<models::Status>,
    /// Model files of the user's own.
    pub own: Vec<own_models::Status>,
}

pub fn info() -> Info {
    let mut system = sysinfo::System::new();
    system.refresh_memory();
    // Some of it is often set aside, so 16 GB reads as a little less.
    let memory = (system.total_memory() as f64 / f64::from(1 << 30)).ceil() as u64;
    Info { available: program().is_some(), memory, models: models::list(), own: own_models::list() }
}

/// The engine's program, in the folder the installer put it in.
fn program() -> Option<PathBuf> {
    // It is built for Apple's own chips only.
    if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        return None;
    }
    let exe = std::env::current_exe().ok()?.canonicalize().ok()?;
    let dir = exe.parent()?;
    let name = if cfg!(windows) { "llama-server.exe" } else { "llama-server" };
    ["engine", "../Resources/engine", "../lib/TypeToTeX/engine", "../lib/typetotex/engine"].iter().map(|d| dir.join(d).join(name)).find(|p| p.is_file())
}

/// The key for a request to this address, if the engine is what listens there.
pub fn key_for(url: &reqwest::Url) -> Option<String> {
    let running = RUNNING.lock().unwrap();
    running.as_ref().filter(|r| url.host_str() == Some("127.0.0.1") && url.port() == Some(r.port)).map(|r| r.key.clone())
}

/// What the engine loads.
pub struct Files {
    pub weights: PathBuf,
    /// What lets the model look at pictures.
    pub vision: Option<PathBuf>,
    pub size: u64,
}

/// Run a downloaded model or one of the user's own, and return the engine's address once it answers. Another model
/// that is running makes way.
pub fn start(id: &str) -> Result<String> {
    let files = if own_models::is_own(id) {
        own_models::files(id)?
    } else {
        let (folder, model) = (models::folder(), models::find(id)?);
        if !model.ready(&folder) {
            return Err(failed("This model isn't downloaded."));
        }
        Files { weights: model.path(&folder, &model.weights), vision: Some(model.path(&folder, &model.vision)), size: model.weights.size }
    };
    let program = program().ok_or_else(|| failed("This copy of TypeToTeX has no model engine for this computer."))?;
    match run(&program, id, &files, false) {
        // A graphics driver it can't work with: the processor is slower, but always there.
        Err(Failure::Ended(_)) => run(&program, id, &files, true).map_err(Failure::into),
        other => other.map_err(Failure::into),
    }
}

enum Failure {
    /// The engine ended by itself, saying this.
    Ended(String),
    Other(String),
}

impl From<Failure> for crate::error::Error {
    fn from(f: Failure) -> Self {
        match f {
            Failure::Ended(said) => failed(format!("The model couldn't be started. A smaller one may work. The engine said: {said}")),
            Failure::Other(why) => failed(why),
        }
    }
}

fn run(program: &Path, id: &str, files: &Files, no_gpu: bool) -> std::result::Result<String, Failure> {
    let other = |e: &dyn std::fmt::Display| Failure::Other(e.to_string());
    let port = {
        let mut running = RUNNING.lock().unwrap();
        if let Some(r) = running.as_mut().filter(|r| r.model == id) {
            if !matches!(r.guard.try_wait(), Ok(None)) {
                *running = None;
            }
        }
        match running.as_ref().filter(|r| r.model == id) {
            Some(r) => r.port,
            None => {
                *running = None;
                // Free now; nothing else is likely to take it in the moment before the engine does.
                let port = TcpListener::bind("127.0.0.1:0").and_then(|l| l.local_addr()).map_err(|e| other(&e))?.port();
                let key = random_key().map_err(|e| other(&e))?;
                let mut command = Command::new(std::env::current_exe().map_err(|e| other(&e))?);
                command.arg(GUARD).arg(program).arg("--model").arg(&files.weights);
                if let Some(vision) = &files.vision {
                    command.arg("--mmproj").arg(vision);
                }
                command.args(["--host", "127.0.0.1", "--port", &port.to_string(), "--ctx-size", CONTEXT, "--parallel", "1"]);
                command.args(["--reasoning", "off", "--sleep-idle-seconds", IDLE, "--offline", "--no-ui"]);
                if no_gpu {
                    command.args(["--device", "none", "--no-mmproj-offload"]);
                }
                // By the environment, since other users can see a program's arguments.
                command.env("LLAMA_API_KEY", &key).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped());
                quiet(&mut command);
                let mut guard = command.spawn().map_err(|e| other(&e))?;
                let log = Arc::new(Mutex::new(VecDeque::new()));
                keep_log(guard.stderr.take().unwrap(), log.clone());
                *running = Some(Running { model: id.to_string(), port, key, guard, log });
                port
            }
        }
    };
    let client = reqwest::blocking::Client::builder().no_proxy().timeout(Duration::from_secs(2)).build().map_err(|e| other(&e))?;
    let began = Instant::now();
    // A large one from a slow disk takes a while: 50 MB a second is a hard disk having a bad day.
    let patience = Duration::from_secs(300 + files.size / 50_000_000);
    loop {
        // It answers 503 while the model loads.
        if client.get(format!("http://127.0.0.1:{port}/health")).send().is_ok_and(|r| r.status().is_success()) {
            return Ok(format!("http://127.0.0.1:{port}/v1"));
        }
        let mut running = RUNNING.lock().unwrap();
        let Some(r) = running.as_mut().filter(|r| r.port == port) else { return Err(Failure::Other("The model was stopped.".into())) };
        if !matches!(r.guard.try_wait(), Ok(None)) {
            // Let the last lines arrive.
            std::thread::sleep(Duration::from_millis(100));
            let log = r.log.lock().unwrap();
            let telling: Vec<&str> = log.iter().map(String::as_str).filter(|l| l.contains("error") || l.contains("fail")).collect();
            let said = telling.last().copied().or(log.back().map(String::as_str)).unwrap_or("nothing").to_string();
            drop(log);
            *running = None;
            return Err(Failure::Ended(said));
        }
        if began.elapsed() > patience {
            *running = None;
            return Err(Failure::Other("The model took too long to start. Try a smaller one.".into()));
        }
        drop(running);
        std::thread::sleep(Duration::from_millis(150));
    }
}

/// Stop the engine and free the memory it uses.
pub fn stop() {
    *RUNNING.lock().unwrap() = None;
}

/// Stop it if it runs this model, before its files are deleted.
pub fn stop_model(id: &str) {
    let mut running = RUNNING.lock().unwrap();
    if running.as_ref().is_some_and(|r| r.model == id) {
        *running = None;
    }
}

fn random_key() -> std::result::Result<String, getrandom::Error> {
    let mut bytes = [0u8; 24];
    getrandom::fill(&mut bytes)?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn keep_log(from: impl Read + Send + 'static, log: Arc<Mutex<VecDeque<String>>>) {
    std::thread::spawn(move || {
        for line in BufReader::new(from).split(b'\n').map_while(|l| l.ok()) {
            let mut log = log.lock().unwrap();
            log.push_back(String::from_utf8_lossy(&line).trim().chars().take(300).collect());
            if log.len() > 40 {
                log.pop_front();
            }
        }
    });
}

/// No console window on Windows.
fn quiet(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let _ = command;
}

/// True when this program was started as the guard.
pub fn launched_as_guard() -> bool {
    std::env::args_os().nth(1).is_some_and(|a| a == GUARD)
}

/// Run the engine given in the arguments until it ends or this program's input closes.
pub fn guard() {
    crate::host::stay_in_background();
    let mut args = std::env::args_os().skip(2);
    let Some(program) = args.next() else { return };
    let mut command = Command::new(program);
    // The AppImage points this at its own libraries; the engine brings the ones it needs.
    command.args(args).env_remove("LD_LIBRARY_PATH").stdin(Stdio::null());
    quiet(&mut command);
    let mut engine = match command.spawn() {
        Ok(child) => child,
        Err(e) => {
            eprintln!("error: {e}");
            std::process::exit(1);
        }
    };
    let over = Arc::new(AtomicBool::new(false));
    let closed = over.clone();
    std::thread::spawn(move || {
        let _ = std::io::copy(&mut std::io::stdin(), &mut std::io::sink());
        closed.store(true, Ordering::Relaxed);
    });
    loop {
        if let Ok(Some(status)) = engine.try_wait() {
            std::process::exit(status.code().unwrap_or(1));
        }
        if over.load(Ordering::Relaxed) {
            let _ = engine.kill();
            let _ = engine.wait();
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}
