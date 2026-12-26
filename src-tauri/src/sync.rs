//! Two-way sync between a project folder and a GitHub branch, without git.
//!
//! Each sync compares three views of every file by its git blob id: the GitHub
//! version this computer last took in (the "base", kept in `.typetotex/github.json`),
//! what is on disk now, and what is on the branch now. Changes on one side only
//! are copied to the other. When both sides changed a text file, edits to
//! different lines are merged. If the same lines changed, neither side is
//! touched: the file is reported as a conflict until the user picks what to keep.

use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;

use crate::collab::Role;
use crate::error::{Error, Result};
use crate::suggest;
use crate::merge::{self, Chunk};
use crate::workspace::{Entry, Workspace, SKIPPED_DIRS};

const STATE_FILE: &str = ".typetotex/github.json";
/// Suggested changes, see suggest.rs. The only hidden file that syncs.
pub const CHANGES_FILE: &str = ".typetotex/changes.json";
const LOCK_FILE: &str = ".typetotex/sync.lock";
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
    /// The branch's commit when `files` matches it exactly, so an unchanged
    /// branch needs no further requests. None while something is unsettled.
    pub commit: Option<String>,
    /// Path -> blob id of the GitHub version last taken in here.
    pub files: BTreeMap<String, String>,
    /// Unix seconds of the last successful sync.
    pub synced_at: Option<u64>,
    /// Sync in the background while the project is open.
    pub auto: bool,
    /// What the signed-in user may do here, as of `role_at` (Unix seconds).
    pub role: Role,
    pub role_at: u64,
    /// Files waiting for a decision: path -> (local blob id, GitHub blob id).
    pub conflicts: BTreeMap<String, (String, String)>,
}

/// Held while a sync or a conflict decision runs, so the desktop app and the
/// Chrome helper never do it at the same time in one project.
pub fn lock(ws: &Workspace) -> Result<fs::File> {
    let path = ws.resolve(LOCK_FILE)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let file = fs::OpenOptions::new().create(true).truncate(false).write(true).open(path)?;
    file.lock()?;
    Ok(file)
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
    // Replace in one step, so a crash or another reader never sees half a file.
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(link)?)?;
    fs::rename(tmp, path)?;
    Ok(())
}

/// Link a project to a branch. Linking is asking to sync, so it stays in sync by itself.
pub fn new_link(ws: &Workspace, owner: String, repo: String, branch: String) -> Result<Link> {
    let link = Link { owner, repo, branch, auto: true, ..Default::default() };
    save_link(ws, &link)?;
    Ok(link)
}

pub fn remove_link(ws: &Workspace) -> Result<()> {
    let path = ws.resolve(STATE_FILE)?;
    if path.exists() {
        fs::remove_file(path)?;
    }
    Ok(())
}

/// A file that differs between two versions: its blob in each, or None where it isn't there.
#[derive(Debug, Serialize, PartialEq)]
pub struct Difference {
    pub path: String,
    pub before: Option<String>,
    pub after: Option<String>,
}

fn differences(before: &BTreeMap<String, String>, after: &BTreeMap<String, String>) -> Vec<Difference> {
    let paths: BTreeSet<&String> = before.keys().chain(after.keys()).collect();
    paths
        .into_iter()
        .filter(|p| !skipped(p) && *p != CHANGES_FILE && before.get(*p) != after.get(*p))
        .map(|p| Difference { path: p.clone(), before: before.get(p).cloned(), after: after.get(p).cloned() })
        .collect()
}

/// What a commit changed since `parent`.
pub fn version_changes(remote: &dyn Remote, commit: &str, parent: Option<&str>) -> Result<Vec<Difference>> {
    let before = parent.map(|p| remote.files(p)).transpose()?.unwrap_or_default();
    Ok(differences(&before, &remote.files(commit)?))
}

/// How the files here (`after`) differ from a commit (`before`).
pub fn since_version(ws: &Workspace, remote: &dyn Remote, commit: &str) -> Result<Vec<Difference>> {
    let (local, large) = local_files(ws)?;
    let mut list = differences(&remote.files(commit)?, &local);
    list.retain(|d| !large.contains(&d.path));
    Ok(list)
}

/// Put a file from another version here.
pub fn restore_file(ws: &Workspace, remote: &dyn Remote, path: &str, blob: &str) -> Result<()> {
    if skipped(path) {
        return Err(Error::GitHub(format!("{path} doesn't sync.")));
    }
    write_file(ws, path, &remote.blob(blob)?)
}

