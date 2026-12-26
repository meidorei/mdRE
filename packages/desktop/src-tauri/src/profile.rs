use crate::{
    documents::{Recovery, valid_id},
    session::Session,
    storage::{Result, canonical, id, move_new, read_json, write_json},
};
use rusty_leveldb::{DB, LdbIterator, Options};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    env,
    fs::{self, File, OpenOptions},
    io::{self, ErrorKind},
    path::{Path, PathBuf},
};
use url::Url;

const MARKER: &str = "mdre-windows.json";
const OLD_FILES: &[&str] = &[
    "preferences.json",
    "dataCenter.json",
    "keybindings.json",
    "recently-used-documents.json",
    "Custom Dictionary.txt",
    "state/application-state.json",
];
const OLD_DIRECTORIES: &[&str] = &["recovery", "images", "screenshot", "themes"];

#[derive(Clone, Default, Debug)]
pub struct OptionsCli {
    pub dir: Option<PathBuf>,
    pub paths: Vec<PathBuf>,
    pub debug: bool,
    pub safe: bool,
    pub new_window: bool,
    pub read_only: bool,
    pub disable_gpu: bool,
    pub disable_spellcheck: bool,
    pub verbose: bool,
    pub help: bool,
    pub version: bool,
}

impl OptionsCli {
    pub fn parse(args: impl IntoIterator<Item = String>) -> Result<Self> {
        // Match the explicit debug opt-in. A shell NODE_ENV must never
        // select development assets or expose developer tools on its own.
        let mut result = Self {
            debug: env::var_os("MARKTEXT_DEBUG").is_some_and(|value| !value.is_empty()),
            ..Self::default()
        };
        let mut iter = args.into_iter();
        let mut positional = false;
        while let Some(arg) = iter.next() {
            if !positional {
                match arg.as_str() {
                    "--" => {
                        positional = true;
                        continue;
                    }
                    "--debug" => {
                        result.debug = true;
                        continue;
                    }
                    "--safe" => {
                        result.safe = true;
                        continue;
                    }
                    "--new-window" | "-n" => {
                        result.new_window = true;
                        continue;
                    }
                    "--read-only" => {
                        result.read_only = true;
                        continue;
                    }
                    "--disable-gpu" => {
                        result.disable_gpu = true;
                        continue;
                    }
                    "--disable-spellcheck" => {
                        result.disable_spellcheck = true;
                        continue;
                    }
                    "--verbose" | "-v" => {
                        result.verbose = true;
                        continue;
                    }
                    "--help" | "-h" => {
                        result.help = true;
                        continue;
                    }
                    "--version" => {
                        result.version = true;
                        continue;
                    }
                    "--user-data-dir" => {
                        result.dir = Some(
                            iter.next()
                                .filter(|v| !v.is_empty())
                                .ok_or("Missing profile path")?
                                .into(),
                        );
                        continue;
                    }
                    _ if arg.starts_with("--user-data-dir=") => {
                        let value = arg.trim_start_matches("--user-data-dir=");
                        if value.is_empty() {
                            return Err("Missing profile path".into());
                        }
                        result.dir = Some(value.into());
                        continue;
                    }
                    _ if arg.starts_with('-') => continue,
                    _ => {}
                }
            }
            let path = Url::parse(&arg)
                .ok()
                .and_then(|uri| uri.to_file_path().ok())
                .unwrap_or_else(|| PathBuf::from(&arg));
            let path = std::path::absolute(path).map_err(|e| e.to_string())?;
            result.paths.push(path);
        }
        // Options apply to every path, even when they follow a filename.
        result.paths.retain(|p| is_cli_path(p, result.read_only));
        Ok(result)
    }
}

pub fn is_cli_path(path: &Path, read_only: bool) -> bool {
    match path.metadata() {
        Ok(meta) => meta.is_dir() || (meta.is_file() && is_markdown(path)),
        Err(e) => {
            !read_only
                && e.kind() == ErrorKind::NotFound
                && is_markdown(path)
                && path.parent().is_some_and(Path::is_dir)
        }
    }
}

pub const MARKDOWN: &[&str] = &[
    "markdown", "mdown", "mkdn", "md", "mkd", "mdwn", "mdtxt", "mdtext", "mdx", "text", "txt",
];

pub fn is_markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|s| s.to_str())
        .is_some_and(|ext| MARKDOWN.iter().any(|known| known.eq_ignore_ascii_case(ext)))
}

pub struct Profile {
    pub directory: PathBuf,
    pub previous: Option<PathBuf>,
}

