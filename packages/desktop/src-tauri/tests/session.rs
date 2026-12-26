use mdre::{
    session::{Editor, Session},
    settings::Settings,
    storage::{Baseline, digest},
};
use serde_json::{Value, json};
use std::{collections::HashMap, fs};

fn checkpoint(editor: &Editor, sequence: u64, revision: u64, body: &str) -> Value {
    let d = &editor.docs[0].snapshot;
    json!({
        "contextToken": editor.token, "sequence": sequence, "closeTransactionId": null,
        "layout": editor.data.layout, "projectView": editor.data.project_view,
        "documents": [{
            "id": d.id, "content": {"kind": "recovery", "contentRevision": revision},
            "readOnly": d.read_only, "saveFormat": d.save_format, "view": null,
        }],
        "activeDocumentId": d.id, "dirtyContents": [{
            "documentId": d.id, "contentRevision": revision, "markdown": body,
        }],
    })
}

#[test]
fn crash_restore_keeps_unsaved_body_and_conflicting_disk_version_separate() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("周记.md");
    fs::write(&path, "原文\r\n").unwrap();
    let prefs = Settings::load(dir.path(), false, false, false);
    let mut host = Session::start(
        dir.path(),
        &prefs,
        std::slice::from_ref(&path),
        false,
        false,
    );
    let label = host.active.clone().unwrap();
    let request = checkpoint(host.editor(&label).unwrap(), 1, 1, "未保存\n");
    let first = host.checkpoint(&label, request.clone()).unwrap();
    assert_eq!(host.checkpoint(&label, request.clone()).unwrap(), first);
    let file = dir.path().join("state/application-state.json");
    assert!(!fs::read_to_string(&file).unwrap().contains("未保存"));
    drop(host);
    fs::write(&path, "外部改写").unwrap();
    let mut restored = Session::start(dir.path(), &prefs, &[], false, false);
    let doc = &restored.editor(&label).unwrap().docs[0];
    assert_eq!(doc.body.as_ref(), "未保存\n");
    assert!(doc.disk_conflict);
    assert!(doc.snapshot.dirty());
    assert!(restored.writable);
    assert_eq!(
        restored.checkpoint(&label, request).unwrap_err(),
        "stale-context"
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), "外部改写");
}

#[test]
fn cli_read_only_applies_to_matching_workspace_tabs_in_all_window_groups() {
    for separate in [false, true] {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("workspace");
        fs::create_dir(&folder).unwrap();
        let note = folder.join("note.md");
        let other = folder.join("other.md");
        fs::write(&note, "first\r\n").unwrap();
        fs::write(&other, "second\n").unwrap();
        let mut prefs = Settings::load(dir.path(), false, false, false);
        let initial = [folder.clone(), note.clone(), other.clone()];
        let mut first = Session::start(dir.path(), &prefs, &initial, false, true);
        let label = first.active.clone().unwrap();
        first.persist(&label, false).unwrap();
        drop(first);

        prefs
            .patch(&json!({"openFilesInNewWindow": separate}))
            .unwrap();
        let request = [folder, note.clone()];
        let restored = Session::start(dir.path(), &prefs, &request, true, false);
        let expected = if separate { 2 } else { 1 };
        assert_eq!(restored.windows.len(), expected);
        let mut locked = 0;
        let mut editable = 0;
        for doc in restored.windows.values().flat_map(|e| &e.docs) {
            let file = &doc.snapshot.location().unwrap().path;
            if file == &note {
                assert!(doc.snapshot.read_only);
                locked += 1;
            } else {
                assert_eq!(file, &other);
                assert!(!doc.snapshot.read_only);
                editable += 1;
            }
        }
        assert_eq!((locked, editable), (expected, 1));
        assert_eq!(fs::read(&note).unwrap(), b"first\r\n");
        assert_eq!(fs::read(&other).unwrap(), b"second\n");
    }
}

