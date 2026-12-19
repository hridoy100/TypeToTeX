//! Locating TeX programs. Desktop apps on macOS and Windows often start with a
//! minimal PATH, so besides PATH we also look in the places TeX installers use.

use std::env;
use std::path::PathBuf;

fn extra_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if cfg!(target_os = "macos") {
        dirs.extend(["/Library/TeX/texbin", "/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    } else if cfg!(windows) {
        if let Some(local) = env::var_os("LOCALAPPDATA") {
            dirs.push(PathBuf::from(&local).join(r"Programs\MiKTeX\miktex\bin\x64"));
        }
        if let Some(pf) = env::var_os("ProgramFiles") {
            dirs.push(PathBuf::from(&pf).join(r"MiKTeX\miktex\bin\x64"));
        }
        // TeX Live installs into C:\texlive\<year>\bin\windows; prefer the newest year.
        if let Ok(rd) = std::fs::read_dir(r"C:\texlive") {
            let mut years: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
            years.sort();
            for y in years.into_iter().rev() {
                dirs.push(y.join(r"bin\windows"));
                dirs.push(y.join(r"bin\win64"));
            }
        }
        dirs.push(PathBuf::from(r"C:\Strawberry\perl\bin"));
    } else {
        dirs.push(PathBuf::from("/usr/local/bin"));
        if let Ok(rd) = std::fs::read_dir("/usr/local/texlive") {
            let mut years: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
            years.sort();
            for y in years.into_iter().rev() {
                dirs.push(y.join("bin/x86_64-linux"));
                dirs.push(y.join("bin/aarch64-linux"));
            }
        }
    }
    dirs
}

/// Search PATH, then known TeX folders, for an executable called `name`.
pub fn find(name: &str) -> Option<PathBuf> {
    let file = if cfg!(windows) { format!("{name}.exe") } else { name.to_string() };
    let path_dirs = env::var_os("PATH").map(|p| env::split_paths(&p).collect::<Vec<_>>()).unwrap_or_default();
    path_dirs
        .into_iter()
        .chain(extra_dirs())
        .map(|d| d.join(&file))
        .find(|p| p.is_file())
}

/// A PATH value that includes the TeX folders, for child processes that call
/// other TeX tools (latexmk runs pdflatex, biber, and so on).
pub fn child_path() -> std::ffi::OsString {
    let mut dirs: Vec<PathBuf> = env::var_os("PATH").map(|p| env::split_paths(&p).collect()).unwrap_or_default();
    dirs.extend(extra_dirs().into_iter().filter(|d| d.is_dir()));
    env::join_paths(dirs).unwrap_or_default()
}

use serde::Serialize;
use std::process::Command;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tool {
    pub name: &'static str,
    pub purpose: &'static str,
    pub required: bool,
    pub path: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolchainStatus {
    /// "TeX Live 2024", "MiKTeX 24.1", or None when nothing is installed.
    pub distribution: Option<String>,
    pub tools: Vec<Tool>,
    /// True when TypeToTeX can compile at all.
    pub ready: bool,
    pub os: &'static str,
}

const TOOLS: &[(&str, &str, bool)] = &[
    ("pdflatex", "Compiles documents (the default engine)", true),
    ("latexmk", "Reruns LaTeX and bibliography tools as needed", false),
    ("synctex", "Jumps between the source and the PDF", false),
    ("xelatex", "Engine for system fonts and Unicode", false),
    ("lualatex", "Engine with Lua scripting and system fonts", false),
    ("biber", "Bibliographies with biblatex", false),
    ("bibtex", "Bibliographies with natbib and classic styles", false),
    ("perl", "Needed by latexmk", false),
];

pub fn status() -> ToolchainStatus {
    let tools: Vec<Tool> = TOOLS
        .iter()
        .map(|&(name, purpose, required)| Tool { name, purpose, required, path: find(name).map(|p| p.display().to_string()) })
        .collect();
    let distribution = find("pdflatex").and_then(|p| describe_distribution(&p));
    let ready = tools.iter().filter(|t| t.required).all(|t| t.path.is_some());
    ToolchainStatus {
        distribution,
        tools,
        ready,
        os: if cfg!(target_os = "macos") { "macos" } else if cfg!(windows) { "windows" } else { "linux" },
    }
}

fn describe_distribution(pdflatex: &std::path::Path) -> Option<String> {
    let out = Command::new(pdflatex).arg("--version").output().ok()?;
    parse_distribution(&String::from_utf8_lossy(&out.stdout))
}

/// Pull "TeX Live 2023" or "MiKTeX 24.1" out of `pdflatex --version`.
pub fn parse_distribution(version: &str) -> Option<String> {
    let first = version.lines().next()?;
    let inside = first.rsplit_once('(')?.1.trim_end_matches(')');
    let name = inside.split('/').next()?.trim();
    (!name.is_empty()).then(|| {
        // "MiKTeX-pdfTeX 4.16 (MiKTeX 24.1)" vs "pdfTeX 3.14 (TeX Live 2023/Debian)"
        name.to_string()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_the_distribution() {
        assert_eq!(parse_distribution("pdfTeX 3.141592653-2.6-1.40.25 (TeX Live 2023/Debian)\nkpathsea"), Some("TeX Live 2023".into()));
        assert_eq!(parse_distribution("MiKTeX-pdfTeX 4.16 (MiKTeX 24.1)\n"), Some("MiKTeX 24.1".into()));
        assert_eq!(parse_distribution("garbage"), None);
    }
}
