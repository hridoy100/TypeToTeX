//! Live preview: typeset unsaved text while the user types.
//!
//! Most of a short TeX run is spent loading the document class and packages, so TeX is
//! started ahead of time. It reads the preamble, stops at \begin{document} and waits for
//! a line on its standard input. By then the body has been written to a file it goes on
//! to read, so only the text itself is left to typeset.
//!
//! While the user types in one place, more is read ahead: the text up to the paragraph
//! being typed. And TeX stops a few pages after it; the pages from there on are the ones
//! already shown, until a pause in the typing gives time for all of them.
//!
//! A document that still takes long is typeset one chapter at a time. Each whole run
//! notes the page and the counters every chapter starts with, so a chapter typeset on
//! its own has the right numbers and can stand in for its pages of the whole document.
//!
//! TeX reads a mirror of the project under `.typetotex/live`, as trial runs do. Text that
//! doesn't work yet is mended (see mend.rs) or, failing that, replaced by the last
//! version that worked, so the preview doesn't break in the middle of a word.

use serde::{Deserialize, Serialize};
use std::collections::hash_map::DefaultHasher;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant, SystemTime};

use crate::compile::{mirror_folders, Engine, OUT_DIR};
use crate::diagnostics::{parse_log, Diagnostic, Severity};
use crate::error::{Error, Result};
use crate::mend::{mend, without_comment};
use crate::toolchain;
use crate::trial::{carry, replace};

pub const LIVE_DIR: &str = ".typetotex/live";
/// The main document after \begin{document}. Its lines are where they are in the user's file.
pub const BODY: &str = "typetotexlivebody";
/// The active file from the paragraph being typed on, for a process that has read up to it.
pub const REST: &str = "typetotexliverest";
/// In a run's folder: which file REST is part of, and the line it starts at.
pub const REST_OF: &str = "rest-of";
/// The preamble as a TeX format, which loads many times faster than the packages in it.
const FORMAT: &str = "typetotexlive";
const READY: &str = "TypeToTeX-ready";
const UNIT: &str = "TypeToTeX-unit";
const EDIT: &str = "TypeToTeX-edit";
const CUT: &str = "TypeToTeX-cut";
/// TeX processes kept waiting at the paragraph being typed: one for the next change, one
/// for a second try at it. Another waits at the start, for a change somewhere else.
const SPARES: usize = 2;
/// How much to typeset after the paragraph being typed, in characters: about three pages.
const TAIL: usize = 10_000;
/// Typeset by chapter when the whole document takes longer than this.
const SLOW: Duration = Duration::from_millis(900);
/// Loading packages can take long the first time: fonts get built, MiKTeX installs what is missing.
const WARM_LIMIT: Duration = Duration::from_secs(120);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub main_file: String,
    pub engine: Option<Engine>,
    /// The text of every open file, saved or not.
    pub texts: HashMap<String, String>,
    pub active: Option<String>,
    /// The cursor: a 1-based line, and a column in UTF-16 units.
    pub line: u32,
    pub column: u32,
    /// The user has paused: typeset all of it as it stands, and report what is wrong.
    pub settle: bool,
}

/// Pages of the whole document that a chapter typeset on its own takes the place of.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Slice {
    pub pdf: String,
    pub at: usize,
    pub count: usize,
    /// Its own pages; it may have grown or shrunk.
    pub pages: usize,
    /// The lines of the main file it covers, the last one excluded, and the other files.
    pub from: usize,
    pub to: usize,
    pub files: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    /// Whether there is something new to show. If not, the text doesn't work yet.
    pub shown: bool,
    /// Part of the text was mended, or an earlier version of it is shown.
    pub held: bool,
    /// A new request came in and this one was given up.
    pub stopped: bool,
    /// The whole document, project-relative, and newer versions of some of its chapters.
    pub pdf: Option<String>,
    pub slices: Vec<Slice>,
    /// References or contents changed, so another run would come out different.
    pub unsettled: bool,
    /// TeX's words on the text as the user has it (when settling), and the folder it ran in.
    pub log: String,
    pub dir: String,
    pub engine: Engine,
    pub duration_ms: u64,
}

#[derive(Default)]
pub struct Live {
    session: Mutex<Option<Session>>,
    /// Requests waiting for their turn; a settling run gives way to them.
    waiting: AtomicUsize,
}

impl Live {
    pub fn run(&self, root: &Path, request: &Request) -> Result<Outcome> {
        self.waiting.fetch_add(1, Ordering::SeqCst);
        let mut session = self.session.lock().unwrap_or_else(|e| e.into_inner());
        self.waiting.fetch_sub(1, Ordering::SeqCst);

        if !session.as_ref().is_some_and(|s| s.root == root && s.main == request.main_file) {
            *session = None; // stops its processes before their folder goes
            *session = Some(Session::new(root, &request.main_file)?);
        }
        let give_way = || request.settle && self.waiting.load(Ordering::SeqCst) > 0;
        session.as_mut().unwrap().preview(request, &give_way)
    }

    /// Stop the waiting processes and delete the preview's files.
    pub fn stop(&self) {
        *self.session.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
}

/// A TeX process that has read the preamble, or is reading it.
struct Warm {
    child: Child,
    stdin: Option<ChildStdin>,
    dir: PathBuf,
    /// What TeX has printed, and whether it has stopped printing for good.
    said: Arc<(Mutex<Said>, Condvar)>,
    /// References and contents it started from.
    aux: u64,
    /// Fingerprint of all it has read, if it waits further on than at the start.
    point: Option<u64>,
    /// The folder outlives the process.
    keep: bool,
}

#[derive(Default)]
struct Said {
    text: Vec<u8>,
    ready: bool,
    over: bool,
}

impl Drop for Warm {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        if !self.keep {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }
}

/// How one run of TeX went.
struct Run {
    dir: PathBuf,
    /// Pages, if there is a PDF.
    pages: Option<usize>,
    log: String,
    errors: Vec<Diagnostic>,
    aux_before: u64,
    took: Duration,
    stopped: bool,
    /// The process had read ahead, so the time says little.
    ahead: bool,
    /// Pages finished by the end of the paragraph being typed, and by the end of the run.
    edit: Option<usize>,
    cut: Option<usize>,
    /// The line of the main file it ended before.
    until: Option<usize>,
}

/// Where the user is typing.
#[derive(Clone)]
struct Focus {
    file: String,
    line: usize,
}

/// The files for one run of TeX.
struct Plan {
    /// The body of the main document.
    body: String,
    /// The active file, if that is another one: its name and text.
    active: Option<(String, String)>,
    /// Where a process can wait: the line in the active file, and what is read before it.
    point: Option<(usize, u64)>,
    until: Option<usize>,
}

/// Where a chapter starts: pages before it, and every LaTeX counter.
#[derive(Debug, Clone, PartialEq)]
struct Mark {
    page: usize,
    counters: Vec<(String, i64)>,
}

/// The last whole document that worked.
struct Whole {
    dir: PathBuf,
    pages: usize,
    marks: Vec<Mark>,
    units: usize,
    took: Duration,
    finished: SystemTime,
    /// Messages of the errors it has all the same.
    errors: Vec<String>,
}

#[derive(PartialEq, Clone, Hash)]
enum Origin {
    Disk(Option<SystemTime>, u64),
    Text(u64),
}

struct Session {
    root: PathBuf,
    main: String,
    stem: String,
    /// What the preamble depends on; the waiting processes are for this one.
    preamble: u64,
    spares: Vec<Warm>,
    runs: usize,
    /// What each file of the mirror was made from.
    mirrored: HashMap<String, Origin>,
    whole: Option<Whole>,
    slices: BTreeMap<usize, (PathBuf, Slice)>,
    /// Folders the window may still be reading from.
    old: Vec<PathBuf>,
    /// The text behind what is shown.
    good: HashMap<String, String>,
    /// Passages that didn't work and weren't changed since.
    bad: HashSet<String>,
    /// This document can't be typeset by chapter.
    no_slices: bool,
    /// Processes can't wait in the middle of these files.
    no_points: HashSet<String>,
    /// TAIL, or more where that wasn't enough.
    tail: usize,
    /// The preamble as a format, once it is made.
    format: Arc<Mutex<Option<PathBuf>>>,
    /// SLOW, except in tests.
    slow: Duration,
}

impl Drop for Session {
    fn drop(&mut self) {
        self.spares.clear();
        let _ = fs::remove_dir_all(self.root.join(LIVE_DIR));
    }
}

fn hash(value: impl Hash) -> u64 {
    let mut h = DefaultHasher::new();
    value.hash(&mut h);
    h.finish()
}

impl Session {
    fn new(root: &Path, main: &str) -> Result<Session> {
        let dir = root.join(LIVE_DIR);
        if dir.exists() {
            fs::remove_dir_all(&dir)?;
        }
        fs::create_dir_all(dir.join("src"))?;
        Ok(Session {
            root: root.to_path_buf(),
            main: main.into(),
            stem: Path::new(main).file_stem().unwrap_or_default().to_string_lossy().into_owned(),
            preamble: 0,
            spares: Vec::new(),
            runs: 0,
            mirrored: HashMap::new(),
            whole: None,
            slices: BTreeMap::new(),
            old: Vec::new(),
            good: HashMap::new(),
            bad: HashSet::new(),
            no_slices: false,
            no_points: HashSet::new(),
            tail: TAIL,
            format: Arc::default(),
            slow: SLOW,
        })
    }

