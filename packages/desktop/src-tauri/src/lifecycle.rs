use crate::desktop::{Host, lock};
use mdre::{
    documents::{Document, Resource},
    markdown::encode,
    storage::{Baseline, Location, Result, atomic_write, id},
};
use rfd::{FileDialog, MessageButtons, MessageDialog, MessageDialogResult, MessageLevel};
use serde_json::{Value, json};
use std::{collections::HashMap, path::Path, sync::mpsc, time::Duration};
use tauri::{Manager, WebviewWindow};

pub fn save_dialog(window: &WebviewWindow, suggested: &Path) -> FileDialog {
    let mut dialog = FileDialog::new().set_parent(window);
    if let Some(parent) = suggested.parent().filter(|p| p.is_dir()) {
        dialog = dialog.set_directory(parent);
    }
    if let Some(name) = suggested.file_name() {
        dialog = dialog.set_file_name(name.to_string_lossy());
    }
    dialog
}

// Protect edits that have begun in a live editor but are still inside the
// renderer's checkpoint debounce. One serialized operation owns each watch.
struct CloseWatch<'a> {
    host: &'a Host,
    windows: &'a [WebviewWindow],
    token: String,
}

impl<'a> CloseWatch<'a> {
    fn start(host: &'a Host, windows: &'a [WebviewWindow]) -> Self {
        let token = id();
        for window in windows {
            let label = window.label();
            lock(&host.close_watches).insert(label.to_owned(), token.clone());
            host.event(label, "mt::state::watch-close", [&token]);
        }
        Self {
            host,
            windows,
            token,
        }
    }

    fn current(&self) -> bool {
        let watches = lock(&self.host.close_watches);
        self.windows.iter().all(|w| {
            watches.get(w.label()) == Some(&self.token) && !self.host.has_pending_edit(w.label())
        })
    }
}

impl Drop for CloseWatch<'_> {
    fn drop(&mut self) {
        for window in self.windows {
            let label = window.label();
            lock(&self.host.close_watches).remove(label);
            self.host
                .event(label, "mt::state::watch-close", [Value::Null]);
        }
    }
}

impl Host {
    pub fn confirm_replace(&self, window: &WebviewWindow, path: &Path) -> bool {
        let (message, replace) = {
            let settings = self.settings();
            (
                settings
                    .t("dialog.fileExists")
                    .replace("{filename}", &path.to_string_lossy()),
                settings.t("dialog.replace"),
            )
        };
        #[cfg(all(debug_assertions, feature = "parity-tests"))]
        if let Some(answer) = crate::test_dialogs::choose_changes(
            &self.directory,
            &[&replace, &self.settings().t("dialog.cancel")],
            &message,
        ) {
            return answer == Some(true);
        }
        self.confirm_action(window, "mdRE", &message, "", &replace)
    }

    pub fn save(
        &self,
        window: &WebviewWindow,
        doc_id: &str,
        save_as: bool,
        allow_read_only: bool,
    ) -> Value {
        match self.save_inner(window, doc_id, save_as, allow_read_only) {
            Ok(Some(value)) => value,
            Ok(None) => json!({"status": "canceled"}),
            Err(message) => {
                self.event(
                    window.label(),
                    "mt::tab-save-failure",
                    json!([doc_id, message]),
                );
                self.report_storage_error(window.label());
                json!({"status": "failed"})
            }
        }
    }

