//! Two-way sync between a project folder and a GitHub branch, without git.
//!
//! Each sync compares three views of every file by its git blob id: what was
//! there after the last sync (the "base", kept in `.typetotex/github.json`),
//! what is on disk now, and what is on the branch now. Changes on one side only
//! are copied to the other. When both sides changed a file differently, the
//! local copy wins on GitHub and GitHub's copy is saved next to it as
//! "name (GitHub).ext", so nothing is lost.

use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;

use crate::error::{Error, Result};
use crate::workspace::{Entry, Workspace};

const STATE_FILE: &str = ".typetotex/github.json";
/// GitHub refuses files over 100 MB; stay well under it.
const MAX_BYTES: u64 = 50 * 1024 * 1024;
/// Build leftovers that should never be uploaded.
const SKIPPED_EXTENSIONS: &[&str] = &[
    "aux", "log", "out", "toc", "lof", "lot", "fls", "fdb_latexmk", "synctex.gz", "synctex", "bbl", "blg", "bcf",
    "run.xml", "nav", "snm", "vrb", "xdv", "dvi", "idx", "ilg", "ind", "glo", "gls", "glg", "ist", "acn", "acr",
    "alg", "loa", "lol", "thm", "typetotex-save",
];
const SKIPPED_NAMES: &[&str] = &[".DS_Store", "Thumbs.db", "desktop.ini"];

/// Which repository and branch a project syncs with, and what both sides looked like last time.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Link {
    pub owner: String,
    pub repo: String,
    pub branch: String,
    /// Commit the last sync ended on.
    pub commit: Option<String>,
    /// Path -> blob id after the last sync.
    pub files: BTreeMap<String, String>,
    /// Unix seconds of the last successful sync.
    pub synced_at: Option<u64>,
}

pub fn load_link(ws: &Workspace) -> Option<Link> {
    let text = fs::read_to_string(ws.resolve(STATE_FILE).ok()?).ok()?;
    serde_json::from_str(&text).ok()
}

pub fn save_link(ws: &Workspace, link: &Link) -> Result<()> {
    let path = ws.resolve(STATE_FILE)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::write(path, serde_json::to_string_pretty(link)?)?;
    Ok(())
}

pub fn remove_link(ws: &Workspace) -> Result<()> {
    let path = ws.resolve(STATE_FILE)?;
    if path.exists() {
        fs::remove_file(path)?;
    }
    Ok(())
}

/// Git's id for a file's contents.
pub fn blob_id(content: &[u8]) -> String {
    let mut h = Sha1::new();
    h.update(format!("blob {}\0", content.len()).as_bytes());
    h.update(content);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn skipped(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    SKIPPED_NAMES.contains(&name) || SKIPPED_EXTENSIONS.iter().any(|ext| name.ends_with(&format!(".{ext}")))
}

/// Every syncable file on disk, with its blob id.
pub fn local_files(ws: &Workspace) -> Result<BTreeMap<String, String>> {
    fn walk(ws: &Workspace, entries: &[Entry], out: &mut BTreeMap<String, String>) -> Result<()> {
        for e in entries {
            if let Some(children) = &e.children {
                walk(ws, children, out)?;
            } else if !skipped(&e.path) {
                let full = ws.resolve(&e.path)?;
                if full.metadata().map(|m| m.len() > MAX_BYTES).unwrap_or(true) {
                    continue;
                }
                out.insert(e.path.clone(), blob_id(&fs::read(full)?));
            }
        }
        Ok(())
    }
    let mut out = BTreeMap::new();
    walk(ws, &ws.tree()?, &mut out)?;
    Ok(out)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    /// Send the local file to GitHub.
    Upload(String),
    /// Remove the file from GitHub (it was deleted locally).
    DeleteRemote(String),
    /// Bring GitHub's file down.
    Download(String),
    /// Delete the local file (it was deleted on GitHub).
    DeleteLocal(String),
    /// Both sides changed: upload local, and save GitHub's copy beside it.
    Conflict(String),
}

/// Decide what to do with every file, given the base, local and remote views.
pub fn plan(
    base: &BTreeMap<String, String>,
    local: &BTreeMap<String, String>,
    remote: &BTreeMap<String, String>,
) -> Vec<Action> {
    let paths: BTreeSet<&String> = base.keys().chain(local.keys()).chain(remote.keys()).collect();
    let mut actions = Vec::new();
    for path in paths {
        let (b, l, r) = (base.get(path), local.get(path), remote.get(path));
        if l == r {
            continue; // same on both sides (or gone from both)
        }
        let p = path.clone();
        let action = if l == b {
            // Only GitHub changed.
            if r.is_some() { Action::Download(p) } else { Action::DeleteLocal(p) }
        } else if r == b {
            // Only this computer changed.
            if l.is_some() { Action::Upload(p) } else { Action::DeleteRemote(p) }
        } else {
            // Both changed, differently.
            match (l, r) {
                (Some(_), Some(_)) => Action::Conflict(p),
                (Some(_), None) => Action::Upload(p), // deleted there, edited here: keep the edit
                (None, Some(_)) => Action::Download(p), // deleted here, edited there: keep the edit
                (None, None) => continue,
            }
        };
        actions.push(action);
    }
    actions
}

/// Where GitHub's side of a conflict is saved: "chapters/intro (GitHub).tex".
pub fn conflict_copy_path(path: &str) -> String {
    let (dir, name) = match path.rfind('/') {
        Some(i) => (&path[..=i], &path[i + 1..]),
        None => ("", path),
    };
    match name.rfind('.') {
        Some(dot) if dot > 0 => format!("{dir}{} (GitHub){}", &name[..dot], &name[dot..]),
        _ => format!("{dir}{name} (GitHub)"),
    }
}

/// A file change to commit: new contents, or None to delete.
pub struct Change {
    pub path: String,
    pub content: Option<Vec<u8>>,
}

/// What a sync needs from GitHub. Implemented over the REST API, and by a fake in tests.
pub trait Remote {
    /// Head commit of the branch, or None when the branch (or the whole repo) is empty.
    fn head(&self) -> Result<Option<String>>;
    /// Path -> blob id for every file at a commit.
    fn files(&self, commit: &str) -> Result<BTreeMap<String, String>>;
    fn blob(&self, id: &str) -> Result<Vec<u8>>;
    /// Commit the changes on top of `parent` and move the branch there. Returns the new commit.
    fn commit(&self, parent: Option<&str>, changes: Vec<Change>, message: &str) -> Result<String>;
}

#[derive(Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub uploaded: Vec<String>,
    pub downloaded: Vec<String>,
    pub deleted_remote: Vec<String>,
    pub deleted_local: Vec<String>,
    /// Files both sides changed; GitHub's copy was saved beside each one.
    pub conflicts: Vec<String>,
    pub commit: Option<String>,
}