    fn src(&self) -> PathBuf {
        self.root.join(LIVE_DIR).join("src")
    }

    fn preview(&mut self, request: &Request, give_way: &dyn Fn() -> bool) -> Result<Outcome> {
        let started = Instant::now();
        let mut texts: HashMap<String, String> = request.texts.clone();
        if !texts.contains_key(&self.main) {
            let bytes = fs::read(self.root.join(&self.main)).map_err(|_| Error::NotFound(self.main.clone()))?;
            texts.insert(self.main.clone(), String::from_utf8_lossy(&bytes).replace("\r\n", "\n"));
        }
        if self.whole.is_some() {
            // A file opened since: what is shown was made from the saved version.
            for file in texts.keys().filter(|f| !self.good.contains_key(*f)).cloned().collect::<Vec<_>>() {
                if let Ok(bytes) = fs::read(self.root.join(&file)) {
                    self.good.insert(file, String::from_utf8_lossy(&bytes).replace("\r\n", "\n"));
                }
            }
        }
        let main_text = &texts[&self.main];
        let engine = request.engine.or_else(|| Engine::from_magic_comment(main_text)).unwrap_or(Engine::Pdflatex);

        let mut typed = texts.clone();
        if let Some(active) = request.active.as_ref().filter(|a| a.ends_with(".tex")) {
            if let Some(text) = typed.get_mut(active) {
                *text = mend(text, request.line, request.column);
            }
        }
        let mended = typed != texts;

        let mut outcome = Outcome {
            shown: false,
            held: false,
            stopped: false,
            pdf: None,
            slices: Vec::new(),
            unsettled: false,
            log: String::new(),
            dir: self.src().display().to_string().replace('\\', "/"),
            engine,
            duration_ms: 0,
        };

        // First what the user has, with the passages known not to work left as they were.
        let mut tries: Vec<(HashMap<String, String>, bool)> = Vec::new();
        if request.settle {
            self.bad.clear();
            tries.push((texts.clone(), false));
            if mended {
                tries.push((typed.clone(), true));
            }
        } else {
            let bad = std::mem::take(&mut self.bad);
            let (text, used) = self.go_back(&typed, |_, _, passage| bad.contains(passage));
            let held = mended || !used.is_empty();
            self.bad = used.into_iter().collect();
            tries.push((text, held));
        }

        let mut unit = if request.settle { None } else { self.unit_to_slice(&typed, request) };
        let focus = request.active.clone().filter(|a| a.ends_with(".tex")).map(|file| Focus { file, line: request.line as usize });
        let ahead = focus.as_ref().filter(|f| !request.settle && self.whole.is_some() && typed.contains_key(&f.file));
        let mut next = 0;
        let mut went_back = false;
        let mut last = typed.clone();
        while next < tries.len() {
            let (text, held) = tries[next].clone();
            let mut run = self.typeset(&text, engine, unit, ahead, request.settle && next == 0, give_way)?;
            if run.cut.is_some_and(|cut| run.edit.is_none_or(|edit| cut < edit + 2)) && !run.stopped {
                // It ended before the page being typed was full.
                self.tail *= 2;
                self.discard(run.dir);
                run = self.typeset(&text, engine, unit, None, false, give_way)?;
            }
            if next == 0 {
                outcome.log = run.log.clone();
            }
            if run.stopped {
                self.discard(run.dir);
                outcome.stopped = true;
                break;
            }
            if self.works(&run) {
                outcome.shown = true;
                outcome.held = held;
                if unit.is_none() && run.cut.is_none() {
                    let aux = aux_state(&run.dir);
                    outcome.unsettled = aux != run.aux_before;
                }
                last = text.clone();
                self.accept(run, unit, text);
                break;
            }
            // Then without the changes TeX stumbled over.
            if next + 1 == tries.len() && !self.good.is_empty() {
                if !went_back {
                    went_back = true;
                    let at_error = |file: &str, lines: &std::ops::Range<usize>| {
                        run.errors.iter().any(|e| {
                            e.file.as_deref() == Some(file) && e.line.is_some_and(|l| (lines.start..=lines.end + 1).contains(&(l as usize)))
                        })
                    };
                    let (mut back, mut used) = self.go_back(&text, |file, lines, _| at_error(file, lines));
                    if used.is_empty() {
                        // An error at the end of the file, say: the passage being typed.
                        let here = request.line as usize;
                        (back, used) = self.go_back(&text, |file, lines, _| request.active.as_deref() == Some(file) && (lines.start..=lines.end).contains(&here));
                    }
                    self.bad.extend(used.iter().cloned());
                    if !used.is_empty() {
                        tries.push((back, true));
                    }
                }
                if next + 1 == tries.len() && unit.is_some() {
                    // Is it the text, or can't this chapter be typeset on its own?
                    let good: HashMap<_, _> = text.iter().map(|(f, t)| (f.clone(), self.good.get(f).unwrap_or(t).clone())).collect();
                    let check = self.typeset(&good, engine, unit, None, false, give_way)?;
                    let sound = self.works(&check);
                    self.discard(check.dir);
                    if !sound {
                        self.no_slices = true;
                        self.slices.clear();
                        self.bad.clear();
                        unit = None;
                        went_back = false;
                        tries.push((typed.clone(), mended));
                    }
                }
            }
            self.discard(run.dir);
            next += 1;
        }

        if !outcome.stopped {
            let unit = if request.settle { self.unit_to_slice(&last, request) } else { unit };
            self.warm_up(&last, engine, unit, focus.as_ref().filter(|f| self.whole.is_some() && last.contains_key(&f.file)))?;
        }
        if let Some(whole) = &self.whole {
            outcome.pdf = Some(self.relative(&whole.dir));
            outcome.slices = self.slices.values().map(|(_, slice)| slice.clone()).collect();
        }
        outcome.duration_ms = started.elapsed().as_millis() as u64;
        Ok(outcome)
    }

    /// The PDF in a run's folder, from the project folder.
    fn relative(&self, dir: &Path) -> String {
        format!("{LIVE_DIR}/{}/{}.pdf", dir.file_name().unwrap_or_default().to_string_lossy(), self.stem)
    }

    /// A PDF, and no errors that what is shown doesn't have.
    fn works(&self, run: &Run) -> bool {
        let mut known = self.whole.as_ref().map(|w| w.errors.clone());
        run.pages.is_some()
            && run.errors.iter().all(|e| match &mut known {
                Some(known) => known.iter().position(|k| *k == e.message).map(|i| known.remove(i)).is_some(),
                None => true, // the first run shows what there is
            })
    }

