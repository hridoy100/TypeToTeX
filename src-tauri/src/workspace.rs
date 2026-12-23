//! The open project folder: listing its contents and changing files inside it.
//!
//! Every path the frontend sends is relative to the project root. `Workspace::resolve`
//! turns it into an absolute path and refuses anything that would escape the root.

use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};

use crate::error::{Error, Result};

/// Folder names that are never interesting to show in the file tree.
pub const SKIPPED_DIRS: &[&str] = &[".git", "node_modules", "_minted", ".typetotex", ".typetex"];

/// One entry in the file tree. Directories carry their children.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    /// Path relative to the project root, always with `/` separators.
    pub path: String,
    pub is_dir: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<Entry>>,
}

#[derive(Debug, Clone)]
pub struct Workspace {
    root: PathBuf,
}

impl Workspace {
    pub fn open(root: impl AsRef<Path>) -> Result<Self> {
        let root = fs::canonicalize(root.as_ref())
            .map_err(|_| Error::NotFound(root.as_ref().display().to_string()))?;
        if !root.is_dir() {
            return Err(Error::NotADirectory(root.display().to_string()));
        }
        Ok(Self { root })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Map a project-relative path onto disk, rejecting absolute paths and `..`.
    pub fn resolve(&self, rel: &str) -> Result<PathBuf> {
        let rel_path = Path::new(rel);
        let mut out = self.root.clone();
        for part in rel_path.components() {
            match part {
                Component::Normal(p) => out.push(p),
                Component::CurDir => {}
                _ => return Err(Error::OutsideProject(rel.to_string())),
            }
        }
        Ok(out)
    }

    pub fn tree(&self) -> Result<Vec<Entry>> {
        walk(&self.root, "")
    }

    pub fn read(&self, rel: &str) -> Result<String> {
        let path = self.resolve(rel)?;
        let bytes = fs::read(&path)?;
        String::from_utf8(bytes).map_err(|_| Error::NotText(rel.to_string()))
    }

    pub fn write(&self, rel: &str, contents: &str) -> Result<()> {
        let path = self.resolve(rel)?;
        // Write to a sibling temp file first so a crash never leaves half a document.
        let tmp = path.with_extension("typetotex-save");
        fs::write(&tmp, contents)?;
        fs::rename(&tmp, &path)?;
        Ok(())
    }

    /// Save over `expected`, the text this edit started from. Returns false, and
    /// writes nothing, if the file holds something else by now (a sync or another program).
    pub fn save(&self, rel: &str, contents: &str, expected: &str) -> Result<bool> {
        match fs::read(self.resolve(rel)?) {
            Ok(now) if now != expected.as_bytes() && now != contents.as_bytes() => return Ok(false),
            _ => {}
        }
        if let Some(dir) = self.resolve(rel)?.parent() {
            fs::create_dir_all(dir)?;
        }
        self.write(rel, contents)?;
        Ok(true)
    }

    pub fn create(&self, rel: &str, is_dir: bool) -> Result<()> {
        let path = self.resolve(rel)?;
        if path.exists() {
            return Err(Error::AlreadyExists(rel.to_string()));
        }
        if is_dir {
            fs::create_dir_all(&path)?;
        } else {
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::write(&path, "")?;
        }
        Ok(())
    }

    /// Save a new file from base64. Never replaces one that is there.
    pub fn add_binary(&self, rel: &str, base64: &str) -> Result<()> {
        use base64::Engine as _;
        let bytes = base64::engine::general_purpose::STANDARD.decode(base64).map_err(|e| Error::Io(std::io::Error::other(e.to_string())))?;
        self.create(rel, false)?;
        fs::write(self.resolve(rel)?, bytes)?;
        Ok(())
    }

    pub fn rename(&self, from: &str, to: &str) -> Result<()> {
        let src = self.resolve(from)?;
        let dst = self.resolve(to)?;
        if dst.exists() {
            return Err(Error::AlreadyExists(to.to_string()));
        }
        fs::rename(src, dst)?;
        Ok(())
    }

    /// Copy files or folders from elsewhere on disk into `dest_dir` (project-relative).
    /// Names that already exist get " 2", " 3"... added. Returns the new paths.
    pub fn import(&self, sources: &[PathBuf], dest_dir: &str) -> Result<Vec<String>> {
        let dest = self.resolve(dest_dir)?;
        if !dest.is_dir() {
            return Err(Error::NotADirectory(dest_dir.to_string()));
        }
        let mut added = Vec::new();
        for src in sources {
            let src = fs::canonicalize(src).map_err(|_| Error::NotFound(src.display().to_string()))?;
            // Copying a folder into itself would never finish.
            if dest.starts_with(&src) {
                return Err(Error::OutsideProject(src.display().to_string()));
            }
            let name = src.file_name().ok_or_else(|| Error::NotFound(src.display().to_string()))?;
            let target = free_name(&dest, &name.to_string_lossy());
            copy_recursive(&src, &target)?;
            let rel = target.strip_prefix(&self.root).unwrap_or(&target);
            added.push(rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/"));
        }
        Ok(added)
    }

    pub fn delete(&self, rel: &str) -> Result<()> {
        let path = self.resolve(rel)?;
        if path == self.root {
            return Err(Error::OutsideProject(rel.to_string()));
        }
        if path.is_dir() {
            fs::remove_dir_all(path)?;
        } else {
            fs::remove_file(path)?;
        }
        Ok(())
    }
}

/// `dir/name`, or `dir/stem 2.ext`, `dir/stem 3.ext`... if that is taken.
fn free_name(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    (2..).map(|n| dir.join(format!("{stem} {n}{ext}"))).find(|p| !p.exists()).unwrap()
}

fn copy_recursive(src: &Path, dst: &Path) -> Result<()> {
    if src.is_dir() {
        fs::create_dir_all(dst)?;
        for item in fs::read_dir(src)? {
            let item = item?;
            copy_recursive(&item.path(), &dst.join(item.file_name()))?;
        }
    } else {
        fs::copy(src, dst)?;
    }
    Ok(())
}

fn walk(dir: &Path, prefix: &str) -> Result<Vec<Entry>> {
    let mut entries = Vec::new();
    for item in fs::read_dir(dir)? {
        let item = item?;
        let name = item.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') && name != ".latexmkrc" {
            continue;
        }
        let file_type = item.file_type()?;
        let path = if prefix.is_empty() { name.clone() } else { format!("{prefix}/{name}") };
        if file_type.is_dir() {
            if SKIPPED_DIRS.contains(&name.as_str()) {
                continue;
            }
            let children = walk(&item.path(), &path)?;
            entries.push(Entry { name, path, is_dir: true, children: Some(children) });
        } else {
            entries.push(Entry { name, path, is_dir: false, children: None });
        }
    }
    entries.sort_by(|a, b| {
        b.is_dir.cmp(&a.is_dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project() -> (tempfile::TempDir, Workspace) {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("chapters")).unwrap();
        fs::write(dir.path().join("main.tex"), "\\documentclass{article}").unwrap();
        fs::write(dir.path().join("chapters/intro.tex"), "Hello").unwrap();
        fs::create_dir(dir.path().join(".git")).unwrap();
        let ws = Workspace::open(dir.path()).unwrap();
        (dir, ws)
    }

    #[test]
    fn lists_folders_first_and_hides_dot_dirs() {
        let (_d, ws) = project();
        let tree = ws.tree().unwrap();
        let names: Vec<_> = tree.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["chapters", "main.tex"]);
        assert_eq!(tree[0].children.as_ref().unwrap()[0].path, "chapters/intro.tex");
    }

    #[test]
    fn refuses_paths_outside_the_project() {
        let (_d, ws) = project();
        assert!(matches!(ws.resolve("../etc/passwd"), Err(Error::OutsideProject(_))));
        assert!(matches!(ws.resolve("/etc/passwd"), Err(Error::OutsideProject(_))));
        assert!(ws.resolve("chapters/./intro.tex").is_ok());
    }

    #[test]
    fn round_trips_text_and_manages_files() {
        let (_d, ws) = project();
        ws.write("main.tex", "changed").unwrap();
        assert_eq!(ws.read("main.tex").unwrap(), "changed");

        assert!(ws.save("main.tex", "newer", "changed").unwrap());
        assert!(!ws.save("main.tex", "mine", "changed").unwrap());
        assert_eq!(ws.read("main.tex").unwrap(), "newer");

        ws.create("figures", true).unwrap();
        ws.create("figures/plot.tex", false).unwrap();
        assert!(matches!(ws.create("main.tex", false), Err(Error::AlreadyExists(_))));

        ws.rename("figures/plot.tex", "figures/chart.tex").unwrap();
        assert_eq!(ws.read("figures/chart.tex").unwrap(), "");

        ws.delete("figures").unwrap();
        assert!(!ws.resolve("figures").unwrap().exists());
        assert!(ws.delete("").is_err());
    }

    #[test]
    fn imports_files_and_folders_without_overwriting() {
        let (_d, ws) = project();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("main.tex"), "other").unwrap();
        fs::create_dir(outside.path().join("img")).unwrap();
        fs::write(outside.path().join("img/a.png"), "png").unwrap();

        let added = ws.import(&[outside.path().join("main.tex"), outside.path().join("img")], "chapters").unwrap();
        assert_eq!(added, ["chapters/main.tex", "chapters/img"]);
        assert_eq!(ws.read("chapters/img/a.png").unwrap(), "png");

        let again = ws.import(&[outside.path().join("main.tex")], "").unwrap();
        assert_eq!(again, ["main 2.tex"]);
        assert_eq!(ws.read("main.tex").unwrap(), "\\documentclass{article}");

        // A folder can't be dropped into itself.
        assert!(ws.import(&[ws.resolve("chapters").unwrap()], "chapters").is_err());
    }
}