/// Git's id for a file's contents.
pub fn blob_id(content: &[u8]) -> String {
    let mut h = Sha1::new();
    h.update(format!("blob {}\0", content.len()).as_bytes());
    h.update(content);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// Files that never sync: build leftovers, and anything the file tree hides
/// (its deletion or absence here would otherwise look like the user's doing).
fn skipped(path: &str) -> bool {
    if path == CHANGES_FILE {
        return false;
    }
    let name = path.rsplit('/').next().unwrap_or(path);
    let hidden = |part: &str| part != ".latexmkrc" && (part.starts_with('.') || SKIPPED_DIRS.contains(&part));
    path.split('/').any(hidden) || SKIPPED_NAMES.contains(&name) || SKIPPED_EXTENSIONS.iter().any(|ext| name.ends_with(&format!(".{ext}")))
}

/// Every syncable file on disk with its blob id, and the paths too large to sync.
fn local_files(ws: &Workspace) -> Result<(BTreeMap<String, String>, BTreeSet<String>)> {
    fn walk(ws: &Workspace, entries: &[Entry], out: &mut BTreeMap<String, String>, large: &mut BTreeSet<String>) -> Result<()> {
        for e in entries {
            if let Some(children) = &e.children {
                walk(ws, children, out, large)?;
            } else if !skipped(&e.path) {
                let full = ws.resolve(&e.path)?;
                if full.metadata().map(|m| m.len() > MAX_BYTES).unwrap_or(true) {
                    large.insert(e.path.clone());
                    continue;
                }
                out.insert(e.path.clone(), blob_id(&fs::read(full)?));
            }
        }
        Ok(())
    }
    let (mut out, mut large) = (BTreeMap::new(), BTreeSet::new());
    walk(ws, &ws.tree()?, &mut out, &mut large)?;
    // The tree leaves hidden files out.
    if let Some(id) = local_id(ws, CHANGES_FILE)? {
        out.insert(CHANGES_FILE.into(), id);
    }
    Ok((out, large))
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
    /// Both sides changed it differently.
    Conflict(String),
}

impl Action {
    fn path(&self) -> &str {
        match self {
            Action::Upload(p) | Action::DeleteRemote(p) | Action::Download(p) | Action::DeleteLocal(p) | Action::Conflict(p) => p,
        }
    }
}

/// Files being edited live with others while a sync runs.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Together {
    pub files: BTreeMap<String, SharedFile>,
    /// Co-authors whose edits are in this folder and not on GitHub yet; the commit names them.
    pub authors: Vec<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct SharedFile {
    /// GitHub versions whose text is already part of what is here.
    pub known: Vec<String>,
    /// Leave this file to the person who syncs it for everyone.
    pub wait: bool,
    /// Edits here are all other people's, so GitHub's version simply replaces them.
    pub follow: bool,
    /// The editing history of the text on disk. With it, GitHub versions that aren't
    /// known are left for the interface, which may be able to join the histories.
    pub live: Option<LiveText>,
    /// It couldn't: merge the texts like any others.
    pub merge: bool,
}

#[derive(Debug, Deserialize)]
pub struct LiveText {
    pub id: String,
    pub state: String,
    /// The text it stands for, with plain line breaks.
    pub text: String,
}

/// A version that came about without live editing, right after version `base`.
/// Without a base or text, live editing can't take it in and it has to be merged.
#[derive(Debug, Serialize, PartialEq)]
pub struct Outside {
    pub path: String,
    pub blob: String,
    pub base: Option<String>,
    pub text: Option<String>,
}

fn outside(remote: &dyn Remote, head: Option<&str>, path: &str, blob: &str, known: &[String]) -> Result<Vec<Outside>> {
    let versions = match head {
        Some(head) => remote.versions(head, path, known)?,
        None => Vec::new(),
    };
    let steps: Option<Vec<Outside>> = versions
        .windows(2)
        .map(|w| Some(Outside { path: path.into(), blob: w[1].0.clone(), base: Some(w[0].0.clone()), text: Some(as_text(&w[1].1)?.into()) }))
        .collect();
    Ok(steps.filter(|s| !s.is_empty()).unwrap_or_else(|| vec![Outside { path: path.into(), blob: blob.into(), base: None, text: None }]))
}

/// The editing history behind a version of a file, for co-authors who were away
/// when it was written. See src/lib/together/session.ts.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LiveState {
    pub id: String,
    pub blob: String,
    pub state: String,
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

/// A name for a second version of a file: "chapters/intro (GitHub).tex".
fn copy_path(path: &str, label: &str) -> String {
    let (dir, name) = match path.rfind('/') {
        Some(i) => (&path[..=i], &path[i + 1..]),
        None => ("", path),
    };
    match name.rfind('.') {
        Some(dot) if dot > 0 => format!("{dir}{} ({label}){}", &name[..dot], &name[dot..]),
        _ => format!("{dir}{name} ({label})"),
    }
}

/// The first such name that isn't taken: "(GitHub)", "(GitHub 2)"...
fn free_copy_path(ws: &Workspace, path: &str, label: &str) -> Result<String> {
    let mut candidate = copy_path(path, label);
    let mut n = 2;
    while ws.resolve(&candidate)?.exists() {
        candidate = copy_path(path, &format!("{label} {n}"));
        n += 1;
    }
    Ok(candidate)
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
    /// The versions of a file up to `head`, oldest first, starting from the latest that
    /// is in `known`. Empty if that is too far back.
    fn versions(&self, _head: &str, _path: &str, _known: &[String]) -> Result<Vec<(String, Vec<u8>)>> {
        Ok(Vec::new())
    }
    /// Keep the editing histories behind versions about to be committed.
    fn publish(&self, _states: Vec<(String, LiveState)>) -> Result<()> {
        Ok(())
    }
}

#[derive(Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub uploaded: Vec<String>,
    pub downloaded: Vec<String>,
    pub deleted_remote: Vec<String>,
    pub deleted_local: Vec<String>,
    /// Changed on both sides in different places, and combined here.
    pub merged: Vec<String>,
    /// Changed on both sides in the same place; waiting for the user to choose.
    pub conflicts: Vec<String>,
    /// Edited live here, with a version on GitHub that live editing doesn't know.
    pub unsettled: Vec<Outside>,
    /// Read-only access: the user's own version was moved to these files.
    pub set_aside: Vec<String>,
    pub commit: Option<String>,
}