#[test]
fn invalid_window_geometry_does_not_discard_a_draft_or_its_layout() {
    let dir = tempfile::tempdir().unwrap();
    let prefs = Settings::load(dir.path(), false, false, false);
    let mut session = Session::start(dir.path(), &prefs, &[], false, false);
    let label = session.active.clone().unwrap();
    let default_geometry = session.editor(&label).unwrap().data.geometry.clone();
    let mut edit = checkpoint(session.editor(&label).unwrap(), 1, 1, "unfinished");
    edit["layout"]["sidebar"]["preferredWidthPx"] = json!(369.0);
    session.checkpoint(&label, edit).unwrap();
    drop(session);
    let file = dir.path().join("state/application-state.json");
    let mut meta: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    meta["session"]["windows"][0]["geometry"] = json!("damaged");
    fs::write(file, meta.to_string()).unwrap();
    let restored = Session::start(dir.path(), &prefs, &[], false, false);
    let editor = restored.editor(&label).unwrap();
    assert!(restored.writable);
    assert!(!editor.geometry_restored);
    assert_eq!(editor.data.geometry, default_geometry);
    assert_eq!(editor.data.layout["sidebar"]["preferredWidthPx"], 369.0);
    assert_eq!(editor.docs[0].body.as_ref(), "unfinished");
    assert!(editor.docs[0].snapshot.dirty());
}

#[test]
fn rejected_membership_and_revision_updates_have_no_partial_effects() {
    let dir = tempfile::tempdir().unwrap();
    let prefs = Settings::load(dir.path(), false, false, false);
    let mut session = Session::start(dir.path(), &prefs, &[], false, false);
    let label = session.active.clone().unwrap();
    let first = checkpoint(session.editor(&label).unwrap(), 1, 1, "first");
    session.checkpoint(&label, first).unwrap();
    let replay = checkpoint(session.editor(&label).unwrap(), 1, 1, "different");
    assert_eq!(
        session.checkpoint(&label, replay).unwrap_err(),
        "stale-sequence"
    );
    let stale = checkpoint(session.editor(&label).unwrap(), 2, 1, "different");
    assert_eq!(
        session.checkpoint(&label, stale).unwrap_err(),
        "invalid-data"
    );
    let mut bad = checkpoint(session.editor(&label).unwrap(), 2, 2, "second");
    bad["activeDocumentId"] = json!("not-owned");
    assert_eq!(session.checkpoint(&label, bad).unwrap_err(), "invalid-data");
    assert_eq!(
        session.editor(&label).unwrap().docs[0].body.as_ref(),
        "first"
    );
    assert_eq!(session.revision, 1);
}

#[test]
fn late_save_does_not_mark_newer_text_clean() {
    let dir = tempfile::tempdir().unwrap();
    let prefs = Settings::load(dir.path(), false, false, false);
    let mut session = Session::start(dir.path(), &prefs, &[], false, false);
    let label = session.active.clone().unwrap();
    let first = checkpoint(session.editor(&label).unwrap(), 1, 1, "captured");
    session.checkpoint(&label, first).unwrap();
    let captured = session.editor(&label).unwrap().docs[0].clone();
    let second = checkpoint(session.editor(&label).unwrap(), 2, 2, "newer");
    session.checkpoint(&label, second).unwrap();
    let file = dir.path().join("saved.md");
    fs::write(&file, captured.body.as_ref()).unwrap();
    let doc = &mut session.editor_mut(&label).unwrap().docs[0];
    doc.mark_saved(&file, Baseline::inspect(&file).unwrap(), &captured)
        .unwrap();
    assert!(doc.snapshot.dirty());
    assert_eq!(doc.body.as_ref(), "newer");
    session.persist(&label, false).unwrap();
    drop(session);
    let restored = Session::start(dir.path(), &prefs, &[], false, false);
    let doc = &restored.editor(&label).unwrap().docs[0];
    assert_eq!(doc.body.as_ref(), "newer");
    assert!(!doc.disk_conflict);
    assert_eq!(
        doc.original.as_ref().unwrap().raw_sha256,
        Some(digest("captured"))
    );
}

#[test]
fn deliberate_discard_cannot_resurrect_a_draft() {
    let dir = tempfile::tempdir().unwrap();
    let prefs = Settings::load(dir.path(), false, false, false);
    let mut session = Session::start(dir.path(), &prefs, &[], false, false);
    let label = session.active.clone().unwrap();
    let req = checkpoint(session.editor(&label).unwrap(), 1, 1, "draft");
    session.checkpoint(&label, req).unwrap();
    let ids = [session.editor(&label).unwrap().docs[0].snapshot.id.clone()];
    assert!(session.end_documents(&label, &ids, false, || true).is_err());
    session.end_documents(&label, &ids, true, || true).unwrap();
    drop(session);
    let restored = Session::start(dir.path(), &prefs, &[], false, false);
    assert!(restored.editor(&label).unwrap().docs[0].body.is_empty());
}

