use crate::storage::{Result, read_json, write_json};
use regex::Regex;
use serde_json::{Map, Value, json};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::LazyLock,
};

pub static DEFAULTS: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../dist/tauri-ui/windows-defaults.json")).unwrap()
});
static SCHEMA: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../src/shared/preferences/schema.json")).unwrap()
});
static DATA_SCHEMA: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../src/main/dataCenter/schema.json")).unwrap()
});

pub const LANGUAGES: &[&str] = &[
    "en", "zh-CN", "zh-TW", "es", "fr", "de", "it", "ja", "ko", "nl", "pl", "pt", "tr", "ru",
];

pub fn translations(language: &str) -> Value {
    macro_rules! locales {
        ($($lang:literal),+) => {
            match language {
                $($lang => include_str!(concat!(env!("OUT_DIR"), "/", $lang, ".json")),)+
                _ => include_str!(concat!(env!("OUT_DIR"), "/en.json")),
            }
        }
    }
    serde_json::from_str(locales!(
        "en", "zh-CN", "zh-TW", "es", "fr", "de", "it", "ja", "ko", "nl", "pl", "pt", "tr", "ru"
    ))
    .unwrap()
}

pub fn translate(locale: &Value, key: &str) -> String {
    let value = key.split('.').fold(locale, |v, k| &v[k]);
    value.as_str().unwrap_or(key).to_string()
}

fn accepts(value: &Value, rule: &Value) -> bool {
    if let Some(list) = rule["anyOf"].as_array() {
        return list.iter().any(|r| accepts(value, r));
    }
    if let Some(expected) = rule.get("const") {
        return expected == value;
    }
    if rule["enum"]
        .as_array()
        .is_some_and(|list| !list.contains(value))
    {
        return false;
    }
    if let Some(kind) = rule["type"].as_str() {
        let valid = match kind {
            "boolean" => value.is_boolean(),
            "number" => value.is_number(),
            "string" => value.is_string(),
            "array" => value.is_array(),
            "object" => value.is_object(),
            _ => false,
        };
        if !valid {
            return false;
        }
    }
    if let Some(n) = value.as_f64()
        && (rule["minimum"].as_f64().is_some_and(|min| n < min)
            || rule["maximum"].as_f64().is_some_and(|max| n > max))
    {
        return false;
    }
    if let (Some(s), Some(pattern)) = (value.as_str(), rule["pattern"].as_str()) {
        return Regex::new(pattern).is_ok_and(|re| re.is_match(s));
    }
    if let (Some(items), Some(item)) = (value.as_array(), rule.get("items")) {
        return items.iter().all(|v| accepts(v, item));
    }
    true
}

fn merge(target: &mut Value, value: &Value) {
    if let (Some(out), Some(map)) = (target.as_object_mut(), value.as_object()) {
        out.extend(map.clone());
    }
}

// Generated from the exact theme lists used by the renderer and Electron.
pub fn dark_theme(theme: &Value) -> bool {
    DEFAULTS["darkThemes"]
        .as_array()
        .is_some_and(|names| names.contains(theme))
}

fn mode_key(dark: bool) -> &'static str {
    if dark {
        "darkModeTheme"
    } else {
        "lightModeTheme"
    }
}

fn defaults(dark: bool, show_conversion: bool) -> Value {
    let mut prefs = json!({});
    for (key, rule) in SCHEMA.as_object().unwrap() {
        if let Some(value) = rule.get("default") {
            prefs[key] = value.clone();
        }
    }
    merge(
        &mut prefs,
        &serde_json::from_str(include_str!("../../static/preference.json")).unwrap(),
    );
    merge(&mut prefs, &DEFAULTS["recovery"]);
    if dark {
        prefs["theme"] = json!("dark");
    }
    if show_conversion {
        prefs["showPandocConvert"] = json!(true);
    }
    prefs
}

struct Config {
    path: PathBuf,
    raw: Value,
    value: Value,
    rules: &'static Value,
    read_only: bool,
}

impl Config {
    fn load(path: PathBuf, mut value: Value, rules: &'static Value, extensible: bool) -> Self {
        let (raw, mut read_only) = match read_json::<Value>(&path) {
            Ok(Some(raw)) if raw.is_object() => (raw, false),
            Ok(None) => (json!({}), false),
            _ => (json!({}), true),
        };
        for (key, item) in raw.as_object().unwrap() {
            if let Some(rule) = rules.get(key) {
                if accepts(item, rule) {
                    value[key] = item.clone();
                } else if extensible {
                    read_only = true;
                }
            } else if extensible {
                value[key] = item.clone();
            }
        }
        Self {
            path,
            raw,
            value,
            rules,
            read_only,
        }
    }

