//! One event queue per window. Install each watch before enumerating the tree,
//! coalesce write bursts, and keep all disk IO off the webview thread.
use crate::{
    desktop::{Host, lock},
    projects::Root,
};
use mdre::{
    markdown,
    storage::Result,
    tree::{Filter, Tree},
};
use notify::{Config, PollWatcher, RecommendedWatcher, RecursiveMode, Watcher};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::mpsc::{self, Sender},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

pub enum Task {
    Configure {
        roots: Vec<Root>,
        files: Vec<PathBuf>,
        patterns: Vec<String>,
        polling: bool,
    },
    Changed(String, notify::Result<notify::Event>),
    Stop,
}

type Watch = Box<dyn Watcher + Send>;

fn subscribe(
    tx: &Sender<Task>,
    token: &str,
    path: &Path,
    recursive: bool,
    polling: bool,
) -> Result<Watch> {
    let token = token.to_owned();
    let tx = tx.clone();
    let handler = move |event: notify::Result<notify::Event>| {
        if !event.as_ref().is_ok_and(|e| e.kind.is_access()) {
            let _ = tx.send(Task::Changed(token.clone(), event));
        }
    };
    let config = Config::default()
        .with_follow_symlinks(false)
        .with_poll_interval(Duration::from_millis(500));
    let mut watch: Watch = if polling || path.to_string_lossy().starts_with(r"\\") {
        Box::new(PollWatcher::new(handler, config).map_err(|e| e.to_string())?)
    } else {
        Box::new(RecommendedWatcher::new(handler, config).map_err(|e| e.to_string())?)
    };
    watch
        .watch(
            path,
            if recursive {
                RecursiveMode::Recursive
            } else {
                RecursiveMode::NonRecursive
            },
        )
        .map_err(|e| e.to_string())?;
    Ok(watch)
}

struct Directory {
    root: Root,
    tree: Tree,
    _watch: Watch,
}

struct Changes<'a> {
    host: &'a Host,
    label: &'a str,
    root: &'a Root,
    pending: Vec<Value>,
}

impl Changes<'_> {
    fn push(&mut self, mut value: Value) {
        value["watchToken"] = json!(self.root.watch_token);
        value["rootKey"] = json!(self.root.key);
        self.pending.push(value);
        if self.pending.len() >= 256 {
            self.emit();
        }
    }
    fn emit(&mut self) {
        if !self.pending.is_empty() {
            self.host.event(
                self.label,
                "mt::tree-batch",
                Value::Array(std::mem::take(&mut self.pending)),
            );
        }
    }
}

fn open_root(
    host: &Host,
    label: &str,
    tx: &Sender<Task>,
    root: Root,
    filter: &Filter,
    polling: bool,
) -> Result<Directory> {
    let watch = subscribe(tx, &root.watch_token, &root.pathname, true, polling)?;
    let mut tree = Tree::default();
    let mut batch = Changes {
        host,
        label,
        root: &root,
        pending: Vec::new(),
    };
    tree.scan(&root.pathname, filter, &mut |v| batch.push(v))
        .map_err(|e| e.to_string())?;
    batch.emit();
    Ok(Directory {
        root,
        tree,
        _watch: watch,
    })
}

#[derive(Default)]
struct Worker {
    trees: HashMap<String, Directory>,
    folders: HashMap<PathBuf, Watch>,
    files: HashSet<PathBuf>,
    pending: HashMap<PathBuf, Instant>,
    changed: HashSet<(String, PathBuf)>,
    polling: bool,
}

impl Worker {
    fn files(&mut self, tx: &Sender<Task>, paths: Vec<PathBuf>, polling: bool) {
        if self.polling != polling {
            self.folders.clear();
        }
        self.polling = polling;
        let wanted: HashSet<_> = paths
            .iter()
            .filter_map(|p| p.parent().map(Path::to_owned))
            .collect();
        self.folders.retain(|parent, _| wanted.contains(parent));
        for parent in wanted {
            if let std::collections::hash_map::Entry::Vacant(slot) = self.folders.entry(parent) {
                let handle = subscribe(tx, "", slot.key(), false, polling)
                    .or_else(|_| subscribe(tx, "", slot.key(), false, true));
                if let Ok(watch) = handle {
                    slot.insert(watch);
                }
            }
        }
        let paths: HashSet<_> = paths.into_iter().collect();
        self.pending.retain(|p, _| paths.contains(p));
        for path in paths.difference(&self.files) {
            // Close the small gap between reading the file and watching its parent.
            self.pending
                .insert(path.clone(), Instant::now() + Duration::from_secs(1));
        }
        self.files = paths;
    }

    fn queue(&mut self, token: String, event: notify::Event) {
        for path in event.paths {
            if token.is_empty() {
                if self.files.contains(&path) {
                    self.pending
                        .insert(path, Instant::now() + Duration::from_secs(1));
                }
            } else if self.trees.contains_key(&token) {
                self.changed.insert((token.clone(), path));
            }
        }
    }