#[test]
fn malformed_or_future_state_is_read_only() {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir(dir.path().join("state")).unwrap();
    let file = dir.path().join("state/application-state.json");
    let prefs = Settings::load(dir.path(), false, false, false);
    for value in ["{", r#"{"schemaVersion":42}"#] {
        fs::write(&file, value).unwrap();
        let mut session = Session::start(dir.path(), &prefs, &[], false, false);
        let label = session.active.clone().unwrap();
        assert!(!session.writable);
        let req = checkpoint(session.editor(&label).unwrap(), 1, 1, "draft");
        assert_eq!(
            session.checkpoint(&label, req).unwrap_err(),
            "storage-unavailable"
        );
        assert_eq!(fs::read_to_string(&file).unwrap(), value);
    }
}

#[test]
fn two_migrated_drafts_survive_an_explicit_open_before_restore_all() {
    let dir = tempfile::tempdir().unwrap();
    let old = dir.path().join("legacy");
    fs::create_dir(&old).unwrap();
    fs::write(
        old.join("preferences.json"),
        r#"{"startUpAction":"restoreAll"}"#,
    )
    .unwrap();
    let prefs = Settings::load(&old, false, false, false);
    let mut original = Session::start(&old, &prefs, &[], false, false);
    let first = original.active.clone().unwrap();
    let second = original.new_window(&prefs, &[], None);
    for (label, draft) in [(&first, "草稿一"), (&second, "草稿二")] {
        let request = checkpoint(original.editor(label).unwrap(), 1, 1, draft);
        original.checkpoint(label, request).unwrap();
    }
    drop(original);
    let previous = fs::read(old.join("state/application-state.json")).unwrap();
    let profile = mdre::profile::Profile::resolve(Some(&old)).unwrap();
    profile.prepare().unwrap();
    let new = &profile.directory;
    let prefs = Settings::load(new, false, false, false);
    let path = dir.path().join("opened.md");
    fs::write(&path, "Explicit").unwrap();
    for _ in 0..2 {
        let mut explicit = Session::start(new, &prefs, std::slice::from_ref(&path), false, false);
        assert!(explicit.writable);
        assert_eq!(explicit.windows.len(), 1);
        let active = explicit.active.clone().unwrap();
        let docs = &explicit.editor(&active).unwrap().docs;
        assert_eq!(docs.len(), 1);
        assert_eq!(docs[0].body.as_ref(), "Explicit");
        explicit
            .close_windows(
                &HashMap::from([(active.as_str(), HashMap::new())]),
                false,
                || true,
            )
            .unwrap();
    }
    for _ in 0..2 {
        let mut restored = Session::start(new, &prefs, &[], false, false);
        assert!(restored.writable);
        let mut drafts = restored
            .windows
            .values()
            .flat_map(|w| &w.docs)
            .filter(|doc| doc.snapshot.dirty())
            .map(|doc| doc.body.to_string())
            .collect::<Vec<_>>();
        drafts.sort();
        assert_eq!(drafts, ["草稿一", "草稿二"]);
        let active = restored.active.clone().unwrap();
        restored.persist(&active, true).unwrap();
    }
    assert_eq!(
        fs::read(old.join("state/application-state.json")).unwrap(),
        previous
    );
}

