//! The models the built-in engine can run: downloaded from Hugging Face after the user
//! agrees, checked against the checksums in builtinModels.json, and kept in one folder that
//! the app and the Chrome extension share.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{hash_map::Entry, HashMap};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use crate::error::{Error, Result};

#[derive(Debug, Clone, Deserialize)]
pub struct Part {
    pub file: String,
    pub size: u64,
    pub sha256: String,
}

/// A part, where it comes from and where it goes.
pub struct Wanted<'a> {
    pub part: &'a Part,
    pub url: String,
    pub path: PathBuf,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Model {
    pub id: String,
    pub repo: String,
    pub revision: String,
    pub weights: Part,
    /// What lets it look at pictures.
    pub vision: Part,
}

/// The same list the window shows; it can ask for these and nothing else.
static MODELS: LazyLock<Vec<Model>> = LazyLock::new(|| serde_json::from_str(include_str!("../../src/lib/ai/builtinModels.json")).expect("builtinModels.json"));

pub fn failed(e: impl std::fmt::Display) -> Error {
    Error::Io(io::Error::other(e.to_string()))
}

pub fn find(id: &str) -> Result<&'static Model> {
    MODELS.iter().find(|m| m.id == id).ok_or_else(|| failed(format!("There is no model called {id}.")))
}

/// Where models are kept: not the settings folder, which Windows may copy between computers.
pub fn folder() -> PathBuf {
    const ID: &str = "app.typetotex.editor";
    let var = |name| std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from);
    let home = || var("HOME").unwrap_or_default();
    let base = if cfg!(windows) {
        var("LOCALAPPDATA").unwrap_or_default()
    } else if cfg!(target_os = "macos") {
        home().join("Library/Application Support")
    } else {
        var("XDG_DATA_HOME").unwrap_or_else(|| home().join(".local/share"))
    };
    base.join(ID).join("models")
}

impl Model {
    fn parts(&self) -> [&Part; 2] {
        [&self.weights, &self.vision]
    }
    pub fn path(&self, folder: &Path, part: &Part) -> PathBuf {
        folder.join(&self.id).join(&part.file)
    }
    fn wanted(&self, folder: &Path, site: &str) -> Vec<Wanted<'_>> {
        self.parts().map(|p| Wanted { part: p, url: format!("{site}/{}/resolve/{}/{}", self.repo, self.revision, p.file), path: self.path(folder, p) }).into()
    }
    pub fn ready(&self, folder: &Path) -> bool {
        ready(&self.wanted(folder, SITE))
    }
}

const SITE: &str = "https://huggingface.co";

/// Files get their name only once they're whole and checked.
pub fn ready(files: &[Wanted]) -> bool {
    files.iter().all(|w| fs::metadata(&w.path).is_ok_and(|m| m.len() == w.part.size))
}

/// How a download stands.
pub fn status(id: &str, files: &[Wanted]) -> Status {
    let size = |p: &Path| fs::metadata(p).map_or(0, |m| m.len());
    Status {
        id: id.into(),
        ready: ready(files),
        stored: files.iter().map(|w| size(&w.path).max(size(&unfinished(&w.path)))).sum(),
        downloading: DOWNLOADS.lock().unwrap().contains_key(id),
    }
}

fn unfinished(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".part");
    name.into()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub id: String,
    pub ready: bool,
    /// Bytes downloaded so far.
    pub stored: u64,
    pub downloading: bool,
}

pub fn list() -> Vec<Status> {
    let folder = folder();
    MODELS.iter().map(|m| status(&m.id, &m.wanted(&folder, SITE))).collect()
}

#[derive(Debug, Clone, Serialize)]
pub struct Progress {
    pub id: String,
    pub done: u64,
    pub total: u64,
}

/// Downloads under way, with the switch that stops each.
static DOWNLOADS: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = LazyLock::new(Default::default);

const STOPPED: &str = "The download was stopped.";

/// Download a model, or the rest of one. Returns once it's ready to use.
pub fn download(id: &str, on_progress: impl Fn(Progress)) -> Result<()> {
    get(id, &find(id)?.wanted(&folder(), SITE), on_progress)
}

/// Download files that belong together, under a name to stop it by.
pub fn get(id: &str, files: &[Wanted], on_progress: impl Fn(Progress)) -> Result<()> {
    let stop = Arc::new(AtomicBool::new(false));
    match DOWNLOADS.lock().unwrap().entry(id.to_string()) {
        Entry::Occupied(_) => return Err(failed("This model is being downloaded already.")),
        Entry::Vacant(free) => drop(free.insert(stop.clone())),
    }
    let result = fetch(id, files, &stop, &on_progress);
    DOWNLOADS.lock().unwrap().remove(id);
    result
}

