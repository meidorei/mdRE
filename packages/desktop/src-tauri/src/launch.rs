//! Match the desktop's second-instance routing. Cold starts use Session::start.
use crate::{desktop::Host, instance::Open};
use mdre::{
    session::{Editor, Session},
    storage::{Location, Result},
};
use serde_json::json;
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

fn roots(editor: &Editor) -> impl Iterator<Item = &Path> {
    editor
        .data
        .workspace
        .iter()
        .flat_map(|w| w.roots.iter())
        .map(|r| r.location.canonical_path.as_path())
}

fn target(session: &Session, path: &Path) -> Option<String> {
    let mut best = session.active.clone();
    let mut highest = 0;
    for (label, editor) in &session.windows {
        let mut score = if roots(editor).any(|root| path.starts_with(root)) {
            5
        } else {
            0
        };
        for file in editor.docs.iter().filter_map(|d| d.snapshot.location()) {
            if file.canonical_path == path {
                return Some(label.clone());
            }
            if file
                .canonical_path
                .parent()
                .is_some_and(|p| path.starts_with(p))
            {
                score += 1;
            }
        }
        if score > highest {
            highest = score;
            best = Some(label.clone());
        }
    }
    best
}

fn focus(app: &AppHandle, label: &str) -> Result<()> {
    if let Some(window) = app.get_webview_window(label) {
        if window.is_minimized().unwrap_or(false) {
            let _ = window.unminimize();
        }
        window.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

impl Host {
    pub fn open_launch(&self, app: &AppHandle, request: Open) -> Result<()> {
        let read_only_files = request.read_only.then_some(request.paths.as_slice());
        let mut seen = HashSet::new();
        let mut folders = Vec::new();
        let mut files = Vec::new();
        for path in &request.paths {
            let location = Location::new(path)?;
            if seen.insert(location.key.clone()) {
                if path.is_dir() {
                    folders.push(location);
                } else {
                    files.push(location);
                }
            }
        }
        if request.new_window {
            let paths: Vec<_> = folders
                .into_iter()
                .take(1)
                .chain(files)
                .map(|l| l.path)
                .collect();
            return self.create_editor(app, &paths, read_only_files);
        }
        if request.paths.is_empty() {
            let active = self.session().active.clone();
            return match active {
                Some(label) => focus(app, &label),
                None => self.create_editor(app, &[], None),
            };
        }

        let separate = self.settings().prefs()["openFilesInNewWindow"] == true;
        let mut existing: Vec<(Option<String>, Vec<PathBuf>)> = vec![];
        let mut new: Vec<(PathBuf, Vec<PathBuf>)> = vec![];
        let mut raise = vec![];
        // Release the session lock before any WebView operation, including focus.
        {
            let session = self.session();
            for dir in folders {
                if let Some((label, _)) = session
                    .windows
                    .iter()
                    .find(|(_, ed)| roots(ed).any(|r| r == dir.canonical_path))
                {
                    raise.push(label.clone());
                } else {
                    new.push((dir.canonical_path, vec![dir.path]));
                }
            }
            for file in files {
                if separate {
                    existing.push((None, vec![file.path]));
                    continue;
                }
                if let Some((_, paths)) = new
                    .iter_mut()
                    .find(|(root, _)| file.canonical_path.starts_with(root))
                {
                    paths.push(file.path);
                    continue;
                }
                let editor = target(&session, &file.canonical_path);
                if let Some((_, paths)) = existing.iter_mut().find(|(e, _)| e == &editor) {
                    paths.push(file.path);
                } else {
                    existing.push((editor, vec![file.path]));
                }
            }
        }
        for label in raise {
            focus(app, &label)?;
        }
        for (label, paths) in existing {
            let Some(label) = label else {
                self.create_editor(app, &paths, read_only_files)?;
                continue;
            };
            self.wait_for_editor(&label)?;
            let options = if request.read_only {
                json!({"readOnly":true})
            } else {
                json!({})
            };
            for (i, path) in paths.iter().enumerate() {
                self.open_tab(&label, path, options.clone(), i == 0, true)?;
            }
            focus(app, &label)?;
        }
        for (_, paths) in new {
            self.create_editor(app, &paths, read_only_files)?;
        }
        Ok(())
    }
}
