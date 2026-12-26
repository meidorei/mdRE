use crate::{
    desktop::{Host, lock},
    monitor::{self, Task},
};
use mdre::{
    session::Workspace,
    storage::{Result, canonical, id},
};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::mpsc::Sender,
};
use tauri::{Manager, WebviewWindow};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Root {
    pub key: PathBuf,
    pub pathname: PathBuf,
    pub watch_token: String,
    pub status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl Root {
    fn load(path: &Path) -> Self {
        let key = canonical(path).unwrap_or_else(|_| path.to_owned());
        let error = fs::read_dir(path).err().map(|e| e.to_string());
        Self {
            key,
            pathname: path.to_owned(),
            watch_token: id(),
            status: if error.is_some() {
                "unavailable"
            } else {
                "loading"
            },
            error,
        }
    }
}

#[derive(Default)]
pub struct Project {
    pub roots: Vec<Root>,
    revision: u64,
    worker: Option<Sender<Task>>,
}

impl Drop for Project {
    fn drop(&mut self) {
        if let Some(tx) = self.worker.take() {
            let _ = tx.send(Task::Stop);
        }
    }
}

impl Project {
    fn snapshot(&mut self, reason: &str, target: Option<&Path>) -> Value {
        self.revision += 1;
        json!({"revision":self.revision,"roots":self.roots,"reason":reason,"targetKey":target})
    }

    fn overlaps(&self, key: &Path) -> bool {
        self.roots
            .iter()
            .any(|r| r.key.starts_with(key) || key.starts_with(&r.key))
    }
}

impl Host {
    pub fn project_snapshot(&self, label: &str, workspace: Option<&Workspace>) -> Value {
        let mut view = Project::default();
        if let Some(workspace) = workspace {
            for entry in &workspace.roots {
                let root = Root::load(&entry.location.path);
                if !view.overlaps(&root.key) {
                    view.roots.push(root);
                }
            }
        }
        let snapshot = view.snapshot("restore", None);
        lock(&self.projects).insert(label.to_owned(), view);
        snapshot
    }

    pub fn project_status(&self, label: &str, token: &str, error: Option<String>) {
        let mut views = lock(&self.projects);
        let Some(view) = views.get_mut(label) else {
            return;
        };
        let Some(root) = view.roots.iter_mut().find(|r| r.watch_token == token) else {
            return;
        };
        root.status = if error.is_none() {
            "ready"
        } else {
            "unavailable"
        };
        root.error = error;
        let key = root.key.clone();
        let snapshot = view.snapshot("status", Some(&key));
        self.event(label, "mt::project-roots-changed", [&snapshot]);
    }

    pub fn watch_files(&self, label: &str) {
        let files = {
            let session = self.session();
            let Ok(editor) = session.editor(label) else {
                return;
            };
            editor
                .docs
                .iter()
                .filter_map(|d| d.snapshot.location().map(|l| l.path.clone()))
                .collect()
        };
        let (patterns, polling) = {
            let prefs = self.settings();
            (
                serde_json::from_value(prefs.prefs()["treePathExcludePatterns"].clone())
                    .unwrap_or_default(),
                prefs.prefs()["watcherUsePolling"] == true,
            )
        };
        let views = lock(&self.projects);
        if let Some(view) = views.get(label)
            && let Some(tx) = &view.worker
        {
            let _ = tx.send(Task::Configure {
                roots: view.roots.clone(),
                files,
                patterns,
                polling,
            });
        }
    }

    pub fn project_ready(&self, window: &WebviewWindow) -> Result<()> {
        let label = window.label();
        {
            let mut views = lock(&self.projects);
            let view = views.get_mut(label).ok_or("Project not initialized")?;
            view.worker.get_or_insert_with(|| {
                monitor::start(window.app_handle().clone(), label.to_owned())
            });
        }
        self.editor_ready.notify_all();
        self.watch_files(label);
        Ok(())
    }

    pub fn wait_for_editor(&self, label: &str) -> Result<()> {
        let (_views, timeout) = self
            .editor_ready
            .wait_timeout_while(
                lock(&self.projects),
                std::time::Duration::from_secs(60),
                |projects| projects.get(label).is_none_or(|view| view.worker.is_none()),
            )
            .unwrap_or_else(|e| e.into_inner());
        if timeout.timed_out() {
            return Err("Editor did not finish initialization".into());
        }
        Ok(())
    }

    pub fn change_folder(&self, label: &str, path: &Path, replace: bool) -> Result<()> {
        let _task = lock(&self.operations);
        let path = std::path::absolute(path).map_err(|e| e.to_string())?;
        let root = Root::load(&path);
        if let Some(error) = root.error {
            return Err(error);
        }
        let key = root.key.clone();
        self.flush(label)?;
        let mut roots = {
            let mut views = lock(&self.projects);
            let view = views.get_mut(label).ok_or("Unknown project")?;
            if !replace && view.roots.iter().any(|r| r.key == key) {
                self.event(
                    label,
                    "mt::project-roots-changed",
                    json!([view.snapshot("reveal", Some(&key))]),
                );
                return Ok(());
            }
            if !replace && view.overlaps(&key) {
                return Err("overlap".into());
            }
            if replace {
                Vec::new()
            } else {
                view.roots.clone()
            }
        };
        roots.push(root);
        self.update_roots(label, roots, if replace { "replace" } else { "add" }, &key)?;
        self.record_recent(&path);
        Ok(())
    }

    pub fn edit_project(&self, label: &str, key: &Path, retry: bool) -> Result<bool> {
        let _task = lock(&self.operations);
        let mut roots = lock(&self.projects)
            .get(label)
            .ok_or("Unknown project")?
            .roots
            .clone();
        let Some(index) = roots.iter().position(|r| r.key == key) else {
            return Ok(false);
        };
        if retry {
            let mut root = Root::load(&roots[index].pathname);
            if root.key != key {
                root.key = key.to_owned();
                root.error = Some("Folder location changed".into());
                root.status = "unavailable";
            }
            roots[index] = root;
            self.update_roots(label, roots, "status", key)?;
        } else {
            self.flush(label)?;
            roots.remove(index);
            self.update_roots(label, roots, "remove", key)?;
        }
        Ok(true)
    }

    fn update_roots(&self, label: &str, roots: Vec<Root>, reason: &str, key: &Path) -> Result<()> {
        let changed = if reason != "status" {
            let paths = roots.iter().map(|r| r.pathname.clone()).collect::<Vec<_>>();
            let workspace = Workspace::from_paths(&paths)?;
            let failed = {
                let mut session = self.session();
                let data = &mut session.editor_mut(label)?.data;
                if let Some(views) = data.project_view["roots"].as_array_mut() {
                    views.retain(|v| {
                        workspace
                            .as_ref()
                            .is_some_and(|w| w.roots.iter().any(|r| v["rootId"] == r.id))
                    });
                }
                data.workspace = workspace.clone();
                session.persist(label, false).is_err()
            };
            if failed {
                self.report_storage_error(label);
            }
            Some(workspace)
        } else {
            None
        };
        {
            let mut views = lock(&self.projects);
            let view = views.get_mut(label).ok_or("Unknown project")?;
            view.roots = roots;
            let snapshot = view.snapshot(reason, Some(key));
            // Deliver membership and its root IDs atomically without copying all
            // open Markdown bodies or resetting the renderer's document context.
            if let Some(workspace) = changed {
                self.event(label, "mt::project-roots-changed", (snapshot, workspace));
            } else {
                self.event(label, "mt::project-roots-changed", [&snapshot]);
            }
        }
        self.watch_files(label);
        Ok(())
    }

    pub fn restart_watches(&self) {
        let labels = {
            let mut views = lock(&self.projects);
            for (label, view) in views.iter_mut() {
                for root in &mut view.roots {
                    if root.status != "unavailable" {
                        root.watch_token = id();
                        root.status = "loading";
                    }
                }
                self.event(
                    label,
                    "mt::project-roots-changed",
                    json!([view.snapshot("status", None)]),
                );
            }
            views.keys().cloned().collect::<Vec<_>>()
        };
        for label in labels {
            self.watch_files(&label);
        }
    }
}
