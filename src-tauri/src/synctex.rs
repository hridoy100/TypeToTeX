//! Jumping between source lines and PDF positions with the `synctex` tool that
//! ships with every TeX distribution.

use serde::Serialize;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

use crate::compile::OUT_DIR;
use crate::error::{Error, Result};
use crate::live::{BODY, LIVE_DIR, REST, REST_OF};
use crate::toolchain;

/// A highlighted area in the PDF, in PDF points from the page's top-left corner.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PdfSpot {
    pub page: u32,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SourceSpot {
    /// Project-relative path.
    pub file: String,
    pub line: u32,
}

fn run(root: &Path, args: &[String]) -> Result<String> {
    let exe = toolchain::find("synctex").ok_or(Error::NoTex("synctex".into()))?;
    let mut command = Command::new(exe);
    command.args(args).current_dir(root).env("PATH", toolchain::child_path());
    toolchain::no_window(&mut command);
    let out = command.output()?;
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// The PDF being shown: the one the frontend names (a build or a live preview), else the main document's.
fn pdf_for(root: &Path, main_file: &str, shown: Option<&str>) -> PathBuf {
    if let Some(p) = shown.filter(|p| (p.starts_with(OUT_DIR) || p.starts_with(LIVE_DIR)) && !p.contains("..")) {
        return root.join(p);
    }
    let stem = Path::new(main_file).file_stem().unwrap_or_default().to_string_lossy().into_owned();
    root.join(OUT_DIR).join(format!("{stem}.pdf"))
}

/// Source line to PDF position.
pub fn forward(root: &Path, main_file: &str, file: &str, line: u32, shown: Option<&str>) -> Result<Option<PdfSpot>> {
    let pdf = pdf_for(root, main_file, shown);
    let names = match pdf.parent().filter(|_| is_live(shown)) {
        Some(run) => live_names(root, run, main_file, file, line),
        // TeX records input names as it saw them, usually "./chapters/x.tex" or "chapters/x.tex".
        None => vec![format!("./{file}"), file.to_string(), root.join(file).display().to_string()],
    };
    for name in names {
        let args = vec!["view".into(), "-i".into(), format!("{line}:0:{name}"), "-o".into(), pdf.display().to_string()];
        if let Some(spot) = parse_view(&run(root, &args)?) {
            return Ok(Some(spot));
        }
    }
    Ok(None)
}

/// PDF position (points from top-left) to source line.
pub fn inverse(root: &Path, main_file: &str, page: u32, x: f64, y: f64, shown: Option<&str>) -> Result<Option<SourceSpot>> {
    let pdf = pdf_for(root, main_file, shown);
    let args = vec!["edit".into(), "-o".into(), format!("{page}:{x:.2}:{y:.2}:{}", pdf.display())];
    let spot = parse_edit(&run(root, &args)?, root);
    Ok(spot.map(|s| if is_live(shown) { SourceSpot { file: from_live(root, main_file, &s.file), ..s } } else { s }))
}

fn is_live(shown: Option<&str>) -> bool {
    shown.is_some_and(|p| p.starts_with(LIVE_DIR))
}

/// The file and line after which a live run read the user's text from another file.
fn rest_of(run: &Path) -> Option<(String, u32)> {
    let text = std::fs::read_to_string(run.join(REST_OF)).ok()?;
    let (file, line) = text.split_once('\n')?;
    Some((file.to_string(), line.parse().ok()?))
}

/// What a line of the user's file may be called in a live preview, which reads a mirror of
/// the project and files made for the run.
fn live_names(root: &Path, run: &Path, main_file: &str, file: &str, line: u32) -> Vec<String> {
    let made = match rest_of(run) {
        Some((f, from)) if f == file && line >= from => format!("{REST}.tex"),
        _ if file == main_file => format!("{BODY}.tex"),
        _ => file.to_string(),
    };
    let src = root.join(LIVE_DIR).join("src");
    vec![run.join(&made).display().to_string(), format!("./{made}"), src.join(&made).display().to_string(), made]
}

/// The user's file behind one that a live preview read.
fn from_live(root: &Path, main_file: &str, file: &str) -> String {
    let Some((run, name)) = file.strip_prefix(LIVE_DIR).and_then(|f| f.strip_prefix('/')).and_then(|f| f.split_once('/')) else { return file.into() };
    if name == format!("{REST}.tex") {
        return rest_of(&root.join(LIVE_DIR).join(run)).map_or(main_file.into(), |(f, _)| f);
    }
    if name == format!("{BODY}.tex") { main_file.into() } else { name.into() }
}

fn field<'a>(block: &'a str, key: &str) -> Option<&'a str> {
    block.lines().find_map(|l| l.strip_prefix(key).and_then(|r| r.strip_prefix(':')))
}