fn exists(path: &Path) -> Result<bool> {
    path.try_exists()
        .map_err(|e| format!("无法检查资料目录 {}：{e}", path.display()))
}

fn looks_legacy(dir: &Path) -> Result<bool> {
    if !exists(dir)? || exists(&dir.join(MARKER))? {
        return Ok(false);
    }
    for name in OLD_FILES
        .iter()
        .chain(OLD_DIRECTORIES)
        .chain(&["Local State", "Local Storage/leveldb"])
    {
        if exists(&dir.join(name))? {
            return Ok(true);
        }
    }
    Ok(false)
}

fn same_or_child(candidate: &Path, parent: &Path) -> bool {
    let key = |p: &Path| p.to_string_lossy().to_lowercase().replace('/', "\\");
    let (candidate, parent) = (key(candidate), key(parent));
    candidate == parent || candidate.starts_with(&format!("{}\\", parent.trim_end_matches('\\')))
}

impl Profile {
    pub fn resolve(dir: Option<&Path>) -> Result<Self> {
        let executable = env::current_exe().map_err(|e| e.to_string())?;
        let parent = executable.parent().ok_or("Missing program location")?;
        let (target, old) = if let Some(dir) = dir {
            let explicit = std::path::absolute(dir).map_err(|e| e.to_string())?;
            let sibling = explicit.file_name().map(|name| {
                let mut name = name.to_os_string();
                name.push("-tauri");
                explicit.with_file_name(name)
            });
            // Continue using the isolated copy if the legacy directory is
            // later emptied or re-created. An explicitly initialized native
            // directory always takes priority over its sibling.
            let resumed = !exists(&explicit.join(MARKER))?
                && sibling.as_ref().is_some_and(|p| {
                    read_json::<Value>(&p.join(MARKER))
                        .ok()
                        .flatten()
                        .is_some_and(|v| v["schemaVersion"] == 1 && v["migrated"] == true)
                });
            if resumed || looks_legacy(&explicit)? {
                (sibling.ok_or("请指定独立的资料文件夹。")?, Some(explicit))
            } else {
                (explicit, None)
            }
        } else if exists(&parent.join("mdre-tauri-user-data"))?
            || exists(&parent.join("mdre-user-data"))?
        {
            (
                parent.join("mdre-tauri-user-data"),
                Some(parent.join("mdre-user-data")),
            )
        } else {
            let roaming = PathBuf::from(env::var_os("APPDATA").ok_or("APPDATA is unavailable")?);
            (roaming.join("mdre-tauri"), Some(roaming.join("mdre")))
        };
        Ok(Self {
            directory: target,
            previous: old,
        })
    }

    pub fn prepare(&self) -> Result<()> {
        let target = &self.directory;
        let marker = target.join(MARKER);
        // Check even completed migrations. A portable folder or a directory
        // junction may have moved since the copy was originally verified.
        if let Some(old) = &self.previous {
            let a = canonical(old).map_err(|e| e.to_string())?;
            let b = canonical(target).map_err(|e| e.to_string())?;
            if same_or_child(&a, &b)
                || same_or_child(&b, &a)
                || same_file::is_same_file(&a, &b).unwrap_or(false)
            {
                return Err("新旧资料目录不能重叠。".into());
            }
        }
        if let Some(value) = read_json::<Value>(&marker).map_err(|e| e.to_string())? {
            if value["schemaVersion"] != 1 || !value["migrated"].is_boolean() {
                return Err("无法识别现有资料版本。".into());
            }
            return Ok(());
        }
        if let Some(source) = &self.previous
            && looks_legacy(source)?
        {
            if target.try_exists().map_err(|e| e.to_string())? {
                return Err("迁移目标已存在。为保护已有资料，本次没有覆盖任何文件。".into());
            }
            self.migrate(source)
        } else {
            if self.previous.is_some()
                && exists(target)?
                && fs::read_dir(target)
                    .map_err(|e| e.to_string())?
                    .next()
                    .is_some()
            {
                return Err("目标资料目录已有内容且缺少版本标记，未写入任何文件。".into());
            }
            fs::create_dir_all(target).map_err(|e| e.to_string())?;
            write_json(&marker, &json!({"schemaVersion": 1, "migrated": false}))
                .map_err(|e| e.to_string())
        }
    }