    fn accept(&mut self, run: Run, unit: Option<usize>, text: HashMap<String, String>) {
        let pages = run.pages.unwrap_or(0);
        if unit.is_some() || run.cut.is_some() {
            let whole = self.whole.as_ref().unwrap();
            let main = &text[&self.main];
            let (mut at, mut end) = (0, whole.pages);
            let (mut from, mut to) = (split(main).map_or(1, |p| p.line), main.lines().count() + 1);
            if let Some(n) = unit {
                at = if n == 0 { 0 } else { whole.marks[n - 1].page };
                end = whole.marks.get(n).map_or(whole.pages, |m| m.page);
                (from, to) = self.lines_of(&text, &units(main, &|f| self.lookup(&text, f)), n);
            }
            to = run.until.unwrap_or(to).min(to);
            let mut files: Vec<String> = self.reached(&text, &lines(main, from, to)).into_iter().collect();
            files.sort();
            // The last page of a run that was cut short isn't full.
            let pages = run.cut.unwrap_or(pages);
            let count = end.saturating_sub(at);
            let count = if run.cut.is_some() { count.min(pages) } else { count };
            let slice = Slice { pdf: self.relative(&run.dir), at, count, pages, from, to, files };
            // Chapters stand side by side; a run from the start replaces them all.
            let key = unit.unwrap_or(usize::MAX);
            let gone: Vec<usize> = self.slices.keys().copied().filter(|k| *k == key || unit.is_none() || *k == usize::MAX).collect();
            for k in gone {
                if let Some((dir, _)) = self.slices.remove(&k) {
                    self.discard(dir);
                }
            }
            self.slices.insert(key, (run.dir, slice));
        } else {
            let whole = Whole {
                marks: marks(&run.log),
                units: units(&text[&self.main], &|f| self.lookup(&text, f)).len(),
                dir: run.dir,
                pages,
                took: self.whole.as_ref().filter(|_| run.ahead).map_or(run.took, |w| w.took),
                finished: SystemTime::now(),
                errors: run.errors.into_iter().map(|e| e.message).collect(),
            };
            if let Some(old) = self.whole.replace(whole) {
                self.discard(old.dir);
            }
            for (dir, _) in std::mem::take(&mut self.slices).into_values() {
                self.discard(dir);
            }
        }
        self.good.extend(text);
    }

    /// Delete a run's folder, a few runs later: the window may be about to read it.
    fn discard(&mut self, dir: PathBuf) {
        self.old.push(dir);
        while self.old.len() > 6 {
            let _ = fs::remove_dir_all(self.old.remove(0));
        }
    }

    /// `text` with the changed passages that `pick` chooses put back to how they last
    /// worked, and those passages. `pick` gets the file, its lines (1-based) and the passage.
    fn go_back(&self, text: &HashMap<String, String>, pick: impl Fn(&str, &std::ops::Range<usize>, &str) -> bool) -> (HashMap<String, String>, Vec<String>) {
        let mut out = text.clone();
        let mut used = Vec::new();
        for (file, now) in text {
            let Some(good) = self.good.get(file).filter(|g| *g != now) else { continue };
            let diff = similar::TextDiff::from_lines(good.as_str(), now.as_str());
            let (old_lines, new_lines) = (diff.old_slices(), diff.new_slices());
            let mut result = String::with_capacity(now.len());
            for op in diff.ops() {
                let new = op.new_range();
                let passage = new_lines[new.clone()].concat();
                let lines = new.start + 1..new.end + 1;
                if op.tag() == similar::DiffTag::Equal || !pick(file, &lines, &passage) {
                    result.push_str(&passage);
                    continue;
                }
                let old = op.old_range();
                result.push_str(&old_lines[old.clone()].concat());
                // Keep the lines after it where they are.
                for _ in old.len()..new.len() {
                    if !result.is_empty() && !result.ends_with('\n') {
                        result.push('\n');
                    }
                    result.push_str("%\n");
                }
                used.push(passage);
            }
            out.insert(file.clone(), result);
        }
        (out, used)
    }

    /// The text of a file named in \input or \include, and its path.
    fn lookup(&self, texts: &HashMap<String, String>, name: &str) -> Option<(String, String)> {
        let name = name.trim().trim_start_matches("./");
        let with = format!("{name}.tex");
        for path in [with.as_str(), name] {
            if let Some(t) = texts.get(path) {
                return Some((path.into(), t.clone()));
            }
            let full = self.root.join(path);
            if !path.contains("..") && full.is_file() {
                return Some((path.into(), String::from_utf8_lossy(&fs::read(full).ok()?).into_owned()));
            }
        }
        None
    }

    /// The chapter to typeset on its own, if that is worth it and possible.
    fn unit_to_slice(&self, texts: &HashMap<String, String>, request: &Request) -> Option<usize> {
        let whole = self.whole.as_ref()?;
        if self.no_slices || whole.took < self.slow || whole.units == 0 || whole.marks.len() != whole.units {
            return None;
        }
        let units = units(&texts[&self.main], &|f| self.lookup(texts, f));
        if units.len() != whole.units {
            return None;
        }
        let active = request.active.as_deref()?;
        if active == self.main {
            return Some(units.iter().take_while(|u| **u <= request.line as usize).count());
        }
        (0..=units.len()).find(|n| {
            let (from, to) = self.lines_of(texts, &units, *n);
            self.reached(texts, &lines(&texts[&self.main], from, to)).contains(active)
        })
    }

    /// The lines of the main file that make up chapter `n`, the last one excluded.
    fn lines_of(&self, texts: &HashMap<String, String>, units: &[usize], n: usize) -> (usize, usize) {
        let main = &texts[&self.main];
        let from = if n == 0 { split(main).map_or(1, |p| p.line) } else { units[n - 1] };
        (from, units.get(n).copied().unwrap_or(main.lines().count() + 1))
    }

    /// Every file `text` brings in with \input and the like, directly or not.
    fn reached(&self, texts: &HashMap<String, String>, text: &str) -> HashSet<String> {
        let mut found = HashSet::new();
        let mut queue = vec![text.to_string()];
        while let Some(t) = queue.pop() {
            for name in inputs(&t) {
                if let Some((path, inner)) = self.lookup(texts, &name) {
                    if found.insert(path) {
                        queue.push(inner);
                    }
                }
            }
        }
        found
    }

    /// Bring the mirror up to date. Returns a stamp of each file that isn't part of the
    /// body, for telling when the preamble has to be read again.
    fn mirror(&mut self, texts: &HashMap<String, String>, body: &HashSet<String>) -> Result<Vec<(String, u64)>> {
        let src = self.src();
        let mut stamps = Vec::new();
        let mut present = HashSet::new();
        let mut folders = vec![(self.root.clone(), String::new())];
        let mut entered = HashSet::new();
        while let Some((folder, prefix)) = folders.pop() {
            for entry in fs::read_dir(&folder).into_iter().flatten().flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.starts_with('.') || name == "node_modules" {
                    continue;
                }
                let rel = format!("{prefix}{name}");
                let mut real = entry.path();
                if entry.file_type().is_ok_and(|t| t.is_symlink()) {
                    let Ok(target) = fs::canonicalize(&real) else { continue };
                    if target.is_dir() && !entered.insert(target.clone()) {
                        continue; // links that go in circles
                    }
                    real = target;
                }
                let Ok(meta) = fs::metadata(&real) else { continue };
                if meta.is_dir() {
                    fs::create_dir_all(src.join(&rel))?;
                    folders.push((real, format!("{rel}/")));
                    continue;
                }
                let origin = match texts.get(&rel) {
                    Some(t) => Origin::Text(hash(t)),
                    None => Origin::Disk(meta.modified().ok(), meta.len()),
                };
                if self.mirrored.get(&rel) != Some(&origin) {
                    match texts.get(&rel) {
                        Some(t) => replace(&src, &rel, t)?,
                        None => {
                            let target = src.join(&rel);
                            let _ = fs::remove_file(&target);
                            if fs::hard_link(&real, &target).is_err() {
                                fs::copy(&real, &target)?;
                            }
                        }
                    }
                    self.mirrored.insert(rel.clone(), origin.clone());
                }
                let source = matches!(Path::new(&name).extension().and_then(|e| e.to_str()), Some("tex" | "sty" | "cls" | "def" | "cfg" | "clo" | "ltx" | "fd"));
                if source && rel != self.main && !body.contains(&rel) {
                    let stamp = match &origin {
                        Origin::Text(h) => *h,
                        Origin::Disk(when, len) => hash((when, len)),
                    };
                    stamps.push((rel.clone(), stamp));
                }
                present.insert(rel);
            }
        }
        self.mirrored.retain(|rel, _| {
            let there = present.contains(rel);
            if !there {
                let _ = fs::remove_file(src.join(rel));
            }
            there
        });
        stamps.sort();
        Ok(stamps)
    }

