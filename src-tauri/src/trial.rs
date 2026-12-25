//! Trial runs: typeset the project once with some files replaced, or a small
//! document made up on the spot, without touching the user's files or build output.
//! AI Fix, the chat and pictures use them to check a change before it is offered.
//!
//! The run happens in a mirror of the project under `.typetotex/trial`, made of
//! hard links where the disk allows them, so even large projects are quick to set up.

use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::compile::{Engine, OUT_DIR};
use crate::error::{Error, Result};
use crate::toolchain;

const TRIAL_DIR: &str = ".typetotex/trial";
/// The made-up document's file, and so the name of its PDF.
const DOCUMENT: &str = "typetotex-trial";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrialOutcome {
    pub log: String,
    /// Project-relative path of the PDF; there until the next trial.
    pub pdf: Option<String>,
    /// The folder TeX ran in, which its log may name files by.
    pub dir: String,
    /// TeX was stopped because it went over the time limit.
    pub endless: bool,
}

/// One at a time: they share a folder.
static RUNNING: Mutex<()> = Mutex::new(());

/// Typeset once with `overrides` in place of files. With `document`, that text is
/// typeset instead of the main file.
pub fn run(root: &Path, main_file: &str, engine: Option<Engine>, overrides: &HashMap<String, String>, document: Option<&str>, limit: Duration) -> Result<TrialOutcome> {
    let _turn = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
    let source = match document.or(overrides.get(main_file).map(String::as_str)) {
        Some(text) => text.to_string(),
        None => fs::read_to_string(root.join(main_file)).map_err(|_| Error::NotFound(main_file.into()))?,
    };
    let engine = engine.or_else(|| Engine::from_magic_comment(&source)).unwrap_or(Engine::Pdflatex);
    let tex = toolchain::find(engine.program()).ok_or(Error::NoTex(engine.program().into()))?;

    let trial = root.join(TRIAL_DIR);
    if trial.exists() {
        fs::remove_dir_all(&trial)?;
    }
    let (src, out) = (trial.join("src"), trial.join("out"));
    fs::create_dir_all(&src)?;
    fs::create_dir_all(&out)?;
    mirror(root, &src, &mut vec![fs::canonicalize(root)?])?;
    for (path, text) in overrides {
        replace(&src, path, text)?;
    }
    crate::compile::mirror_folders(&src, &out)?;

    // References and citations come from the last build.
    let main_stem = Path::new(main_file).file_stem().unwrap_or_default().to_string_lossy().into_owned();
    carry(&root.join(OUT_DIR), &out)?;
    let (entry, stem) = match document {
        Some(text) => {
            let entry = format!("{DOCUMENT}.tex");
            replace(&src, &entry, text)?;
            let aux = out.join(format!("{main_stem}.aux"));
            if aux.exists() {
                fs::rename(aux, out.join(format!("{DOCUMENT}.aux")))?;
            }
            (entry, DOCUMENT.to_string())
        }
        None => (main_file.to_string(), main_stem),
    };

    let mut child = Command::new(tex)
        .args(["-interaction=nonstopmode", "-file-line-error"])
        .arg(format!("-output-directory={}", out.display()))
        .arg(format!("-jobname={stem}"))
        .arg(&entry)
        .current_dir(&src)
        .env("PATH", toolchain::child_path())
        .env("max_print_line", "10000")
        .env("error_line", "254")
        .env("half_error_line", "238")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let started = Instant::now();
    let mut endless = false;
    while child.try_wait()?.is_none() {
        if started.elapsed() > limit {
            let _ = child.kill();
            let _ = child.wait();
            endless = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(15));
    }

    let log = fs::read(out.join(format!("{stem}.log"))).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
    let _ = fs::remove_dir_all(&src);
    Ok(TrialOutcome {
        log,
        pdf: (!endless && out.join(format!("{stem}.pdf")).exists()).then(|| format!("{TRIAL_DIR}/out/{stem}.pdf")),
        dir: src.display().to_string().replace('\\', "/"),
        endless,
    })
}

/// Recreate `src` in `dst` with links to its files. Linked folders are entered like
/// ordinary ones, so nothing in the mirror leads back to the user's own folders;
/// `inside` holds the folders being entered, to stop at links that go in circles.
fn mirror(src: &Path, dst: &Path, inside: &mut Vec<PathBuf>) -> Result<()> {
    for entry in fs::read_dir(src)?.flatten() {
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') || name == "node_modules" {
            continue;
        }
        // The real file or folder; a link that leads nowhere is left out.
        let Ok(real) = fs::canonicalize(entry.path()) else { continue };
        let target = dst.join(&name);
        if real.is_dir() {
            if inside.contains(&real) {
                continue;
            }
            fs::create_dir_all(&target)?;
            inside.push(real.clone());
            mirror(&real, &target, inside)?;
            inside.pop();
        } else if fs::hard_link(&real, &target).is_err() {
            fs::copy(&real, &target)?;
        }
    }
    Ok(())
}

/// Put `text` in a file of the mirror. The link there goes first: writing through it
/// would change the user's file.
pub(crate) fn replace(src: &Path, path: &str, text: &str) -> Result<()> {
    if !Path::new(path).components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir)) {
        return Err(Error::OutsideProject(path.into()));
    }
    let file = src.join(path);
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir)?;
    }
    if file.exists() {
        fs::remove_file(&file)?;
    }
    fs::write(file, text)?;
    Ok(())
}