    fn migrate(&self, source: &Path) -> Result<()> {
        // Hold all existing Chromium locks exclusively for the duration of the copy.
        // Opening a LevelDB in place would modify its log even when only reading.
        let mut locks = vec![];
        for name in ["Local Storage/leveldb/LOCK", "Session Storage/LOCK"] {
            let path = source.join(name);
            match exclusive_read(&path) {
                Ok(lock) => locks.push(lock),
                Err(e) if e.kind() == ErrorKind::NotFound => {}
                Err(_) => return Err("请先退出旧版 mdRE，再重新打开新版以完成资料迁移。".into()),
            }
        }
        let parent = self
            .directory
            .parent()
            .ok_or("Missing destination parent")?;
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        let stage = parent.join(format!(".mdre-migration-{}", id()));
        fs::create_dir(&stage).map_err(|e| e.to_string())?;
        let result = self.stage(source, &stage);
        if result.is_err() {
            // This directory was created exclusively by this attempt, beside the
            // destination. Never clean up an existing profile after a failed import.
            let _ = fs::remove_dir_all(&stage);
        }
        drop(locks);
        result
    }

    fn stage(&self, source: &Path, stage: &Path) -> Result<()> {
        let manifest = inventory(source)?;
        for relative in manifest.keys() {
            let destination = stage.join(relative);
            if let Some(parent) = destination.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            fs::copy(source.join(relative), &destination).map_err(|e| e.to_string())?;
            if manifest[relative] != file_digest(&destination)? {
                return Err("复制校验失败，旧版资料未更改。".into());
            }
        }
        if inventory(source)? != manifest {
            return Err("旧版资料正在改变，迁移已中止。".into());
        }
        let local = stage.join("Local Storage");
        if local.is_dir() {
            let values = read_web_storage(&local.join("leveldb"))?;
            write_json(&stage.join("browser-settings.json"), &values).map_err(|e| e.to_string())?;
            fs::remove_dir_all(&local).map_err(|e| e.to_string())?;
        }
        let data = stage.join("dataCenter.json");
        if let Some(mut value) = read_json::<Value>(&data).map_err(|e| e.to_string())? {
            if !value.is_object() {
                return Err("Invalid media settings".into());
            }
            for key in ["imageFolderPath", "screenshotFolderPath"] {
                let Some(path) = value[key].as_str().map(PathBuf::from) else {
                    continue;
                };
                let path = canonical(&path).map_err(|e| e.to_string())?;
                for name in ["images", "screenshot"] {
                    let managed = canonical(&source.join(name)).map_err(|e| e.to_string())?;
                    if let Ok(suffix) = path.strip_prefix(managed) {
                        let mut next = self.directory.join(name);
                        if !suffix.as_os_str().is_empty() {
                            next.push(suffix);
                        }
                        value[key] = json!(next);
                    }
                }
            }
            write_json(&data, &value).map_err(|e| e.to_string())?;
        }
        for name in ["preferences.json", "keybindings.json"] {
            if read_json::<Value>(&stage.join(name))
                .map_err(|e| e.to_string())?
                .is_some_and(|v| !v.is_object())
            {
                return Err(format!("Invalid {name}"));
            }
        }
        for relative in manifest.keys().filter(|p| p.starts_with("recovery")) {
            let Some(owner) = relative
                .parent()
                .and_then(Path::file_name)
                .and_then(|s| s.to_str())
            else {
                continue;
            };
            let Some(doc) = relative.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if valid_id(owner) && valid_id(doc) && relative.extension().is_some_and(|e| e == "json")
            {
                Recovery::read(stage, owner, doc)?.ok_or("Missing recovery record")?;
            }
        }
        // Validate all original memberships independently of the user's next startup mode.
        Session::validate_migration(stage)?;
        write_json(
            &stage.join(MARKER),
            &json!({"schemaVersion": 1, "migrated": true}),
        )
        .map_err(|e| e.to_string())?;
        // No writes occur under the source. The target appears in one rename.
        if self.directory.try_exists().map_err(|e| e.to_string())? {
            return Err("The migration target changed".into());
        }
        move_new(stage, &self.directory).map_err(|e| e.to_string())
    }
}

#[cfg(windows)]
fn exclusive_read(path: &Path) -> io::Result<File> {
    use std::os::windows::fs::OpenOptionsExt;
    OpenOptions::new().read(true).share_mode(0).open(path)
}

fn file_digest(path: &Path) -> Result<String> {
    crate::storage::Baseline::inspect(path)
        .map_err(|e| e.to_string())?
        .raw_sha256
        .ok_or_else(|| "Migration source disappeared".into())
}

