use super::feed::{self, Envelope, PUBLIC, VERSION, hash};
use mdre::storage::{digest, read_json};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs::{self, File, OpenOptions},
    io::{self, Error},
    os::windows::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    process::Command,
    thread,
    time::Duration,
};

pub const MANIFEST: &str = "resources/mdre-package.json";

#[derive(Deserialize, Serialize)]
pub struct Plan {
    pub envelope: Envelope,
    pub restart: bool,
    pub profile: Option<PathBuf>,
}

#[derive(Deserialize)]
struct Package {
    version: String,
    arch: String,
    files: BTreeMap<String, String>,
}

pub fn stage_name(id: uuid::Uuid) -> String {
    format!(".mdre-update-{id}")
}

fn require(condition: bool) -> io::Result<()> {
    condition
        .then_some(())
        .ok_or_else(|| Error::other("Invalid update target"))
}

// The extraction directory belongs to NSIS. No filename or destination is taken
// from a WebView or a GitHub URL. Reparse points can leave the application tree.
fn child(root: &Path, name: &str) -> io::Result<PathBuf> {
    require(matches!(name, "mdre.exe" | "WebView2Loader.dll") || name.starts_with("resources/"))?;
    let mut path = root.to_owned();
    for component in name.split('/') {
        require(
            !component.is_empty()
                && !component.ends_with(['.', ' '])
                && !component.contains(['\\', ':', '\0']),
        )?;
        path.push(component);
        match fs::symlink_metadata(&path) {
            Ok(m) => require(m.file_attributes() & 0x400 == 0)?,
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
    }
    Ok(path)
}

fn package(bytes: &[u8]) -> io::Result<Package> {
    let p: Package = serde_json::from_slice(bytes)?;
    require(
        p.arch == "x64" && p.files.contains_key("mdre.exe") && !p.files.contains_key(MANIFEST),
    )?;
    Ok(p)
}

pub fn installed(root: &Path) -> bool {
    child(root, MANIFEST)
        .and_then(fs::read)
        .and_then(|bytes| package(&bytes))
        .is_ok_and(|p| p.version == VERSION)
}

// Copy everything first. Rename on the destination volume and keep the old
// files until the entire change, including the package manifest, commits.
fn replace(
    root: &Path,
    source: &Path,
    stage: &Path,
    expected: &str,
    version: &str,
) -> io::Result<()> {
    let old_bytes = fs::read(child(root, MANIFEST)?)?;
    let old = package(&old_bytes)?;
    let bytes = fs::read(child(source, MANIFEST)?)?;
    require(digest(&bytes) == expected)?;
    let mut new = package(&bytes)?;
    require(new.version == version && feed::newer(version, &old.version).unwrap_or(false))?;
    let work = tempfile::Builder::new()
        .prefix("replace-")
        .tempdir_in(stage)?;
    let mut changes = Vec::new();
    new.files.insert(MANIFEST.into(), expected.into());
    for (name, checksum) in &new.files {
        let target = child(root, name)?;
        let exists = target.try_exists()?;
        if exists {
            let current = hash(File::open(&target)?)?;
            if current == *checksum {
                continue;
            }
            if name == MANIFEST {
                require(current == digest(&old_bytes))?;
            } else {
                require(old.files.get(name) == Some(&current))?;
            }
        }
        let staged = work.path().join(format!("new-{}", changes.len()));
        fs::copy(child(source, name)?, &staged)?;
        require(hash(File::open(&staged)?)? == *checksum)?;
        let backup = exists.then(|| {
            let original = if name == MANIFEST {
                digest(&old_bytes)
            } else {
                old.files[name].clone()
            };
            (work.path().join(format!("old-{}", changes.len())), original)
        });
        changes.push((target, staged, backup));
    }
    // A closed executable doubles as the last-instance check. Delay making
    // the new executable visible until the other resources have been replaced.
    let exe = root.join("mdre.exe");
    changes.sort_by_key(|(target, _, _)| *target == exe);
    let mut count = 0;
    let result = (|| -> io::Result<()> {
        for (target, staged, backup) in &changes {
            fs::create_dir_all(target.parent().unwrap())?;
            if let Some((path, _)) = backup {
                fs::rename(target, path)?;
            }
            count += 1;
            // A user edit may have landed while other resources were staged.
            if let Some((path, original)) = backup {
                require(hash(File::open(path)?)? == *original)?;
            }
            mdre::storage::move_new(staged, target)?;
        }
        Ok(())
    })();
    if result.is_err() {
        let mut restored = true;
        for (target, staged, backup) in changes[..count].iter().rev() {
            if !staged.exists() {
                restored &= fs::rename(target, staged).is_ok();
            }
            if let Some((path, _)) = backup {
                restored &= mdre::storage::move_new(path, target).is_ok();
            }
        }
        if !restored {
            let _ = work.keep();
        }
    }
    result
}

pub fn apply(stage: &Path) -> io::Result<()> {
    let stage = dunce::canonicalize(stage)?;
    let id = stage
        .file_name()
        .and_then(|v| v.to_str())
        .and_then(|s| s.strip_prefix(".mdre-update-"))
        .and_then(|s| uuid::Uuid::parse_str(s).ok())
        .ok_or_else(|| Error::other("Invalid stage"))?;
    let root = stage.parent().ok_or_else(|| Error::other("Invalid root"))?;
    require(root.join(stage_name(id)) == stage)?;
    let plan =
        read_json::<Plan>(&stage.join("plan.json"))?.ok_or_else(|| Error::other("Missing plan"))?;
    let info = plan.envelope.verify(PUBLIC).map_err(Error::other)?;
    require(info.version == VERSION)?;
    let current = std::env::current_exe()?;
    let source = current.parent().unwrap();
    let target = child(root, "mdre.exe")?;
    require(!same_file::is_same_file(&current, &target)?)?;
    for _ in 0..150 {
        if OpenOptions::new()
            .write(true)
            .share_mode(0)
            .open(&target)
            .is_ok()
        {
            replace(root, source, &stage, &info.package_hash, VERSION)?;
            if plan.restart {
                let mut cmd = Command::new(&target);
                if let Some(profile) = plan.profile {
                    cmd.arg("--user-data-dir").arg(profile);
                }
                cmd.current_dir(root).spawn()?;
            }
            return Ok(());
        }
        thread::sleep(Duration::from_millis(100));
    }
    Err(Error::other("mdRE is in use"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture(root: &Path, version: &str) -> String {
        fs::create_dir_all(root.join("resources")).unwrap();
        fs::write(root.join("mdre.exe"), version).unwrap();
        fs::write(root.join("resources/a.txt"), version).unwrap();
        let package = json!({
            "version":version, "arch":"x64", "files": {
                "mdre.exe": digest(version), "resources/a.txt": digest(version)
            }
        })
        .to_string();
        fs::write(root.join(MANIFEST), &package).unwrap();
        digest(&package)
    }

    #[test]
    fn replaces_only_managed_files_and_refuses_replay() {
        let tree = tempfile::tempdir().unwrap();
        let root = tree.path().join("便携 mdRE");
        let source = tree.path().join("new");
        let stage = root.join(stage_name(uuid::Uuid::new_v4()));
        fixture(&root, "1.0.0");
        fs::create_dir(&stage).unwrap();
        let sha = fixture(&source, "2.0.0");
        fs::write(root.join("notes.md"), "keep").unwrap();
        fs::write(root.join("resources/extra"), "extra").unwrap();
        replace(&root, &source, &stage, &sha, "2.0.0").unwrap();
        assert_eq!(fs::read(root.join("notes.md")).unwrap(), b"keep");
        assert_eq!(fs::read(root.join("resources/extra")).unwrap(), b"extra");
        assert_eq!(fs::read(root.join("mdre.exe")).unwrap(), b"2.0.0");
        assert_eq!(digest(fs::read(root.join(MANIFEST)).unwrap()), sha);
        assert!(replace(&root, &source, &stage, &sha, "2.0.0").is_err());
    }

    #[test]
    fn never_overwrites_local_edits_or_accepts_tampered_files() {
        let tree = tempfile::tempdir().unwrap();
        let root = tree.path().join("old");
        let source = tree.path().join("new");
        let old = fixture(&root, "1.0.0");
        let sha = fixture(&source, "2.0.0");
        let update = || replace(&root, &source, tree.path(), &sha, "2.0.0");
        fs::write(root.join("resources/a.txt"), "user").unwrap();
        assert!(update().is_err());
        assert_eq!(fs::read(root.join("resources/a.txt")).unwrap(), b"user");
        fixture(&root, "1.0.0");
        fs::write(source.join("mdre.exe"), "tampered").unwrap();
        assert!(update().is_err());
        fs::write(source.join(MANIFEST), "{}").unwrap();
        assert!(update().is_err());
        assert_eq!(digest(fs::read(root.join(MANIFEST)).unwrap()), old);
        assert_eq!(fs::read(root.join("mdre.exe")).unwrap(), b"1.0.0");
    }

    #[test]
    fn locked_executable_rolls_back_already_replaced_resources() {
        let tree = tempfile::tempdir().unwrap();
        let root = tree.path().join("old");
        let source = tree.path().join("new");
        let old = fixture(&root, "1.0.0");
        let sha = fixture(&source, "2.0.0");
        let _lock = OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(root.join("mdre.exe"))
            .unwrap();
        assert!(replace(&root, &source, tree.path(), &sha, "2.0.0").is_err());
        assert_eq!(digest(fs::read(root.join(MANIFEST)).unwrap()), old);
        assert_eq!(fs::read(root.join("resources/a.txt")).unwrap(), b"1.0.0");
    }

    #[test]
    fn rejects_paths_outside_program_and_resources() {
        let tree = tempfile::tempdir().unwrap();
        for name in [
            "../mdre.exe",
            "settings.json",
            "resources/.. /secret",
            "resources/../../user",
            "resources/sub\\..\\user",
            "resources/foo:bar",
            "C:/x",
        ] {
            assert!(child(tree.path(), name).is_err(), "{name}");
        }
    }
}