/// Copy what a pass reads from the one before: references, bibliography and contents.
pub(crate) fn carry(from: &Path, to: &Path) -> Result<()> {
    let Ok(entries) = fs::read_dir(from) else { return Ok(()) };
    for entry in entries.flatten() {
        let (path, target) = (entry.path(), to.join(entry.file_name()));
        if path.is_dir() {
            if target.is_dir() {
                carry(&path, &target)?;
            }
        } else if matches!(path.extension().and_then(|e| e.to_str()), Some("aux" | "bbl" | "toc" | "lof" | "lot" | "out" | "nav")) {
            fs::copy(&path, &target)?;
        }
    }
    Ok(())
}

/// The project's files, and the text of its .tex files, to place errors in.
#[derive(Debug, Serialize)]
pub struct Sources {
    files: Vec<String>,
    texts: HashMap<String, String>,
}

pub fn sources(ws: &crate::workspace::Workspace) -> Result<Sources> {
    fn walk(entries: Vec<crate::workspace::Entry>, out: &mut Vec<String>) {
        for e in entries {
            match e.children {
                Some(children) => walk(children, out),
                None => out.push(e.path),
            }
        }
    }
    let mut files = Vec::new();
    walk(ws.tree()?, &mut files);
    let texts = files.iter().filter(|f| f.ends_with(".tex")).filter_map(|f| Some((f.clone(), ws.read(f).ok()?))).collect();
    Ok(Sources { files, texts })
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIMIT: Duration = Duration::from_secs(60);

    #[test]
    fn replacing_a_file_leaves_the_users_alone() {
        let dir = tempfile::tempdir().unwrap();
        let (root, dst) = (dir.path().join("p"), dir.path().join("m"));
        fs::create_dir_all(root.join("ch")).unwrap();
        fs::create_dir_all(root.join(".typetotex/build")).unwrap();
        fs::create_dir_all(&dst).unwrap();
        fs::write(root.join("ch/a.tex"), "mine").unwrap();
        mirror(&root, &dst, &mut vec![]).unwrap();
        assert!(!dst.join(".typetotex").exists());
        replace(&dst, "ch/a.tex", "changed").unwrap();
        replace(&dst, "new/b.tex", "new").unwrap();
        assert_eq!(fs::read_to_string(root.join("ch/a.tex")).unwrap(), "mine");
        assert_eq!(fs::read_to_string(dst.join("ch/a.tex")).unwrap(), "changed");
        assert!(replace(&dst, "../out.tex", "x").is_err());
        assert!(!root.join("new").exists());
    }

    #[cfg(unix)]
    #[test]
    fn linked_folders_are_safe_and_may_go_in_circles() {
        let dir = tempfile::tempdir().unwrap();
        let (root, shared, dst) = (dir.path().join("p"), dir.path().join("shared"), dir.path().join("m"));
        for d in [&root, &shared, &dst] {
            fs::create_dir_all(d).unwrap();
        }
        fs::write(shared.join("a.tex"), "mine").unwrap();
        std::os::unix::fs::symlink(&shared, root.join("ch")).unwrap();
        std::os::unix::fs::symlink(&root, shared.join("back")).unwrap();
        mirror(&root, &dst, &mut vec![fs::canonicalize(&root).unwrap()]).unwrap();
        replace(&dst, "ch/a.tex", "changed").unwrap();
        assert_eq!(fs::read_to_string(shared.join("a.tex")).unwrap(), "mine");
    }

    /// Runs only where a TeX distribution is installed.
    #[test]
    fn typesets_changes_without_writing_them() {
        if toolchain::find("pdflatex").is_none() {
            eprintln!("skipping: no pdflatex");
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let broken = "\\documentclass{article}\n\\begin{document}\n\\nosuch\n\\end{document}\n";
        fs::write(dir.path().join("main.tex"), broken).unwrap();
        let none = HashMap::new();
        let before = run(dir.path(), "main.tex", None, &none, None, LIMIT).unwrap();
        assert!(before.log.contains("main.tex:3: Undefined control sequence"), "{}", before.log);

        let fixed = HashMap::from([("main.tex".to_string(), broken.replace("\\nosuch", "Hello"))]);
        let after = run(dir.path(), "main.tex", None, &fixed, None, LIMIT).unwrap();
        assert!(!after.log.contains("Undefined control sequence"));
        assert_eq!(fs::read_to_string(dir.path().join("main.tex")).unwrap(), broken);
        assert!(!dir.path().join(".typetotex/build").exists());

        let doc = "\\documentclass{article}\\begin{document}Table\\end{document}";
        let shown = run(dir.path(), "main.tex", None, &none, Some(doc), LIMIT).unwrap();
        assert!(dir.path().join(shown.pdf.unwrap()).exists());

        let looping = HashMap::from([("main.tex".to_string(), "\\def\\x{\\x}\\x".to_string())]);
        assert!(run(dir.path(), "main.tex", None, &looping, None, Duration::from_secs(1)).unwrap().endless);
    }
}
