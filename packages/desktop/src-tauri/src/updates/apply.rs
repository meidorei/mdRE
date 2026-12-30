use super::{
    diagnostics,
    feed::{self, Envelope, PUBLIC, VERSION, hash},
};
use mdre::storage::{digest, read_json};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs::{self, File, OpenOptions},
    io::{self, Error, Write},
    os::windows::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    process::Command,
    thread,
    time::Duration,
};
use windows::Win32::{
    Foundation::{CloseHandle, ERROR_INVALID_PARAMETER, WAIT_OBJECT_0, WAIT_TIMEOUT},
    System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject},
};

pub const MANIFEST: &str = "resources/mdre-package.json";

#[derive(Deserialize, Serialize)]
pub struct Plan {
    pub envelope: Envelope,
    pub restart: bool,
    pub profile: Option<PathBuf>,
    #[serde(default)]
    pub parent_pid: Option<u32>,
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

fn at<'a>(operation: &'static str, file: &'a str) -> impl FnOnce(Error) -> Error + 'a {
    move |error| Error::new(error.kind(), format!("{operation} {file}: {error}"))
}

fn help_document(name: &str) -> bool {
    matches!(
        name,
        "resources/docs/user/README.md" | "resources/docs/user/MARKDOWN_SYNTAX.md"
    )
}

fn wait_for_exit(pid: u32, timeout_ms: u32) -> io::Result<()> {
    // SAFETY: request only the right to wait. Close our handle on every outcome.
    let handle = match unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, pid) } {
        Ok(handle) => handle,
        Err(e) => {
            let code = e.code().0 & 0xffff;
            // The original process will usually have exited during extraction.
            if code == ERROR_INVALID_PARAMETER.0 as i32 {
                return Ok(());
            }
            return Err(Error::from_raw_os_error(code));
        }
    };
    let outcome = unsafe { WaitForSingleObject(handle, timeout_ms) };
    let error = Error::last_os_error();
    let _ = unsafe { CloseHandle(handle) };
    match outcome {
        WAIT_OBJECT_0 => Ok(()),
        WAIT_TIMEOUT => Err(Error::new(
            io::ErrorKind::TimedOut,
            "previous process still running",
        )),
        _ => Err(error),
    }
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
) -> io::Result<Option<PathBuf>> {
    let read_manifest = |dir: &Path| child(dir, MANIFEST).and_then(fs::read);
    let old_bytes = read_manifest(root).map_err(at("read installed", MANIFEST))?;
    let old = package(&old_bytes).map_err(at("parse installed", MANIFEST))?;
    let bytes = read_manifest(source).map_err(at("read incoming", MANIFEST))?;
    require(digest(&bytes) == expected).map_err(at("verify signed hash", MANIFEST))?;
    let mut new = package(&bytes).map_err(at("parse incoming", MANIFEST))?;
    require(new.version == version && feed::newer(version, &old.version).unwrap_or(false))
        .map_err(at("verify upgrade version", MANIFEST))?;
    let work = tempfile::Builder::new()
        .prefix("replace-")
        .tempdir_in(stage)
        .map_err(at("create", "replacement directory"))?;
    let mut saved_help: Option<tempfile::TempDir> = None;
    let mut changes = Vec::new();
    new.files.insert(MANIFEST.into(), expected.into());
    for (name, checksum) in &new.files {
        let target = child(root, name).map_err(at("validate path", name))?;
        let backup = if target.try_exists().map_err(at("inspect", name))? {
            let current = File::open(&target)
                .and_then(hash)
                .map_err(at("read installed", name))?;
            if current == *checksum {
                continue;
            }
            if name == MANIFEST {
                require(current == digest(&old_bytes))
                    .map_err(at("changed during update", name))?;
            } else if old.files.get(name) != Some(&current) {
                // Only the two shipped editable examples may diverge. Never replace
                // an untracked file or relax verification for executable resources.
                if !help_document(name) || !old.files.contains_key(name) {
                    return Err(Error::other(format!("local modification: {name}")));
                }
                if saved_help.is_none() {
                    saved_help = Some(
                        tempfile::Builder::new()
                            .prefix("mdre-help-backup-")
                            .tempdir_in(root)
                            .map_err(at("create backup for", name))?,
                    );
                }
                let copy = saved_help
                    .as_ref()
                    .unwrap()
                    .path()
                    .join(target.file_name().unwrap());
                let mut file = File::create_new(&copy).map_err(at("create backup", name))?;
                let mut input = File::open(&target).map_err(at("read backup source", name))?;
                io::copy(&mut input, &mut file)
                    .and_then(|_| file.sync_all())
                    .map_err(at("write backup", name))?;
                let copied = File::open(&copy)
                    .and_then(hash)
                    .map_err(at("read backup", name))?;
                require(copied == current).map_err(at("verify backup", name))?;
            }
            Some((work.path().join(format!("old-{}", changes.len())), current))
        } else {
            None
        };
        let staged = work.path().join(format!("new-{}", changes.len()));
        let input = child(source, name).map_err(at("validate incoming path", name))?;
        fs::copy(input, &staged).map_err(at("stage", name))?;
        let staged_hash = File::open(&staged)
            .and_then(hash)
            .map_err(at("read staged", name))?;
        require(staged_hash == *checksum).map_err(at("verify incoming hash", name))?;
        changes.push((name, target, staged, backup));
    }
    // A closed executable doubles as the last-instance check. Delay making
    // the new executable visible until the other resources have been replaced.
    let exe = root.join("mdre.exe");
    changes.sort_by_key(|(_, target, _, _)| *target == exe);
    let mut count = 0;
    let result = (|| -> io::Result<()> {
        for (name, target, staged, backup) in &changes {
            fs::create_dir_all(target.parent().unwrap()).map_err(at("create parent", name))?;
            if let Some((path, _)) = backup {
                mdre::storage::move_new(target, path).map_err(at("move original", name))?;
            }
            count += 1;
            // A user edit may have landed while other resources were staged.
            if let Some((path, original)) = backup {
                let moved = File::open(path)
                    .and_then(hash)
                    .map_err(at("read original", name))?;
                require(moved == *original).map_err(at("changed during update", name))?;
            }
            mdre::storage::move_new(staged, target).map_err(at("install", name))?;
        }
        Ok(())
    })();
    if let Err(error) = result {
        let mut failures = Vec::new();
        for (name, target, staged, backup) in changes[..count].iter().rev() {
            if !staged.exists()
                && let Err(e) = mdre::storage::move_new(target, staged)
            {
                failures.push(format!("remove replacement {name}: {e}"));
            }
            if let Some((path, _)) = backup
                && let Err(e) = mdre::storage::move_new(path, target)
            {
                failures.push(format!("restore {name}: {e}"));
            }
        }
        if !failures.is_empty() {
            let kept = work.keep();
            return Err(Error::other(format!(
                "{error}; rollback incomplete in {}: {}",
                kept.file_name().unwrap().to_string_lossy(),
                failures.join(", ")
            )));
        }
        return Err(Error::new(
            error.kind(),
            format!("{error}; rollback complete"),
        ));
    }
    Ok(saved_help.map(|dir| dir.keep()))
}

