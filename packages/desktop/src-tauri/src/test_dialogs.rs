//! Counterpart to Playwright's Electron dialog stubs. Compiled only in the
//! explicit debug test build. Normal and release applications use rfd.
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicUsize, Ordering},
    time::{Duration, Instant},
};

static PROMPT: AtomicUsize = AtomicUsize::new(0);
static SAVE: AtomicUsize = AtomicUsize::new(0);
static FOLDER: AtomicUsize = AtomicUsize::new(0);

fn answer(
    profile: &Path,
    kind: &str,
    index: &AtomicUsize,
    request: serde_json::Value,
) -> Option<String> {
    let directory = profile.join(format!("test-dialogs-{}", std::process::id()));
    if std::env::var_os("MDRE_TEST_DISABLE_SHELL_HISTORY").is_none()
        || !directory.join(".mdre-test").is_file()
        || directory.canonicalize().ok()?.parent() != Some(profile.canonicalize().ok()?.as_path())
    {
        return None;
    }
    let sequence = index.fetch_add(1, Ordering::Relaxed) + 1;
    let name = directory.join(format!("{kind}-{sequence}"));
    let _ = fs::write(name.with_extension("requested"), request.to_string());
    let answer = name.with_extension("answer");
    let deadline = Instant::now() + Duration::from_secs(15);
    while Instant::now() < deadline {
        if let Ok(value) = fs::read_to_string(&answer)
            && !value.is_empty()
        {
            return Some(value);
        }
        std::thread::sleep(Duration::from_millis(15));
    }
    Some("cancel".into())
}

pub fn choose_changes(profile: &Path, buttons: &[&str], detail: &str) -> Option<Option<bool>> {
    answer(
        profile,
        "choice",
        &PROMPT,
        serde_json::json!({ "buttons": buttons, "detail": detail }),
    )
    .map(|choice| match choice.as_str() {
        "0" => Some(true),
        "1" => Some(false),
        _ => None,
    })
}

// Only a move between two real descendants of our own test workspace can
// use a scripted answer. The test driver can remove the source while the
// watcher is paused, without giving the app any test-only deletion code.
pub fn confirm_move(
    profile: &Path,
    source: &Path,
    target: &Path,
    button: &str,
    detail: &str,
) -> Option<bool> {
    let root = dunce::canonicalize(profile.join("workspace-fixtures")).ok()?;
    if root.parent()? != dunce::canonicalize(profile).ok()?
        || !source.starts_with(&root)
        || !target.starts_with(&root)
    {
        return None;
    }
    choose_changes(profile, &[button], detail).map(|choice| choice == Some(true))
}

pub fn hold_move(profile: &Path) {
    let directory = profile.join(format!("test-dialogs-{}", std::process::id()));
    if !directory.join("hold-move").is_file() {
        return;
    }
    let index = AtomicUsize::new(0);
    let _ = answer(profile, "move", &index, serde_json::Value::Null);
}

pub fn folder(profile: &Path) -> Option<Option<PathBuf>> {
    let name = answer(profile, "folder", &FOLDER, serde_json::Value::Null)?;
    let root = profile.join("workspace-fixtures");
    let folder = root.join(name);
    let valid = || {
        let base = root.canonicalize().ok()?;
        let target = folder.canonicalize().ok()?;
        (base.parent()? == profile.canonicalize().ok()?
            && target != base
            && target.starts_with(base)
            && target.is_dir())
        .then_some(folder)
    };
    Some(valid())
}

pub fn save(profile: &Path) -> Option<Option<PathBuf>> {
    let name = answer(profile, "save", &SAVE, serde_json::Value::Null)?;
    // The driver can choose a new document or export in its own fixture.
    // Reject paths, alternate streams and existing destinations.
    let destination = profile.join(&name);
    let supported = matches!(
        destination.extension().and_then(|e| e.to_str()),
        Some(
            "md" | "html"
                | "pdf"
                | "docx"
                | "epub"
                | "odt"
                | "rtf"
                | "tex"
                | "rst"
                | "wiki"
                | "org"
                | "textile"
                | "png"
                | "svg"
        )
    ) || name == "notes";
    Some(
        (supported && !name.contains(['/', '\\', ':']) && !destination.exists())
            .then_some(destination),
    )
}