#[test]
fn closing_rolls_back_on_a_queued_edit_even_if_the_edit_never_commits() {
    use std::cell::Cell;
    for quit in [false, true] {
        for cancel_at in 1..=4 {
            let dir = tempfile::tempdir().unwrap();
            let prefs = Settings::load(dir.path(), false, false, false);
            let mut session = Session::start(dir.path(), &prefs, &[], false, false);
            let label = session.active.clone().unwrap();
            let draft = checkpoint(session.editor(&label).unwrap(), 1, 1, "draft before close");
            session.checkpoint(&label, draft).unwrap();
            let id = session.editor(&label).unwrap().docs[0].snapshot.id.clone();
            let checks = Cell::new(0);
            let current = || {
                checks.set(checks.get() + 1);
                checks.get() < cancel_at
            };
            let result = if quit {
                let approvals = HashMap::from([(label.as_str(), HashMap::from([(id.clone(), 1)]))]);
                session.close_windows(&approvals, true, current)
            } else {
                session.end_documents(&label, std::slice::from_ref(&id), true, current)
            };
            assert_eq!(result.unwrap_err(), "canceled");
            assert_eq!(checks.get(), cancel_at);
            // Simulate a crash before the waiting edit gets the session lock.
            let restart = Session::start(dir.path(), &prefs, &[], false, false);
            for state in [&session, &restart] {
                let doc = &state.editor(&label).unwrap().docs[0];
                assert_eq!(doc.snapshot.id, id);
                assert!(doc.snapshot.dirty());
                assert_eq!(doc.body.as_ref(), "draft before close");
            }
            assert_eq!(restart.revision, session.revision);
            let next = checkpoint(session.editor(&label).unwrap(), 2, 2, "later draft");
            session.checkpoint(&label, next).unwrap();
            let next = Session::start(dir.path(), &prefs, &[], false, false);
            assert_eq!(
                next.editor(&label).unwrap().docs[0].body.as_ref(),
                "later draft"
            );
        }
    }
}

#[test]
fn quit_rolls_back_every_discard_on_metadata_failure_then_allows_retry() {
    let dir = tempfile::tempdir().unwrap();
    let prefs = Settings::load(dir.path(), false, false, false);
    let mut session = Session::start(dir.path(), &prefs, &[], false, false);
    let first = session.active.clone().unwrap();
    let second = session.new_window(&prefs, &[], None);
    let labels = [
        (first.as_str(), "一号未保存"),
        (second.as_str(), "二号未保存"),
    ];
    let mut approvals = HashMap::new();
    for (label, draft) in labels {
        let req = checkpoint(session.editor(label).unwrap(), 1, 1, draft);
        session.checkpoint(label, req).unwrap();
        let doc = &session.editor(label).unwrap().docs[0];
        approvals.insert(
            label,
            HashMap::from([(doc.snapshot.id.clone(), doc.revision)]),
        );
    }
    let file = dir.path().join("state/application-state.json");
    let previous = file.with_extension("original");
    let revision = session.revision;
    fs::rename(&file, &previous).unwrap();
    fs::create_dir(&file).unwrap();
    assert_eq!(
        session
            .close_windows(&approvals, true, || true)
            .unwrap_err(),
        "storage-unavailable"
    );
    assert_eq!(session.revision, revision);
    for (label, draft) in labels {
        assert_eq!(session.editor(label).unwrap().docs[0].body.as_ref(), draft);
    }
    fs::remove_dir(&file).unwrap();
    fs::rename(&previous, &file).unwrap();
    // A restart immediately after the failed quit must also recover both bodies.
    let restored = Session::start(dir.path(), &prefs, &[], false, false);
    assert!(restored.writable);
    assert_eq!(restored.windows.len(), 2);
    for (_, draft) in labels {
        assert!(
            restored
                .windows
                .values()
                .any(|editor| editor.docs[0].body.as_ref() == draft)
        );
    }
    session.close_windows(&approvals, true, || true).unwrap();
    assert_eq!(session.revision, revision + 1);
    let manifest: Value = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
    assert_eq!(manifest["session"]["lifecycle"], "closed");
    assert!(
        manifest["session"]["windows"]
            .as_array()
            .unwrap()
            .iter()
            .all(|window| window["documents"] == json!([]))
    );
    let restarted = Session::start(dir.path(), &prefs, &[], false, false);
    assert!(
        restarted
            .windows
            .values()
            .all(|window| window.docs.iter().all(|doc| !doc.snapshot.dirty()))
    );
}

