use crate::{
    documents::{
        Content, Document, Edit, Recovery, Resource, Snapshot, Update, normalize_view_fields,
        valid_id,
    },
    settings::{DEFAULTS, Settings},
    storage::{Location, Result, digest, id, now, read_json, write_json},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
};

const STATE_FILE: &str = "state/application-state.json";
const OUTLINE_LAYOUT_VERSION: u64 = 1;

#[cfg(all(debug_assertions, feature = "parity-tests"))]
pub fn close_fixture(dir: &Path) -> Option<PathBuf> {
    let test = dir.join(format!("test-close-{}", std::process::id()));
    (std::env::var_os("MDRE_TEST_DISABLE_SHELL_HISTORY").is_some()
        && test.join(".mdre-test").is_file()
        && test.canonicalize().ok()?.parent()? == dir.canonicalize().ok()?)
    .then_some(test)
}

#[cfg(all(debug_assertions, feature = "parity-tests"))]
fn pause_close(dir: &Path, stage: &str) {
    use std::time::{Duration, Instant};
    let Some(test) = close_fixture(dir) else {
        return;
    };
    if !test.join(stage).is_file() || fs::File::create_new(test.join("held")).is_err() {
        return;
    }
    let start = Instant::now();
    while !test.join("release").is_file() && start.elapsed() < Duration::from_secs(12) {
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn retire_recovery(path: &Path) {
    if fs::remove_file(path).is_ok()
        && let Some(parent) = path.parent()
    {
        // Only the now-empty owner folder. A concurrent or sibling recovery
        // record keeps its directory, including records deferred at startup.
        let _ = fs::remove_dir(parent);
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Root {
    pub id: String,
    pub location: Location,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Workspace {
    pub id: String,
    pub roots: Vec<Root>,
}

impl Workspace {
    pub fn from_paths(paths: &[PathBuf]) -> Result<Option<Self>> {
        let mut roots = Vec::new();
        let mut keys = Vec::new();
        for path in paths {
            let location = Location::new(path)?;
            if !keys.contains(&location.key) {
                keys.push(location.key.clone());
                roots.push(Root {
                    id: location.key.clone(),
                    location,
                });
            }
        }
        if roots.is_empty() {
            return Ok(None);
        }
        keys.sort();
        Ok(Some(Self {
            id: digest(serde_json::to_vec(&keys).unwrap()),
            roots,
        }))
    }

    fn valid(&self) -> bool {
        let mut keys = Vec::new();
        for root in &self.roots {
            let location = &root.location;
            if !location.path.is_absolute()
                || !location.canonical_path.is_absolute()
                || root.id != location.key
                || keys.contains(&root.id)
                || location.key != digest(location.canonical_path.to_string_lossy().as_bytes())
            {
                return false;
            }
            keys.push(root.id.clone());
        }
        keys.sort();
        !keys.is_empty() && self.id == digest(serde_json::to_vec(&keys).unwrap())
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowData {
    pub id: String,
    pub updated_at_ms: u64,
    pub last_activated_at_ms: u64,
    pub workspace: Option<Workspace>,
    pub geometry: Value,
    pub layout: Value,
    pub project_view: Value,
    pub documents: Vec<Snapshot>,
    pub active_document_id: Option<String>,
}

impl WindowData {
    fn valid(&self) -> bool {
        let mut seen = HashSet::new();
        valid_id(&self.id)
            && self.workspace.as_ref().is_none_or(Workspace::valid)
            && self
                .documents
                .iter()
                .all(|doc| doc.valid() && seen.insert(&doc.id))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Checkpoint {
    context_token: String,
    sequence: u64,
    close_transaction_id: Option<String>,
    layout: Value,
    project_view: Value,
    documents: Vec<Edit>,
    active_document_id: Option<String>,
    dirty_contents: Vec<Update>,
    preview_document_id: Option<String>,
}

#[derive(Clone)]
pub struct Editor {
    pub data: WindowData,
    pub token: String,
    pub docs: Vec<Document>,
    pub preview: Option<String>,
    pub canceled_preview: u64,
    pub close_transaction: Option<String>,
    pub geometry_restored: bool,
    pub untitled_count: u64,
    sequence: u64,
    request_hash: String,
    receipt: Option<Value>,
}

impl Editor {
    fn new(settings: &Settings) -> Self {
        let time = now();
        Self {
            data: WindowData {
                id: id(),
                updated_at_ms: time,
                last_activated_at_ms: time,
                workspace: None,
                geometry: json!({
                    "normalBounds": {"x": 0, "y": 0, "width": 1200, "height": 800},
                    "maximized": false, "displayId": null,
                }),
                layout: settings.layout(),
                project_view: json!({"roots": []}),
                documents: Vec::new(),
                active_document_id: None,
            },
            token: id(),
            docs: Vec::new(),
            preview: None,
            canceled_preview: 0,
            close_transaction: None,
            geometry_restored: false,
            untitled_count: 0,
            sequence: 0,
            request_hash: String::new(),
            receipt: None,
        }
    }

    // A new renderer starts its own sequence at one. Late messages from a
    // previous webview must never overwrite the current document snapshots.
    pub fn reset_context(&mut self) {
        self.token = id();
        self.sequence = 0;
        self.receipt = None;
        self.request_hash.clear();
        self.close_transaction = None;
    }

    pub fn refresh(&mut self) {
        self.data.documents = self.docs.iter().map(|doc| doc.snapshot.clone()).collect();
        self.data.updated_at_ms = now();
        if !self
            .docs
            .iter()
            .any(|doc| Some(&doc.snapshot.id) == self.data.active_document_id.as_ref())
        {
            self.data.active_document_id = self.docs.first().map(|doc| doc.snapshot.id.clone());
        }
    }

    pub fn add_untitled(
        &mut self,
        title: &str,
        text: &str,
        prefs: &Value,
        selected: bool,
    ) -> Value {
        self.untitled_count = self
            .docs
            .iter()
            .filter_map(|d| {
                d.snapshot
                    .title
                    .strip_prefix("Untitled-")?
                    .parse::<u64>()
                    .ok()
            })
            .max()
            .unwrap_or_default()
            .max(self.untitled_count)
            .saturating_add(1);
        let title = if title.is_empty() {
            format!("Untitled-{}", self.untitled_count)
        } else {
            title.to_string()
        };
        let doc = Document::blank(title, text.into(), prefs);
        if selected {
            self.data.active_document_id = Some(doc.snapshot.id.clone());
        }
        let payload = doc.payload(selected, &json!({}), vec![]);
        self.docs.push(doc);
        self.refresh();
        payload
    }

    pub fn open(&mut self, doc: Document, selected: bool, options: &Value) -> Value {
        let mut retire = Vec::new();
        let preview = options["preview"] == true;
        self.docs.retain(|entry| {
            let snapshot = &entry.snapshot;
            let old_preview = preview
                && self.preview.as_ref() == Some(&snapshot.id)
                && matches!(snapshot.content, Content::Disk { .. });
            let empty = selected
                && self.data.active_document_id.as_ref() == Some(&snapshot.id)
                && matches!(snapshot.resource, Resource::Untitled)
                && matches!(snapshot.content, Content::Empty);
            if old_preview || empty {
                retire.push(snapshot.id.clone());
                false
            } else {
                true
            }
        });
        if preview {
            self.preview = Some(doc.snapshot.id.clone());
        }
        if selected {
            self.data.active_document_id = Some(doc.snapshot.id.clone());
        }
        let payload = doc.payload(selected, options, retire);
        self.docs.push(doc);
        self.refresh();
        payload
    }

    pub fn document(&self, document: &str) -> Result<&Document> {
        self.docs
            .iter()
            .find(|d| d.snapshot.id == document)
            .ok_or_else(|| "Unknown document".into())
    }

    pub fn document_mut(&mut self, document: &str) -> Result<&mut Document> {
        self.docs
            .iter_mut()
            .find(|d| d.snapshot.id == document)
            .ok_or_else(|| "Unknown document".into())
    }

    fn prepare(&mut self, request: Checkpoint, hash: String) -> Result<Option<Value>> {
        if request.context_token != self.token {
            return Err("stale-context".into());
        }
        if request.sequence == 0
            || request.sequence > 9_007_199_254_740_991
            || (request.close_transaction_id.is_some()
                && request.close_transaction_id != self.close_transaction)
        {
            return Err("invalid-data".into());
        }
        if request.sequence < self.sequence
            || (request.sequence == self.sequence && self.request_hash != hash)
        {
            return Err("stale-sequence".into());
        }
        if request.sequence == self.sequence && self.receipt.is_some() {
            return Ok(self.receipt.clone());
        }
        let count = request.dirty_contents.len();
        let mut updates: HashMap<String, Update> = request
            .dirty_contents
            .into_iter()
            .map(|body| (body.document_id.clone(), body))
            .collect();
        if updates.len() != count || request.documents.len() != self.docs.len() {
            return Err("invalid-data".into());
        }
        // Prepare the whole batch off to the side. Clones share immutable Markdown
        // buffers, so moving a cursor does not copy every tab or rehash each file.
        let mut current: HashMap<_, _> = self
            .docs
            .iter()
            .map(|doc| (doc.snapshot.id.as_str(), doc))
            .collect();
        let mut ordered = Vec::with_capacity(self.docs.len());
        for edit in request.documents {
            let mut staged = current
                .remove(edit.id.as_str())
                .ok_or("invalid-data")?
                .clone();
            let body = updates.remove(&edit.id);
            staged.apply(edit, body)?;
            ordered.push(staged);
        }
        if !updates.is_empty()
            || request
                .active_document_id
                .as_ref()
                .is_some_and(|key| !ordered.iter().any(|doc| &doc.snapshot.id == key))
        {
            return Err("invalid-data".into());
        }
        self.docs = ordered;
        self.data.layout = clean_layout(&request.layout);
        self.data.project_view = clean_project(&request.project_view);
        self.data.active_document_id = request.active_document_id;
        self.preview = request.preview_document_id;
        self.refresh();
        self.sequence = request.sequence;
        self.request_hash = hash;
        self.receipt = None;
        Ok(None)
    }
}

fn clean_layout(input: &Value) -> Value {
    let mut layout = DEFAULTS["layout"].clone();
    for (section, fields) in [
        ("sidebar", &["visible", "filesExpanded"][..]),
        ("outline", &["visible"][..]),
        ("tabBar", &["visible"][..]),
        ("modes", &["sourceCode", "focus", "typewriter"][..]),
    ] {
        for field in fields {
            if input[section][*field].is_boolean() {
                layout[section][*field] = input[section][*field].clone();
            }
        }
    }
    for (name, field, options) in [
        ("sidebar", "activeView", &["files", "search"][..]),
        ("outline", "position", &["sidebar", "left", "right"][..]),
    ] {
        if input[name][field]
            .as_str()
            .is_some_and(|v| options.contains(&v))
        {
            layout[name][field] = input[name][field].clone();
        }
    }
    if let Some(width) = input["sidebar"]["preferredWidthPx"].as_f64() {
        layout["sidebar"]["preferredWidthPx"] = json!(width.max(220.0));
    }
    if let Some(width) = input["outline"]["preferredWidthPx"].as_f64() {
        layout["outline"]["preferredWidthPx"] = json!(width.clamp(180.0, 600.0));
    }
    let opened = &input["sidebar"]["openedFiles"];
    if opened["expanded"].is_boolean() {
        layout["sidebar"]["openedFiles"]["expanded"] = opened["expanded"].clone();
    }
    if opened["preferredHeightPx"]
        .as_f64()
        .is_some_and(|n| n >= 0.0)
    {
        layout["sidebar"]["openedFiles"]["preferredHeightPx"] = opened["preferredHeightPx"].clone();
    }
    layout
}

fn clean_project(input: &Value) -> Value {
    let mut roots = vec![];
    for root in input["roots"].as_array().into_iter().flatten() {
        if !root["rootId"]
            .as_str()
            .is_some_and(crate::documents::valid_hash)
        {
            continue;
        }
        let paths = root["collapsedPaths"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter(|s| !Path::new(s).is_absolute() && !s.split(['/', '\\']).any(|p| p == ".."))
            .take(2000)
            .collect::<Vec<_>>();
        roots.push(json!({"rootId": root["rootId"], "collapsedPaths": paths}));
    }
    json!({"roots": roots})
}

#[derive(Clone)]
pub struct Session {
    pub dir: PathBuf,
    pub windows: BTreeMap<String, Editor>,
    pub active: Option<String>,
    pub writable: bool,
    pub layout_dirty: bool,
    pub warning: Option<String>,
    pub revision: u64,
    outline_layout_version: u64,
    session_id: String,
    last_window: Option<WindowData>,
    pub recent: Vec<Value>,
    last_workspace: Option<String>,
    empty_layout: Option<Value>,
    next_window: u32,
    deferred: Vec<WindowData>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Previous {
    schema_version: u32,
    #[serde(default)]
    outline_layout_version: Value,
    revision: u64,
    session: PreviousSession,
    recent_workspaces: Vec<Value>,
    last_active_workspace_id: Option<String>,
    recent_empty_window_layout: Option<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PreviousSession {
    id: String,
    windows: Vec<WindowData>,
    #[serde(default)]
    deferred: Vec<WindowData>,
    last_window: Option<WindowData>,
    active_window_id: Option<String>,
    lifecycle: String,
}

impl Previous {
    fn migrate_outline(&mut self, settings: &mut Settings) -> Result<()> {
        if settings.prefs()["tocPosition"] == "right" {
            return Ok(());
        }
        settings.migrate_outline_default()?;
        // Upgrade inactive layouts too, before startup selects windows or
        // defers unsaved drafts. Later checkpoints keep explicit placements.
        let windows = self
            .session
            .windows
            .iter_mut()
            .chain(&mut self.session.deferred)
            .chain(&mut self.session.last_window)
            .map(|window| &mut window.layout);
        let recent = self
            .recent_workspaces
            .iter_mut()
            .chain(&mut self.recent_empty_window_layout)
            .filter_map(|entry| entry.get_mut("layout"));
        for layout in windows.chain(recent) {
            if layout["outline"]["position"] != "left" {
                continue;
            }
            layout["outline"]["position"] = json!("sidebar");
            if layout["outline"]["visible"] != false && layout["sidebar"].is_object() {
                layout["sidebar"]["visible"] = json!(true);
            }
        }
        Ok(())
    }

    fn valid(&self) -> bool {
        let mut ids = HashSet::new();
        self.schema_version == 1
            && self.revision < 9_007_199_254_740_991
            && valid_id(&self.session.id)
            && matches!(self.session.lifecycle.as_str(), "closed" | "running")
            && self
                .session
                .windows
                .iter()
                .chain(self.session.last_window.iter())
                .chain(self.session.deferred.iter())
                .all(|w| {
                    w.valid() && ids.insert(&w.id) && w.documents.iter().all(|d| ids.insert(&d.id))
                })
            && self.recent_workspaces.iter().all(|item| {
                serde_json::from_value::<Workspace>(item["workspace"].clone())
                    .is_ok_and(|w| w.valid())
                    && item["files"].is_array()
            })
    }
}

impl Session {
    pub fn validate_migration(dir: &Path) -> Result<()> {
        let Some(old) = read_json::<Previous>(&dir.join(STATE_FILE)).map_err(|e| e.to_string())?
        else {
            return Ok(());
        };
        if !old.valid() {
            return Err("旧版窗口状态不完整或版本无法识别。".into());
        }
        for window in old
            .session
            .windows
            .iter()
            .chain(old.session.last_window.iter())
            .chain(old.session.deferred.iter())
        {
            for doc in &window.documents {
                if let Content::Recovery { content_revision } = doc.content {
                    let record = Recovery::read(dir, &window.id, &doc.id)?;
                    if record.is_none_or(|r| r.content_revision < content_revision) {
                        return Err("旧版未保存文档无法完整恢复。".into());
                    }
                }
            }
        }
        Ok(())
    }

    pub fn start(
        dir: &Path,
        settings: &mut Settings,
        paths: &[PathBuf],
        read_only: bool,
        force_new: bool,
    ) -> Self {
        let mut session = Self {
            dir: dir.to_owned(),
            windows: BTreeMap::new(),
            active: None,
            writable: true,
            layout_dirty: false,
            warning: None,
            revision: 0,
            outline_layout_version: OUTLINE_LAYOUT_VERSION,
            session_id: id(),
            last_window: None,
            recent: vec![],
            last_workspace: None,
            empty_layout: None,
            next_window: 1,
            deferred: Vec::new(),
        };
        let mut previous = vec![];
        let mut active = None;
        match read_json::<Previous>(&dir.join(STATE_FILE)) {
            Ok(None) => {}
            Ok(Some(mut old)) if old.valid() => {
                let version = old.outline_layout_version.as_u64().unwrap_or_default();
                if version >= OUTLINE_LAYOUT_VERSION {
                    session.outline_layout_version = version;
                } else if let Err(reason) = old.migrate_outline(settings) {
                    // An unwritable preference file must not block draft
                    // recovery or mark the upgrade as complete.
                    session.outline_layout_version = version;
                    eprintln!("Unable to migrate the outline layout: {reason}");
                }
                session.revision = old.revision;
                session.recent = old.recent_workspaces;
                session.last_workspace = old.last_active_workspace_id;
                session.empty_layout = old.recent_empty_window_layout;
                previous = old.session.windows;
                session.deferred = old.session.deferred;
                if previous.is_empty() {
                    previous.extend(old.session.last_window);
                }
                active = old.session.active_window_id;
            }
            _ => session.writable = false,
        }
        let prefs = settings.prefs();
        if !paths.is_empty() {
            let read_only_files = read_only.then_some(paths);
            if prefs["openFilesInNewWindow"] == true && !force_new {
                for path in paths {
                    session.new_window(settings, std::slice::from_ref(path), read_only_files);
                }
            } else {
                session.new_window(settings, paths, read_only_files);
            }
        } else {
            match prefs["startUpAction"].as_str().unwrap_or("restoreAll") {
                "blank" => {}
                "folder" => {
                    let folder =
                        PathBuf::from(prefs["defaultDirectoryToOpen"].as_str().unwrap_or(""));
                    if folder.is_dir() && fs::read_dir(&folder).is_ok() {
                        session.new_window(settings, &[folder], None);
                    } else {
                        session.warning = Some(format!(
                            "{}: {}",
                            settings.t("sideBar.tree.unavailableFolder"),
                            folder.display()
                        ));
                    }
                }
                "openLastFolder" => {
                    let candidate = session
                        .recent
                        .iter()
                        .find(|entry| {
                            entry["workspace"]["id"].as_str() == session.last_workspace.as_deref()
                        })
                        .or_else(|| session.recent.first());
                    if let Some(recent) = candidate
                        && let Ok(workspace) =
                            serde_json::from_value::<Workspace>(recent["workspace"].clone())
                    {
                        let editor = session.workspace_editor(settings, workspace);
                        session.insert(editor);
                    }
                }
                action => {
                    let restore = if action == "restoreLastWindow" {
                        let selected = previous
                            .iter()
                            .enumerate()
                            .max_by_key(|(_, w)| {
                                (active.as_ref() == Some(&w.id), w.last_activated_at_ms)
                            })
                            .map(|(i, _)| i);
                        selected
                            .map(|idx| previous.remove(idx))
                            .into_iter()
                            .collect()
                    } else {
                        previous.append(&mut session.deferred);
                        std::mem::take(&mut previous)
                    };
                    for data in restore {
                        if let Some(editor) = session.restore(data, settings) {
                            let preferred = active.as_ref() == Some(&editor.data.id);
                            let label = session.insert(editor);
                            if preferred {
                                session.active = Some(label);
                            }
                        }
                    }
                }
            }
        }
        // Explicit arguments, blank/folder startup, and "restore last window"
        // may hide older windows. Preserve the membership of unsaved drafts
        // across checkpoints until a later "restore all" can display them.
        for mut window in previous {
            session.merge_recovery(&mut window);
            window.documents.retain(Snapshot::dirty);
            if window.documents.is_empty() {
                continue;
            }
            if !window
                .documents
                .iter()
                .any(|doc| window.active_document_id.as_ref() == Some(&doc.id))
            {
                window.active_document_id = Some(window.documents[0].id.clone());
            }
            session.deferred.push(window);
        }
        if session.windows.is_empty() {
            session.new_window(settings, &[], None);
        }
        session
    }

    fn merge_recovery(&mut self, data: &mut WindowData) -> HashMap<String, Recovery> {
        let mut records = HashMap::new();
        let recovery_dir = self.dir.join("recovery").join(&data.id);
        match fs::read_dir(&recovery_dir) {
            Ok(entries) => {
                for entry in entries {
                    let Ok(entry) = entry else {
                        self.writable = false;
                        continue;
                    };
                    let path = entry.path();
                    if path.extension().is_none_or(|ext| ext != "json") {
                        continue;
                    }
                    let Some(name) = path
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .filter(|s| valid_id(s))
                    else {
                        continue;
                    };
                    let record = match Recovery::read(&self.dir, &data.id, name) {
                        Ok(Some(r)) => r,
                        Ok(None) => continue,
                        Err(_) => {
                            self.writable = false;
                            continue;
                        }
                    };
                    let existing = data.documents.iter_mut().find(|doc| doc.id == name);
                    if let Some(snapshot) = existing {
                        if let Content::Recovery { content_revision } = snapshot.content
                            && content_revision > record.content_revision
                        {
                            continue;
                        }
                        if record.status == "discarded" {
                            data.documents.retain(|doc| doc.id != name);
                        } else if let Some(mut next) = record.document.clone() {
                            if record.updated_at_ms <= data.updated_at_ms
                                && next.content == snapshot.content
                            {
                                next.read_only = snapshot.read_only;
                                next.view = snapshot.view.clone();
                            }
                            *snapshot = next;
                        }
                    } else if record.status == "dirty"
                        && let Some(snapshot) = record.document.clone()
                    {
                        data.documents.push(snapshot);
                    }
                    records.insert(name.to_string(), record);
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => self.writable = false,
        }
        records
    }

    fn restore(&mut self, mut data: WindowData, settings: &Settings) -> Option<Editor> {
        let mut editor = Editor::new(settings);
        let prefs = settings.prefs();
        let mut records = self.merge_recovery(&mut data);
        for mut snapshot in data.documents.drain(..) {
            let dirty = snapshot.dirty();
            if prefs["restoreEditors"] == false && !dirty {
                continue;
            }
            if prefs["restoreViewState"] == false {
                snapshot.view = Value::Null;
            }
            let record = records.remove(&snapshot.id);
            match Document::restore(snapshot, record, prefs) {
                Ok(doc) => editor.docs.push(doc),
                Err(_) if dirty => self.writable = false,
                Err(_) => {}
            }
        }
        if editor.docs.is_empty() && data.workspace.is_none() {
            return None;
        }
        // A damaged window rectangle must not prevent a valid draft from opening.
        // Placement and move handlers update fields on this object.
        let restore_layout = prefs["restoreLayoutState"] != false;
        editor.geometry_restored = restore_layout && data.geometry.is_object();
        if !editor.geometry_restored {
            data.geometry = editor.data.geometry.clone();
        }
        if restore_layout {
            data.layout = clean_layout(&data.layout);
            data.project_view = clean_project(&data.project_view);
        } else {
            data.layout = settings.layout();
            data.project_view = json!({"roots": []});
        }
        editor.data = data;
        editor.refresh();
        Some(editor)
    }

    fn workspace_editor(&self, settings: &Settings, workspace: Workspace) -> Editor {
        let mut editor = Editor::new(settings);
        if let Some(recent) = self
            .recent
            .iter()
            .find(|item| item["workspace"]["id"] == workspace.id)
        {
            if settings.prefs()["restoreLayoutState"] != false {
                editor.data.layout = clean_layout(&recent["layout"]);
                editor.data.project_view = clean_project(&recent["projectView"]);
            }
            if settings.prefs()["restoreEditors"] != false {
                for file in recent["files"].as_array().into_iter().flatten() {
                    let Some(path) = file["location"]["path"].as_str() else {
                        continue;
                    };
                    if let Ok(mut doc) = Document::open(
                        Path::new(path),
                        settings.prefs(),
                        false,
                        file["readOnly"].as_bool(),
                    ) {
                        if settings.prefs()["restoreViewState"] != false {
                            doc.snapshot.view = file["view"].clone();
                            normalize_view_fields(&mut doc.snapshot.view);
                        }
                        if file["location"]["key"] == recent["activeFileKey"] {
                            editor.data.active_document_id = Some(doc.snapshot.id.clone());
                        }
                        editor.docs.push(doc);
                    }
                }
            }
        }
        editor.data.workspace = Some(workspace);
        editor.refresh();
        editor
    }

    pub fn new_window(
        &mut self,
        settings: &Settings,
        paths: &[PathBuf],
        read_only_files: Option<&[PathBuf]>,
    ) -> String {
        let folders: Vec<_> = paths.iter().filter(|p| p.is_dir()).cloned().collect();
        let prefs = settings.prefs();
        let mut editor = match Workspace::from_paths(&folders) {
            Ok(Some(workspace)) => self.workspace_editor(settings, workspace),
            _ => {
                let mut editor = Editor::new(settings);
                if folders.is_empty()
                    && prefs["restoreLayoutState"] != false
                    && let Some(entry) = &self.empty_layout
                {
                    let mut saved = clean_layout(&entry["layout"]);
                    if paths.is_empty() {
                        editor.data.layout = saved;
                    } else if saved["outline"]["position"]
                        == editor.data.layout["outline"]["position"]
                    {
                        // A file opened directly still uses the non-workspace sidebar.
                        // Keep its visibility and folds without reopening an old search
                        // or overriding the requested document's editing mode.
                        saved["sidebar"]["activeView"] = json!("files");
                        editor.data.layout["sidebar"] = saved["sidebar"].take();
                        editor.data.layout["outline"] = saved["outline"].take();
                    }
                }
                editor
            }
        };
        // A CLI request can split a folder and its files into different windows.
        // Apply its explicit overrides to matching restored tabs in every group.
        if !editor.docs.is_empty()
            && let Some(files) = read_only_files
        {
            let keys: HashSet<_> = files
                .iter()
                .filter_map(|p| Location::new(p).ok().map(|l| l.key))
                .collect();
            for doc in &mut editor.docs {
                if doc
                    .snapshot
                    .location()
                    .is_some_and(|l| keys.contains(&l.key))
                {
                    doc.snapshot.read_only = true;
                }
            }
        }
        for path in paths.iter().filter(|p| !p.is_dir()) {
            let Ok(doc) = Document::open(path, prefs, true, read_only_files.map(|_| true)) else {
                continue;
            };
            let key = doc.snapshot.location().map(|l| &l.key);
            let existing = editor
                .docs
                .iter()
                .find(|d| d.snapshot.location().map(|l| &l.key) == key);
            if let Some(entry) = existing {
                editor.data.active_document_id = Some(entry.snapshot.id.clone());
            } else {
                if !folders.is_empty() {
                    editor.data.active_document_id = Some(doc.snapshot.id.clone());
                }
                editor.docs.push(doc);
            }
        }
        if editor.docs.is_empty() {
            editor.add_untitled("", "", prefs, true);
        }
        editor.refresh();
        self.insert(editor)
    }

    fn insert(&mut self, mut editor: Editor) -> String {
        let label = format!("editor-{}", self.next_window);
        self.next_window += 1;
        editor.refresh();
        self.last_window = None;
        self.windows.insert(label.clone(), editor);
        self.active.get_or_insert_with(|| label.clone());
        label
    }

    pub fn editor(&self, label: &str) -> Result<&Editor> {
        self.windows
            .get(label)
            .ok_or_else(|| "stale-context".into())
    }

    pub fn editor_mut(&mut self, label: &str) -> Result<&mut Editor> {
        self.windows
            .get_mut(label)
            .ok_or_else(|| "stale-context".into())
    }

    pub fn initialization(
        &mut self,
        label: &str,
        settings: &Settings,
        roots: &Value,
    ) -> Result<Value> {
        // Router remounts create a fresh WindowSession even without booting a
        // new WebView. Like the Electron owner, rotate only the renderer token
        // and sequence, preserving live drafts, revisions and file identities.
        self.editor_mut(label)?.reset_context();
        let editor = self.editor(label)?;
        let contents: Vec<_> = editor
            .docs
            .iter()
            .map(|d| {
                json!({
                    "documentId": d.snapshot.id, "contentRevision": d.revision, "markdown": d.body,
                    "wordCount": d.word_count(),
                })
            })
            .collect();
        let statuses: Vec<_> = editor.docs.iter().filter(|d| d.disk_missing || d.disk_conflict)
            .map(|d| json!({"documentId": d.snapshot.id, "diskMissing": d.disk_missing, "diskConflict": d.disk_conflict})).collect();
        Ok(json!({
            "context": {"contextToken": editor.token}, "preferences": settings.prefs(),
            "snapshot": editor.data, "documentContents": contents,
            "persistenceAvailable": self.writable, "documentStatuses": statuses,
            "startupWarning": self.warning, "projectRoots": roots,
        }))
    }

    fn remember(&mut self, label: &str) {
        let Some(editor) = self.windows.get(label) else {
            return;
        };
        let active = self.active.as_deref() == Some(label);
        let data = &editor.data;
        let Some(workspace) = &data.workspace else {
            if active {
                self.empty_layout =
                    Some(json!({"updatedAtMs": data.updated_at_ms, "layout": data.layout}));
            }
            return;
        };
        let index = self
            .recent
            .iter()
            .position(|r| r["workspace"]["id"] == workspace.id);
        if !active && index.is_some_and(|i| self.recent[i]["sourceWindowId"] != data.id) {
            return;
        }
        let mut seen = HashSet::new();
        let mut files = Vec::new();
        let mut active_file = None;
        for doc in &editor.docs {
            let Resource::File {
                location,
                pending_creation: false,
            } = &doc.snapshot.resource
            else {
                continue;
            };
            let Some(saved) = &doc.saved else { continue };
            if !seen.insert(&location.key) {
                continue;
            }
            let focused = data.active_document_id.as_ref() == Some(&doc.snapshot.id);
            if focused {
                active_file = Some(&location.key);
                if files.len() == 100 {
                    files.pop();
                }
            }
            if files.len() < 100 {
                files.push(json!({
                    "location": location, "readOnly": doc.snapshot.read_only,
                    "saveFormat": saved.format, "view": doc.snapshot.view,
                }));
            }
        }
        let entry = json!({
            "workspace": workspace, "updatedAtMs": data.updated_at_ms, "sourceWindowId": data.id,
            "layout": data.layout, "projectView": data.project_view, "files": files, "activeFileKey": active_file,
        });
        if let Some(i) = index {
            self.recent.remove(i);
        }
        if active {
            self.last_workspace = Some(workspace.id.clone());
            self.recent.insert(0, entry);
        } else {
            self.recent
                .insert(index.unwrap_or(self.recent.len()), entry);
        }
        self.recent.truncate(50);
    }

    fn write_metadata(&mut self, closing: bool) -> Result<()> {
        let active_id = self
            .active
            .as_ref()
            .and_then(|label| self.windows.get(label))
            .map(|e| &e.data.id);
        let windows = self.windows.values().map(|e| &e.data).collect::<Vec<_>>();
        let revision = self.revision + 1;
        let meta = json!({
            "schemaVersion": 1, "revision": revision, "updatedAtMs": now(),
            "outlineLayoutVersion": self.outline_layout_version,
            "session": {
                "id": self.session_id, "lifecycle": if closing { "closed" } else { "running" },
                "windows": windows, "activeWindowId": active_id, "lastWindow": self.last_window,
                "deferred": &self.deferred,
            },
            "lastActiveWorkspaceId": self.last_workspace,
            "recentWorkspaces": self.recent, "recentEmptyWindowLayout": self.empty_layout,
        });
        // Match the Electron tests that pause a metadata commit while an
        // actual preview, drag or rename request arrives from the window.
        #[cfg(all(debug_assertions, feature = "parity-tests"))]
        if let Ok(delay) = fs::read_to_string(self.dir.join("test-metadata-delay-ms"))
            && let Ok(ms) = delay.parse::<u64>()
        {
            let test = self
                .dir
                .join(format!("test-workspace-{}", std::process::id()));
            if std::env::var_os("MDRE_TEST_DISABLE_SHELL_HISTORY").is_some()
                && test.join(".mdre-test").is_file()
                && test
                    .canonicalize()
                    .ok()
                    .is_some_and(|dir| dir.parent() == self.dir.canonicalize().ok().as_deref())
                && self.windows.values().any(|w| w.data.workspace.is_some())
            {
                // The driver sends an edit while the second workspace commit is in flight.
                let _ = fs::File::create_new(test.join(format!("{revision}.pending")));
            }
            std::thread::sleep(std::time::Duration::from_millis(ms.min(2000)));
        }
        write_json(&self.dir.join(STATE_FILE), &meta)
            .map_err(|_| "storage-unavailable".to_string())?;
        self.revision = revision;
        self.layout_dirty = false;
        Ok(())
    }

    pub fn persist(&mut self, label: &str, closing: bool) -> Result<()> {
        if !self.writable {
            return Err("storage-unavailable".into());
        }
        self.editor_mut(label)?.refresh();
        self.remember(label);
        let mut retired = Vec::new();
        for editor in self.windows.values() {
            for doc in &editor.docs {
                if !doc.pending {
                    continue;
                }
                // Commit bodies before membership. Tombstones prevent a stale dirty
                // draft reappearing if the process dies after saving or discarding.
                let path = doc
                    .record(&self.dir, &editor.data.id, false)
                    .map_err(|_| "storage-unavailable".to_string())?;
                if !doc.snapshot.dirty() {
                    retired.push(path);
                }
            }
        }
        self.write_metadata(closing)?;
        for editor in self.windows.values_mut() {
            for doc in &mut editor.docs {
                doc.pending = false;
            }
        }
        for path in retired {
            retire_recovery(&path);
        }
        Ok(())
    }

    pub fn checkpoint(&mut self, label: &str, payload: Value) -> Result<Value> {
        let hash = digest(serde_json::to_vec(&payload).map_err(|_| "invalid-data")?);
        let request = serde_json::from_value::<Checkpoint>(payload).map_err(|_| "invalid-data")?;
        if let Some(previous) = self.editor_mut(label)?.prepare(request, hash)? {
            return Ok(previous);
        }
        self.persist(label, false)?;
        let receipt = json!({
            "status": "persisted", "receipt": {
                "metadataRevision": self.revision, "documents": self.editor(label)?.data.documents,
            }
        });
        self.editor_mut(label)?.receipt = Some(receipt.clone());
        Ok(receipt)
    }

    // Keep the live membership unchanged until all recovery records and the
    // single manifest for the whole close operation have committed. This also
    // covers a multi-window quit where a later write can fail after an earlier
    // discard was approved.
    fn commit_ends(
        &mut self,
        mut candidate: Self,
        ended: Vec<(String, Document)>,
        label: &str,
        closing: bool,
        is_current: impl Fn() -> bool,
    ) -> Result<Self> {
        if !is_current() {
            return Err("canceled".into());
        }
        if !self.writable {
            if ended.iter().any(|(_, doc)| doc.snapshot.dirty()) {
                return Err("storage-unavailable".into());
            }
            return Ok(candidate);
        }
        let mut written = Vec::new();
        let result = (|| {
            for (owner, doc) in &ended {
                if doc.snapshot.dirty() || doc.pending {
                    let path = doc.record(&self.dir, owner, true)?;
                    written.push((owner, doc, path));
                }
            }
            #[cfg(all(debug_assertions, feature = "parity-tests"))]
            pause_close(&self.dir, "recovery");
            if !is_current() {
                return Err("canceled".into());
            }
            if candidate.windows.contains_key(label) {
                candidate.persist(label, closing)?;
            } else {
                candidate.write_metadata(false)?;
            }
            #[cfg(all(debug_assertions, feature = "parity-tests"))]
            pause_close(&self.dir, "metadata");
            if !is_current() {
                return Err("canceled".into());
            }
            for (_, _, file) in &written {
                retire_recovery(file);
            }
            #[cfg(all(debug_assertions, feature = "parity-tests"))]
            pause_close(&self.dir, "cleanup");
            if !is_current() {
                return Err("canceled".into());
            }
            Ok(())
        })();
        if let Err(error) = result {
            // Attempt every rollback even when one volume write failed.
            let mut failure = error;
            for (owner, doc, _) in written {
                if let Err(reason) = doc.record(&self.dir, owner, false) {
                    failure = reason;
                }
            }
            // If membership was already published, restore the original manifest
            // too. The incoming write could itself be rejected or never finish.
            if candidate.revision > self.revision {
                self.revision = candidate.revision;
                self.write_metadata(false)?;
            }
            return Err(failure);
        }
        Ok(candidate)
    }

    pub fn end_documents(
        &mut self,
        label: &str,
        ids: &[String],
        discard: bool,
        is_current: impl Fn() -> bool,
    ) -> Result<()> {
        let editor = self.editor(label)?;
        let selected: Vec<_> = editor
            .docs
            .iter()
            .filter(|d| ids.contains(&d.snapshot.id))
            .map(|doc| (editor.data.id.clone(), doc.clone()))
            .collect();
        if selected.len() != ids.len()
            || (!discard && selected.iter().any(|(_, doc)| doc.snapshot.dirty()))
        {
            return Err("invalid-data".into());
        }
        let mut candidate = self.clone();
        let current = candidate.editor_mut(label)?;
        current.docs.retain(|d| !ids.contains(&d.snapshot.id));
        current.refresh();
        *self = self.commit_ends(candidate, selected, label, false, is_current)?;
        Ok(())
    }

    pub fn close_windows(
        &mut self,
        approvals: &HashMap<&str, HashMap<String, u64>>,
        quit_all: bool,
        is_current: impl Fn() -> bool,
    ) -> Result<()> {
        let Some(&target) = approvals.keys().next() else {
            return Err("canceled".into());
        };
        let expected = if quit_all { self.windows.len() } else { 1 };
        if approvals.len() != expected {
            return Err("canceled".into());
        }
        let mut candidate = self.clone();
        let mut ended = vec![];
        for (&label, revisions) in approvals {
            let editor = self.editor(label)?;
            for doc in &editor.docs {
                if doc.snapshot.dirty() {
                    if revisions.get(&doc.snapshot.id) != Some(&doc.revision) {
                        return Err("canceled".into());
                    }
                    ended.push((editor.data.id.clone(), doc.clone()));
                }
            }
            if !revisions.is_empty() {
                let current = candidate.editor_mut(label)?;
                current.docs.retain(|d| !d.snapshot.dirty());
                current.refresh();
                candidate.remember(label);
            }
        }
        if !quit_all {
            candidate.remember(target);
            let closed = candidate.windows.remove(target).ok_or("stale-context")?;
            if candidate.windows.is_empty() {
                candidate.last_window = Some(closed.data);
            }
            if candidate.active.as_deref() == Some(target) {
                candidate.active = candidate
                    .windows
                    .iter()
                    .max_by_key(|(_, e)| e.data.last_activated_at_ms)
                    .map(|(label, _)| label.clone());
            }
        }
        let label = if quit_all {
            self.active.as_deref().unwrap_or(target)
        } else {
            target
        }
        .to_owned();
        *self = self.commit_ends(candidate, ended, &label, quit_all, is_current)?;
        if quit_all {
            // Keep the closed manifest intact while native destroy callbacks drain.
            self.windows.clear();
            self.active = None;
        }
        Ok(())
    }
}
