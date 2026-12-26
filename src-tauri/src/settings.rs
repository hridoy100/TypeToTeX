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
    /// "white", "light" (Paper), "dark" or "system" (White or Dark, like the computer).
    pub theme: String,
    pub editor_font_size: u32,
    pub word_wrap: bool,
    pub compile_on_save: bool,
    /// Typeset unsaved text while typing.
    pub live_preview: bool,
    /// Kept only to carry the old quick-compile switch over to `compile_mode`.
    pub quick_compile: bool,
    /// "full", "fast", "draft" or "part": what the Compile button runs.
    pub compile_mode: String,
    pub editor_theme: String,
    /// "side", "stacked", "editor" or "pdf".
    pub layout: String,
    /// Share of the work area given to the editor in the split layouts.
    pub split: f64,
    /// In the dark theme, show the PDF with dark pages (true) or as printed (false).
    pub pdf_dark: bool,
    /// Put the PDF first: on the left, or on top when stacked.
    pub swap_panes: bool,
    /// A soft click for each key typed in the editor.
    pub sound_typing: bool,
    /// Keyboard profile id from the editor's keyboard list.
    pub sound_keyboard: String,
    /// A chime when a compile works.
    pub sound_success: bool,
    /// A gentle low tone when a compile has errors.
    pub sound_error: bool,
    /// A sparkle for every 100 words written in a session.
    pub sound_milestones: bool,
    /// Sound volume, 0 to 1.
    pub sound_volume: f64,
    /// The voice that reads aloud, or empty for the one that fits.
    pub read_voice: String,
    /// How fast it reads: 1 is the voice's normal speed.
    pub read_speed: f64,
    /// Read the AI's answers aloud as they come.
    pub read_answers: bool,
    /// Edit shared projects live with co-authors who have them open.
    pub live_editing: bool,
    /// List words while writing, and show how a common phrase goes on.
    pub word_hints: bool,
    /// The language models and what they are used for; the window knows the fields (src/lib/ai/settings.ts).
    pub ai: serde_json::Value,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            recent_projects: Vec::new(),
            theme: "white".into(),
            editor_font_size: 14,
            word_wrap: true,
            compile_on_save: true,
            live_preview: false,
            quick_compile: false,
            compile_mode: "full".into(),
            editor_theme: "typetotex".into(),
            layout: "side".into(),
            split: 0.5,
            pdf_dark: true,
            swap_panes: false,
            sound_typing: false,
            sound_keyboard: "clicky".into(),
            sound_success: false,
            sound_error: false,
            sound_milestones: false,
            sound_volume: 0.6,
            read_voice: String::new(),
            read_speed: 1.0,
            read_answers: false,
            live_editing: true,
            word_hints: true,
            ai: serde_json::json!({}),
        }
    }
}

impl Settings {
    pub fn load(file: &Path) -> Self {
        fs::read_to_string(file)
            .ok()
            .and_then(|text| Some((serde_json::from_str::<Settings>(&text).ok()?, !text.contains("\"compileMode\""))))
            .map(|(mut s, no_mode)| {
                if no_mode && s.quick_compile {
                    s.compile_mode = "draft".into(); // the old Quick button
                }
                if s.editor_theme == "typetex" {
                    s.editor_theme = "typetotex".into(); // id from before the rename
                }
                s
            })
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

/// Config folder name used before the app was renamed from TypeTeX.
const OLD_CONFIG_DIR: &str = "app.typetex.editor";

/// Load settings, carrying them over from the pre-rename config folder the first time.
pub fn load_with_fallback(file: &Path, config_dir: &Path) -> Settings {
    if !file.exists() {
        if let Some(old) = config_dir.parent().map(|p| settings_file(p.join(OLD_CONFIG_DIR))) {
            if old.exists() {
                return Settings::load(&old);
            }
        }
    }
    Settings::load(file)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remembers_recorded_keyboards() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        for id in ["leopold", "rainy75"] {
            let settings = Settings {
                sound_keyboard: id.into(),
                sound_typing: true,
                ..Settings::default()
            };
            settings.save(&file).unwrap();
            assert_eq!(Settings::load(&file), settings);
        }
    }

    #[test]
    fn carries_over_settings_from_before_the_rename() {
        let root = tempfile::tempdir().unwrap();
        let old = settings_file(root.path().join(OLD_CONFIG_DIR));
        let mut s = Settings::default();
        s.editor_theme = "typetex".into();
        s.editor_font_size = 17;
        s.save(&old).unwrap();
        let new_dir = root.path().join("app.typetotex.editor");
        let loaded = load_with_fallback(&settings_file(new_dir.clone()), &new_dir);
        assert_eq!(loaded.editor_font_size, 17);
        assert_eq!(loaded.editor_theme, "typetotex");
    }

    #[test]
    fn starts_white_but_keeps_a_saved_theme() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        assert_eq!(Settings::load(&file).theme, "white");
        for theme in ["system", "light", "dark"] {
            fs::write(&file, format!(r#"{{"theme":"{theme}"}}"#)).unwrap();
            assert_eq!(Settings::load(&file).theme, theme);
        }
    }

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