pub fn apply(stage: &Path) -> io::Result<()> {
    require(fs::symlink_metadata(stage)?.file_attributes() & 0x400 == 0)?;
    let stage = dunce::canonicalize(stage)?;
    let id = stage
        .file_name()
        .and_then(|v| v.to_str())
        .and_then(|s| s.strip_prefix(".mdre-update-"))
        .and_then(|s| uuid::Uuid::parse_str(s).ok())
        .ok_or_else(|| Error::other("Invalid stage"))?;
    let root = stage.parent().ok_or_else(|| Error::other("Invalid root"))?;
    require(root.join(stage_name(id)) == stage)?;
    let (mut restart, backup) = install(root, &stage).inspect_err(|error| {
        diagnostics::report(&stage, format_args!("update {id} failed: {error}"));
    })?;
    // The new host can collect the result as soon as it starts.
    let mut message = format!("update {id} installed");
    if let Some(dir) = backup {
        message.push_str("; modified help saved in ");
        message.push_str(&dir.file_name().unwrap().to_string_lossy());
    }
    let report = diagnostics::report(&stage, message);
    if let Err(error) = restart.spawn() {
        let error = at("restart", "mdre.exe")(error);
        if let Some(mut file) = report {
            let _ = writeln!(file, "{error}");
        }
        return Err(error);
    }
    Ok(())
}