    fn save_inner(
        &self,
        window: &WebviewWindow,
        doc_id: &str,
        save_as: bool,
        allow_read_only: bool,
    ) -> Result<Option<Value>> {
        #[cfg(feature = "parity-tests")]
        crate::test_timing::mark("save", "begin");
        let _serial = lock(&self.saves);
        let label = window.label();
        let capture = self.session().editor(label)?.document(doc_id)?.clone();
        if (capture.snapshot.read_only || capture.write_blocked) && !allow_read_only {
            return Err("Document is read-only".into());
        }
        let existing = capture.snapshot.location();
        let destination = if let Some(location) = existing.filter(|_| !save_as) {
            location.path.clone()
        } else {
            let name = existing.map(|loc| loc.path.clone()).unwrap_or_else(|| {
                window
                    .path()
                    .document_dir()
                    .unwrap_or_default()
                    .join(format!("{}.md", capture.snapshot.title))
            });
            let choose = || save_dialog(window, &name).save_file();
            // The tab-survivor regression stubs only the OS picker, like its
            // Electron counterpart. The release build has no test picker.
            #[cfg(all(debug_assertions, feature = "parity-tests"))]
            let choose = || {
                if let Some(answer) = crate::test_dialogs::save(&self.directory) {
                    return answer;
                }
                let fixture = self.directory.join("test-save-fixture");
                if existing.is_none()
                    && std::env::var_os("MDRE_TEST_DISABLE_SHELL_HISTORY").is_some()
                    && fixture.join(".mdre-test").is_file()
                    && fixture
                        .canonicalize()
                        .is_ok_and(|p| p.parent() == self.directory.canonicalize().ok().as_deref())
                {
                    return Some(fixture.join(format!("{}.md", id())));
                }
                choose()
            };
            let Some(path) = choose() else {
                return Ok(None);
            };
            path
        };
        let current = Baseline::inspect(&destination).map_err(|e| e.to_string())?;
        if !save_as
            && existing.is_some()
            && current.exists
            && (!capture
                .original
                .as_ref()
                .is_some_and(|b| b.matches(&current))
                || existing.is_some_and(|loc| {
                    Location::new(&destination).is_ok_and(|fresh| loc.key != fresh.key)
                }))
            && !self.confirm_replace(window, &destination)
        {
            return Ok(None);
        }
        let bytes = encode(&capture.body, &capture.snapshot.save_format)?;
        let mut session = self.session();
        let doc = session.editor_mut(label)?.document_mut(doc_id)?;
        if doc.snapshot.resource != capture.snapshot.resource
            || ((doc.snapshot.read_only || doc.write_blocked) && !allow_read_only)
        {
            return Err("Document changed before save".into());
        }
        #[cfg(feature = "parity-tests")]
        crate::test_timing::mark("save", "write");
        atomic_write(&destination, &bytes, Some(&current)).map_err(|e| e.to_string())?;
        #[cfg(feature = "parity-tests")]
        crate::test_timing::mark("save", "written");
        let info = destination.metadata().map_err(|e| e.to_string())?;
        let baseline = Baseline::from_bytes(&bytes, &info);
        doc.mark_saved(&destination, baseline, &capture)?;
        let snapshot = doc.snapshot.clone();
        let unavailable = session.persist(label, false).is_err();
        #[cfg(feature = "parity-tests")]
        crate::test_timing::mark("save", "persisted");
        let result = json!({
            "status": "saved", "document": snapshot, "savedMarkdown": capture.body,
            "savedFormat": capture.snapshot.save_format, "metadataRevision": session.revision,
        });
        drop(session);
        if unavailable {
            self.report_storage_error(label);
        }
        self.watch_files(label);
        if save_as || existing.is_none() {
            self.record_recent(&destination);
        }
        // The requesting renderer dispatches the saved event from its reply.
        // Sending the same Markdown on the event channel doubles the transfer.
        Ok(Some(result))
    }

    /// Called on a blocking worker. The renderer replies on its normal ordered
    /// checkpoint queue, after committing composition, model, cursor and scroll.
    pub fn flush(&self, label: &str) -> Result<()> {
        let transaction = id();
        let token = {
            let mut session = self.session();
            let editor = session.editor_mut(label)?;
            if editor.close_transaction.is_some() {
                return Err("Checkpoint already in progress".into());
            }
            editor.close_transaction = Some(transaction.clone());
            editor.token.clone()
        };
        let (tx, rx) = mpsc::sync_channel(1);
        lock(&self.checkpoints).insert(transaction.clone(), tx);
        let sent = self.event(
            label,
            "mt::state::prepare-close",
            json!([{
                "contextToken": token, "transactionId": transaction,
            }]),
        );
        let success = sent && rx.recv_timeout(Duration::from_secs(15)).unwrap_or(false);
        lock(&self.checkpoints).remove(&transaction);
        if !success {
            let mut session = self.session();
            let editor = session.editor_mut(label)?;
            if editor.close_transaction.as_ref() == Some(&transaction) {
                editor.close_transaction = None;
            }
            return Err("Renderer did not commit edits".into());
        }
        Ok(())
    }

    fn choose_changes(&self, window: &WebviewWindow, dirty: &[Document]) -> Option<bool> {
        let names = dirty
            .iter()
            .map(|doc| match &doc.snapshot.resource {
                Resource::File { location, .. } => location.path.to_string_lossy().into_owned(),
                Resource::Untitled => doc.snapshot.title.clone(),
            })
            .collect::<Vec<_>>()
            .join("\n");
        let (message, save, discard, cancel) = {
            let p = self.settings();
            let key = if dirty.iter().any(|d| d.snapshot.read_only) {
                "readingMode.closeSave"
            } else {
                "dialog.save"
            };
            (
                format!(
                    "{}\n\n{}\n\n{}",
                    p.t("dialog.saveChanges"),
                    names,
                    p.t("dialog.changesWillBeLost")
                ),
                p.t(key),
                p.t("dialog.dontSave"),
                p.t("dialog.cancel"),
            )
        };
        #[cfg(all(debug_assertions, feature = "parity-tests"))]
        if let Some(answer) = crate::test_dialogs::choose_changes(
            &self.directory,
            &[&save, &discard, &cancel],
            &message,
        ) {
            return answer;
        }
        let choice = MessageDialog::new()
            .set_parent(window)
            .set_level(MessageLevel::Warning)
            .set_title("mdRE")
            .set_description(message)
            .set_buttons(MessageButtons::YesNoCancelCustom(
                save.clone(),
                discard.clone(),
                cancel,
            ))
            .show();
        if choice == MessageDialogResult::Custom(save) || choice == MessageDialogResult::Yes {
            Some(true)
        } else if choice == MessageDialogResult::Custom(discard)
            || choice == MessageDialogResult::No
        {
            Some(false)
        } else {
            None
        }
    }