fn local_id(ws: &Workspace, path: &str) -> Result<Option<String>> {
    match fs::read(ws.resolve(path)?) {
        Ok(bytes) => Ok(Some(blob_id(&bytes))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

fn as_text(bytes: &[u8]) -> Option<&str> {
    std::str::from_utf8(bytes).ok().filter(|t| !t.contains('\0'))
}

/// Both versions of a text file as chunks, or None if either isn't text.
fn merge_versions(remote: &dyn Remote, base: Option<&String>, mine: &[u8], theirs: &[u8]) -> Result<Option<Vec<Chunk>>> {
    let (Some(m), Some(t)) = (as_text(mine), as_text(theirs)) else { return Ok(None) };
    let base = match base {
        Some(id) => Some(remote.blob(id)?),
        None => None,
    };
    Ok(Some(match base.as_deref().and_then(as_text) {
        Some(b) => merge::merge(b, m, t),
        None => merge::compare(m, t),
    }))
}

/// Bring both sides together. `head` is the branch's current commit.
///
/// Files here are only replaced if they still are what was compared, so an edit
/// saved while the sync runs is never lost; the next sync picks it up.
pub fn run(ws: &Workspace, link: &mut Link, remote: &dyn Remote, head: Option<String>, together: &Together) -> Result<SyncReport> {
    let can_edit = link.role == Role::Edit;
    if head.is_none() && !link.files.is_empty() {
        // Losing access looks the same as a missing branch. Never treat it as "everything was deleted".
        return Err(Error::GitHub(format!(
            "{}/{} ({}) can't be found on GitHub. It may have been deleted or renamed, or you no longer have access. Your files here are untouched.",
            link.owner, link.repo, link.branch
        )));
    }
    let (mut local, large) = local_files(ws)?;
    // The file with suggestions says nothing about whether the project is still there.
    let none = |files: &BTreeMap<String, String>| files.keys().all(|p| p == CHANGES_FILE);
    if none(&local) && !none(&link.files) {
        return Err(Error::GitHub("The project folder is empty, so syncing would delete everything on GitHub. Restore the files, or unlink the project.".into()));
    }
    let mut remote_files: BTreeMap<String, String> = match &head {
        Some(c) if link.commit.as_ref() == Some(c) => link.files.clone(),
        Some(c) => remote.files(c)?.into_iter().filter(|(p, _)| !skipped(p)).collect(),
        None => BTreeMap::new(),
    };
    if none(&remote_files) && !none(&link.files) {
        return Err(Error::GitHub("Every file was deleted on GitHub. Your files here are untouched. Unlink and link the project again to upload them.".into()));
    }
    // Too large to compare or send: leave both sides alone.
    let mut base = link.files.clone();
    for p in &large {
        base.remove(p);
        remote_files.remove(p);
        local.remove(p);
    }

    for (p, shared) in &together.files {
        if let Some(id) = local.get(p).filter(|_| shared.follow && !can_edit) {
            base.insert(p.clone(), id.clone());
            continue;
        }
        // A version that live editing has already brought in here is behind us, not beside us.
        if let Some(id) = remote_files.get(p).filter(|id| shared.known.contains(id)) {
            if local.contains_key(p) {
                base.insert(p.clone(), id.clone());
                link.files.insert(p.clone(), id.clone());
            }
        }
    }

    let mut report = SyncReport::default();
    let mut changes = Vec::new();
    let mut conflicts = BTreeMap::new();
    let mut unsettled = Vec::new();
    let mut actions = plan(&base, &local, &remote_files);
    // Someone else in the live session syncs these; their edits and versions arrive that way.
    let kept = together.files.values().any(|f| f.wait);
    actions.retain(|a| {
        if a.path() == CHANGES_FILE {
            return !(kept && matches!(a, Action::Upload(_)));
        }
        let Some(shared) = together.files.get(a.path()) else { return true };
        if !shared.wait && !shared.merge && shared.live.is_some() && matches!(a, Action::Download(_) | Action::Conflict(_)) {
            unsettled.push(a.path().to_string());
            return false;
        }
        !shared.wait
    });
    for p in unsettled {
        report.unsettled.extend(outside(remote, head.as_deref(), &p, &remote_files[&p], &together.files[&p].known)?);
    }
    link.commit = None;
    link.files.retain(|p, _| local.contains_key(p) || remote_files.contains_key(p));
    for (p, id) in &local {
        if remote_files.get(p) == Some(id) {
            link.files.insert(p.clone(), id.clone());
        }
    }

    for action in &actions {
        match action {
            Action::Download(p) => {
                let content = remote.blob(&remote_files[p])?;
                if local_id(ws, p)?.as_ref() != local.get(p) {
                    continue; // saved here a moment ago
                }
                write_file(ws, p, &content)?;
                link.files.insert(p.clone(), remote_files[p].clone());
                report.downloaded.push(p.clone());
            }
            Action::DeleteLocal(p) => {
                if local_id(ws, p)?.as_ref() == local.get(p) {
                    fs::remove_file(ws.resolve(p)?)?;
                    link.files.remove(p);
                    report.deleted_local.push(p.clone());
                }
            }
            Action::Upload(p) if can_edit => {
                if let Ok(content) = fs::read(ws.resolve(p)?) {
                    let live = together.files.get(p).and_then(|f| f.live.as_ref());
                    if live.is_some_and(|l| as_text(&content).is_none_or(|t| t.replace("\r\n", "\n") != l.text)) {
                        continue; // edited since the history was taken down; the next sync has both
                    }
                    changes.push(Change { path: p.clone(), content: Some(content) });
                    report.uploaded.push(p.clone());
                }
            }
            Action::DeleteRemote(p) if can_edit => {
                changes.push(Change { path: p.clone(), content: None });
                report.deleted_remote.push(p.clone());
            }
            Action::Upload(_) | Action::DeleteRemote(_) => {}
            Action::Conflict(p) => {
                let ids = (local[p].clone(), remote_files[p].clone());
                if can_edit && link.conflicts.get(p) == Some(&ids) {
                    // Still the same two versions as last time.
                    report.conflicts.push(p.clone());
                    conflicts.insert(p.clone(), ids);
                    continue;
                }
                let mine = fs::read(ws.resolve(p)?)?;
                if blob_id(&mine) != ids.0 {
                    continue;
                }
                let theirs = remote.blob(&ids.1)?;
                let chunks = if p == CHANGES_FILE {
                    Some(vec![Chunk::Same { text: suggest::merge(&mine, &theirs) }])
                } else {
                    merge_versions(remote, link.files.get(p), &mine, &theirs)?
                };
                let unchanged = || Ok::<_, Error>(local_id(ws, p)?.as_ref() == Some(&ids.0));
                if let Some(text) = chunks.as_deref().and_then(merge::settled) {
                    if !unchanged()? {
                        continue;
                    }
                    write_file(ws, p, text.as_bytes())?;
                    link.files.insert(p.clone(), ids.1);
                    report.merged.push(p.clone());
                    if can_edit && !(kept && p == CHANGES_FILE) {
                        changes.push(Change { path: p.clone(), content: Some(text.into_bytes()) });
                    }
                } else if can_edit {
                    report.conflicts.push(p.clone());
                    conflicts.insert(p.clone(), ids);
                } else if unchanged()? {
                    // Someone who can't edit follows GitHub; their own version is kept beside it.
                    let aside = free_copy_path(ws, p, "mine")?;
                    write_file(ws, &aside, &mine)?;
                    write_file(ws, p, &theirs)?;
                    link.files.insert(p.clone(), ids.1);
                    report.downloaded.push(p.clone());
                    report.set_aside.push(aside);
                }
            }
        }
    }
    link.conflicts = conflicts;
    // What came down is recorded before anything goes up, in case that fails.
    save_link(ws, link)?;

    let commit = if changes.is_empty() {
        head
    } else {
        let sent: Vec<_> = changes.iter().map(|c| (c.path.clone(), c.content.as_deref().map(blob_id))).collect();
        let states: Vec<_> = changes.iter().filter_map(|c| {
            let live = together.files.get(&c.path)?.live.as_ref()?;
            let content = c.content.as_deref()?;
            let same = as_text(content)?.replace("\r\n", "\n") == live.text;
            same.then(|| (c.path.clone(), LiveState { id: live.id.clone(), blob: blob_id(content), state: live.state.clone() }))
        }).collect();
        if !states.is_empty() {
            // First, so nobody can see the version without its history.
            remote.publish(states)?;
        }
        let commit = remote.commit(head.as_deref(), changes, &(commit_message(&report) + &credits(&together.authors)))?;
        for (p, id) in sent {
            match id {
                Some(id) => {
                    link.files.insert(p.clone(), id.clone());
                    remote_files.insert(p, id);
                }
                None => {
                    link.files.remove(&p);
                    remote_files.remove(&p);
                }
            }
        }
        Some(commit)
    };
    if large.is_empty() && link.files == remote_files {
        link.commit = commit.clone();
    }
    link.synced_at = Some(now());
    save_link(ws, link)?;
    report.commit = commit;
    Ok(report)
}

pub fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Both versions of a file that needs a decision.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictDetail {
    pub path: String,
    /// None when the file isn't text (an image, a PDF).
    pub chunks: Option<Vec<Chunk>>,
    pub mine_id: String,
    pub theirs_id: String,
}

pub fn conflict_detail(ws: &Workspace, link: &Link, remote: &dyn Remote, path: &str) -> Result<ConflictDetail> {
    let (_, theirs_id) = link.conflicts.get(path).ok_or_else(|| Error::GitHub(format!("{path} no longer needs a decision.")))?;
    let mine = fs::read(ws.resolve(path)?)?;
    let theirs = remote.blob(theirs_id)?;
    Ok(ConflictDetail {
        path: path.into(),
        chunks: merge_versions(remote, link.files.get(path), &mine, &theirs)?,
        mine_id: blob_id(&mine),
        theirs_id: theirs_id.clone(),
    })
}

/// What the user chose for a conflict.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", tag = "keep")]
pub enum Choice {
    /// The text put together from the chunks.
    Text { text: String },
    Mine,
    Theirs,
    /// Theirs is saved beside mine as "name (GitHub).ext".
    Both,
}

/// Carry out a decision. The next sync uploads the result. Returns the changed files.
pub fn resolve_conflict(ws: &Workspace, link: &mut Link, remote: &dyn Remote, path: &str, mine_id: &str, theirs_id: &str, choice: Choice) -> Result<Vec<String>> {
    if local_id(ws, path)?.as_deref() != Some(mine_id) {
        return Err(Error::GitHub(format!("{path} was edited in the meantime. Review it again.")));
    }
    let mut changed = Vec::new();
    match choice {
        Choice::Mine => {}
        Choice::Text { text } => {
            write_file(ws, path, text.as_bytes())?;
            changed.push(path.to_string());
        }
        Choice::Theirs => {
            write_file(ws, path, &remote.blob(theirs_id)?)?;
            changed.push(path.to_string());
        }
        Choice::Both => {
            let copy = free_copy_path(ws, path, "GitHub")?;
            write_file(ws, &copy, &remote.blob(theirs_id)?)?;
            changed.push(copy);
        }
    }
    // GitHub's version has now been taken into account.
    link.files.insert(path.into(), theirs_id.into());
    link.conflicts.remove(path);
    link.commit = None;
    save_link(ws, link)?;
    Ok(changed)
}

fn write_file(ws: &Workspace, rel: &str, content: &[u8]) -> Result<()> {
    let full = ws.resolve(rel)?;
    if let Some(dir) = full.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut tmp = full.clone().into_os_string();
    tmp.push(".typetotex-save");
    fs::write(&tmp, content)?;
    fs::rename(tmp, full)?;
    Ok(())
}

/// Trailers that GitHub reads, so everyone who typed gets credit for the commit.
fn credits(authors: &[String]) -> String {
    let valid = |a: &&String| !a.is_empty() && a.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    let lines: String = authors.iter().filter(valid).map(|a| format!("\nCo-authored-by: {a} <{a}@users.noreply.github.com>")).collect();
    if lines.is_empty() { lines } else { format!("\n{lines}") }
}

fn commit_message(r: &SyncReport) -> String {
    let texts: Vec<&String> = r.uploaded.iter().chain(&r.merged).filter(|p| *p != CHANGES_FILE).collect();
    if r.deleted_remote.is_empty() {
        match texts[..] {
            [] => return "Update suggested changes".into(),
            [only] => return format!("Update {only}"),
            _ => {}
        }
    }
    let changed = texts.len();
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
        assert_eq!(copy_path("main.tex", "GitHub"), "main (GitHub).tex");
        assert_eq!(copy_path("chapters/intro.tex", "GitHub"), "chapters/intro (GitHub).tex");
        assert_eq!(copy_path("Makefile", "GitHub"), "Makefile (GitHub)");
        assert_eq!(copy_path(".latexmkrc", "GitHub"), ".latexmkrc (GitHub)");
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

    fn sync(ws: &Workspace, link: &mut Link, remote: &FakeRemote) -> Result<SyncReport> {
        run(ws, link, remote, remote.head()?, &Together::default())
    }

    fn read(ws: &Workspace, p: &str) -> String {
        fs::read_to_string(ws.resolve(p).unwrap()).unwrap()
    }

    #[test]
    fn first_sync_pushes_a_new_project_to_an_empty_repo() {
        let (_d, ws) = project(&[("main.tex", "hello"), ("ch/a.tex", "A"), ("main.aux", "junk")]);
        let remote = FakeRemote::default();
        let mut link = Link { owner: "me".into(), repo: "paper".into(), branch: "main".into(), ..Default::default() };
        let r = sync(&ws, &mut link, &remote).unwrap();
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
        let r = sync(&ws, &mut link, &remote).unwrap();
        assert_eq!(r.downloaded.len(), 3);
        assert_eq!(read(&ws, "main.tex"), "v1");

        // Edit here, edit there, delete there, add here.
        fs::write(ws.resolve("main.tex").unwrap(), "v2 local").unwrap();
        fs::write(ws.resolve("new.tex").unwrap(), "new").unwrap();
        remote.edit("refs.bib", Some("@book{a,} @book{b,}"));
        remote.edit("old.tex", None);
        let r = sync(&ws, &mut link, &remote).unwrap();
        assert_eq!(r.uploaded, ["main.tex", "new.tex"]);
        assert_eq!(r.downloaded, ["refs.bib"]);
        assert_eq!(r.deleted_local, ["old.tex"]);
        assert!(!ws.resolve("old.tex").unwrap().exists());
        assert_eq!(remote.latest(), map(&[("main.tex", "v2 local"), ("new.tex", "new"), ("refs.bib", "@book{a,} @book{b,}")]));

        // Nothing changed: no new commit.
        let before = remote.commits.borrow().len();
        let r = sync(&ws, &mut link, &remote).unwrap();
        assert!(link.commit.is_some());
        assert_eq!(r, SyncReport { commit: link.commit.clone(), ..Default::default() });
        assert_eq!(remote.commits.borrow().len(), before);
    }

    #[test]
    fn edits_to_different_lines_are_merged() {
        let (_d, ws) = project(&[]);
        let remote = FakeRemote::with(&[("main.tex", "a\nb\nc\nd\n")]);
        let mut link = Link::default();
        sync(&ws, &mut link, &remote).unwrap();
        fs::write(ws.resolve("main.tex").unwrap(), "A\nb\nc\nd\n").unwrap();
        remote.edit("main.tex", Some("a\nb\nc\nD\n"));
        let r = sync(&ws, &mut link, &remote).unwrap();
        assert_eq!(r.merged, ["main.tex"]);
        assert!(r.conflicts.is_empty());
        assert_eq!(read(&ws, "main.tex"), "A\nb\nc\nD\n");
        assert_eq!(remote.latest()["main.tex"], "A\nb\nc\nD\n");
        assert_eq!(sync(&ws, &mut link, &remote).unwrap().uploaded.len(), 0);
    }

    /// A project where the same line was changed to "mine" here and "theirs" there.
    fn conflicted() -> (tempfile::TempDir, Workspace, FakeRemote, Link) {
        let (d, ws) = project(&[]);
        let remote = FakeRemote::with(&[("main.tex", "base"), ("other.tex", "x")]);
        let mut link = Link::default();
        sync(&ws, &mut link, &remote).unwrap();
        fs::write(ws.resolve("main.tex").unwrap(), "mine").unwrap();
        fs::write(ws.resolve("other.tex").unwrap(), "y").unwrap();
        remote.edit("main.tex", Some("theirs"));
        let r = sync(&ws, &mut link, &remote).unwrap();
        assert_eq!(r.conflicts, ["main.tex"]);
        assert_eq!(r.uploaded, ["other.tex"], "other files keep syncing");
        (d, ws, remote, link)
    }

    #[test]
    fn a_conflict_waits_for_a_decision() {
        let (_d, ws, remote, mut link) = conflicted();
        // Neither side is touched, however often it syncs.
        let r = sync(&ws, &mut link, &remote).unwrap();
        assert_eq!(r.conflicts, ["main.tex"]);
        assert_eq!((read(&ws, "main.tex").as_str(), remote.latest()["main.tex"].as_str()), ("mine", "theirs"));
        assert_eq!(load_link(&ws).unwrap(), link);

        let d = conflict_detail(&ws, &link, &remote, "main.tex").unwrap();
        assert_eq!(d.chunks.unwrap(), [Chunk::Conflict { mine: "mine".into(), theirs: "theirs".into() }]);
        let choice = Choice::Text { text: "mine\ntheirs".into() };
        resolve_conflict(&ws, &mut link, &remote, "main.tex", &d.mine_id, &d.theirs_id, choice).unwrap();
        let r = sync(&ws, &mut link, &remote).unwrap();
        assert_eq!(r.uploaded, ["main.tex"]);
        assert_eq!(remote.latest()["main.tex"], "mine\ntheirs");
    }

    #[test]
    fn each_choice_does_what_it_says() {
        for (choice, here, copy) in [(Choice::Mine, "mine", None), (Choice::Theirs, "theirs", None), (Choice::Both, "mine", Some("theirs"))] {
            let (_d, ws, remote, mut link) = conflicted();
            let d = conflict_detail(&ws, &link, &remote, "main.tex").unwrap();
            resolve_conflict(&ws, &mut link, &remote, "main.tex", &d.mine_id, &d.theirs_id, choice).unwrap();
            assert!(sync(&ws, &mut link, &remote).unwrap().conflicts.is_empty());
            assert_eq!(remote.latest()["main.tex"], here);
            assert_eq!(remote.latest().get("main (GitHub).tex").map(String::as_str), copy);
        }
    }

    #[test]
    fn a_decision_on_an_outdated_version_is_refused() {
        let (_d, ws, remote, mut link) = conflicted();
        let d = conflict_detail(&ws, &link, &remote, "main.tex").unwrap();
        fs::write(ws.resolve("main.tex").unwrap(), "mine, edited").unwrap();
        assert!(resolve_conflict(&ws, &mut link, &remote, "main.tex", &d.mine_id, &d.theirs_id, Choice::Theirs).is_err());
        assert_eq!(read(&ws, "main.tex"), "mine, edited");
    }

    #[test]
    fn someone_who_cannot_edit_only_receives() {
        let (_d, ws) = project(&[]);
        let remote = FakeRemote::with(&[("main.tex", "v1"), ("a.tex", "a")]);
        let mut link = Link { role: Role::Comment, ..Default::default() };
        sync(&ws, &mut link, &remote).unwrap();
        fs::write(ws.resolve("main.tex").unwrap(), "my change").unwrap();
        fs::write(ws.resolve("notes.tex").unwrap(), "private").unwrap();
        fs::remove_file(ws.resolve("a.tex").unwrap()).unwrap();
        let before = remote.commits.borrow().len();
        sync(&ws, &mut link, &remote).unwrap();
        assert_eq!(remote.commits.borrow().len(), before);

        remote.edit("main.tex", Some("v2"));
        let r = sync(&ws, &mut link, &remote).unwrap();
        assert_eq!(r.set_aside, ["main (mine).tex"]);
        assert_eq!((read(&ws, "main.tex").as_str(), read(&ws, "main (mine).tex").as_str()), ("v2", "my change"));
        assert!(!remote.latest().contains_key("notes.tex"));
    }

    #[test]
    fn losing_access_deletes_nothing() {
        let (_d, ws) = project(&[("main.tex", "hello")]);
        let remote = FakeRemote::default();
        let mut link = Link::default();
        sync(&ws, &mut link, &remote).unwrap();
        assert!(run(&ws, &mut link, &remote, None, &Together::default()).is_err());
        remote.edit("main.tex", None);
        assert!(sync(&ws, &mut link, &remote).is_err());
        assert_eq!(read(&ws, "main.tex"), "hello");
    }

    #[test]
    fn an_emptied_folder_does_not_empty_github() {
        let (_d, ws) = project(&[("main.tex", "hello")]);
        let remote = FakeRemote::default();
        let mut link = Link::default();
        sync(&ws, &mut link, &remote).unwrap();
        fs::remove_file(ws.resolve("main.tex").unwrap()).unwrap();
        assert!(sync(&ws, &mut link, &remote).is_err());
        assert_eq!(remote.latest()["main.tex"], "hello");
    }

    #[test]
    fn hidden_files_on_github_are_left_alone() {
        let (_d, ws) = project(&[("main.tex", "hello")]);
        let remote = FakeRemote::with(&[(".gitignore", "*.aux"), (".typetotex/access.json", "{}"), ("main.tex", "hello")]);
        let mut link = Link::default();
        for _ in 0..2 {
            let r = sync(&ws, &mut link, &remote).unwrap();
            assert!(r.downloaded.is_empty() && r.deleted_remote.is_empty());
        }
        assert_eq!(remote.latest().len(), 3);
    }

    #[test]
    fn a_failed_upload_keeps_what_was_merged() {
        struct Offline<'a>(&'a FakeRemote);
        impl Remote for Offline<'_> {
            fn head(&self) -> Result<Option<String>> { self.0.head() }
            fn files(&self, c: &str) -> Result<BTreeMap<String, String>> { self.0.files(c) }
            fn blob(&self, id: &str) -> Result<Vec<u8>> { self.0.blob(id) }
            fn commit(&self, _: Option<&str>, _: Vec<Change>, _: &str) -> Result<String> { Err(Error::PushRace) }
        }
        let (_d, ws) = project(&[]);
        let remote = FakeRemote::with(&[("main.tex", "a\nb\nc\n")]);
        let mut link = Link::default();
        sync(&ws, &mut link, &remote).unwrap();
        fs::write(ws.resolve("main.tex").unwrap(), "A\nb\nc\n").unwrap();
        remote.edit("main.tex", Some("a\nb\nC\n"));
        let head = remote.head().unwrap();
        assert!(run(&ws, &mut link, &Offline(&remote), head, &Together::default()).is_err());
        // Someone changes the line that was just merged in; that isn't a conflict with us.
        remote.edit("main.tex", Some("a\nb\nC2\n"));
        let mut link = load_link(&ws).unwrap();
        let r = sync(&ws, &mut link, &remote).unwrap();
        assert!(r.conflicts.is_empty());
        assert_eq!(remote.latest()["main.tex"], "A\nb\nC2\n");
    }
}
