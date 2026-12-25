//! Running LaTeX. We prefer latexmk, which reruns TeX and bibliography tools
//! as often as needed; without it we run the engine directly, twice.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use crate::diagnostics::{parse_log, Diagnostic, Severity};
use crate::error::{Error, Result};
use crate::toolchain;

/// Where build output goes, relative to the project root. Hidden from the file tree.
pub const OUT_DIR: &str = ".typetotex/build";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    Pdflatex,
    Xelatex,
    Lualatex,
}

impl Engine {
    pub(crate) fn program(self) -> &'static str {
        match self {
            Engine::Pdflatex => "pdflatex",
            Engine::Xelatex => "xelatex",
            Engine::Lualatex => "lualatex",
        }
    }

    fn latexmk_flag(self) -> &'static str {
        match self {
            Engine::Pdflatex => "-pdf",
            Engine::Xelatex => "-xelatex",
            Engine::Lualatex => "-lualatex",
        }
    }

    /// Read a `% !TeX program = xelatex` comment from the top of the document.
    pub fn from_magic_comment(source: &str) -> Option<Engine> {
        for line in source.lines().take(30) {
            let l = line.trim().to_ascii_lowercase();
            if !l.starts_with('%') {
                if l.is_empty() { continue; }
                break;
            }
            let Some(rest) = l.trim_start_matches('%').trim().strip_prefix("!tex") else { continue };
            let rest = rest.trim();
            let value = rest
                .strip_prefix("ts-program")
                .or_else(|| rest.strip_prefix("program"))
                .and_then(|r| r.trim().strip_prefix('='))
                .map(str::trim);
            match value {
                Some("pdflatex") => return Some(Engine::Pdflatex),
                Some("xelatex") => return Some(Engine::Xelatex),
                Some("lualatex") => return Some(Engine::Lualatex),
                _ => {}
            }
        }
        None
    }
}

/// How thoroughly to build.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Mode {
    /// latexmk: as many passes as needed, bibliography included.
    Full,
    /// One engine pass with images. References and citations come from the
    /// previous build's .aux file, so they lag one compile behind.
    Fast,
    /// One engine pass, images drawn as placeholder boxes. The fastest preview
    /// of a big, figure-heavy document.
    Draft,
    /// Only one file of the project (a chapter or section brought in with
    /// \input or \include), typeset with the main document's preamble into its
    /// own PDF. References to the rest come from the last full build.
    Part(String),
}

impl Mode {
    /// Parse the frontend's mode name; `file` is the open file for "part".
    pub fn parse(name: Option<&str>, file: Option<String>) -> Mode {
        match name.unwrap_or("full") {
            "fast" => Mode::Fast,
            "draft" | "quick" => Mode::Draft,
            "part" => file.map(Mode::Part).unwrap_or(Mode::Fast),
            _ => Mode::Full,
        }
    }

    fn name(&self) -> &'static str {
        match self {
            Mode::Full => "full",
            Mode::Fast => "fast",
            Mode::Draft => "draft",
            Mode::Part(_) => "part",
        }
    }
}

/// Folder for the generated wrapper document of a part build.
const PART_DIR: &str = ".typetotex/part";

/// A document that typesets `part` alone with the preamble of `main_source`.
/// None if the main file has no \begin{document} to split at.
pub fn part_document(main_source: &str, part: &str) -> Option<String> {
    let at = main_source.find("\\begin{document}")?;
    let preamble = &main_source[..at];
    let input = part.strip_suffix(".tex").unwrap_or(part);
    Some(format!("{preamble}\\begin{{document}}\n\\input{{{input}}}\n\\end{{document}}\n"))
}

