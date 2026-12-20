//! Watch the open project folder and tell the interface when files change on
//! disk (another editor, git, a file manager), so the tree and open files stay current.

use notify_debouncer_mini::{new_debouncer, notify::RecursiveMode, DebounceEventResult, Debouncer};
use std::path::{Path, PathBuf};
use std::time::Duration;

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

/// Watch `root` and call `on_change` with the changed project paths.
pub fn watch(root: PathBuf, on_change: impl Fn(Vec<String>) + Send + 'static) -> notify_debouncer_mini::notify::Result<ProjectWatcher> {
    let event_root = root.clone();
    let mut debouncer = new_debouncer(Duration::from_millis(300), move |res: DebounceEventResult| {
        if let Ok(events) = res {
            let changed = relevant(&event_root, events.into_iter().map(|e| e.path));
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
}