fn install(root: &Path, stage: &Path) -> io::Result<(Command, Option<PathBuf>)> {
    let plan = read_json::<Plan>(&stage.join("plan.json"))
        .map_err(at("read", "plan.json"))?
        .ok_or_else(|| Error::other("Missing plan.json"))?;
    if !plan.restart {
        return Err(Error::other("installation requires an explicit restart"));
    }
    let info = plan
        .envelope
        .verify(PUBLIC)
        .map_err(Error::other)
        .map_err(at("verify", "plan.json"))?;
    require(info.version == VERSION).map_err(at("verify version", "plan.json"))?;
    let current = std::env::current_exe()?;
    let source = current.parent().unwrap();
    let target = child(root, "mdre.exe").map_err(at("validate", "mdre.exe"))?;
    require(!same_file::is_same_file(&current, &target).map_err(at("compare", "mdre.exe"))?)?;
    if let Some(pid) = plan.parent_pid {
        wait_for_exit(pid, 30_000).map_err(at("wait for exit", "mdre.exe"))?;
    }
    // Older restart plans lack a PID. Also check for another instance or a
    // transient file lock after the original process exits.
    for attempt in 0..=150 {
        match OpenOptions::new().write(true).share_mode(0).open(&target) {
            Ok(_) => break,
            Err(e) if attempt == 150 => return Err(at("wait for exclusive access", "mdre.exe")(e)),
            Err(_) => thread::sleep(Duration::from_millis(100)),
        }
    }
    let backup = replace(root, source, stage, &info.package_hash, VERSION)?;
    let mut cmd = Command::new(&target);
    if let Some(profile) = plan.profile {
        cmd.arg("--user-data-dir").arg(profile);
    }
    cmd.current_dir(root);
    Ok((cmd, backup))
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

    const HELP: [&str; 2] = [
        "resources/docs/user/MARKDOWN_SYNTAX.md",
        "resources/docs/user/README.md",
    ];

    fn with_help(root: &Path, version: &str) -> String {
        fixture(root, version);
        let manifest = root.join(MANIFEST);
        let mut package = read_json::<serde_json::Value>(&manifest).unwrap().unwrap();
        fs::create_dir_all(root.join("resources/docs/user")).unwrap();
        for name in HELP {
            fs::write(root.join(name), version).unwrap();
            package["files"][name] = json!(digest(version));
        }
        let bytes = serde_json::to_vec(&package).unwrap();
        fs::write(manifest, &bytes).unwrap();
        digest(&bytes)
    }

    #[test]
    fn preserves_edited_guides_before_installing_verified_help() {
        let tree = tempfile::tempdir().unwrap();
        let root = tree.path().join("旧版");
        let source = tree.path().join("new");
        with_help(&root, "1.0.0");
        let sha = with_help(&source, "2.0.0");
        let edits = ["| 表格 |\r\n| ---- |\r\n", "my annotated guide"];
        for (name, edit) in HELP.into_iter().zip(edits) {
            fs::write(root.join(name), edit).unwrap();
        }
        let backup = replace(&root, &source, tree.path(), &sha, "2.0.0")
            .unwrap()
            .unwrap();
        assert_eq!(backup.parent(), Some(root.as_path()));
        for (name, edit) in HELP.into_iter().zip(edits) {
            let saved = backup.join(Path::new(name).file_name().unwrap());
            assert_eq!(fs::read(saved).unwrap(), edit.as_bytes());
            assert_eq!(fs::read(root.join(name)).unwrap(), b"2.0.0");
        }
        assert_eq!(digest(fs::read(root.join(MANIFEST)).unwrap()), sha);
    }

    #[test]
    fn neither_untracked_guides_nor_tampered_incoming_help_are_accepted() {
        let tree = tempfile::tempdir().unwrap();
        let root = tree.path().join("old");
        let source = tree.path().join("new");
        fixture(&root, "1.0.0");
        let sha = with_help(&source, "2.0.0");
        let update = || replace(&root, &source, tree.path(), &sha, "2.0.0");
        fs::create_dir_all(root.join("resources/docs/user")).unwrap();
        let guide = root.join(HELP[0]);
        fs::write(&guide, "private").unwrap();
        assert!(update().unwrap_err().to_string().contains(HELP[0]));
        assert_eq!(fs::read(&guide).unwrap(), b"private");
        with_help(&root, "1.0.0");
        fs::write(&guide, "annotations").unwrap();
        fs::write(source.join(HELP[0]), "tampered").unwrap();
        let error = update().unwrap_err().to_string();
        assert!(error.contains("verify incoming hash") && error.contains(HELP[0]));
        assert_eq!(fs::read(guide).unwrap(), b"annotations");
        assert_eq!(fs::read(root.join("mdre.exe")).unwrap(), b"1.0.0");
    }

    #[test]
    fn refuses_exit_only_plans_and_records_the_failure() {
        let tree = tempfile::tempdir().unwrap();
        let stage = tree.path().join(stage_name(uuid::Uuid::new_v4()));
        fs::create_dir(&stage).unwrap();
        let plan = json!({"restart": false, "envelope": feed::signed_setup().1});
        fs::write(stage.join("plan.json"), plan.to_string()).unwrap();
        assert!(apply(&stage).is_err());
        let report = fs::read_to_string(stage.join(diagnostics::REPORT)).unwrap();
        assert!(report.contains("requires an explicit restart"));
        assert!(!report.contains("signature"));
    }

    #[test]
    fn a_running_parent_is_not_mistaken_for_an_exited_process() {
        let error = wait_for_exit(std::process::id(), 0).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::TimedOut);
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
        let old = with_help(&root, "1.0.0");
        let sha = with_help(&source, "2.0.0");
        fs::write(root.join(HELP[0]), "local table").unwrap();
        let _lock = OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(root.join("mdre.exe"))
            .unwrap();
        let error = replace(&root, &source, tree.path(), &sha, "2.0.0")
            .unwrap_err()
            .to_string();
        assert!(
            error.contains("move original mdre.exe") && error.contains("os error"),
            "{error}"
        );
        assert!(error.contains("rollback complete"));
        assert_eq!(fs::read(root.join(HELP[0])).unwrap(), b"local table");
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