    fn update(&mut self, patch: &Value, extensible: bool) -> Result<()> {
        let Some(map) = patch.as_object() else {
            return Err("invalid-data".into());
        };
        if !map.iter().all(|(key, item)| {
            self.rules
                .get(key)
                .map_or(extensible, |rule| accepts(item, rule))
        }) {
            return Err("invalid-data".into());
        }
        if self.read_only {
            return Err("storage-unavailable".into());
        }
        let mut next = self.value.clone();
        merge(&mut next, patch);
        let mut raw = self.raw.clone();
        merge(&mut raw, &next);
        write_json(&self.path, &raw).map_err(|_| "storage-unavailable".to_string())?;
        self.raw = raw;
        self.value = next;
        Ok(())
    }
}

pub struct Settings {
    prefs: Config,
    data: Config,
    dir: PathBuf,
    pub bindings: Value,
    pub overrides: Value,
    pub locale: Value,
    pub language: String,
}

impl Settings {
    pub fn load(dir: &Path, dark: bool, show_conversion: bool, safe: bool) -> Self {
        let prefs = Config::load(
            dir.join("preferences.json"),
            defaults(dark, show_conversion),
            &SCHEMA,
            false,
        );
        let language = prefs.value["language"]
            .as_str()
            .unwrap_or("zh-CN")
            .to_string();
        let mut data = Config::load(
            dir.join("dataCenter.json"),
            json!({
                "imageFolderPath": dir.join("images"),
                "screenshotFolderPath": dir.join("screenshot"),
                "webImages": [], "cloudImages": [], "currentUploader": "picgo",
            }),
            &DATA_SCHEMA,
            true,
        );
        if matches!(
            data.value["currentUploader"].as_str(),
            Some("none" | "github")
        ) {
            data.value["currentUploader"] = json!("picgo");
        }
        let mut settings = Self {
            prefs,
            data,
            dir: dir.to_owned(),
            locale: translations(&language),
            language,
            bindings: DEFAULTS["keybindings"].clone(),
            overrides: json!({}),
        };
        if !safe && let Ok(Some(user)) = read_json::<Value>(&dir.join("keybindings.json")) {
            settings.apply_keys(&user, false);
        }
        settings
    }

    pub fn prefs(&self) -> &Value {
        &self.prefs.value
    }

    /// Only the old default changes. Do not materialize other defaults or
    /// replace unknown preference fields while upgrading the profile.
    pub(crate) fn migrate_outline_default(&mut self) -> Result<()> {
        if self.prefs.value["tocPosition"] != "left" {
            return Ok(());
        }
        let mut raw = self.prefs.raw.clone();
        raw["tocPosition"] = json!("sidebar");
        write_json(&self.prefs.path, &raw).map_err(|_| "storage-unavailable".to_string())?;
        self.prefs.raw = raw;
        self.prefs.value["tocPosition"] = json!("sidebar");
        Ok(())
    }

    pub fn data(&self) -> &Value {
        &self.data.value
    }

    pub fn patch(&mut self, patch: &Value) -> Result<()> {
        self.prefs.update(patch, false)?;
        if let Some(language) = patch["language"].as_str() {
            self.language = language.into();
            self.locale = translations(language);
        }
        Ok(())
    }

    /// Startup keeps a custom theme in the right colour family. An explicit
    /// system change instead selects the configured theme for the new mode.
    pub fn sync_system_theme(&mut self, dark: bool, startup: bool) -> Result<bool> {
        let prefs = self.prefs();
        if prefs["followSystemTheme"] != true
            || (startup && dark_theme(&prefs["theme"]) == dark)
            || prefs["theme"] == prefs[mode_key(dark)]
        {
            return Ok(false);
        }
        self.patch(&json!({"theme":prefs[mode_key(dark)]}))?;
        Ok(true)
    }

