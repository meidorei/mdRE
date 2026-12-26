use crate::{
    desktop::{Host, lock},
    lifecycle::save_dialog,
};
use mdre::{
    documents::Resource,
    storage::{Baseline, Location, Result, move_checked, move_new},
};
use serde_json::{Value, json};
use std::{
    fs, io,
    os::windows::{
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawHandle,
    },
    path::{Path, PathBuf},
};
use tauri::WebviewWindow;
use windows::Win32::{
    Foundation::HANDLE,
    Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, FILE_FLAG_BACKUP_SEMANTICS, GetFileInformationByHandle,
    },
};

#[derive(PartialEq, Debug)]
struct Identity(u32, u32, u32);

fn identity(path: &Path) -> io::Result<Identity> {
    let file = fs::OpenOptions::new()
        .access_mode(0)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0)
        .open(path)?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: file owns the live handle and Windows writes just this structure.
    unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info) }?;
    Ok(Identity(
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
    ))
}

#[derive(PartialEq, Debug)]
struct Prepared {
    source: PathBuf,
    destination: PathBuf,
    directory: bool,
    identity: Identity,
}

fn io_key(error: io::Error) -> String {
    match error.kind() {
        io::ErrorKind::NotFound => "sideBar.move.missing".into(),
        io::ErrorKind::PermissionDenied => "sideBar.move.permission".into(),
        io::ErrorKind::AlreadyExists => "sideBar.move.conflict".into(),
        io::ErrorKind::CrossesDevices => "sideBar.move.crossDevice".into(),
        _ => error.to_string(),
    }
}

const INVALID: &str = "sideBar.move.invalidTarget";