    fn drain(&mut self, host: &Host, label: &str, filter: &Filter) {
        let _serial = lock(&host.moves);
        let mut by_root: HashMap<String, Vec<PathBuf>> = HashMap::new();
        for (token, path) in self.changed.drain() {
            by_root.entry(token).or_default().push(path);
        }
        for (token, mut paths) in by_root {
            let Some(dir) = self.trees.get_mut(&token) else {
                continue;
            };
            let mut batch = Changes {
                host,
                label,
                root: &dir.root,
                pending: Vec::new(),
            };
            if !dir.root.pathname.is_dir() {
                host.project_status(label, &token, Some("Folder unavailable".into()));
                self.trees.remove(&token);
                continue;
            }
            paths.sort();
            for path in paths {
                let result = dir
                    .tree
                    .refresh(&dir.root.pathname, &path, filter, &mut |v| batch.push(v));
                if let Err(error) = result {
                    host.project_status(label, &token, Some(error.to_string()));
                }
            }
            batch.emit();
        }
        let now = Instant::now();
        self.pending.retain(|path, until| {
            if *until > now {
                return true;
            }
            if let Err(err) = host.external_change(label, path) {
                host.event(
                    label,
                    "mt::show-notification",
                    json!([{"title":"Watcher I/O error","type":"error","message":err}]),
                );
            }
            false
        });
    }
}

pub fn start(app: AppHandle, label: String) -> Sender<Task> {
    let (tx, rx) = mpsc::channel();
    let callback = tx.clone();
    std::thread::spawn(move || {
        let host = app.state::<Host>();
        let mut worker = Worker::default();
        let mut filter = Filter::new(&[]);
        let mut next = Instant::now();
        loop {
            let delay = if !worker.changed.is_empty() {
                next.saturating_duration_since(Instant::now())
            } else if let Some(deadline) = worker.pending.values().min() {
                deadline.saturating_duration_since(Instant::now())
            } else {
                Duration::from_secs(3600)
            };
            match rx.recv_timeout(delay) {
                Ok(Task::Stop) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
                Ok(Task::Configure {
                    roots,
                    files,
                    patterns,
                    polling,
                }) => {
                    worker.files(&callback, files, polling);
                    filter = Filter::new(&patterns);
                    worker
                        .trees
                        .retain(|token, _| roots.iter().any(|r| &r.watch_token == token));
                    for root in roots {
                        let token = root.watch_token.clone();
                        if root.status == "unavailable" || worker.trees.contains_key(&token) {
                            continue;
                        }
                        match open_root(&host, &label, &callback, root, &filter, polling) {
                            Ok(tree) => {
                                worker.trees.insert(token.clone(), tree);
                                host.project_status(&label, &token, None);
                            }
                            Err(err) => host.project_status(&label, &token, Some(err)),
                        }
                    }
                }
                Ok(Task::Changed(token, Ok(event))) => {
                    if worker.changed.is_empty() {
                        next = Instant::now() + Duration::from_millis(40);
                    }
                    worker.queue(token, event);
                }
                Ok(Task::Changed(token, Err(error))) => {
                    if worker.trees.remove(&token).is_some() {
                        host.project_status(&label, &token, Some(error.to_string()));
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => (),
            }
            let now = Instant::now();
            if (!worker.changed.is_empty() && now >= next)
                || worker.pending.values().any(|t| *t <= now)
            {
                worker.drain(&host, &label, &filter);
            }
        }
    });
    tx
}

impl Host {
    fn external_change(&self, label: &str, path: &Path) -> Result<()> {
        let _guard = lock(&self.saves);
        let prefs = self.settings().prefs().clone();
        let loaded = if path.try_exists().map_err(|e| e.to_string())? {
            Some(markdown::load(path, &prefs)?)
        } else {
            None
        };
        let mut session = self.session();
        let Ok(editor) = session.editor_mut(label) else {
            return Ok(());
        };
        let Some(doc) = editor
            .docs
            .iter_mut()
            .find(|d| d.snapshot.location().is_some_and(|l| l.path == path))
        else {
            return Ok(());
        };
        let missing = doc.disk_missing;
        if !doc.observe(path, loaded.as_ref())? {
            return Ok(());
        }
        let failed = session.persist(label, false).is_err();
        drop(session);
        if failed {
            self.report_storage_error(label);
        }
        let payload = if let Some(raw) = loaded {
            let mut data = json!(raw.format);
            data["markdown"] = Value::String(raw.markdown);
            data["filename"] = json!(path.file_name().unwrap_or_default().to_string_lossy());
            data["pathname"] = json!(path);
            data["rawBaseline"] = json!(raw.baseline);
            data["isMixedLineEndings"] = json!(raw.mixed);
            json!({"type":if missing {"add"} else {"change"},"change":{"pathname":path,"data":data}})
        } else {
            json!({"type":"unlink","change":{"pathname":path}})
        };
        self.event(label, "mt::update-file", [&payload]);
        Ok(())
    }
}