fn inventory(source: &Path) -> Result<BTreeMap<PathBuf, String>> {
    fn add(dir: &Path, relative: &Path, result: &mut BTreeMap<PathBuf, String>) -> Result<()> {
        let path = dir.join(relative);
        let meta = match fs::symlink_metadata(&path) {
            Ok(v) => v,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(e.to_string()),
        };
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes() & 0x400 != 0 {
                return Err("资料目录包含重解析点，无法安全复制。".into());
            }
        }
        if meta.is_dir() {
            for entry in fs::read_dir(&path).map_err(|e| e.to_string())? {
                let name = entry.map_err(|e| e.to_string())?.file_name();
                if relative == Path::new("Local Storage/leveldb")
                    && matches!(name.to_str(), Some("LOCK" | "LOG" | "LOG.old"))
                {
                    continue;
                }
                add(dir, &relative.join(name), result)?;
            }
        } else if meta.is_file() {
            result.insert(relative.to_owned(), file_digest(&path)?);
        }
        Ok(())
    }
    let mut result = BTreeMap::new();
    for name in OLD_FILES.iter().chain(OLD_DIRECTORIES) {
        add(source, Path::new(name), &mut result)?;
    }
    if exists(&source.join("Local Storage/leveldb/CURRENT"))? {
        add(source, Path::new("Local Storage/leveldb"), &mut result)?;
    }
    Ok(result)
}

fn chromium_string(bytes: &[u8]) -> Option<String> {
    let (encoding, data) = bytes.split_first()?;
    match encoding {
        1 => Some(data.iter().map(|&b| char::from(b)).collect()),
        0 if data.len().is_multiple_of(2) => {
            let units = data
                .as_chunks::<2>()
                .0
                .iter()
                .map(|&word| u16::from_le_bytes(word))
                .collect::<Vec<_>>();
            String::from_utf16(&units).ok()
        }
        _ => None,
    }
}