/// Read the first result of `synctex view`. `h`/`v` are the box's left edge and
/// baseline; `W`/`H` its size, so its top is `v - H`.
pub fn parse_view(out: &str) -> Option<PdfSpot> {
    let start = out.find("SyncTeX result begin")?;
    let block = &out[start..];
    let num = |k: &str| field(block, k).and_then(|v| v.trim().parse::<f64>().ok());
    let page = field(block, "Page")?.trim().parse().ok()?;
    let (h, v, w, hgt) = (num("h")?, num("v")?, num("W").unwrap_or(0.0), num("H").unwrap_or(0.0));
    Some(PdfSpot { page, x: h, y: v - hgt, width: w, height: hgt })
}

pub fn parse_edit(out: &str, root: &Path) -> Option<SourceSpot> {
    let start = out.find("SyncTeX result begin")?;
    let block = &out[start..];
    let input = field(block, "Input")?.trim();
    let line: u32 = field(block, "Line")?.trim().parse().ok()?;
    if line == 0 {
        return None;
    }
    Some(SourceSpot { file: relative_to(Path::new(input), root)?, line })
}

/// Normalise `/root/./chapters/x.tex` (or `./chapters/x.tex`) to `chapters/x.tex`.
fn relative_to(input: &Path, root: &Path) -> Option<String> {
    let joined = if input.is_absolute() { input.to_path_buf() } else { root.join(input) };
    let mut clean = PathBuf::new();
    for c in joined.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                clean.pop();
            }
            other => clean.push(other),
        }
    }
    let root = std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let clean = std::fs::canonicalize(&clean).unwrap_or(clean);
    let rel = clean.strip_prefix(&root).ok()?;
    Some(rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compile::{build, BuildHandle};

    #[test]
    fn parses_view_output() {
        let out = "This is SyncTeX\nSyncTeX result begin\nOutput:main.pdf\nPage:2\nx:303.1\ny:354.4\nh:272.85\nv:364.27\nW:64.5\nH:26.7\nSyncTeX result end\n";
        let s = parse_view(out).unwrap();
        assert_eq!(s.page, 2);
        assert!((s.x - 272.85).abs() < 1e-9);
        assert!((s.y - (364.27 - 26.7)).abs() < 1e-9);
        assert!(parse_view("SyncTeX ERROR: No SyncTeX available").is_none());
    }

    #[test]
    fn parses_edit_output_relative_to_root() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("chapters")).unwrap();
        std::fs::write(dir.path().join("chapters/method.tex"), "").unwrap();
        let out = format!("SyncTeX result begin\nInput:{}/./chapters/method.tex\nLine:2\nColumn:-1\n", dir.path().display());
        assert_eq!(parse_edit(&out, dir.path()), Some(SourceSpot { file: "chapters/method.tex".into(), line: 2 }));
    }

    /// Full round trip; runs only where TeX is installed.
    #[test]
    fn round_trips_through_a_real_pdf() {
        if toolchain::find("pdflatex").is_none() || toolchain::find("synctex").is_none() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("ch")).unwrap();
        std::fs::write(dir.path().join("ch/one.tex"), "Second file text.\n").unwrap();
        std::fs::write(
            dir.path().join("main.tex"),
            "\\documentclass{article}\n\\begin{document}\nFirst paragraph.\n\n\\input{ch/one}\n\\end{document}\n",
        )
        .unwrap();
        assert!(build(dir.path(), "main.tex", None, crate::compile::Mode::Full, &BuildHandle::default()).unwrap().ok);

        let spot = forward(dir.path(), "main.tex", "ch/one.tex", 1, None).unwrap().expect("forward result");
        assert_eq!(spot.page, 1);
        let back = inverse(dir.path(), "main.tex", spot.page, spot.x + 2.0, spot.y + spot.height / 2.0, None).unwrap().expect("inverse result");
        assert_eq!(back, SourceSpot { file: "ch/one.tex".into(), line: 1 });
    }
}