    /// Persist the selected theme and the mode settings atomically, then
    /// broadcast the effective patch to every open editor and preferences page.
    pub fn patch_with_theme(&mut self, patch: &Value, dark: bool) -> Result<Value> {
        let mut live = patch.clone();
        let follow = patch
            .get("followSystemTheme")
            .unwrap_or(&self.prefs()["followSystemTheme"]);
        if follow == true
            && (patch["followSystemTheme"] == true
                || patch.get("lightModeTheme").is_some()
                || patch.get("darkModeTheme").is_some())
        {
            // Validate the caller's theme even when the selected mode would replace it.
            if let Some(theme) = patch.get("theme")
                && !accepts(theme, &SCHEMA["theme"])
            {
                return Err("invalid-data".into());
            }
            let key = mode_key(dark);
            live["theme"] = patch.get(key).unwrap_or(&self.prefs()[key]).clone();
        }
        self.patch(&live)?;
        Ok(live)
    }

    pub fn patch_data(&mut self, patch: &Value) -> Result<()> {
        self.data.update(patch, true)
    }

    pub fn t(&self, key: &str) -> String {
        translate(&self.locale, key)
    }

    pub fn layout(&self) -> Value {
        let mut layout = DEFAULTS["layout"].clone();
        layout["outline"]["position"] = self.prefs()["tocPosition"].clone();
        layout["sidebar"]["visible"] = json!(self.prefs()["tocPosition"] == "sidebar");
        layout["modes"]["sourceCode"] = self.prefs()["sourceCodeModeEnabled"].clone();
        layout
    }

    pub fn apply_keys(&mut self, input: &Value, save: bool) -> bool {
        let Some(map) = input.as_object() else {
            return false;
        };
        let mut bindings = DEFAULTS["keybindings"].clone();
        let mut user = Map::new();
        let mut assigned = HashSet::new();
        for (key, value) in map {
            let Some(accel) = value.as_str() else {
                continue;
            };
            if bindings.get(key).is_none() {
                continue;
            }
            if !accel.is_empty() && !assigned.insert(normalize_accelerator(accel)) {
                return false;
            }
            user.insert(key.clone(), value.clone());
        }
        for (key, binding) in bindings.as_object_mut().unwrap() {
            if let Some(value) = user.get(key) {
                *binding = value.clone();
            } else if binding
                .as_str()
                .is_some_and(|a| assigned.contains(&normalize_accelerator(a)))
            {
                *binding = json!("");
                user.insert(key.clone(), json!(""));
            }
        }
        if save && write_json(&self.dir.join("keybindings.json"), &user).is_err() {
            return false;
        }
        self.bindings = bindings;
        self.overrides = Value::Object(user);
        true
    }
}