fn read_web_storage(dir: &Path) -> Result<Value> {
    let options = Options {
        create_if_missing: false,
        paranoid_checks: true,
        ..Options::default()
    };
    let mut db = DB::open(dir, options).map_err(|e| e.to_string())?;
    let mut iter = db.new_iter().map_err(|e| e.to_string())?;
    let mut result = json!({});
    while let Some((key, raw)) = iter.next() {
        let Some(pos) = key.iter().position(|b| *b == 0) else {
            continue;
        };
        if &key[..pos] != b"_file://" {
            continue;
        }
        let Some(name) = chromium_string(&key[pos + 1..]) else {
            continue;
        };
        if matches!(
            name.as_str(),
            "export-settings" | "document-statistics-metric"
        ) {
            result[&name] = Value::String(chromium_string(&raw).ok_or("Invalid local setting")?);
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_only_missing_files_are_filtered_regardless_of_option_order() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir
            .path()
            .join("not created.md")
            .to_string_lossy()
            .into_owned();
        let flag = "--read-only".to_owned();
        for args in [[missing.clone(), flag.clone()], [flag, missing.clone()]] {
            let cli = OptionsCli::parse(args).unwrap();
            assert!(cli.read_only && cli.paths.is_empty());
        }
        assert_eq!(OptionsCli::parse([missing]).unwrap().paths.len(), 1);
    }

    #[test]
    fn explicit_legacy_preferences_stay_read_only_even_after_source_is_archived() {
        let root = tempfile::tempdir().unwrap();
        let old = root.path().join("旧资料");
        fs::create_dir(&old).unwrap();
        let pref = old.join("preferences.json");
        let original = br#"{"fontSize":20}"#;
        fs::write(&pref, original).unwrap();
        let profile = Profile::resolve(Some(&old.join(""))).unwrap();
        assert_eq!(profile.directory, root.path().join("旧资料-tauri"));
        profile.prepare().unwrap();
        let next = profile.directory.join("preferences.json");
        assert_eq!(fs::read(&next).unwrap(), original);
        fs::write(&next, br#"{"fontSize":16}"#).unwrap();
        assert_eq!(fs::read(&pref).unwrap(), original);
        fs::rename(&old, root.path().join("archived")).unwrap();
        let resumed = Profile::resolve(Some(&old)).unwrap();
        assert_eq!(resumed.directory, profile.directory);
        resumed.prepare().unwrap();
        assert!(!old.exists());
        fs::create_dir(&old).unwrap();
        let reopened = Profile::resolve(Some(&old)).unwrap();
        assert_eq!(reopened.directory, profile.directory);
        reopened.prepare().unwrap();
        assert!(fs::read_dir(&old).unwrap().next().is_none());
        assert_eq!(fs::read(&next).unwrap(), br#"{"fontSize":16}"#);
    }

    #[test]
    fn explicit_empty_directory_is_stable_after_settings_are_written() {
        let root = tempfile::tempdir().unwrap();
        let data = root.path().join("profile");
        let profile = Profile::resolve(Some(&data)).unwrap();
        profile.prepare().unwrap();
        fs::write(data.join("preferences.json"), "{}").unwrap();
        assert_eq!(Profile::resolve(Some(&data)).unwrap().directory, data);
    }

    #[test]
    fn unmarked_content_and_post_migration_overlap_are_never_adopted() {
        let root = tempfile::tempdir().unwrap();
        let old = root.path().join("legacy");
        let target = root.path().join("new");
        let mut profile = Profile {
            directory: target.clone(),
            previous: Some(old.clone()),
        };
        fs::create_dir_all(&target).unwrap();
        let file = target.join("preferences.json");
        fs::write(&file, b"{}").unwrap();
        assert!(profile.prepare().is_err());
        assert!(!target.join(MARKER).exists());
        assert_eq!(fs::read(&file).unwrap(), b"{}");
        write_json(
            &target.join(MARKER),
            &json!({"schemaVersion": 1, "migrated": true}),
        )
        .unwrap();
        profile.prepare().unwrap();
        profile.previous = Some(target.clone());
        assert!(profile.prepare().is_err());
        profile.previous = Some(target.join("nested"));
        assert!(profile.prepare().is_err());
        assert_eq!(fs::read(file).unwrap(), b"{}");
    }

    #[test]
    fn managed_media_migrates_once_and_external_directories_stay_external() {
        let root = tempfile::tempdir().unwrap();
        let old = root.path().join("legacy");
        let new = root.path().join("native");
        fs::create_dir_all(old.join("images")).unwrap();
        let external = root.path().join("other");
        fs::create_dir(&external).unwrap();
        fs::write(old.join("images/图片.png"), b"original").unwrap();
        write_json(
            &old.join("dataCenter.json"),
            &json!({
                "imageFolderPath": old.join("images"), "screenshotFolderPath": external,
            }),
        )
        .unwrap();
        let before = inventory(&old).unwrap();
        let profile = Profile {
            directory: new.clone(),
            previous: Some(old.clone()),
        };
        profile.prepare().unwrap();
        let media = read_json::<Value>(&new.join("dataCenter.json"))
            .unwrap()
            .unwrap();
        assert_eq!(media["imageFolderPath"], json!(new.join("images")));
        assert_eq!(media["screenshotFolderPath"], json!(external));
        fs::write(new.join("images/图片.png"), b"new").unwrap();
        profile.prepare().unwrap();
        assert_eq!(fs::read(new.join("images/图片.png")).unwrap(), b"new");
        assert_eq!(before, inventory(&old).unwrap());
    }

    #[test]
    fn overlapping_directories_corruption_and_in_use_profiles_fail_without_activation() {
        let root = tempfile::tempdir().unwrap();
        let old = root.path().join("legacy");
        fs::create_dir_all(old.join("state")).unwrap();
        fs::write(old.join("state/application-state.json"), b"{").unwrap();
        for target in [&old, &old.join("nested"), &root.path().join("new")] {
            let profile = Profile {
                directory: target.to_owned(),
                previous: Some(old.clone()),
            };
            assert!(profile.prepare().is_err());
            assert!(!target.join(MARKER).exists());
        }
        fs::create_dir_all(old.join("Session Storage")).unwrap();
        let path = old.join("Session Storage/LOCK");
        fs::write(&path, b"").unwrap();
        let _guard = exclusive_read(&path).unwrap();
        let profile = Profile {
            directory: root.path().join("new"),
            previous: Some(old),
        };
        assert!(profile.prepare().unwrap_err().contains("退出"));
        assert!(!profile.directory.exists());
    }

    #[test]
    fn reads_only_the_two_local_editor_values_from_a_duplicate_database() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("db");
        {
            let mut db = DB::open(&db_path, Options::default()).unwrap();
            db.put(b"_file://\x00\x01document-statistics-metric", b"\x01all")
                .unwrap();
            let mut wide = vec![0u8];
            wide.extend(r#"{"paper":"测试"}"#.encode_utf16().flat_map(u16::to_le_bytes));
            db.put(b"_file://\x00\x01export-settings", &wide).unwrap();
            db.put(b"_https://example.org\x00\x01export-settings", b"\x01other")
                .unwrap();
            db.put(b"_file://\x00\x01ignored", b"\x01unrelated")
                .unwrap();
            db.flush().unwrap();
        }
        let values = read_web_storage(&db_path).unwrap();
        assert_eq!(
            values,
            json!({"document-statistics-metric": "all", "export-settings": "{\"paper\":\"测试\"}"})
        );
    }
}