    /// The files to typeset `texts` with: all of it, or one chapter. With a `focus`, only
    /// up to some pages after it.
    fn plan(&self, texts: &HashMap<String, String>, unit: Option<usize>, focus: Option<&Focus>) -> Option<Plan> {
        let main = &texts[&self.main];
        let parts = split(main)?;
        let units = units(main, &|f| self.lookup(texts, f));
        let counters = unit.filter(|n| *n > 0).map(|n| self.whole.as_ref().unwrap().marks[n - 1].counters.clone());
        let compose = |main: &str| split(main).map(|p| body(&p, &units, unit, counters.as_deref()));
        let Some(focus) = focus else {
            return Some(Plan { body: compose(main)?, active: None, point: None, until: None });
        };

        let (from, to) = match unit {
            Some(n) => self.lines_of(texts, &units, n),
            None => (parts.line, main.lines().count() + 1),
        };
        let text = &texts[&focus.file];
        let in_main = focus.file == self.main;
        let starts: Vec<usize> = paragraphs(text).into_iter().filter(|l| !in_main || (*l > from && *l < to)).collect();
        let next = starts.iter().copied().find(|l| *l > focus.line);
        let far = |mut lines: Box<dyn Iterator<Item = (usize, usize)> + '_>| {
            let mut size = 0;
            lines.find_map(|(line, len)| {
                size += len;
                (size >= self.tail).then_some(line)
            })
        };
        let sizes: Vec<usize> = text.lines().map(str::len).collect();
        let cut = next.and_then(|n| far(Box::new(starts.iter().copied().filter(move |l| *l > n).scan(n, |last, l| {
            let len = sizes[*last - 1..l - 1].iter().sum();
            *last = l;
            Some((l, len))
        }))));
        let marked = annotate(text, next, cut, !in_main && next.is_none());

        let mut plan = if in_main {
            Plan { body: compose(&marked)?, active: None, point: None, until: cut }
        } else {
            // The file may end before enough has been typeset; then the main file goes on.
            let here = (from..to).find(|l| self.reached(texts, &lines(main, *l, *l + 1)).contains(&focus.file));
            let until = here.filter(|_| cut.is_none()).and_then(|here| {
                let flat = outside(main);
                far(Box::new((here + 1..to).filter(|l| flat.contains(l)).map(|l| {
                    let line = lines(main, l - 1, l);
                    let brought: usize = if l - 1 == here { 0 } else { self.reached(texts, &line).iter().filter_map(|f| self.lookup(texts, f)).map(|(_, t)| t.len()).sum() };
                    (l, line.len() + brought)
                })))
            });
            let shorter = annotate(main, None, until, false);
            Plan { body: compose(&shorter)?, active: Some((focus.file.clone(), marked)), point: None, until: until.or(here.filter(|_| cut.is_some()).map(|h| h + 1)) }
        };