fn prepare(root: &Path, source: &Path, target: &Path) -> Result<Prepared> {
    if !root.is_absolute() || !source.is_absolute() || !target.is_absolute() {
        return Err(INVALID.into());
    }
    let real = dunce::canonicalize(root).map_err(io_key)?;
    let from = dunce::canonicalize(source).map_err(io_key)?;
    let to = dunce::canonicalize(target).map_err(io_key)?;
    let metadata = source.symlink_metadata().map_err(io_key)?;
    let target_link = target.symlink_metadata().map_err(io_key)?.file_attributes() & 0x400 != 0;
    if from == real
        || !from.starts_with(&real)
        || !to.starts_with(&real)
        || source.strip_prefix(root).ok() != from.strip_prefix(&real).ok()
        || target.strip_prefix(root).ok() != to.strip_prefix(&real).ok()
        || metadata.file_attributes() & 0x400 != 0
        || target_link && target != root
        || !to.is_dir()
        || to.starts_with(&from)
        || from.parent() == Some(&to)
        || !(metadata.is_file() || metadata.is_dir())
    {
        return Err(INVALID.into());
    }
    let file_id = identity(&from).map_err(io_key)?;
    if file_id.0 != identity(&to).map_err(io_key)?.0 {
        return Err("sideBar.move.crossDevice".into());
    }
    let destination = to.join(source.file_name().ok_or(INVALID)?);
    match destination.symlink_metadata() {
        Ok(_) => return Err("sideBar.move.conflict".into()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => (),
        Err(e) => return Err(io_key(e)),
    }
    Ok(Prepared {
        source: from,
        destination,
        directory: metadata.is_dir(),
        identity: file_id,
    })
}

fn relocate(path: &Path, source: &Location, dest: &Path) -> Option<PathBuf> {
    let suffix = path
        .strip_prefix(&source.path)
        .or_else(|_| path.strip_prefix(&source.canonical_path))
        .ok()?;
    if suffix.as_os_str().is_empty() {
        Some(dest.to_owned())
    } else {
        Some(dest.join(suffix))
    }
}

impl Host {
    fn validate_move(&self, label: &str, request: &Value) -> Result<Prepared> {
        let key = request["rootKey"].as_str().ok_or(INVALID)?;
        let source = Path::new(request["source"].as_str().ok_or(INVALID)?);
        let target = Path::new(request["targetDirectory"].as_str().ok_or(INVALID)?);
        let root = lock(&self.projects)
            .get(label)
            .and_then(|p| {
                p.roots
                    .iter()
                    .find(|r| r.key == Path::new(key) && r.status == "ready")
                    .map(|r| r.pathname.clone())
            })
            .ok_or(INVALID)?;
        let prepared = prepare(&root, source, target)?;
        for (owner, editor) in &self.session().windows {
            for loc in editor.docs.iter().filter_map(|d| d.snapshot.location()) {
                if owner != label && loc.canonical_path.starts_with(&prepared.source) {
                    return Err("sideBar.move.openElsewhere".into());
                }
                if loc.canonical_path.starts_with(&prepared.destination) {
                    return Err("sideBar.move.destinationOpen".into());
                }
            }
        }
        Ok(prepared)
    }

    pub fn sidebar_move(&self, window: &WebviewWindow, request: &Value) -> Value {
        let result = (|| -> Result<Value> {
            let _op = lock(&self.operations);
            let label = window.label();
            let prepared = self.validate_move(label, request)?;
            let source = Path::new(request["source"].as_str().ok_or(INVALID)?);
            let (title, message, mut detail, button) = {
                let settings = self.settings();
                (
                    settings.t("sideBar.move.title"),
                    settings.t("sideBar.move.question").replace(
                        "{name}",
                        &source.file_name().ok_or(INVALID)?.to_string_lossy(),
                    ),
                    settings
                        .t("sideBar.move.detail")
                        .replace("{source}", &source.to_string_lossy())
                        .replace("{destination}", &prepared.destination.to_string_lossy()),
                    settings.t("sideBar.move.confirm"),
                )
            };
            if prepared.directory {
                detail.push('\n');
                detail.push_str(&self.settings().t("sideBar.move.directoryContents"));
            }
            let confirm = || self.confirm_action(window, &title, &message, &detail, &button);
            #[cfg(all(debug_assertions, feature = "parity-tests"))]
            let confirm = || {
                crate::test_dialogs::confirm_move(
                    &self.directory,
                    &prepared.source,
                    &prepared.destination,
                    &button,
                    &detail,
                )
                .unwrap_or_else(confirm)
            };
            if !confirm() {
                return Ok(json!({"status":"canceled"}));
            }
            self.move_path(label, source, &prepared.destination, None, || {
                #[cfg(all(debug_assertions, feature = "parity-tests"))]
                crate::test_dialogs::hold_move(&self.directory);
                if self.validate_move(label, request)? != prepared {
                    return Err(INVALID.into());
                }
                Ok(())
            })?;
            Ok(json!({"status":"moved","destination":prepared.destination}))
        })();
        result.unwrap_or_else(|error| {
            let message = if error.starts_with("sideBar.") {
                self.settings().t(&error)
            } else {
                error
            };
            json!({"status":"failed","message":message})
        })
    }

    pub fn move_file(&self, label: &str, source: &Path, dest: &Path) -> Result<()> {
        let _op = lock(&self.operations);
        self.move_path(label, source, dest, None, || Ok(()))
    }

    pub fn rename_document(
        &self,
        window: &WebviewWindow,
        request: &Value,
        choose: bool,
    ) -> Result<()> {
        let _op = lock(&self.operations);
        let label = window.label();
        let source = {
            let session = self.session();
            let doc = session
                .editor(label)?
                .document(request["id"].as_str().ok_or("Missing document")?)?;
            match &doc.snapshot.resource {
                Resource::File {
                    location,
                    pending_creation: false,
                } => location.path.clone(),
                _ => return Ok(()),
            }
        };
        let dest = if choose {
            let Some(path) = save_dialog(window, &source).save_file() else {
                return Ok(());
            };
            path
        } else {
            std::path::absolute(request["newPathname"].as_str().ok_or("Invalid name")?)
                .map_err(io_key)?
        };
        if source == dest {
            return Ok(());
        }
        let prior = Baseline::inspect(&dest).map_err(io_key)?;
        if prior.exists
            && !same_file::is_same_file(&source, &dest).unwrap_or(false)
            && !self.confirm_replace(window, &dest)
        {
            return Ok(());
        }
        self.move_path(label, &source, &dest, Some(prior), || Ok(()))?;
        self.record_recent(&dest);
        Ok(())
    }

    fn move_path(
        &self,
        label: &str,
        from: &Path,
        to: &Path,
        replace: Option<Baseline>,
        verify: impl FnOnce() -> Result<()>,
    ) -> Result<()> {
        let source = Location::new(from)?;
        let dest = std::path::absolute(to).map_err(io_key)?;
        if source.path == dest {
            return Ok(());
        }
        let target = Location::new(&dest)?;
        if target.canonical_path != source.canonical_path
            && target.canonical_path.starts_with(&source.canonical_path)
        {
            return Err(INVALID.into());
        }
        let affected = {
            let session = self.session();
            session
                .editor(label)?
                .docs
                .iter()
                .filter_map(|doc| {
                    let path = &doc.snapshot.location()?.canonical_path;
                    relocate(path, &source, &dest).map(|next| (doc.snapshot.id.clone(), next))
                })
                .collect::<Vec<_>>()
        };
        if !affected.is_empty() {
            self.flush(label)?;
        }
        // The watcher cannot report the old path missing while the session
        // and its recovery records are being rebound to the new one.
        let _moving = lock(&self.moves);
        let _saving = lock(&self.saves);
        verify()?;
        let mut session = self.session();
        if session.editor(label)?.docs.iter().any(|d| {
            d.snapshot.location().is_some_and(|l| {
                l.canonical_path.starts_with(&target.canonical_path)
                    && !affected.iter().any(|(id, _)| id == &d.snapshot.id)
            })
        }) {
            return Err("sideBar.move.destinationOpen".into());
        }
        if let Some(prior) = replace.filter(|b| b.exists) {
            move_checked(&source.path, &dest, &prior).map_err(io_key)?;
        } else {
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent).map_err(io_key)?;
            }
            move_new(&source.path, &dest).map_err(io_key)?;
        }
        let mut changed = Vec::new();
        if !affected.is_empty() {
            let editor = session.editor_mut(label)?;
            for (id, next) in affected {
                let doc = editor.document_mut(&id)?;
                let location = Location::new(&next)?;
                if let Resource::File { location: old, .. } = &mut doc.snapshot.resource {
                    *old = location;
                }
                doc.snapshot.title = next
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned();
                doc.pending = true;
                changed.push(doc.snapshot.clone());
            }
        }
        let failed = !changed.is_empty() && session.persist(label, false).is_err();
        let revision = session.revision;
        drop(session);
        for snapshot in changed {
            self.event(
                label,
                "mt::state::document-relocated",
                json!([snapshot, revision]),
            );
        }
        self.watch_files(label);
        if failed {
            self.report_storage_error(label);
        }
        self.recent(|entries| {
            for path in entries {
                if let Some(next) = relocate(path, &source, &dest) {
                    *path = next;
                }
            }
        })?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sidebar_accepts_siblings_but_rejects_descendants_outside_and_conflicting_names() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("project");
        let a = root.join("A");
        let b = root.join("B");
        let sub = a.join("child");
        fs::create_dir_all(&sub).unwrap();
        fs::create_dir(&b).unwrap();
        assert_eq!(prepare(&root, &a, &b).unwrap().destination, b.join("A"));
        for invalid in [root.as_path(), dir.path(), sub.as_path()] {
            assert!(prepare(&root, &a, invalid).is_err());
        }
        fs::create_dir(b.join("A")).unwrap();
        assert_eq!(prepare(&root, &a, &b).unwrap_err(), "sideBar.move.conflict");
    }
}