#[test]
fn quit_requires_current_permissions_for_every_dirty_version() {
    let dir = tempfile::tempdir().unwrap();
    let prefs = Settings::load(dir.path(), false, false, false);
    let mut session = Session::start(dir.path(), &prefs, &[], false, false);
    let label = session.active.clone().unwrap();
    let first = checkpoint(session.editor(&label).unwrap(), 1, 1, "first");
    session.checkpoint(&label, first).unwrap();
    let doc = &session.editor(&label).unwrap().docs[0];
    let approvals = HashMap::from([(
        label.as_str(),
        HashMap::from([(doc.snapshot.id.clone(), doc.revision)]),
    )]);
    let newer = checkpoint(session.editor(&label).unwrap(), 2, 2, "newer");
    session.checkpoint(&label, newer).unwrap();
    let file = dir.path().join("state/application-state.json");
    let before = fs::read(&file).unwrap();
    assert_eq!(
        session
            .close_windows(&approvals, true, || true)
            .unwrap_err(),
        "canceled"
    );
    assert_eq!(
        session.editor(&label).unwrap().docs[0].body.as_ref(),
        "newer"
    );
    session.new_window(&prefs, &[], None);
    assert_eq!(
        session
            .close_windows(&approvals, true, || true)
            .unwrap_err(),
        "canceled"
    );
    assert_eq!(fs::read(&file).unwrap(), before);
}

#[test]
fn muya_counts_follow_live_text_on_open_and_reinitialization() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("counts.md");
    fs::write(&path, "a文b 📝\n\nc").unwrap();
    let prefs = Settings::load(dir.path(), false, false, false);
    let mut session = Session::start(
        dir.path(),
        &prefs,
        std::slice::from_ref(&path),
        false,
        false,
    );
    let label = session.active.clone().unwrap();
    let doc = &session.editor(&label).unwrap().docs[0];
    let opened = doc.payload(true, &json!({}), vec![]);
    let counts = json!({"word": 4, "paragraph": 2, "character": 6, "all": 9});
    assert_eq!(opened["wordCount"], counts);
    assert!(opened["document"].get("wordCount").is_none());
    let first = session.initialization(&label, &prefs, &json!([])).unwrap();
    assert_eq!(first["documentContents"][0]["wordCount"], counts);
    let edit = checkpoint(session.editor(&label).unwrap(), 1, 1, "新稿\n");
    session.checkpoint(&label, edit).unwrap();
    let next = session.initialization(&label, &prefs, &json!([])).unwrap();
    let body = &next["documentContents"][0];
    assert_eq!(body["contentRevision"], 1);
    assert_eq!(body["markdown"], "新稿\n");
    assert_eq!(
        body["wordCount"],
        json!({"word": 2, "paragraph": 1, "character": 2, "all": 3})
    );
    assert_eq!(fs::read_to_string(path).unwrap(), "a文b 📝\n\nc");
}

#[test]
fn remount_resets_renderer_sequence_without_reverting_native_content() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("remount.md");
    fs::write(&path, "saved").unwrap();
    let prefs = Settings::load(dir.path(), false, false, false);
    let mut session = Session::start(
        dir.path(),
        &prefs,
        std::slice::from_ref(&path),
        false,
        false,
    );
    let label = session.active.clone().unwrap();
    let first = session.initialization(&label, &prefs, &json!([])).unwrap();
    let edit = checkpoint(session.editor(&label).unwrap(), 3, 1, "draft");
    session.checkpoint(&label, edit).unwrap();
    let late = checkpoint(session.editor(&label).unwrap(), 4, 2, "stale");
    let next = session.initialization(&label, &prefs, &json!([])).unwrap();
    assert_ne!(
        first["context"]["contextToken"],
        next["context"]["contextToken"]
    );
    assert_eq!(next["documentContents"][0]["markdown"], "draft");
    assert_eq!(next["documentContents"][0]["contentRevision"], 1);
    let new_edit = checkpoint(session.editor(&label).unwrap(), 1, 2, "remounted");
    assert_eq!(new_edit["contextToken"], next["context"]["contextToken"]);
    session.checkpoint(&label, new_edit).unwrap();
    assert_eq!(
        session.checkpoint(&label, late).unwrap_err(),
        "stale-context"
    );
    let live = &session.editor(&label).unwrap().docs[0];
    assert_eq!(live.body.as_ref(), "remounted");
    assert!(live.snapshot.dirty());
    assert_eq!(fs::read_to_string(&path).unwrap(), "saved");
}
