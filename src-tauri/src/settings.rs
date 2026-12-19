//! User preferences and recent projects, kept in one JSON file in the app config folder.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

use crate::error::Result;

const MAX_RECENT: usize = 12;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub recent_projects: Vec<String>,
    pub theme: String,
    pub editor_font_size: u32,
    pub word_wrap: bool,
    pub compile_on_save: bool,
    pub quick_compile: bool,
    pub editor_theme: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            recent_projects: Vec::new(),
            theme: "system".into(),
            editor_font_size: 14,
            word_wrap: true,
            compile_on_save: true,
            quick_compile: false,
            editor_theme: "typetex".into(),
        }
    }
}

impl Settings {
    pub fn load(file: &Path) -> Self {
        fs::read_to_string(file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, file: &Path) -> Result<()> {
        if let Some(dir) = file.parent() {
            fs::create_dir_all(dir)?;
        }
        fs::write(file, serde_json::to_string_pretty(self)?)?;
        Ok(())
    }

    /// Move `root` to the front of the recent list, dropping duplicates and old entries.
    pub fn remember_project(&mut self, root: &Path) {
        let root = root.display().to_string();
        self.recent_projects.retain(|p| p != &root);
        self.recent_projects.insert(0, root);
        self.recent_projects.truncate(MAX_RECENT);
    }
}

pub fn settings_file(config_dir: PathBuf) -> PathBuf {
    config_dir.join("settings.json")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recent_projects_are_unique_and_newest_first() {
        let mut s = Settings::default();
        s.remember_project(Path::new("/a"));
        s.remember_project(Path::new("/b"));
        s.remember_project(Path::new("/a"));
        assert_eq!(s.recent_projects, ["/a", "/b"]);
        for i in 0..20 {
            s.remember_project(Path::new(&format!("/p{i}")));
        }
        assert_eq!(s.recent_projects.len(), MAX_RECENT);
    }

    #[test]
    fn missing_or_broken_file_gives_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        assert_eq!(Settings::load(&file), Settings::default());
        fs::write(&file, "{ not json").unwrap();
        assert_eq!(Settings::load(&file), Settings::default());

        let mut s = Settings::default();
        s.editor_font_size = 16;
        s.save(&file).unwrap();
        assert_eq!(Settings::load(&file).editor_font_size, 16);
    }
}
