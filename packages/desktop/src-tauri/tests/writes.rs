#![cfg(windows)]

use mdre::storage::{Baseline, atomic_write, move_checked};
use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Seek, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::{thread, time::Duration};

// Keep the file readable but deny replacement, like a scanner or a network
// file lock. Only the disposable fixture is touched.
#[test]
fn retry_sharing_violation_but_never_overwrite_an_intervening_edit() {
    for edit in [false, true] {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("document.md");
        fs::write(&target, "before").unwrap();
        let original = Baseline::inspect(&target).unwrap();
        let mut handle = OpenOptions::new()
            .read(true)
            .write(true)
            .share_mode(3)
            .open(&target)
            .unwrap();
        let lock = thread::spawn(move || {
            thread::sleep(Duration::from_millis(45));
            if edit {
                handle.rewind().unwrap();
                handle.write_all(b"remote").unwrap();
                handle.sync_all().unwrap();
            }
            drop(handle);
        });
        let result = atomic_write(&target, b"local", Some(&original));
        lock.join().unwrap();
        if edit {
            assert_eq!(result.unwrap_err().kind(), ErrorKind::AlreadyExists);
            assert_eq!(fs::read(&target).unwrap(), b"remote");
        } else {
            result.unwrap();
            assert_eq!(fs::read(&target).unwrap(), b"local");
        }
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}

#[test]
fn an_unreleased_lock_keeps_the_original_without_a_partial_file() {
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join("只读.md");
    fs::write(&target, b"before").unwrap();
    let original = Baseline::inspect(&target).unwrap();
    let _reader = OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&target)
        .unwrap();
    assert!(atomic_write(&target, b"local", Some(&original)).is_err());
    assert_eq!(fs::read(&target).unwrap(), b"before");
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
}

// A shared writer may allow rename on Windows. Its open handle must still
// refer to the on-disk file if the editor reports the save was blocked.
#[test]
fn shared_delete_does_not_detach_a_writer_from_the_document() {
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join("document.md");
    fs::write(&target, b"before").unwrap();
    let original = Baseline::inspect(&target).unwrap();
    let mut writer = OpenOptions::new()
        .write(true)
        .share_mode(7)
        .open(&target)
        .unwrap();
    let blocked = atomic_write(&target, b"local", Some(&original));
    writer.write_all(b"remote").unwrap();
    writer.sync_all().unwrap();
    drop(writer);
    assert!(blocked.is_err());
    assert_eq!(fs::read(&target).unwrap(), b"remote");
    assert_eq!(
        atomic_write(&target, b"local", Some(&original))
            .unwrap_err()
            .kind(),
        ErrorKind::AlreadyExists
    );
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[test]
fn simultaneous_saves_of_one_version_commit_only_one_copy() {
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join("shared.md");
    fs::write(&target, vec![0; 128 * 1024]).unwrap();
    let original = Baseline::inspect(&target).unwrap();
    let start = std::sync::Barrier::new(4);
    let save = |index| {
        start.wait();
        (index, atomic_write(&target, &[index], Some(&original)))
    };
    let edits = thread::scope(|scope| {
        let requests = (1..=4)
            .map(|index| scope.spawn(move || save(index)))
            .collect::<Vec<_>>();
        requests
            .into_iter()
            .map(|r| r.join().unwrap())
            .collect::<Vec<_>>()
    });
    let mut saved = Vec::new();
    for (index, result) in edits {
        match result {
            Ok(()) => saved.push(index),
            Err(e) => assert_eq!(e.kind(), ErrorKind::AlreadyExists),
        }
    }
    assert_eq!(saved.len(), 1);
    assert_eq!(fs::read(&target).unwrap(), saved);
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[test]
fn a_file_removed_since_the_snapshot_is_not_recreated() {
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join("document.md");
    fs::write(&target, b"original").unwrap();
    let original = Baseline::inspect(&target).unwrap();
    fs::remove_file(&target).unwrap();
    let err = atomic_write(&target, b"local", Some(&original)).unwrap_err();
    assert_eq!(err.kind(), ErrorKind::AlreadyExists);
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
}

// A rename after the confirmation dialog has the same conflict policy as Save.
#[test]
fn move_only_replaces_the_approved_version() {
    let dir = tempfile::tempdir().unwrap();
    let from = dir.path().join("new.md");
    let to = dir.path().join("old.md");
    fs::write(&from, b"local").unwrap();
    fs::write(&to, b"before").unwrap();
    let approved = Baseline::inspect(&to).unwrap();
    fs::write(&to, b"remote").unwrap();
    assert_eq!(
        move_checked(&from, &to, &approved).unwrap_err().kind(),
        ErrorKind::AlreadyExists
    );
    assert_eq!(fs::read(&from).unwrap(), b"local");
    assert_eq!(fs::read(&to).unwrap(), b"remote");
    move_checked(&from, &to, &Baseline::inspect(&to).unwrap()).unwrap();
    assert_eq!(fs::read(&to).unwrap(), b"local");
    assert!(!from.exists());
}

#[test]
fn changing_only_filename_case_preserves_the_file() {
    let dir = tempfile::tempdir().unwrap();
    let from = dir.path().join("entry.md");
    let to = dir.path().join("Entry.md");
    fs::write(&from, b"body").unwrap();
    move_checked(&from, &to, &Baseline::inspect(&to).unwrap()).unwrap();
    assert_eq!(fs::read(&to).unwrap(), b"body");
    let names = fs::read_dir(dir.path())
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect::<Vec<_>>();
    assert_eq!(names, ["Entry.md"]);
}