fn normalize_accelerator(accel: &str) -> String {
    let lower = accel
        .to_ascii_lowercase()
        .replace("commandorcontrol", "ctrl")
        .replace("cmdorctrl", "ctrl")
        .replace("control", "ctrl");
    let mut parts: Vec<_> = lower.split('+').collect();
    parts.sort_unstable();
    parts.join("+")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_conversion_defaults_on_and_keeps_the_saved_menu_choice() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        let mut settings = Settings::load(dir.path(), false, true, false);
        assert_eq!(settings.prefs()["showPandocConvert"], true);
        settings
            .patch(&json!({"showPandocConvert": false}))
            .unwrap();
        let saved = std::fs::read(&path).unwrap();
        let reloaded = Settings::load(dir.path(), true, true, false);
        assert_eq!(reloaded.prefs()["showPandocConvert"], false);
        assert_eq!(std::fs::read(path).unwrap(), saved);
    }

    #[test]
    fn invalid_update_is_atomic_and_unknown_fields_survive() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        write_json(&path, &json!({"fontSize": 18, "future": {"v": 1}})).unwrap();
        let mut settings = Settings::load(dir.path(), false, false, false);
        assert!(
            settings
                .patch(&json!({"fontSize": 17, "autoSaveDelay": 0}))
                .is_err()
        );
        assert_eq!(settings.prefs()["fontSize"], 18);
        settings.patch(&json!({"fontSize": 17})).unwrap();
        assert_eq!(
            read_json::<Value>(&path).unwrap().unwrap()["future"]["v"],
            1
        );
        assert_eq!(settings.layout(), DEFAULTS["layout"]);
    }

    #[test]
    fn damaged_profile_is_never_overwritten() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        std::fs::write(&path, b"{").unwrap();
        let mut settings = Settings::load(dir.path(), false, false, false);
        assert_eq!(
            settings.patch(&json!({"fontSize": 19})).unwrap_err(),
            "storage-unavailable"
        );
        assert_eq!(std::fs::read(path).unwrap(), b"{");
    }

    #[test]
    fn startup_keeps_matching_colours_and_resolves_mismatched_migrated_theme() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        let seed = json!({"theme":"dracula","followSystemTheme":true,"darkModeTheme":"one-dark",
            "lightModeTheme":"graphite","future":{"k":2}});
        write_json(&path, &seed).unwrap();
        let mut settings = Settings::load(dir.path(), true, false, false);
        assert!(!settings.sync_system_theme(true, true).unwrap());
        assert_eq!(read_json::<Value>(&path).unwrap().unwrap(), seed);
        assert!(settings.sync_system_theme(false, true).unwrap());
        assert_eq!(settings.prefs()["theme"], "graphite");
        assert_eq!(
            read_json::<Value>(&path).unwrap().unwrap()["future"]["k"],
            2
        );
        assert!(settings.sync_system_theme(true, false).unwrap());
        assert_eq!(settings.prefs()["theme"], "one-dark");
        assert!(!settings.sync_system_theme(true, false).unwrap());
        assert!(dark_theme(&json!("one-dark")));
        assert!(dark_theme(&json!("dracula")));
        assert!(!dark_theme(&json!("graphite")));
        assert!(!dark_theme(&json!("unknown")));
    }

    #[test]
    fn changing_theme_pairs_tracks_the_current_mode_only_when_enabled() {
        let dir = tempfile::tempdir().unwrap();
        let mut settings = Settings::load(dir.path(), false, false, false);
        settings
            .patch(&json!({"followSystemTheme":false,"theme":"dracula"}))
            .unwrap();
        let pair = json!({"lightModeTheme":"solarized-light","darkModeTheme":"nord"});
        assert_eq!(settings.patch_with_theme(&pair, false).unwrap(), pair);
        assert!(!settings.sync_system_theme(false, false).unwrap());
        assert_eq!(settings.prefs()["theme"], "dracula");
        assert_eq!(
            settings
                .patch_with_theme(&json!({"followSystemTheme":true}), false)
                .unwrap(),
            json!({"followSystemTheme":true,"theme":"solarized-light"})
        );
        let current = json!({"darkModeTheme":"catppuccin-mocha", "lightModeTheme":"ayu-light"});
        let live = settings.patch_with_theme(&current, true).unwrap();
        assert_eq!(live["theme"], "catppuccin-mocha");
        assert_eq!(settings.prefs()["theme"], "catppuccin-mocha");
        assert!(settings.sync_system_theme(false, false).unwrap());
        assert_eq!(settings.prefs()["theme"], "ayu-light");
        assert_eq!(
            Settings::load(dir.path(), false, false, false).prefs()["theme"],
            "ayu-light"
        );
    }

    #[test]
    fn resolving_theme_never_masks_a_bad_patch_or_overwrites_bad_storage() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        let seed = json!({"theme":"light","followSystemTheme":true,"darkModeTheme":"nord"});
        write_json(&path, &seed).unwrap();
        let mut settings = Settings::load(dir.path(), false, false, false);
        for patch in [
            json!({"followSystemTheme":true,"theme":4}),
            json!({"lightModeTheme":"graphite","autoSaveDelay":0}),
            json!({"darkModeTheme":false}),
        ] {
            assert_eq!(
                settings.patch_with_theme(&patch, true).unwrap_err(),
                "invalid-data"
            );
            assert_eq!(settings.prefs()["theme"], "light");
            assert_eq!(read_json::<Value>(&path).unwrap().unwrap(), seed);
        }
        std::fs::write(&path, b"{").unwrap();
        let mut settings = Settings::load(dir.path(), false, false, false);
        assert_eq!(
            settings.sync_system_theme(true, true).unwrap_err(),
            "storage-unavailable"
        );
        assert_eq!(settings.prefs()["theme"], "light");
        assert_eq!(std::fs::read(path).unwrap(), b"{");
    }

    #[test]
    fn rebinding_removes_conflicts_and_rejects_duplicates() {
        let dir = tempfile::tempdir().unwrap();
        let mut settings = Settings::load(dir.path(), false, false, false);
        assert!(settings.apply_keys(&json!({"file.open-file": "Ctrl+S"}), true));
        assert_eq!(settings.bindings["file.save"], "");
        assert!(!settings.apply_keys(
            &json!({"file.new-tab": "Ctrl+T", "file.save": "Control+T"}),
            true
        ));
        assert_eq!(settings.bindings["file.open-file"], "Ctrl+S");
    }
}