pub fn run(ws: &Workspace, link: &mut Link, remote: &dyn Remote) -> Result<SyncReport> {
    let head = remote.head()?;
    let remote_files = match &head {
        Some(c) => remote.files(c)?.into_iter().filter(|(p, _)| !skipped(p)).collect(),
        None => BTreeMap::new(),
    };
    let local = local_files(ws)?;
    let actions = plan(&link.files, &local, &remote_files);
    let mut report = SyncReport::default();
    let mut changes = Vec::new();

    for action in &actions {
        match action {
            Action::Download(p) => {
                let content = remote.blob(&remote_files[p])?;
                write_file(ws, p, &content)?;
                report.downloaded.push(p.clone());
            }
            Action::DeleteLocal(p) => {
                let full = ws.resolve(p)?;
                if full.exists() {
                    fs::remove_file(full)?;
                }
                report.deleted_local.push(p.clone());
            }
            Action::Upload(p) => {
                changes.push(Change { path: p.clone(), content: Some(fs::read(ws.resolve(p)?)?) });
                report.uploaded.push(p.clone());
            }
            Action::DeleteRemote(p) => {
                changes.push(Change { path: p.clone(), content: None });
                report.deleted_remote.push(p.clone());
            }
            Action::Conflict(p) => {
                let theirs = remote.blob(&remote_files[p])?;
                write_file(ws, &conflict_copy_path(p), &theirs)?;
                changes.push(Change { path: p.clone(), content: Some(fs::read(ws.resolve(p)?)?) });
                report.conflicts.push(p.clone());
            }
        }
    }

    let commit = if changes.is_empty() {
        head
    } else {
        let message = commit_message(&report);
        Some(remote.commit(head.as_deref(), changes, &message)?)
    };

    // The new base is what both sides now share; the conflict copies are new
    // local files that the next sync will upload.
    link.files = local_files(ws)?
        .into_iter()
        .filter(|(p, _)| !report.conflicts.iter().any(|c| conflict_copy_path(c) == *p))
        .collect();
    link.commit = commit.clone();
    link.synced_at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok().map(|d| d.as_secs());
    save_link(ws, link)?;
    report.commit = commit;
    Ok(report)
}

fn write_file(ws: &Workspace, rel: &str, content: &[u8]) -> Result<()> {
    let full = ws.resolve(rel)?;
    if let Some(dir) = full.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::write(full, content)?;
    Ok(())
}