pub fn stop_download(id: &str) {
    if let Some(stop) = DOWNLOADS.lock().unwrap().get(id) {
        stop.store(true, Ordering::Relaxed);
    }
}

pub fn delete(id: &str) -> Result<()> {
    remove(&find(id)?.id)
}

/// Delete the folder of a download.
pub fn remove(id: &str) -> Result<()> {
    if DOWNLOADS.lock().unwrap().contains_key(id) {
        return Err(failed("Stop the download first."));
    }
    match fs::remove_dir_all(folder().join(id)) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

fn fetch(id: &str, files: &[Wanted], stop: &AtomicBool, on_progress: &dyn Fn(Progress)) -> Result<()> {
    let total = files.iter().map(|w| w.part.size).sum();
    let client = reqwest::blocking::Client::builder()
        .user_agent("TypeToTeX")
        .https_only(files.iter().all(|w| w.url.starts_with("https:")))
        .connect_timeout(Duration::from_secs(20))
        // For the answer to begin and for each read, not the whole download.
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(failed)?;
    let mut before = 0;
    for Wanted { part, url, path } in files {
        if !fs::metadata(path).is_ok_and(|m| m.len() == part.size) {
            if let Some(folder) = path.parent() {
                fs::create_dir_all(folder)?;
            }
            let tell = |done| on_progress(Progress { id: id.into(), done: before + done, total });
            fetch_part(&client, url, part, path, stop, &tell)?;
        }
        before += part.size;
    }
    on_progress(Progress { id: id.into(), done: before, total: before });
    Ok(())
}

/// One file, going on from where an earlier try ended.
fn fetch_part(client: &reqwest::blocking::Client, url: &str, part: &Part, path: &Path, stop: &AtomicBool, tell: &dyn Fn(u64)) -> Result<()> {
    let halfway = unfinished(path);
    let mut file = OpenOptions::new().create(true).truncate(false).read(true).write(true).open(&halfway)?;
    // The app and the Chrome extension could both be downloading it.
    file.try_lock().map_err(|_| failed("This model is being downloaded already, by TypeToTeX in another window."))?;

    let mut hash = Sha256::new();
    let mut done = 0;
    let mut buffer = vec![0; 1 << 18];
    let stopped = || if stop.load(Ordering::Relaxed) { Err(failed(STOPPED)) } else { Ok(()) };
    if file.metadata()?.len() > part.size {
        file.set_len(0)?;
    }
    loop {
        stopped()?;
        let n = file.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
        done += n as u64;
    }

    let mut told = Instant::now();
    let mut failures = 0;
    while done < part.size {
        tell(done);
        let from = done;
        if let Err(e) = more(client, url, &mut file, &mut hash, &mut done, part.size, &mut buffer, &mut |done| {
            if told.elapsed() > Duration::from_millis(250) {
                tell(done);
                told = Instant::now();
            }
            stopped()
        }) {
            stopped()?;
            // A connection that drops now and then is fine as long as something arrives.
            failures = if done > from { 0 } else { failures + 1 };
            if failures >= 4 || !matches!(e, Error::Io(ref e) if e.kind() == io::ErrorKind::Interrupted) {
                return Err(e);
            }
            std::thread::sleep(Duration::from_secs(1 << failures));
        }
    }
    file.flush()?;
    drop(file);
    let found: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if found != part.sha256 {
        fs::remove_file(&halfway)?;
        return Err(failed(format!("{} didn't arrive as it should: its checksum is wrong. Try the download again.", part.file)));
    }
    fs::rename(&halfway, path)?;
    Ok(())
}

/// Ask for the rest of the file and append what comes. `Interrupted` marks what is worth another try.
#[allow(clippy::too_many_arguments)]
fn more(
    client: &reqwest::blocking::Client,
    url: &str,
    file: &mut File,
    hash: &mut Sha256,
    done: &mut u64,
    size: u64,
    buffer: &mut [u8],
    each: &mut dyn FnMut(u64) -> Result<()>,
) -> Result<()> {
    let dropped = |e: &dyn std::fmt::Display| Error::Io(io::Error::new(io::ErrorKind::Interrupted, format!("The download stopped: {e}. What arrived is kept, so it can go on from there.")));
    let mut response = client.get(url).header("range", format!("bytes={done}-")).send().map_err(|e| dropped(&e.without_url()))?;
    match response.status().as_u16() {
        206 => {}
        // The whole file, from its start.
        200 if *done == 0 => {}
        code @ (429 | 500..=599) => return Err(dropped(&format!("the server answered {code}"))),
        code => return Err(failed(format!("The model couldn't be downloaded: the server answered {code}."))),
    }
    while *done < size {
        let n = response.read(buffer).map_err(|e| dropped(&e))?;
        if n == 0 {
            return Err(dropped(&"the connection closed"));
        }
        let n = n.min((size - *done) as usize);
        file.write_all(&buffer[..n])?;
        hash.update(&buffer[..n]);
        *done += n as u64;
        each(*done)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::net::TcpListener;

    /// Serves `body`, honouring ranges, but closes each connection after `most` bytes.
    fn serve(body: &'static [u8], most: usize) -> (String, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let site = format!("http://{}", listener.local_addr().unwrap());
        let asked = Arc::new(Mutex::new(Vec::new()));
        let log = asked.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let lines: Vec<String> = BufReader::new(&stream).lines().map_while(|l| l.ok().filter(|l| !l.is_empty())).collect();
                let range = lines.iter().find_map(|l| l.to_lowercase().strip_prefix("range: bytes=").map(str::to_string)).unwrap();
                let from: usize = range.trim_end_matches('-').parse().unwrap();
                log.lock().unwrap().push(format!("{} {from}", lines[0].split(' ').nth(1).unwrap()));
                let rest = &body[from..];
                let _ = write!(stream, "HTTP/1.1 206 Partial Content\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", rest.len());
                let _ = stream.write_all(&rest[..rest.len().min(most)]);
            }
        });
        (site, asked)
    }

    const BODY: &[u8] = b"weights of a model";

    fn model(sha256: &str) -> Model {
        let part = |file: &str| Part { file: file.into(), size: BODY.len() as u64, sha256: sha256.into() };
        Model { id: "m".into(), repo: "a/b".into(), revision: "r1".into(), weights: part("w.gguf"), vision: part("v.gguf") }
    }
    fn right() -> String {
        Sha256::digest(BODY).iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn the_list_is_sound() {
        for m in MODELS.iter() {
            for p in m.parts() {
                assert!(p.sha256.len() == 64 && p.size > 100_000_000 && p.file.ends_with(".gguf") && !p.file.contains('/'), "{}", m.id);
            }
            assert_eq!(m.revision.len(), 40);
        }
        assert!(find("../x").is_err());
    }

    #[test]
    fn goes_on_after_a_dropped_connection_and_an_earlier_try() {
        let (site, asked) = serve(BODY, 10);
        let dir = tempfile::tempdir().unwrap();
        let m = model(&right());
        fs::create_dir_all(dir.path().join("m")).unwrap();
        fs::write(dir.path().join("m/w.gguf.part"), &BODY[..3]).unwrap();
        let last = Mutex::new(0);
        fetch("m", &m.wanted(dir.path(), &site), &AtomicBool::new(false), &|p| *last.lock().unwrap() = p.done).unwrap();
        assert!(m.ready(dir.path()));
        assert_eq!(fs::read(dir.path().join("m/w.gguf")).unwrap(), BODY);
        assert_eq!(*last.lock().unwrap(), 2 * BODY.len() as u64);
        assert_eq!(asked.lock().unwrap()[..2], ["/a/b/resolve/r1/w.gguf 3", "/a/b/resolve/r1/w.gguf 13"]);
    }

    #[test]
    fn refuses_a_file_with_the_wrong_checksum() {
        let (site, _) = serve(BODY, 100);
        let dir = tempfile::tempdir().unwrap();
        let m = model(&"0".repeat(64));
        let error = fetch("m", &m.wanted(dir.path(), &site), &AtomicBool::new(false), &|_| {}).unwrap_err();
        assert!(error.to_string().contains("checksum"), "{error}");
        assert_eq!(fs::read_dir(dir.path().join("m")).unwrap().count(), 0);
    }

    #[test]
    fn keeps_what_arrived_when_stopped() {
        let (site, _) = serve(BODY, 100);
        let dir = tempfile::tempdir().unwrap();
        let stop = AtomicBool::new(false);
        // Stops as soon as the first file is asked for.
        let m = model(&right());
        let error = fetch("m", &m.wanted(dir.path(), &site), &stop, &|_| stop.store(true, Ordering::Relaxed)).unwrap_err();
        assert!(error.to_string().contains(STOPPED), "{error}");
        assert!(dir.path().join("m/w.gguf.part").exists());
    }
}