        let first = if in_main { None } else { Some(1) };
        if let Some(line) = starts.iter().copied().rfind(|l| *l <= focus.line).or(first).filter(|_| !self.no_points.contains(&focus.file)) {
            let mut others: Vec<(&String, &Origin)> = self.mirrored.iter().filter(|(f, _)| f.ends_with(".tex") && **f != self.main && **f != focus.file).collect();
            others.sort_by_key(|(f, _)| *f);
            let before = match &plan.active {
                Some((_, t)) => (lines(t, 1, line), plan.body.as_str()),
                None => (lines(&plan.body, 1, line), ""),
            };
            plan.point = Some((line, hash((self.preamble, unit, before, others))));
        }
        Some(plan)
    }

    /// Typeset `texts`: all of it, or one chapter. `fresh` asks for the newest references
    /// and a run as a compile would do it.
    fn typeset(&mut self, texts: &HashMap<String, String>, engine: Engine, unit: Option<usize>, focus: Option<&Focus>, fresh: bool, give_way: &dyn Fn() -> bool) -> Result<Run> {
        let main_text = texts[&self.main].clone();
        let Some(parts) = split(&main_text) else {
            // No \begin{document} (yet).
            return Ok(Run {
                dir: self.root.join(LIVE_DIR).join("none"),
                pages: None,
                log: format!("./{}:1: There is no \\begin{{document}} in the main document.\n", self.main),
                errors: Vec::new(),
                aux_before: 0,
                took: Duration::ZERO,
                stopped: false,
                ahead: false,
                edit: None,
                cut: None,
                until: None,
            });
        };
        let body_files = self.reached(texts, parts.rest);
        let stamps = self.mirror(texts, &body_files)?;
        let preamble = hash((parts.head, engine.program(), &stamps));
        if preamble != self.preamble {
            self.spares.clear();
            self.preamble = preamble;
            self.no_points.clear();
            for (name, text) in heads(&parts) {
                fs::write(self.src().join(name), text)?;
            }
            self.make_format(parts.head, engine)?;
        }
        let plan = self.plan(texts, unit, focus).expect("split above");

        let mut warm = None;
        if fresh {
            warm = Some(self.start(engine, false, None)?);
        } else if let Some((_, key)) = plan.point {
            // One that has read up to here, unless only the other kind is ready.
            let ready = |s: &Warm| s.said.0.lock().unwrap().ready;
            let best = self.spares.iter().enumerate().filter(|(_, s)| s.point == Some(key)).max_by_key(|(_, s)| ready(s)).map(|(i, s)| (i, ready(s)));
            if let Some((i, is_ready)) = best {
                if is_ready || !self.spares.iter().any(|s| s.point.is_none() && ready(s)) {
                    let found = self.spares.remove(i);
                    if found.wait_ready(give_way) {
                        warm = Some(found);
                    } else if !give_way() {
                        // What comes before can't be read by itself.
                        self.no_points.extend(focus.map(|f| f.file.clone()));
                    }
                }
            }
        }
        let mut warm = match warm {
            Some(w) => w,
            None => match self.spares.iter().position(|s| s.point.is_none()) {
                Some(i) => self.spares.remove(i),
                None => self.start(engine, true, None)?,
            },
        };
        let ahead = warm.point.is_some();
        self.write(&plan, &warm.dir, focus, ahead, true)?;

        let limit = self.whole.as_ref().map_or(Duration::from_secs(120), |w| (w.took * 4).max(Duration::from_secs(20)));
        let mut stopped = !warm.wait_ready(give_way);
        let started = Instant::now();
        if !stopped {
            if let Some(mut stdin) = warm.stdin.take() {
                let _ = stdin.write_all(b"\n");
            }
            while warm.child.try_wait()?.is_none() {
                if give_way() {
                    stopped = true;
                    break;
                }
                if started.elapsed() > limit {
                    break;
                }
                std::thread::sleep(Duration::from_millis(3));
            }
        }
        let took = started.elapsed();
        let finished = matches!(warm.child.try_wait(), Ok(Some(_)));
        warm.keep = true;
        let dir = warm.dir.clone();
        let aux_before = warm.aux;
        let said = warm.said.clone();
        drop(warm);

        // A run that was cut short has no complete log file; use what it printed.
        let log = match fs::read(dir.join(format!("{}.log", self.stem))) {
            Ok(bytes) if finished => bytes,
            _ => said.0.lock().unwrap().text.clone(),
        };
        let log = self.in_the_users_files(&String::from_utf8_lossy(&log), &dir, focus);
        let errors = crate::compile::localize(parse_log(&log), &self.src()).into_iter().filter(|d| d.severity == Severity::Error).collect();
        let pages = if finished && dir.join(format!("{}.pdf", self.stem)).exists() { pages(&log) } else { None };
        let mark = |name: &str| log.lines().find_map(|l| l.trim().strip_prefix(name)?.trim().parse().ok());
        let (edit, cut) = (mark(EDIT), mark(CUT));
        let until = plan.until.filter(|_| cut.is_some());
        // Given up on for a newer request, or because TeX got nowhere: only the first counts as stopped.
        Ok(Run { dir, pages, log, errors, aux_before, took, stopped: stopped && give_way(), ahead, edit, cut, until })
    }

    /// Put a plan's files in the folder of a run. A process that waits at the paragraph
    /// being typed gets what is before it first, and later the `rest`.
    fn write(&self, plan: &Plan, dir: &Path, focus: Option<&Focus>, split_up: bool, rest: bool) -> Result<()> {
        let body = format!("{BODY}.tex");
        let (name, text) = plan.active.as_ref().map_or((body.as_str(), &plan.body), |(name, text)| (name.as_str(), text));
        let (Some((line, _)), true) = (plan.point, split_up) else {
            fs::write(dir.join(&body), &plan.body)?;
            if plan.active.is_some() {
                replace(dir, name, text)?;
            }
            return Ok(());
        };
        if rest {
            fs::write(dir.join(format!("{REST}.tex")), format!("{}{}\n", "%\n".repeat(line - 1), lines(text, line, usize::MAX)))?;
            return Ok(());
        }
        fs::write(dir.join(&body), &plan.body)?;
        replace(dir, name, &format!("{}\n\\typetotexwait\\input{{{REST}}}\n", lines(text, 1, line)))?;
        fs::write(dir.join(REST_OF), format!("{}\n{line}", focus.map_or("", |f| &f.file)))?;
        Ok(())
    }

    /// A log that names the user's files instead of the ones made for the run.
    fn in_the_users_files(&self, log: &str, dir: &Path, focus: Option<&Focus>) -> String {
        let folder = dir.display().to_string();
        let mut log = log.replace(&format!("{folder}/"), "./").replace(&format!("{}/", folder.replace('\\', "/")), "./");
        for name in HEADS {
            log = log.replace(name, &self.main);
        }
        if let Some(f) = focus {
            log = log.replace(&format!("{REST}.tex"), &f.file);
        }
        log.replace(&format!("{BODY}.tex"), &self.main)
    }

    /// Make a format of the preamble, in the background. Not every preamble allows it.
    fn make_format(&mut self, preamble: &str, engine: Engine) -> Result<()> {
        self.format = Arc::default();
        if engine != Engine::Pdflatex {
            return Ok(()); // the others can't keep the fonts they load in a format
        }
        let Some(tex) = toolchain::find(engine.program()) else { return Ok(()) };
        self.runs += 1;
        let dir = self.root.join(LIVE_DIR).join(self.runs.to_string());
        fs::create_dir_all(&dir)?;
        fs::write(dir.join("dump.tex"), format!("{}{preamble}\n\\dump\n", commands()))?;
        fs::write(dir.join("try.tex"), "\\begin{document}Text\\end{document}\n")?;
        let (made, src) = (self.format.clone(), self.src());
        std::thread::spawn(move || {
            let run = |args: &[String]| {
                let mut command = Command::new(&tex);
                command.args(["-interaction=nonstopmode", "-halt-on-error"]).arg(format!("-output-directory={}", dir.display())).args(args);
                command.current_dir(&src).env("PATH", toolchain::child_path()).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
                toolchain::no_window(&mut command);
                command.status().is_ok_and(|s| s.success())
            };
            let path = |name: &str| dir.join(name).display().to_string();
            let format = dir.join(FORMAT);
            if run(&["-ini".into(), format!("-jobname={FORMAT}"), format!("&{}", engine.program()), path("dump.tex")])
                && run(&[format!("-fmt={}", format.display()), "-jobname=try".into(), path("try.tex")])
            {
                *made.lock().unwrap() = Some(format);
            }
        });
        Ok(())
    }

    /// Where the newest references, bibliography and contents are: the last whole
    /// preview, or the last compile if that is newer.
    fn references(&self) -> PathBuf {
        let build = self.root.join(OUT_DIR);
        let compiled = build.join(format!("{}.aux", self.stem)).metadata().and_then(|m| m.modified()).ok();
        match &self.whole {
            Some(w) if compiled.is_none_or(|c| c < w.finished) => w.dir.clone(),
            _ => build,
        }
    }

    /// Have processes ready for the next change: at the paragraph being typed, and at the start.
    fn warm_up(&mut self, texts: &HashMap<String, String>, engine: Engine, unit: Option<usize>, focus: Option<&Focus>) -> Result<()> {
        if !self.src().join(HEADS[0]).exists() {
            return Ok(());
        }
        if !self.spares.iter().any(|s| s.point.is_none()) {
            let next = self.start(engine, true, None)?;
            self.spares.push(next);
        }
        let Some(plan) = focus.and_then(|_| self.plan(texts, unit, focus)) else { return Ok(()) };
        let Some((_, key)) = plan.point else { return Ok(()) };
        self.spares.retain(|s| s.point.is_none_or(|p| p == key));
        while self.spares.iter().filter(|s| s.point.is_some()).count() < SPARES {
            let next = self.start(engine, true, Some((&plan, focus, key)))?;
            self.spares.push(next);
        }
        Ok(())
    }

    /// Start TeX on the preamble, or further: on what comes before the point in a plan.
    fn start(&mut self, engine: Engine, quick: bool, point: Option<(&Plan, Option<&Focus>, u64)>) -> Result<Warm> {
        let tex = toolchain::find(engine.program()).ok_or(Error::NoTex(engine.program().into()))?;
        self.runs += 1;
        let dir = self.root.join(LIVE_DIR).join(self.runs.to_string());
        fs::create_dir_all(&dir)?;
        mirror_folders(&self.src(), &dir)?;
        let from = self.references();
        carry(&from, &dir)?;
        // Only a full compile makes the bibliography.
        let bbl = format!("{}.bbl", self.stem);
        let _ = fs::copy(self.root.join(OUT_DIR).join(&bbl), dir.join(&bbl));
        if let Some((plan, focus, _)) = point {
            self.write(plan, &dir, focus, true, false)?;
        }

        let format = self.format.lock().unwrap().clone().filter(|_| quick);
        let mut command = Command::new(tex);
        if let Some(format) = &format {
            command.arg(format!("-fmt={}", format.display()));
        }
        // The files made for this run come before the project's.
        let separator = if cfg!(windows) { ";" } else { ":" };
        let inputs = std::env::var("TEXINPUTS").unwrap_or_default();
        // Scroll mode: errors don't stop it, and it may still read from the terminal.
        command
            .args(["-interaction=scrollmode", "-file-line-error", "-synctex=1"])
            .arg(format!("-output-directory={}", dir.display()))
            .arg(format!("-jobname={}", self.stem))
            .arg(HEADS[usize::from(format.is_some()) * 2 + usize::from(point.is_some())])
            .env("TEXINPUTS", format!("{}{separator}{inputs}", dir.display()))
            .current_dir(self.src())
            .env("PATH", toolchain::child_path())
            .env("max_print_line", "10000")
            .env("error_line", "254")
            .env("half_error_line", "238")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        toolchain::no_window(&mut command);
        let mut child = command.spawn()?;
        let stdin = child.stdin.take();
        let mut stdout = child.stdout.take().unwrap();
        let said: Arc<(Mutex<Said>, Condvar)> = Arc::default();
        let heard = said.clone();
        std::thread::spawn(move || {
            let mut piece = [0u8; 8192];
            loop {
                let n = stdout.read(&mut piece).unwrap_or(0);
                let mut s = heard.0.lock().unwrap();
                s.text.extend_from_slice(&piece[..n]);
                if !s.ready {
                    let from = s.text.len().saturating_sub(n + 200);
                    let recent = String::from_utf8_lossy(&s.text[from..]).into_owned();
                    s.ready = recent.contains(READY);
                    // A missing file: TeX asks for another name, and would wait for ever.
                    s.over = !s.ready && (recent.contains("Enter file name:") || recent.contains("Please type another"));
                }
                s.over |= n == 0;
                heard.1.notify_all();
                if n == 0 {
                    break;
                }
            }
        });
        Ok(Warm { child, stdin, aux: aux_state(&from), dir, said, point: point.map(|(.., key)| key), keep: false })
    }
}

impl Warm {
    /// Wait until the preamble has been read. False if it can't be, or nobody needs it now.
    fn wait_ready(&self, give_way: &dyn Fn() -> bool) -> bool {
        let started = Instant::now();
        let mut said = self.said.0.lock().unwrap();
        loop {
            if said.ready {
                return true;
            }
            if said.over || started.elapsed() > WARM_LIMIT || give_way() {
                return false;
            }
            said = self.said.1.wait_timeout(said, Duration::from_millis(50)).unwrap().0;
        }
    }
}