    fn prepare_close(
        &self,
        window: &WebviewWindow,
        ids: Option<&[String]>,
    ) -> Result<HashMap<String, u64>> {
        let label = window.label();
        self.flush(label)?;
        let dirty: Vec<Document> = self
            .session()
            .editor(label)?
            .docs
            .iter()
            .filter(|doc| {
                doc.snapshot.dirty() && ids.is_none_or(|ids| ids.contains(&doc.snapshot.id))
            })
            .cloned()
            .collect();
        let mut discard = HashMap::new();
        if !dirty.is_empty() {
            let save = self.choose_changes(window, &dirty).ok_or("canceled")?;
            for doc in dirty {
                if save {
                    let result = self.save(window, &doc.snapshot.id, false, true);
                    if result["status"] != "saved" {
                        return Err("canceled".into());
                    }
                    // Native close has no awaiting renderer invocation.
                    self.event(label, "mt::state::document-saved", [&result]);
                } else {
                    discard.insert(doc.snapshot.id, doc.revision);
                }
            }
        }
        Ok(discard)
    }

    pub fn close_tabs(&self, window: &WebviewWindow, ids: &[String]) -> &'static str {
        let _task = lock(&self.operations);
        let label = window.label();
        let discard = match self.prepare_close(window, Some(ids)) {
            Ok(discard) => discard,
            Err(reason) if reason == "canceled" => return "canceled",
            Err(_) => return "failed",
        };
        let watch = CloseWatch::start(self, std::slice::from_ref(window));
        if self.flush(label).is_err() {
            return "failed";
        }
        let _save = lock(&self.saves);
        let mut session = self.session();
        let Ok(editor) = session.editor(label) else {
            return "failed";
        };
        if editor.docs.iter().any(|doc| {
            ids.contains(&doc.snapshot.id)
                && doc.snapshot.dirty()
                && discard.get(&doc.snapshot.id) != Some(&doc.revision)
        }) {
            return "canceled";
        }
        if let Err(reason) =
            session.end_documents(label, ids, !discard.is_empty(), || watch.current())
        {
            return if reason == "canceled" {
                "canceled"
            } else {
                "failed"
            };
        }
        drop(session);
        drop(watch);
        self.watch_files(label);
        self.event(label, "mt::state::documents-ended", [&ids]);
        "closed"
    }

    pub fn request_close(&self, window: &WebviewWindow) {
        // Coalesce repeated close clicks for this window only. Other windows
        // must still run their own checkpoint when the current operation ends.
        if !lock(&self.closing).insert(window.label().to_owned()) {
            return;
        }
        let target = window.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let host = target.state::<Host>();
            if let Err(reason) = host.close_windows(std::slice::from_ref(&target), false, false) {
                lock(&host.closing).remove(target.label());
                if reason != "canceled" {
                    host.report_storage_error(target.label());
                }
            }
        });
    }

    pub fn close_windows(
        &self,
        windows: &[WebviewWindow],
        quit_all: bool,
        restart: bool,
    ) -> Result<()> {
        let _task = lock(&self.operations);
        if windows
            .iter()
            .any(|window| !self.session().windows.contains_key(window.label()))
        {
            return Err("canceled".into());
        }
        let installer = if restart {
            Some(self.reserve_update(true)?.ok_or("No verified update")?)
        } else if quit_all || self.session().windows.len() == 1 {
            self.reserve_update(false).unwrap_or_default()
        } else {
            None
        };
        let mut approvals = HashMap::new();
        for window in windows {
            approvals.insert(window.label(), self.prepare_close(window, None)?);
        }
        let watch = CloseWatch::start(self, windows);
        for window in windows {
            self.flush(window.label())?;
        }
        let _save = lock(&self.saves);
        let transfer_guard = installer
            .as_ref()
            .and_then(|_| self.transfers.try_write().ok());
        if restart && transfer_guard.is_none() {
            return Err("busy".into());
        }
        self.session()
            .close_windows(&approvals, quit_all, || watch.current())?;
        drop(_save);
        drop(watch);
        if transfer_guard.is_some()
            && self.session().windows.is_empty()
            && let Some(installer) = installer
        {
            let profile = self.cli.dir.as_ref().map(|_| self.directory.clone());
            if let Err(e) = installer.launch(profile) {
                eprintln!("Could not start mdRE update: {e}");
            }
        }
        if quit_all
            && let Some(settings) = windows
                .first()
                .and_then(|w| w.app_handle().get_webview_window("settings"))
        {
            settings.destroy().map_err(|e| e.to_string())?;
        }
        for window in windows {
            window.destroy().map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}