fn commit_message(r: &SyncReport) -> String {
    let changed = r.uploaded.len() + r.conflicts.len();
    let mut parts = Vec::new();
    if changed > 0 {
        parts.push(format!("update {changed} file{}", if changed == 1 { "" } else { "s" }));
    }
    if !r.deleted_remote.is_empty() {
        let n = r.deleted_remote.len();
        parts.push(format!("delete {n} file{}", if n == 1 { "" } else { "s" }));
    }
    let summary = parts.join(", ");
    let mut first = summary.chars();
    let summary = first.next().map(|c| c.to_uppercase().collect::<String>() + first.as_str()).unwrap_or_default();
    format!("{summary} from TypeToTeX")
}

impl From<reqwest::Error> for Error {
    fn from(e: reqwest::Error) -> Self {
        Error::GitHub(if e.is_connect() || e.is_timeout() {
            "Couldn't reach GitHub. Check your internet connection.".into()
        } else {
            e.to_string()
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    fn map(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
    }

    #[test]
    fn blob_ids_match_git() {
        // `printf 'hello\n' | git hash-object --stdin`
        assert_eq!(blob_id(b"hello\n"), "ce013625030ba8dba906f756967f9e9ca394464a");
        assert_eq!(blob_id(b""), "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391");
    }

    #[test]
    fn plans_each_kind_of_change() {
        let base = map(&[("same", "1"), ("mine", "1"), ("theirs", "1"), ("both", "1"), ("gone-here", "1"), ("gone-there", "1"), ("edit-vs-delete", "1")]);
        let local = map(&[("same", "1"), ("mine", "2"), ("theirs", "1"), ("both", "2"), ("gone-there", "1"), ("new-here", "9"), ("edit-vs-delete", "5")]);
        let remote = map(&[("same", "1"), ("mine", "1"), ("theirs", "3"), ("both", "3"), ("gone-here", "1"), ("new-there", "8")]);
        let mut got = plan(&base, &local, &remote);
        got.sort_by_key(|a| format!("{a:?}"));
        let mut want = vec![
            Action::Upload("mine".into()),
            Action::Download("theirs".into()),
            Action::Conflict("both".into()),
            Action::DeleteRemote("gone-here".into()),
            Action::DeleteLocal("gone-there".into()),
            Action::Upload("new-here".into()),
            Action::Download("new-there".into()),
            Action::Upload("edit-vs-delete".into()),
        ];
        want.sort_by_key(|a| format!("{a:?}"));
        assert_eq!(got, want);
    }

    #[test]
    fn same_new_file_on_both_sides_is_not_a_conflict() {
        let got = plan(&BTreeMap::new(), &map(&[("a", "1")]), &map(&[("a", "1")]));
        assert!(got.is_empty());
    }

    #[test]
    fn names_conflict_copies() {
        assert_eq!(conflict_copy_path("main.tex"), "main (GitHub).tex");
        assert_eq!(conflict_copy_path("chapters/intro.tex"), "chapters/intro (GitHub).tex");
        assert_eq!(conflict_copy_path("Makefile"), "Makefile (GitHub)");
        assert_eq!(conflict_copy_path(".latexmkrc"), ".latexmkrc (GitHub)");
    }

    #[test]
    fn skips_build_leftovers() {
        assert!(skipped("main.aux") && skipped("ch/main.synctex.gz") && skipped(".DS_Store"));
        assert!(!skipped("main.tex") && !skipped("figures/plot.pdf") && !skipped("refs.bib"));
    }

    /// An in-memory GitHub branch.
    #[derive(Default)]
    struct FakeRemote {
        commits: RefCell<Vec<BTreeMap<String, Vec<u8>>>>,
    }

    impl FakeRemote {
        fn with(files: &[(&str, &str)]) -> Self {
            let r = FakeRemote::default();
            r.commits.borrow_mut().push(files.iter().map(|(p, c)| (p.to_string(), c.as_bytes().to_vec())).collect());
            r
        }
        fn latest(&self) -> BTreeMap<String, String> {
            self.commits.borrow().last().cloned().unwrap_or_default().into_iter().map(|(p, c)| (p, String::from_utf8(c).unwrap())).collect()
        }
        fn edit(&self, path: &str, content: Option<&str>) {
            let mut next = self.commits.borrow().last().cloned().unwrap_or_default();
            match content {
                Some(c) => next.insert(path.into(), c.as_bytes().to_vec()),
                None => next.remove(path),
            };
            self.commits.borrow_mut().push(next);
        }
    }

    impl Remote for FakeRemote {
        fn head(&self) -> Result<Option<String>> {
            let n = self.commits.borrow().len();
            Ok((n > 0).then(|| format!("c{n}")))
        }
        fn files(&self, commit: &str) -> Result<BTreeMap<String, String>> {
            let i: usize = commit[1..].parse().unwrap();
            Ok(self.commits.borrow()[i - 1].iter().map(|(p, c)| (p.clone(), blob_id(c))).collect())
        }
        fn blob(&self, id: &str) -> Result<Vec<u8>> {
            for c in self.commits.borrow().iter().rev() {
                if let Some(content) = c.values().find(|v| blob_id(v) == id) {
                    return Ok(content.clone());
                }
            }
            Err(Error::NotFound(id.into()))
        }
        fn commit(&self, parent: Option<&str>, changes: Vec<Change>, _message: &str) -> Result<String> {
            assert_eq!(parent, self.head()?.as_deref(), "commits must build on the current head");
            let mut next = self.commits.borrow().last().cloned().unwrap_or_default();
            for ch in changes {
                match ch.content {
                    Some(c) => next.insert(ch.path, c),
                    None => next.remove(&ch.path),
                };
            }
            self.commits.borrow_mut().push(next);
            Ok(self.head()?.unwrap())
        }
    }

    fn project(files: &[(&str, &str)]) -> (tempfile::TempDir, Workspace) {
        let dir = tempfile::tempdir().unwrap();
        for (p, c) in files {
            let full = dir.path().join(p);
            fs::create_dir_all(full.parent().unwrap()).unwrap();
            fs::write(full, c).unwrap();
        }
        let ws = Workspace::open(dir.path()).unwrap();
        (dir, ws)
    }

    fn read(ws: &Workspace, p: &str) -> String {
        fs::read_to_string(ws.resolve(p).unwrap()).unwrap()
    }

    #[test]
    fn first_sync_pushes_a_new_project_to_an_empty_repo() {
        let (_d, ws) = project(&[("main.tex", "hello"), ("ch/a.tex", "A"), ("main.aux", "junk")]);
        let remote = FakeRemote::default();
        let mut link = Link { owner: "me".into(), repo: "paper".into(), branch: "main".into(), ..Default::default() };
        let r = run(&ws, &mut link, &remote).unwrap();
        assert_eq!(r.uploaded, ["ch/a.tex", "main.tex"]);
        assert_eq!(remote.latest(), map(&[("ch/a.tex", "A"), ("main.tex", "hello")]));
        assert_eq!(link.commit.as_deref(), Some("c1"));
        // The link is saved inside the project and is itself never uploaded.
        assert_eq!(load_link(&ws).unwrap(), link);
    }

    #[test]
    fn round_trip_with_edits_on_both_sides() {
        let (_d, ws) = project(&[]);
        let remote = FakeRemote::with(&[("main.tex", "v1"), ("refs.bib", "@book{a,}"), ("old.tex", "x")]);
        let mut link = Link::default();

        // First sync into an empty folder downloads everything.
        let r = run(&ws, &mut link, &remote).unwrap();
        assert_eq!(r.downloaded.len(), 3);
        assert_eq!(read(&ws, "main.tex"), "v1");

        // Edit here, edit there, delete there, add here.
        fs::write(ws.resolve("main.tex").unwrap(), "v2 local").unwrap();
        fs::write(ws.resolve("new.tex").unwrap(), "new").unwrap();
        remote.edit("refs.bib", Some("@book{a,} @book{b,}"));
        remote.edit("old.tex", None);
        let r = run(&ws, &mut link, &remote).unwrap();
        assert_eq!(r.uploaded, ["main.tex", "new.tex"]);
        assert_eq!(r.downloaded, ["refs.bib"]);
        assert_eq!(r.deleted_local, ["old.tex"]);
        assert!(!ws.resolve("old.tex").unwrap().exists());
        assert_eq!(remote.latest(), map(&[("main.tex", "v2 local"), ("new.tex", "new"), ("refs.bib", "@book{a,} @book{b,}")]));

        // Nothing changed: no new commit.
        let before = remote.commits.borrow().len();
        let r = run(&ws, &mut link, &remote).unwrap();
        assert_eq!(r, SyncReport { commit: link.commit.clone(), ..Default::default() });
        assert_eq!(remote.commits.borrow().len(), before);
    }

    #[test]
    fn conflicts_keep_both_versions() {
        let (_d, ws) = project(&[]);
        let remote = FakeRemote::with(&[("main.tex", "base")]);
        let mut link = Link::default();
        run(&ws, &mut link, &remote).unwrap();

        fs::write(ws.resolve("main.tex").unwrap(), "mine").unwrap();
        remote.edit("main.tex", Some("theirs"));
        let r = run(&ws, &mut link, &remote).unwrap();
        assert_eq!(r.conflicts, ["main.tex"]);
        assert_eq!(read(&ws, "main.tex"), "mine");
        assert_eq!(read(&ws, "main (GitHub).tex"), "theirs");
        assert_eq!(remote.latest()["main.tex"], "mine");

        // The saved copy goes up on the next sync, like any new file.
        let r = run(&ws, &mut link, &remote).unwrap();
        assert_eq!(r.uploaded, ["main (GitHub).tex"]);
    }
}