/// A main document at its \begin{document}.
struct Parts<'a> {
    head: &'a str,
    /// What follows \begin{document}, and the 1-based line it starts on.
    rest: &'a str,
    line: usize,
}

fn split(text: &str) -> Option<Parts<'_>> {
    const BEGIN: &str = "\\begin{document}";
    let mut at = 0;
    for (i, line) in text.split_inclusive('\n').enumerate() {
        if let Some(c) = without_comment(line).find(BEGIN) {
            let start = at + c;
            return Some(Parts { head: &text[..start], rest: &text[start + BEGIN.len()..], line: i + 1 });
        }
        at += line.len();
    }
    None
}

/// The documents TeX can start on: waiting at \begin{document} or reading on, and with
/// the preamble or for a format that has it.
const HEADS: [&str; 4] = ["typetotexlivehead.tex", "typetotexliveheadon.tex", "typetotexlivebegin.tex", "typetotexlivebeginon.tex"];

fn heads(parts: &Parts) -> [(&'static str, String); 4] {
    let wait = format!("\\begin{{document}}\\typetotexwait\\input{{{BODY}}}\n");
    let on = format!("\\begin{{document}}\\input{{{BODY}}}\n");
    let whole = format!("{}{}", commands(), parts.head);
    let lines = "%\n".repeat(parts.line - 1);
    [(HEADS[0], format!("{whole}{wait}")), (HEADS[1], format!("{whole}{on}")), (HEADS[2], format!("{lines}{wait}")), (HEADS[3], format!("{lines}{on}"))]
}

/// Commands for the files made here. They go before the preamble, on its first line, while
/// every character still has its usual meaning.
fn commands() -> String {
    let shipped = "\\ifdefined\\ReadonlyShipoutCounter\\the\\ReadonlyShipoutCounter\\else none\\fi";
    format!(
        "\\makeatletter\
         \\def\\typetotexwait{{\\message{{{READY}}}\\read\\m@ne to\\typetotexgo\\nonstopmode}}\
         \\def\\typetotexunit{{\\clearpage\\begingroup\\def\\@elt##1{{ ##1 \\the\\csname c@##1\\endcsname}}\
         \\typeout{{{UNIT} {shipped}\\space\\cl@@ckpt}}\\endgroup}}\
         \\def\\typetotexedit{{\\typeout{{{EDIT} {shipped}}}}}\
         \\def\\typetotexcut{{\\typeout{{{CUT} {shipped}}}}}\
         \\makeatother "
    )
}

/// How deep in environments and braces each line of `text` starts, \begin{document} aside.
fn depths(text: &str) -> Vec<i32> {
    let mut depth = 0;
    text.lines()
        .map(|line| {
            let before = depth;
            let line = without_comment(line).replace("\\\\", "").replace("\\{", "").replace("\\}", "");
            let count = |what: &str| line.matches(what).count() as i32;
            depth += count("{") - count("}") + count("\\begin{") - count("\\end{") - count("\\begin{document}") + count("\\end{document}");
            depth += count("\\[") - count("\\]");
            before
        })
        .collect()
}

/// The lines of `text` (1-based) that aren't inside anything.
fn outside(text: &str) -> HashSet<usize> {
    depths(text).iter().enumerate().filter(|(_, d)| **d == 0).map(|(i, _)| i + 1).collect()
}

/// The lines of `text` (1-based) that start a paragraph and aren't inside anything.
fn paragraphs(text: &str) -> Vec<usize> {
    let lines: Vec<&str> = text.lines().collect();
    let depths = depths(text);
    (1..lines.len()).filter(|i| depths[*i] == 0 && lines[i - 1].trim().is_empty() && !lines[*i].trim().is_empty()).map(|i| i + 1).collect()
}

/// `text` with a note to the log before line `edit` (or at the end), and an end before line `cut`.
fn annotate(text: &str, edit: Option<usize>, cut: Option<usize>, at_end: bool) -> String {
    let mut out = String::with_capacity(text.len() + 100);
    for (i, line) in text.lines().enumerate() {
        if cut == Some(i + 1) {
            out.push_str("\\typetotexcut\\end{document}\n");
            return out;
        }
        if edit == Some(i + 1) {
            out.push_str("\\typetotexedit ");
        }
        out.push_str(line);
        out.push('\n');
    }
    if at_end {
        out.push_str("\\typetotexedit\n");
    }
    out
}

/// The rest of the document, or one chapter of it, on the lines it has in the main file.
fn body(parts: &Parts, units: &[usize], unit: Option<usize>, counters: Option<&[(String, i64)]>) -> String {
    let mut out = "%\n".repeat(parts.line - 1);
    let from = unit.filter(|n| *n > 0).map(|n| units[n - 1]);
    let to = unit.and_then(|n| units.get(n)).copied();
    let mut before = String::new();
    for (i, line) in parts.rest.split_inclusive('\n').enumerate() {
        let number = parts.line + i;
        if to == Some(number) {
            break;
        }
        if from.is_some_and(|f| number < f) {
            if carries_on(line) {
                before.push_str(without_comment(line).trim());
            }
            out.push_str("%\n");
            continue;
        }
        if from == Some(number) {
            out.push_str(&before);
            for (name, value) in counters.unwrap_or_default() {
                out.push_str(&format!("\\setcounter{{{name}}}{{{value}}}"));
            }
        } else if unit.is_none() && units.contains(&number) {
            out.push_str("\\typetotexunit ");
        }
        out.push_str(line);
    }
    if !out.ends_with('\n') {
        out.push('\n');
    }
    out.push_str("\\end{document}\n");
    out
}

/// Lines between chapters that later chapters depend on.
fn carries_on(line: &str) -> bool {
    const NAMES: [&str; 20] = [
        "frontmatter", "mainmatter", "backmatter", "appendix", "pagenumbering", "pagestyle", "onehalfspacing", "doublespacing", "singlespacing",
        "setstretch", "newcommand", "renewcommand", "providecommand", "DeclareMathOperator", "def", "setlength", "graphicspath", "newtheorem", "raggedbottom", "sloppy",
    ];
    let line = without_comment(line).trim();
    let Some(rest) = line.strip_prefix('\\') else { return false };
    let name = &rest[..rest.find(|c: char| !c.is_ascii_alphabetic()).unwrap_or(rest.len())];
    NAMES.contains(&name) && line.matches('{').count() == line.matches('}').count()
}

/// Lines `from` to `to` of `text`, 1-based, the last one excluded.
fn lines(text: &str, from: usize, to: usize) -> String {
    text.lines().skip(from - 1).take(to.saturating_sub(from)).collect::<Vec<_>>().join("\n")
}

/// Names of the files `text` brings in.
fn inputs(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    for line in text.lines().map(without_comment) {
        for command in ["\\input{", "\\include{", "\\subfile{", "\\subfileinclude{"] {
            for (i, _) in line.match_indices(command) {
                let inside = &line[i + command.len()..];
                if let Some(end) = inside.find('}') {
                    out.push(inside[..end].to_string());
                }
            }
        }
    }
    out
}

/// The lines of the main document (1-based) that start a chapter on a new page. `file`
/// gives the path and text of a file by the name in \input.
fn units(main_text: &str, file: &dyn Fn(&str) -> Option<(String, String)>) -> Vec<usize> {
    let Some(parts) = split(main_text) else { return Vec::new() };
    if parts.head.contains("\\titleclass{\\chapter}") {
        return Vec::new(); // chapters may start mid-page
    }
    let chapter = |line: &str| {
        let line = line.trim_start();
        ["\\chapter", "\\part"].iter().any(|c| line.strip_prefix(c).is_some_and(|r| r.starts_with(['{', '[', '*'])))
    };
    let mut out = Vec::new();
    for (i, line) in parts.rest.lines().enumerate().skip(1) {
        let line = without_comment(line).trim_start();
        if line.starts_with("\\end{document}") {
            break;
        }
        let starts = chapter(line)
            || line.starts_with("\\include{")
            || ((line.starts_with("\\input{") || line.starts_with("\\subfile{"))
                && inputs(line).first().and_then(|f| file(f)).is_some_and(|(_, t)| t.lines().any(|l| chapter(without_comment(l)))));
        if starts {
            out.push(parts.line + i);
        }
    }
    out
}

/// What \typetotexunit wrote to the log.
fn marks(log: &str) -> Vec<Mark> {
    log.lines()
        .filter_map(|l| {
            let mut words = l.trim().strip_prefix(UNIT)?.split_whitespace();
            let page = words.next()?.parse().ok()?;
            let mut counters = Vec::new();
            while let (Some(name), Some(value)) = (words.next(), words.next()) {
                counters.push((name.to_string(), value.parse().ok()?));
            }
            Some(Mark { page, counters })
        })
        .collect()
}

/// The number in "Output written on main.pdf (12 pages, ...)".
fn pages(log: &str) -> Option<usize> {
    let line = &log[log.rfind("Output written on ")?..];
    let end = line.find(" page")?;
    line[..end].rsplit('(').next()?.trim().parse().ok()
}

/// A fingerprint of the references and contents a run left behind.
fn aux_state(dir: &Path) -> u64 {
    fn add(dir: &Path, prefix: &str, out: &mut Vec<(String, u64)>) {
        for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
            let (path, name) = (entry.path(), format!("{prefix}{}", entry.file_name().to_string_lossy()));
            if path.is_dir() {
                add(&path, &format!("{name}/"), out);
            } else if matches!(path.extension().and_then(|e| e.to_str()), Some("aux" | "toc" | "lof" | "lot" | "out" | "nav")) {
                out.push((name, hash(fs::read(&path).unwrap_or_default())));
            }
        }
    }
    let mut out = Vec::new();
    add(dir, "", &mut out);
    out.sort();
    hash(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(main: &str, active: &str, text: &str) -> Request {
        // `|` marks the cursor.
        let at = text.find('|').unwrap_or(text.len());
        let line = text[..at].matches('\n').count() as u32 + 1;
        let column = text[..at].rsplit('\n').next().unwrap().encode_utf16().count() as u32;
        Request {
            main_file: main.into(),
            engine: None,
            texts: HashMap::from([(active.to_string(), text.replacen('|', "", 1))]),
            active: Some(active.into()),
            line,
            column,
            settle: false,
        }
    }

    fn settled(mut r: Request) -> Request {
        r.settle = true;
        r
    }

    fn has_tex(program: &str) -> bool {
        let there = toolchain::find(program).is_some();
        if !there {
            eprintln!("skipping: no {program}");
        }
        there
    }

    /// The text of a PDF, page by page, if this computer has pdftotext.
    fn text_of(pdf: &Path) -> Option<Vec<String>> {
        let out = Command::new("pdftotext").arg("-layout").arg(pdf).arg("-").output().ok()?;
        Some(String::from_utf8_lossy(&out.stdout).trim_end_matches('\u{c}').split('\u{c}').map(|p| p.trim().to_string()).collect())
    }

    #[test]
    fn finds_chapters_and_what_they_depend_on() {
        let main = "\\documentclass{book}\n\\begin{document}\n\\frontmatter\n\\tableofcontents\n\\mainmatter\n\\include{one}\n% \\chapter{Not}\n\\newcommand{\\x}{y}\n\\chapter{Two}\nText\n\\input{three}\n\\input{plain}\n\\end{document}\n";
        let file = |f: &str| Some((format!("{f}.tex"), if f == "three" { "\\chapter{Three}" } else { "text" }.to_string()));
        let found = units(main, &file);
        assert_eq!(found, vec![6, 9, 11]);
        let parts = split(main).unwrap();
        let slice = body(&parts, &found, Some(2), Some(&[("page".into(), 7)]));
        let lines: Vec<&str> = slice.lines().collect();
        assert_eq!(lines[8], "\\frontmatter\\mainmatter\\newcommand{\\x}{y}\\setcounter{page}{7}\\chapter{Two}");
        assert_eq!(&lines[9..], ["Text", "\\end{document}"]);
        assert!(lines[..8].iter().all(|l| *l == "%"));
        assert!(body(&parts, &found, Some(0), None).ends_with("\\mainmatter\n\\end{document}\n"));
    }

    #[test]
    fn reads_marks_and_page_counts() {
        let log = "TypeToTeX-unit 12 page 9 chapter 2\nx\nOutput written on a (b)/main.pdf (14 pages, 1234 bytes).\n";
        assert_eq!(marks(log), vec![Mark { page: 12, counters: vec![("page".into(), 9), ("chapter".into(), 2)] }]);
        assert_eq!(pages(log), Some(14));
        assert_eq!(pages("No pages of output."), None);
    }

    #[test]
    fn shows_unsaved_text_and_rides_out_half_typed_commands() {
        if !has_tex("pdflatex") {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let doc = |body: &str| format!("\\documentclass{{article}}\n\\begin{{document}}\nStart here.\n\n{body}\n\nThe end.\n\\end{{document}}\n");
        fs::write(dir.path().join("main.tex"), doc("Saved.")).unwrap();
        let live = Live::default();
        let shown = |o: &Outcome| text_of(&dir.path().join(o.pdf.as_ref().unwrap())).map(|p| p.join("\n"));
        let has = |o: &Outcome, what: &str| shown(o).is_none_or(|t| t.contains(what));

        let o = live.run(dir.path(), &request("main.tex", "main.tex", &doc("Unsaved words|."))).unwrap();
        assert!(o.shown && !o.held, "{}", o.log);
        assert!(has(&o, "Unsaved words"));
        assert_eq!(fs::read_to_string(dir.path().join("main.tex")).unwrap(), doc("Saved."));

        // An open brace is closed.
        let o = live.run(dir.path(), &request("main.tex", "main.tex", &doc("Unsaved \\textbf{bold|"))).unwrap();
        assert!(o.shown && o.held, "{}", o.log);
        assert!(has(&o, "bold") && has(&o, "The end"));

        // A command that doesn't exist (yet): the passage stays as it last worked.
        let o = live.run(dir.path(), &request("main.tex", "main.tex", &doc("Unsaved \\textbf{bold} and \\emp|"))).unwrap();
        assert!(o.shown && o.held, "{}", o.log);
        assert!(has(&o, "bold") && !shown(&o).is_some_and(|t| t.contains("and")));

        // Meanwhile the rest goes on, and settling reports the mistake where it is.
        let text = doc("Unsaved \\textbf{bold} and \\emp").replace("The end.", "The very end|.");
        let o = live.run(dir.path(), &request("main.tex", "main.tex", &text)).unwrap();
        assert!(o.shown && o.held && has(&o, "very end"));
        let o = live.run(dir.path(), &settled(request("main.tex", "main.tex", &text))).unwrap();
        assert!(o.held && o.log.contains("main.tex:5: Undefined control sequence"), "{}", o.log);

        let o = live.run(dir.path(), &request("main.tex", "main.tex", &doc("All \\emph{fine}| now."))).unwrap();
        assert!(o.shown && !o.held && has(&o, "fine now"));

        // From a spot in the preview to the user's file, and back.
        if toolchain::find("synctex").is_some() {
            let pdf = o.pdf.as_deref();
            let spot = crate::synctex::forward(dir.path(), "main.tex", "main.tex", 5, pdf).unwrap().expect("forward");
            let back = crate::synctex::inverse(dir.path(), "main.tex", spot.page, spot.x + 2.0, spot.y + spot.height / 2.0, pdf).unwrap().expect("inverse");
            assert_eq!((back.file.as_str(), back.line), ("main.tex", 5));
        }
        live.stop();
        assert!(!dir.path().join(LIVE_DIR).exists());
    }

    #[test]
    fn follows_changes_to_the_preamble_and_to_other_files() {
        if !has_tex("pdflatex") {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join("mine.sty"), "\\newcommand{\\who}{Ada}\n").unwrap();
        fs::write(root.join("part.tex"), "First part.\n").unwrap();
        let main = "\\documentclass{article}\n\\usepackage{mine}\n\\begin{document}\nBy \\who. \\input{part}\n\\end{document}\n";
        fs::write(root.join("main.tex"), main).unwrap();
        let live = Live::default();
        let text = |o: &Outcome| text_of(&root.join(o.pdf.as_ref().unwrap())).map_or("By Grace. Second part.".into(), |p| p.join(" "));
        live.run(root, &request("main.tex", "main.tex", main)).unwrap();
        fs::write(root.join("part.tex"), "Second part, saved elsewhere.\n").unwrap();
        fs::write(root.join("mine.sty"), "\\newcommand{\\who}{Grace}\n").unwrap();
        let o = live.run(root, &request("main.tex", "main.tex", main)).unwrap();
        assert!(o.shown && text(&o).contains("By Grace. Second part"), "{}", text(&o));

        // Packages and files that aren't there don't leave TeX waiting for an answer.
        for broken in [main.replace("{mine}", "{no-such-package}"), main.replace("{part}", "{nothing}")] {
            let started = Instant::now();
            let o = live.run(root, &request("main.tex", "main.tex", &broken)).unwrap();
            assert!(o.held || !o.shown, "{}", o.log);
            assert!(started.elapsed() < Duration::from_secs(30));
        }
        let o = live.run(root, &request("main.tex", "main.tex", main)).unwrap();
        assert!(o.shown && !o.held);
    }

    #[test]
    fn works_with_the_other_engines() {
        for engine in ["xelatex", "lualatex"] {
            if !has_tex(engine) {
                continue;
            }
            let dir = tempfile::tempdir().unwrap();
            let main = format!("% !TeX program = {engine}\n\\documentclass{{article}}\n\\begin{{document}}\nHello| you.\n\\end{{document}}\n");
            fs::write(dir.path().join("main.tex"), "").unwrap();
            let o = Live::default().run(dir.path(), &request("main.tex", "main.tex", &main)).unwrap();
            assert!(o.shown, "{engine}: {}", o.log);
        }
    }

    /// A chapter on its own has to look like the same chapter in the whole document.
    #[test]
    fn a_chapter_takes_the_place_of_its_pages() {
        if !has_tex("pdflatex") {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let chapter = |name: &str, extra: &str| {
            let filler = "Some words that fill the page, over and over. ".repeat(60);
            format!("\\chapter{{{name}}}\\label{{{name}}}\n{extra}\n\n{}\\begin{{equation}}\\label{{eq{name}}}x=1\\end{{equation}}\nSee \\ref{{One}}, \\eqref{{eqThree}}, page \\pageref{{Three}}.\\footnote{{Note.}}\n", format!("\\section{{S}}{filler}\n\n").repeat(3))
        };
        let main = "\\documentclass{book}\n\\usepackage{amsmath}\n\\usepackage{hyperref}\n\\begin{document}\n\\frontmatter\n\\tableofcontents\n\\mainmatter\n\\include{one}\n\\include{two}\n\\appendix\n\\input{three}\n\\end{document}\n";
        fs::write(root.join("main.tex"), main).unwrap();
        for (file, name) in [("one", "One"), ("two", "Two"), ("three", "Three")] {
            fs::write(root.join(format!("{file}.tex")), chapter(name, "Intro.")).unwrap();
        }
        let live = Live::default();
        let ask = |file: &str, name: &str, extra: &str| request("main.tex", file, &chapter(name, extra));
        for _ in 0..3 {
            let o = live.run(root, &settled(ask("two.tex", "Two", "Intro."))).unwrap();
            assert!(o.shown && !o.held, "{}", o.log);
            if !o.unsettled {
                break;
            }
        }
        live.session.lock().unwrap().as_mut().unwrap().slow = Duration::ZERO;

        for (nth, (file, name)) in [("two.tex", "Two"), ("three.tex", "Three"), ("one.tex", "One")].into_iter().enumerate() {
            let o = live.run(root, &ask(file, name, "Intro!|")).unwrap();
            assert!(o.shown && !o.held, "{}", o.log);
            assert_eq!(o.slices.len(), nth + 1);
            let slice = o.slices.iter().find(|s| s.files.iter().any(|f| f == file)).expect("the chapter");
            let (Some(whole), Some(part)) = (text_of(&root.join(o.pdf.as_ref().unwrap())), text_of(&root.join(&slice.pdf))) else { return };
            assert_eq!((part.len(), slice.pages), (slice.count, slice.count), "{name}");
            assert_eq!(slice.files, [file]);
            for (i, page) in part.iter().enumerate() {
                // The empty page before a chapter may lack its running head.
                if page.contains("words") {
                    assert_eq!(page.replace("Intro!", "Intro."), whole[slice.at + i], "{name}, page {i}");
                }
            }
        }

        // A mistake in a chapter is held back there, and the chapter's own pages stay.
        let o = live.run(root, &ask("two.tex", "Two", "Intro! \\nosuch|")).unwrap();
        assert!(o.shown && o.held && o.slices.len() == 3, "{}", o.log);
        // Settling puts everything together again.
        let o = live.run(root, &settled(ask("two.tex", "Two", "Intro! Again."))).unwrap();
        assert!(o.shown && o.slices.is_empty());
    }

    /// While typing in one place TeX reads ahead and stops early. The pages have to be the
    /// same as those of the whole document.
    #[test]
    fn typing_in_a_long_document_gives_the_same_pages() {
        if !has_tex("pdflatex") {
            return;
        }
        let paragraphs = |from: usize, to: usize| (from..to).map(|i| format!("Paragraph {i}. {}\n\n", "Some words that fill the page, over and over. ".repeat(12))).collect::<String>();
        for split_up in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path();
            let (one, two) = (paragraphs(0, 40), paragraphs(40, 90));
            let doc = |inner: &str| format!("\\documentclass{{article}}\n\\usepackage{{amsmath}}\n\\begin{{document}}\n{one}{inner}\n\\end{{document}}\n");
            let (file, text) = if split_up { ("inner.tex", two.clone()) } else { ("main.tex", doc(&two)) };
            fs::write(root.join("main.tex"), if split_up { doc("\\input{inner}") } else { doc(&two) }).unwrap();
            fs::write(root.join("inner.tex"), &two).unwrap();
            let typed = |words: &str| request("main.tex", file, &text.replace("Paragraph 60.", &format!("Paragraph 60. {words}|")));

            let live = Live::default();
            assert!(live.run(root, &settled(typed("A"))).unwrap().shown);
            let point = |live: &Live| live.session.lock().unwrap().as_ref().unwrap().spares.iter().filter(|s| s.point.is_some()).count();
            assert_eq!(point(&live), SPARES);
            for words in ["A bee", "A bee sees", "A bee sees \\emph{the", "A bee sees \\emph{the} sea"] {
                let started = Instant::now();
                let o = live.run(root, &typed(words)).unwrap();
                eprintln!("{file} {words}: {:?}", started.elapsed());
                assert!(o.shown, "{}", o.log);
                assert_eq!(o.slices.len(), 1);
                assert!(live.session.lock().unwrap().as_ref().unwrap().no_points.is_empty());
                std::thread::sleep(Duration::from_millis(300));
            }
            let o = live.run(root, &typed("A bee sees \\emph{the} sea now.")).unwrap();
            let slice = o.slices[0].clone();
            assert!(slice.pages >= 6 && slice.pages == slice.count, "{slice:?}");
            if toolchain::find("synctex").is_some() {
                for words in ["Paragraph 60.", "Paragraph 45."] {
                    let line = text.lines().position(|l| l.starts_with(words)).unwrap() as u32 + 1;
                    let spot = crate::synctex::forward(root, "main.tex", file, line, Some(&slice.pdf)).unwrap().expect("forward");
                    let back = crate::synctex::inverse(root, "main.tex", spot.page, spot.x + 2.0, spot.y + spot.height / 2.0, Some(&slice.pdf)).unwrap().expect("inverse");
                    assert_eq!((back.file.as_str(), back.line), (file, line), "{words}");
                }
            }
            let part = text_of(&root.join(&slice.pdf));
            let o = live.run(root, &settled(typed("A bee sees \\emph{the} sea now."))).unwrap();
            assert!(o.slices.is_empty());
            let (Some(part), Some(whole)) = (part, text_of(&root.join(o.pdf.unwrap()))) else { return };
            assert!(part.concat().contains("sea now"));
            assert_eq!(part[..slice.pages], whole[..slice.pages]);
        }
    }
}
