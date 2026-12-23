//! Watch the open project folder and tell the interface when files change on
//! disk (another editor, git, a file manager), so the tree and open files stay current.

use notify_debouncer_mini::{new_debouncer, notify::RecursiveMode, DebounceEventResult, Debouncer};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

pub type ProjectWatcher = Debouncer<notify_debouncer_mini::notify::RecommendedWatcher>;

/// Paths we write ourselves or that never matter to the user.
fn ignored(rel: &str) -> bool {
    rel.is_empty()
        || rel.starts_with(".typetotex")
        || rel.starts_with(".typetex")
        || rel.starts_with(".git/")
        || rel == ".git"
        || rel.contains("/node_modules/")
        || rel.ends_with(".typetotex-save")
}

/// Changed paths relative to `root`, with ignored ones removed, deduplicated and sorted.
pub fn relevant(root: &Path, paths: impl IntoIterator<Item = PathBuf>) -> Vec<String> {
    let mut out: Vec<String> = paths
        .into_iter()
        .filter_map(|p| p.strip_prefix(root).ok().map(|r| r.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/")))
        .filter(|r| !ignored(r))
        .collect();
    out.sort();
    out.dedup();
    out
}

/// When each file and folder was last changed, and its size. Linux also reports files that
/// were only opened, and listing or reading the project after such a report would open them
/// again, without end; comparing tells a change from a look.
struct Seen(HashMap<String, Stamp>);
type Stamp = (Option<SystemTime>, u64);

fn stamp(path: &Path) -> Option<Stamp> {
    let meta = fs::symlink_metadata(path).ok()?;
    Some((meta.modified().ok(), if meta.is_dir() { 0 } else { meta.len() }))
}

impl Seen {
    fn new(root: &Path) -> Self {
        let mut seen = Seen(HashMap::new());
        let mut folders = vec![root.to_path_buf()];
        while let Some(folder) = folders.pop() {
            for entry in fs::read_dir(&folder).into_iter().flatten().flatten() {
                let path = entry.path();
                let Some(rel) = relevant(root, [path.clone()]).pop() else { continue };
                if let Some(s) = stamp(&path) {
                    seen.0.insert(rel, s);
                }
                if entry.file_type().is_ok_and(|t| t.is_dir()) {
                    folders.push(path);
                }
            }
        }
        seen
    }

    /// Whether a project path is new, gone or different since the last time it was asked about.
    fn changed(&mut self, root: &Path, rel: &str) -> bool {
        match stamp(&root.join(rel)) {
            Some(now) => self.0.insert(rel.to_string(), now) != Some(now),
            None => self.0.remove(rel).is_some(),
        }
    }
}

/// Watch `root` and call `on_change` with the changed project paths.
pub fn watch(root: PathBuf, on_change: impl Fn(Vec<String>) + Send + 'static) -> notify_debouncer_mini::notify::Result<ProjectWatcher> {
    let event_root = root.clone();
    let mut seen = Seen::new(&root);
    let mut debouncer = new_debouncer(Duration::from_millis(300), move |res: DebounceEventResult| {
        if let Ok(events) = res {
            let mut changed = relevant(&event_root, events.into_iter().map(|e| e.path));
            changed.retain(|rel| seen.changed(&event_root, rel));
            if !changed.is_empty() {
                on_change(changed);
            }
        }
    })?;
    debouncer.watcher().watch(&root, RecursiveMode::Recursive)?;
    Ok(debouncer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_user_files() {
        let root = Path::new("/p");
        let got = relevant(
            root,
            ["/p/main.tex", "/p/.typetotex/build/main.pdf", "/p/.git/index", "/p/main.tex", "/p/ch/a.tex", "/p/main.typetotex-save", "/elsewhere/x"]
                .map(PathBuf::from),
        );
        assert_eq!(got, ["ch/a.tex", "main.tex"]);
    }

    #[test]
    fn reports_changes_but_not_reading() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        fs::create_dir(root.join("ch")).unwrap();
        fs::write(root.join("ch/a.tex"), "one").unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let _watcher = watch(root.clone(), move |changed| drop(tx.send(changed))).unwrap();

        fs::read_to_string(root.join("ch/a.tex")).unwrap();
        fs::read_dir(root.join("ch")).unwrap().count();
        assert!(rx.recv_timeout(Duration::from_millis(1200)).is_err());

        fs::write(root.join("ch/a.tex"), "one two").unwrap();
        assert!(rx.recv_timeout(Duration::from_secs(5)).unwrap().contains(&"ch/a.tex".to_string()));
        fs::remove_file(root.join("ch/a.tex")).unwrap();
        assert!(rx.recv_timeout(Duration::from_secs(5)).unwrap().contains(&"ch/a.tex".to_string()));
    }
}