/// Remove all build output, for when LaTeX is stuck on an old .aux file.
pub fn clean(root: &Path) -> Result<()> {
    let out = root.join(OUT_DIR);
    if out.exists() {
        std::fs::remove_dir_all(&out)?;
    }
    let part = root.join(PART_DIR);
    if part.exists() {
        std::fs::remove_dir_all(&part)?;
    }
    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildOutcome {
    pub ok: bool,
    pub engine: Engine,
    /// Project-relative path of the produced PDF, if any.
    pub pdf: Option<String>,
    pub diagnostics: Vec<Diagnostic>,
    pub log: String,
    pub duration_ms: u64,
    pub cancelled: bool,
    /// "full", "fast", "draft" or "part".
    pub mode: &'static str,
    /// For a part build, the file that was typeset.
    pub part: Option<String>,
}

/// Lets the frontend stop a running build.
#[derive(Default, Clone)]
pub struct BuildHandle {
    child_pid: Arc<Mutex<Option<u32>>>,
    cancelled: Arc<Mutex<bool>>,
}

impl BuildHandle {
    pub fn cancel(&self) {
        *self.cancelled.lock().unwrap() = true;
        if let Some(pid) = *self.child_pid.lock().unwrap() {
            kill(pid);
        }
    }
}

fn kill(pid: u32) {
    #[cfg(unix)]
    let _ = Command::new("kill").arg("-TERM").arg(pid.to_string()).status();
    #[cfg(windows)]
    let _ = Command::new("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]).status();
}

pub fn build(root: &Path, main_file: &str, engine: Option<Engine>, mode: Mode, handle: &BuildHandle) -> Result<BuildOutcome> {
    let started = Instant::now();
    let started_wall = std::time::SystemTime::now();
    *handle.cancelled.lock().unwrap() = false;

    let main_path = root.join(main_file);
    let source = std::fs::read_to_string(&main_path).map_err(|_| Error::NotFound(main_file.to_string()))?;
    let engine = engine.or_else(|| Engine::from_magic_comment(&source)).unwrap_or(Engine::Pdflatex);

    let out_dir = root.join(OUT_DIR);
    std::fs::create_dir_all(&out_dir)?;
    mirror_folders(root, &out_dir)?;
    let main_stem = Path::new(main_file).file_stem().unwrap_or_default().to_string_lossy().into_owned();
    // A part build writes <main>-part.pdf so the full PDF is never replaced by a preview.
    let mut mode = mode;
    let mut entry = main_file.to_string();
    if let Mode::Part(part) = &mode {
        match (part != main_file).then(|| part_document(&source, part)).flatten() {
            Some(doc) => {
                std::fs::create_dir_all(root.join(PART_DIR))?;
                entry = format!("{PART_DIR}/{main_stem}-part.tex");
                std::fs::write(root.join(&entry), doc)?;
                // Start from the full build's references, citations and page numbers.
                let aux = out_dir.join(format!("{main_stem}.aux"));
                if aux.exists() {
                    std::fs::copy(&aux, out_dir.join(format!("{main_stem}-part.aux")))?;
                }
            }
            None => mode = Mode::Fast,
        }
    }
    let stem = if matches!(mode, Mode::Part(_)) { format!("{main_stem}-part") } else { main_stem.clone() };
    let out_arg = format!("-outdir={}", out_dir.display());

    let mut console = String::new();
    let mut exited_ok = false;
    let latexmk = if mode == Mode::Full { toolchain::find("latexmk") } else { None };
    let runs: Vec<(PathBuf, Vec<String>)> = if let Some(latexmk) = latexmk {
        vec![(
            latexmk,
            vec![
                engine.latexmk_flag().into(),
                "-interaction=nonstopmode".into(),
                "-file-line-error".into(),
                "-synctex=1".into(),
                "-halt-on-error".into(),
                out_arg,
                main_file.into(),
            ],
        )]
    } else {
        let tex = toolchain::find(engine.program()).ok_or(Error::NoTex(engine.program().into()))?;
        let mut args: Vec<String> = vec![
            "-interaction=nonstopmode".into(),
            "-file-line-error".into(),
            "-synctex=1".into(),
            format!("-output-directory={}", out_dir.display()),
        ];
        match &mode {
            Mode::Draft => {
                // Same job name keeps the PDF, .aux and SyncTeX files where a full build puts them.
                args.push(format!("-jobname={stem}"));
                args.push(format!("\\PassOptionsToPackage{{draft}}{{graphicx}}\\input{{{main_file}}}"));
                vec![(tex, args)]
            }
            Mode::Fast | Mode::Part(_) => {
                args.push(format!("-jobname={stem}"));
                args.push(entry.clone());
                vec![(tex, args)]
            }
            Mode::Full => {
                args.push(main_file.into());
                vec![(tex.clone(), args.clone()), (tex, args)]
            }
        }
    };

    for (program, args) in runs {
        let child = Command::new(&program)
            .args(&args)
            .current_dir(root)
            .env("PATH", toolchain::child_path())
            // Stop TeX Live from wrapping log lines at 79 characters, which would split messages.
            .env("max_print_line", "10000")
            .env("error_line", "254")
            .env("half_error_line", "238")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        *handle.child_pid.lock().unwrap() = Some(child.id());
        let output = child.wait_with_output()?;
        *handle.child_pid.lock().unwrap() = None;
        console.push_str(&String::from_utf8_lossy(&output.stdout));
        console.push_str(&String::from_utf8_lossy(&output.stderr));
        exited_ok = output.status.success();
        if *handle.cancelled.lock().unwrap() || !output.status.success() {
            break;
        }
    }

    let cancelled = *handle.cancelled.lock().unwrap();
    let log = std::fs::read(out_dir.join(format!("{stem}.log")))
        .map(|b| String::from_utf8_lossy(&b).into_owned())
        .unwrap_or(console);
    let diagnostics = localize(parse_log(&log), root);
    let pdf_path = out_dir.join(format!("{stem}.pdf"));
    let has_errors = diagnostics.iter().any(|d| d.severity == Severity::Error);
    // latexmk exits cleanly without rebuilding when nothing changed, so an
    // older PDF is fine then. Otherwise a stale PDF doesn't count as success.
    let pdf_fresh = pdf_path
        .metadata()
        .and_then(|m| m.modified())
        .map(|t| t + std::time::Duration::from_secs(1) >= started_wall)
        .unwrap_or(false);

    Ok(BuildOutcome {
        ok: !cancelled && !has_errors && pdf_path.exists() && (exited_ok || pdf_fresh),
        engine,
        pdf: pdf_path.exists().then(|| format!("{OUT_DIR}/{stem}.pdf")),
        diagnostics,
        log,
        duration_ms: started.elapsed().as_millis() as u64,
        cancelled,
        mode: mode.name(),
        part: if let Mode::Part(p) = &mode { Some(p.clone()) } else { None },
    })
}

/// TeX writes an .aux file per \include'd file next to where it would be in the
/// output folder, and fails if that subfolder is missing. Recreate the
/// project's folder layout inside the output folder first.
pub(crate) fn mirror_folders(src: &Path, dst: &Path) -> Result<()> {
    for entry in std::fs::read_dir(src)?.flatten() {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if !entry.file_type().map(|t| t.is_dir()).unwrap_or(false) || name_str.starts_with('.') || name_str == "node_modules" {
            continue;
        }
        let target = dst.join(&name);
        std::fs::create_dir_all(&target)?;
        mirror_folders(&entry.path(), &target)?;
    }
    Ok(())
}

/// Make file paths project-relative. Problems inside system files (packages)
/// keep the file name in the message but are not clickable.
pub(crate) fn localize(diagnostics: Vec<Diagnostic>, root: &Path) -> Vec<Diagnostic> {
    let root_str = root.display().to_string().replace('\\', "/");
    diagnostics
        .into_iter()
        .map(|mut d| {
            if let Some(file) = d.file.take() {
                let is_absolute = file.starts_with('/') || file.chars().nth(1) == Some(':');
                if let Some(rel) = file.strip_prefix(&root_str) {
                    d.file = Some(rel.trim_start_matches('/').to_string());
                } else if is_absolute {
                    let name = file.rsplit('/').next().unwrap_or(&file);
                    d.message = format!("{} (in {name})", d.message);
                    d.line = None;
                } else {
                    d.file = Some(file);
                }
            }
            d
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_magic_comments() {
        assert_eq!(Engine::from_magic_comment("% !TeX program = xelatex\n\\documentclass{article}"), Some(Engine::Xelatex));
        assert_eq!(Engine::from_magic_comment("%!TEX TS-program = LuaLaTeX\n"), Some(Engine::Lualatex));
        assert_eq!(Engine::from_magic_comment("\\documentclass{article}\n% !TeX program = xelatex"), None);
        assert_eq!(Engine::from_magic_comment("% just a comment\n"), None);
    }

    #[test]
    fn parses_modes() {
        assert_eq!(Mode::parse(None, None), Mode::Full);
        assert_eq!(Mode::parse(Some("fast"), None), Mode::Fast);
        assert_eq!(Mode::parse(Some("quick"), None), Mode::Draft);
        assert_eq!(Mode::parse(Some("part"), Some("ch/a.tex".into())), Mode::Part("ch/a.tex".into()));
        assert_eq!(Mode::parse(Some("part"), None), Mode::Fast);
    }

    #[test]
    fn builds_a_part_document_from_the_preamble() {
        let main = "\\documentclass{book}\n\\usepackage{amsmath}\n\\begin{document}\n\\include{ch/one}\n\\end{document}\n";
        let doc = part_document(main, "ch/two.tex").unwrap();
        assert_eq!(doc, "\\documentclass{book}\n\\usepackage{amsmath}\n\\begin{document}\n\\input{ch/two}\n\\end{document}\n");
        assert!(part_document("no document here", "a.tex").is_none());
    }

    #[test]
    fn localizes_paths() {
        let d = |file: &str| Diagnostic { severity: Severity::Error, file: Some(file.into()), line: Some(3), message: "Oops".into() };
        let out = localize(vec![d("/proj/ch/a.tex"), d("/usr/share/tex/hyperref.sty"), d("main.tex")], Path::new("/proj"));
        assert_eq!(out[0].file.as_deref(), Some("ch/a.tex"));
        assert_eq!((out[1].file.as_deref(), out[1].line, out[1].message.as_str()), (None, None, "Oops (in hyperref.sty)"));
        assert_eq!(out[2].file.as_deref(), Some("main.tex"));
    }

    /// Runs only where a TeX distribution is installed.
    #[test]
    fn compiles_a_document_and_reports_errors() {
        if toolchain::find("pdflatex").is_none() {
            eprintln!("skipping: no pdflatex");
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("main.tex"), "\\documentclass{article}\\begin{document}Hi\\end{document}\n").unwrap();
        let handle = BuildHandle::default();
        let ok = build(dir.path(), "main.tex", None, Mode::Full, &handle).unwrap();
        assert!(ok.ok, "{}", ok.log);
        assert_eq!(ok.pdf.as_deref(), Some(".typetotex/build/main.pdf"));
        assert!(dir.path().join(".typetotex/build/main.synctex.gz").exists());

        // Nothing changed: latexmk skips the run, which still counts as a success.
        let again = build(dir.path(), "main.tex", None, Mode::Full, &handle).unwrap();
        assert!(again.ok, "unchanged rebuild should succeed");

        // Draft mode: one pass, same output files, still finds errors with lines.
        let quick = build(dir.path(), "main.tex", None, Mode::Draft, &handle).unwrap();
        assert!(quick.ok && quick.mode == "draft", "{}", quick.log);
        assert!(dir.path().join(".typetotex/build/main.synctex.gz").exists());

        std::fs::write(dir.path().join("main.tex"), "\\documentclass{article}\\begin{document}\n\\nosuchmacro\n\\end{document}\n").unwrap();
        let bad = build(dir.path(), "main.tex", None, Mode::Full, &handle).unwrap();
        assert!(!bad.ok);
        let err = bad.diagnostics.iter().find(|d| d.severity == Severity::Error).unwrap();
        assert_eq!(err.file.as_deref(), Some("main.tex"));
        assert_eq!(err.line, Some(2));
        let quick_bad = build(dir.path(), "main.tex", None, Mode::Draft, &handle).unwrap();
        let err = quick_bad.diagnostics.iter().find(|d| d.severity == Severity::Error).unwrap();
        assert_eq!((err.file.as_deref(), err.line), (Some("main.tex"), Some(2)));

        // Fast and part builds: one chapter alone, into its own PDF, with references from the full build.
        std::fs::create_dir_all(dir.path().join("ch")).unwrap();
        std::fs::write(dir.path().join("ch/one.tex"), "\\section{One}\\label{one}See \\ref{two}.\n").unwrap();
        std::fs::write(dir.path().join("ch/two.tex"), "\\section{Two}\\label{two}Back to \\ref{one}.\n").unwrap();
        std::fs::write(
            dir.path().join("main.tex"),
            "\\documentclass{article}\n\\begin{document}\n\\include{ch/one}\n\\include{ch/two}\n\\end{document}\n",
        )
        .unwrap();
        assert!(build(dir.path(), "main.tex", None, Mode::Full, &handle).unwrap().ok);
        let fast = build(dir.path(), "main.tex", None, Mode::Fast, &handle).unwrap();
        assert!(fast.ok && fast.mode == "fast", "{}", fast.log);
        let full_pdf = std::fs::read(dir.path().join(".typetotex/build/main.pdf")).unwrap();
        let part = build(dir.path(), "main.tex", None, Mode::Part("ch/two.tex".into()), &handle).unwrap();
        assert!(part.ok && part.mode == "part", "{}", part.log);
        assert_eq!(part.pdf.as_deref(), Some(".typetotex/build/main-part.pdf"));
        assert_eq!(part.part.as_deref(), Some("ch/two.tex"));
        assert!(!part.log.contains("undefined references"), "references should come from the full build");
        assert_eq!(std::fs::read(dir.path().join(".typetotex/build/main.pdf")).unwrap(), full_pdf, "the full PDF is kept");
        // The main file itself as the "part" falls back to a fast build.
        assert_eq!(build(dir.path(), "main.tex", None, Mode::Part("main.tex".into()), &handle).unwrap().mode, "fast");

        clean(dir.path()).unwrap();
        assert!(!dir.path().join(".typetotex/build").exists());
    }
}
