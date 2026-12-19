//! Per-project choices (main document, engine) kept in `.typetotex/project.json`
//! inside the project, so they travel with the folder.

use serde::{Deserialize, Serialize};
use std::fs;

use crate::compile::Engine;
use crate::error::Result;
use crate::workspace::Workspace;

const FILE: &str = ".typetotex/project.json";
/// Where the app kept it before it was renamed from TypeTeX.
const OLD_FILE: &str = ".typetex/project.json";

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectConfig {
    pub main_file: Option<String>,
    /// None means: use the % !TeX program comment, else pdfLaTeX.
    pub engine: Option<Engine>,
}

pub fn load(ws: &Workspace) -> ProjectConfig {
    [FILE, OLD_FILE]
        .iter()
        .find_map(|f| ws.resolve(f).ok().and_then(|p| fs::read_to_string(p).ok()))
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save(ws: &Workspace, config: &ProjectConfig) -> Result<()> {
    let path = ws.resolve(FILE)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::write(path, serde_json::to_string_pretty(config)?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_and_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::open(dir.path()).unwrap();
        assert_eq!(load(&ws), ProjectConfig::default());
        let cfg = ProjectConfig { main_file: Some("thesis.tex".into()), engine: Some(Engine::Xelatex) };
        save(&ws, &cfg).unwrap();
        assert_eq!(load(&ws), cfg);
        // Hidden from the file tree.
        assert!(ws.tree().unwrap().is_empty());
    }
}
