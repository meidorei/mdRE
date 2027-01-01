use crate::windows;
use mdre::{
    profile::{MARKDOWN, OptionsCli},
    session::Session,
    settings::{DEFAULTS, LANGUAGES, Settings, translations},
    storage::{Result, read_json},
};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    env,
    fs::File,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, mpsc::SyncSender},
};
use tauri::{
    Manager, WebviewWindow,
    ipc::{Channel, IpcResponse},
};

pub struct Host {
    pub updates: crate::updates::Updates,
    pub transfers: std::sync::RwLock<()>,
    pub directory: PathBuf,
    pub cli: OptionsCli,
    pub sessions: Mutex<Session>,
    settings: Mutex<Settings>,
    // Keep the window key during a debug reload. The next boot still needs
    // to reset the editor context and discard old renderer permissions.
    events: Mutex<HashMap<String, Option<Channel>>>,
    pub checkpoints: Mutex<HashMap<String, SyncSender<bool>>>,
    pending_edits: Mutex<HashMap<String, usize>>,
    pub close_watches: Mutex<HashMap<String, String>>,
    pub opening: Mutex<HashMap<String, SyncSender<()>>>,
    pub layout: Mutex<windows::PendingLayout>,
    pub operations: Mutex<()>,
    pub closing: Mutex<std::collections::HashSet<String>>,
    pub saves: Mutex<()>,
    pub copies: Mutex<crate::clipboard::Copies>,
    pub file_drops: Mutex<HashMap<String, crate::webview::FileDrop>>,
    pub spelling: crate::spelling::Spelling,
    pub searches: Mutex<crate::ripgrep::Searches>,
    pub moves: Mutex<()>,
    pub projects: Mutex<HashMap<String, crate::projects::Project>>,
    pub recents: Mutex<()>,
    pub destinations: Mutex<crate::scope::Grants>,
    pub jump_list: crate::jump_list::JumpList,
    pub editor_ready: std::sync::Condvar,
    _lock: File,
}

pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn arg(args: &[Value], index: usize) -> &Value {
    args.get(index).unwrap_or(&Value::Null)
}

pub fn string(args: &[Value], index: usize) -> Result<&str> {
    arg(args, index)
        .as_str()
        .ok_or_else(|| "Missing argument".into())
}

pub fn resources() -> PathBuf {
    env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .unwrap_or_default()
}

pub fn ripgrep() -> PathBuf {
    if let Some(custom) = env::var_os("MARKTEXT_RIPGREP_PATH") {
        return custom.into();
    }
    let bundled = resources().join("resources/rg.exe");
    if bundled.is_file() || !cfg!(debug_assertions) {
        return bundled;
    }
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../node_modules/@vscode/ripgrep-win32-x64/bin/rg.exe")
}

impl Host {
    pub fn new(directory: PathBuf, cli: OptionsCli, handle: File) -> Result<Self> {
        let dark = windows::dark_mode();
        let mut settings = Settings::load(&directory, dark, true, cli.safe);
        if let Err(reason) = settings.sync_system_theme(dark, true) {
            eprintln!("Unable to update the startup theme: {reason}");
        }
        let session = Session::start(
            &directory,
            &mut settings,
            &cli.paths,
            cli.read_only,
            cli.new_window,
        );
        let spelling =
            crate::spelling::Spelling::new(&directory, cli.disable_spellcheck, settings.prefs());
        Ok(Self {
            updates: crate::updates::Updates::new(
                &directory,
                cfg!(debug_assertions) || cli.debug || cli.safe,
            ),
            transfers: Default::default(),
            spelling,
            directory,
            cli,
            sessions: Mutex::new(session),
            settings: Mutex::new(settings),
            events: Mutex::default(),
            checkpoints: Mutex::default(),
            pending_edits: Mutex::default(),
            close_watches: Mutex::default(),
            opening: Mutex::default(),
            layout: Mutex::default(),
            operations: Mutex::default(),
            closing: Mutex::default(),
            saves: Mutex::default(),
            copies: Mutex::default(),
            file_drops: Mutex::default(),
            searches: Mutex::default(),
            moves: Mutex::default(),
            projects: Mutex::default(),
            recents: Mutex::default(),
            destinations: Mutex::default(),
            jump_list: crate::jump_list::JumpList::new(),
            editor_ready: std::sync::Condvar::new(),
            _lock: handle,
        })
    }

    pub fn settings(&self) -> MutexGuard<'_, Settings> {
        lock(&self.settings)
    }
    pub fn session(&self) -> MutexGuard<'_, Session> {
        let mut session = lock(&self.sessions);
        lock(&self.layout).apply(&mut session);
        session
    }

    // A close holds the session lock through recovery and metadata IO. Mark
    // arriving writes before waiting for it, so the close can still roll back.
    // Never hold pending_edits across a wait for the session lock.
    fn editing_session(&self, label: &str, _checkpoint: Option<&Value>) -> MutexGuard<'_, Session> {
        {
            let mut pending = lock(&self.pending_edits);
            *pending.entry(label.to_owned()).or_default() += 1;
        }
        #[cfg(all(debug_assertions, feature = "parity-tests"))]
        if let Some(request) = _checkpoint
            && let Some(fixture) = mdre::session::close_fixture(&self.directory)
            && fixture.join("held").is_file()
            && let Ok(Some(expected)) = read_json::<Value>(&fixture.join("expected.json"))
            && request["dirtyContents"].as_array().is_some_and(|updates| {
                updates.iter().any(|update| {
                    update["documentId"] == expected["documentId"]
                        && update["markdown"].as_str().map(str::trim)
                            == expected["markdown"].as_str()
                })
            })
        {
            let _ = File::create_new(fixture.join("received"));
        }
        let session = self.session();
        let mut pending = lock(&self.pending_edits);
        if let Some(count) = pending.get_mut(label) {
            *count -= 1;
            if *count == 0 {
                pending.remove(label);
            }
        }
        session
    }

    pub fn has_pending_edit(&self, label: &str) -> bool {
        lock(&self.pending_edits).contains_key(label)
    }

    pub fn startup_labels(&self) -> Result<Vec<String>> {
        let session = self.session();
        let mut labels: Vec<_> = session.windows.keys().cloned().collect();
        labels.sort_by_key(|s| session.active.as_ref() == Some(s));
        Ok(labels)
    }

    fn boot_info(&self) -> Value {
        let version = env!("CARGO_PKG_VERSION");
        let webview = tauri::webview_version().unwrap_or_default();
        let mut env = json!({
            "NODE_ENV": if cfg!(debug_assertions) { "development" } else { "production" },
            "MARKTEXT_VERSION": version, "MARKTEXT_VERSION_STRING": format!("v{version}"),
        });
        for key in ["PATH", "HOME", "MARKTEXT_RIPGREP_PATH"] {
            if let Ok(v) = env::var(key) {
                env[key] = Value::String(v);
            }
        }
        let local = read_json::<Value>(&self.directory.join("browser-settings.json"))
            .ok()
            .flatten();
        json!({
            "platform": "win32", "arch": if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" },
            "versions": {"chrome": webview, "webview2": webview, "tauri": tauri::VERSION},
            "env": env, "paths": { "resources": resources(), "userData": self.directory,
                "cwd": env::current_dir().unwrap_or_default(), "ripgrepBinary": ripgrep() },
            "MARKDOWN_INCLUSIONS": MARKDOWN.iter().map(|s| format!("*.{s}")).collect::<Vec<_>>(),
            "browserSettings": local, "spelling": self.spelling.status(),
        })
    }

    pub fn boot(&self, label: &str, messages: Channel) -> Result<Value> {
        if label != "settings" {
            let mut session = self.session();
            let editor = session.editor_mut(label)?;
            if lock(&self.events).contains_key(label) {
                editor.reset_context();
                self.cancel_searches(label, None);
                lock(&self.file_drops).remove(label);
                lock(&self.destinations).remove(label);
            }
        }
        lock(&self.events).insert(label.to_owned(), Some(messages));
        // The restored editor can receive input before the first async menu refresh.
        let mut boot = self.boot_info();
        boot["keybindings"] = self.settings().bindings.clone();
        Ok(boot)
    }

    pub fn event(&self, label: &str, channel: &str, args: impl serde::Serialize) -> bool {
        #[derive(serde::Serialize)]
        struct Message<'a, T> {
            channel: &'a str,
            args: T,
        }

        let target = lock(&self.events).get(label).cloned().flatten();
        // Serialize directly into the IPC frame. Large documents and search
        // results need no intermediate tree of duplicated serde_json::Values.
        target.is_some_and(|sender| {
            Message { channel, args }
                .body()
                .and_then(|body| sender.send(body))
                .is_ok()
        })
    }

    pub fn broadcast(&self, channel: &str, args: Value) {
        let labels: Vec<_> = lock(&self.events).keys().cloned().collect();
        for label in labels {
            self.event(&label, channel, &args);
        }
    }

    pub fn detached(&self, window: &WebviewWindow) {
        lock(&self.closing).remove(window.label());
        lock(&self.opening).remove(window.label());
        lock(&self.copies).cancel(window.label(), None);
        lock(&self.file_drops).remove(window.label());
        lock(&self.destinations).remove(window.label());
        self.cancel_searches(window.label(), None);
        lock(&self.projects).remove(window.label());
        lock(&self.events).remove(window.label());
        if window.label() != "settings"
            && !self.session().windows.keys().any(|s| s != window.label())
            && let Some(settings) = window.app_handle().get_webview_window("settings")
        {
            let _ = settings.destroy();
        }
    }

    pub fn system_theme_changed(&self, app: &tauri::AppHandle) {
        // Several windows can receive the same notification. Resolve and
        // persist the change once, outside the native window callback.
        let prefs = {
            let mut settings = self.settings();
            match settings.sync_system_theme(windows::dark_mode(), false) {
                Ok(true) => settings.prefs().clone(),
                Ok(false) => return,
                Err(reason) => {
                    eprintln!("Unable to update the system theme: {reason}");
                    return;
                }
            }
        };
        windows::apply_theme(app, &prefs);
        self.broadcast("mt::user-preference", json!([{"theme":prefs["theme"]}]));
        self.broadcast("mt::preferences::changed", json!([prefs]));
    }

    pub fn patch(&self, window: &WebviewWindow, value: &Value) -> Value {
        let (mut live, preferences) = {
            let mut settings = self.settings();
            let live = match settings.patch_with_theme(value, windows::dark_mode()) {
                Ok(live) => live,
                Err(reason) => return json!({"status":"failed", "reason": reason}),
            };
            (live, settings.prefs().clone())
        };
        if live.get("theme").is_some() || live.get("followSystemTheme").is_some() {
            windows::apply_theme(window.app_handle(), &preferences);
        }
        if value.get("treePathExcludePatterns").is_some()
            || value.get("watcherUsePolling").is_some()
        {
            self.restart_watches();
        }
        if let Some(map) = live.as_object_mut() {
            // Existing frames cannot switch their decorations in place.
            map.remove("titleBarStyle");
            if map.contains_key("theme") {
                // Native menu clicks never reach the webview. Sample once and
                // send each window only the position within its own content.
                let app = window.app_handle();
                let cursor = app.cursor_position().ok();
                for (label, target) in app.webview_windows() {
                    let origin = cursor.and_then(|p| windows::theme_origin(&target, p));
                    self.event(&label, "mt::user-preference", (&live, origin));
                }
            } else if !map.is_empty() {
                self.broadcast("mt::user-preference", json!([live]));
            }
        }
        self.broadcast("mt::preferences::changed", json!([preferences]));
        if let Some(language) = value["language"].as_str() {
            self.broadcast("language-changed", json!([language]));
        }
        json!({"status": "persisted", "preferences": preferences})
    }

    pub fn invoke(
        &self,
        window: &WebviewWindow,
        channel: &str,
        mut args: Vec<Value>,
    ) -> Result<Value> {
        let label = window.label();
        if label == "settings"
            && !matches!(
                channel,
                "mt::preferences::get"
                    | "mt::preferences::update"
                    | "mt::preferences::choose-directory"
                    | "mt::boot-info-async"
                    | "mt::fonts::list"
                    | "mt::pandoc::command"
                    | "mt::cmd::exists"
                    | "mt::keybinding-get-pref-keybindings"
                    | "mt::keybinding-save-user-keybindings"
                    | "mt::keybinding-get-keyboard-info"
                    | "mt::shell::open-external"
                    | "mt::shell::open-path"
                    | "mt::fs::is-executable"
                    | "mt::fs::is-file"
                    | "mt::fs::is-directory"
                    | "mt::fs::path-exists"
            )
            && !channel.starts_with("mt::spellchecker-")
            && !channel.starts_with("mt::win::")
            && !channel.starts_with("mt::i18n::")
        {
            return Err("Editor context required".into());
        }
        match channel {
            _ if channel.starts_with("mt::updates::") => {
                self.session().editor(label)?;
                if channel == "mt::updates::claim-prompt" {
                    return Ok(json!(
                        window.is_focused().unwrap_or(false)
                            && self.updates.claim_prompt(string(&args, 0)?)
                    ));
                }
                if channel == "mt::updates::restart" {
                    return match self.quit(window, true) {
                        Ok(()) => Ok(json!("closing")),
                        Err(error) if error == "canceled" || error == "busy" => Ok(json!(error)),
                        Err(error) => Err(error),
                    };
                }
                self.update_command(channel, arg(&args, 0))
            }
            _ if channel.starts_with("mt::spellchecker-") => {
                let result = self.spelling.invoke(channel, &args)?;
                if matches!(
                    channel,
                    "mt::spellchecker-remove-word"
                        | "mt::spellchecker-add-word"
                        | "mt::spellchecker-switch-language"
                        | "mt::spellchecker-set-enabled"
                ) {
                    self.broadcast("mt::spelling-changed", json!([self.spelling.status()]));
                }
                Ok(result)
            }
            "mt::project-remove-root" | "mt::project-retry-root" => Ok(json!(self.edit_project(
                label,
                Path::new(string(&args, 0)?),
                channel == "mt::project-retry-root"
            )?)),
            "mt::rg::start" => self.start_search(
                window,
                args.get_mut(0).ok_or("Missing search request")?.take(),
            ),
            "mt::project-move-item" => Ok(self.sidebar_move(window, arg(&args, 0))),
            "mt::fs::move" => {
                let source = Path::new(string(&args, 0)?);
                let target = Path::new(string(&args, 1)?);
                self.authorize(label, source, crate::scope::Access::ChangeTree)?;
                self.authorize(label, target, crate::scope::Access::ChangeTree)?;
                self.move_file(label, source, target)?;
                Ok(Value::Null)
            }
            "mt::diagram::fetch-plantuml" | "mt::clipboard::read-image-source" => {
                self.image(&args, channel == "mt::diagram::fetch-plantuml")
            }
            "mt::link::fetch-html" => Ok(json!(crate::media::link_html(string(&args, 0)?))),
            "mt::uploader::upload" => {
                let _transfer = self.transfers.read().map_err(|_| "busy")?;
                self.upload_path(arg(&args, 0))
            }
            "mt::fonts::list" => Ok(json!(crate::fonts::list().unwrap_or_default())),
            _ if channel.starts_with("mt::clipboard::") => self.clipboard(window, channel, &args),
            "mt::boot-info-async" => Ok(self.boot_info()),
            "mt::keybinding-get-keyboard-info" => crate::input::keyboard(window),
            "mt::state::get-window-initialization" => {
                let settings = self.settings();
                let mut session = self.session();
                let roots =
                    self.project_snapshot(label, session.editor(label)?.data.workspace.as_ref());
                session.initialization(label, &settings, &roots)
            }
            "mt::state::register-untitled" => {
                let req = arg(&args, 0);
                let prefs = self.settings().prefs().clone();
                let mut session = self.editing_session(label, None);
                let editor = session.editor_mut(label)?;
                if req["contextToken"] != editor.token {
                    return Ok(json!({"status":"failed", "reason":"stale-context"}));
                }
                let payload = editor.add_untitled(
                    req["title"].as_str().unwrap_or(""),
                    req["markdown"].as_str().unwrap_or(""),
                    &prefs,
                    req["selected"] != false,
                );
                let failed = session.persist(label, false).is_err();
                drop(session);
                if failed {
                    self.report_storage_error(label);
                }
                self.event(label, "mt::state::document-opened", [&payload]);
                Ok(json!({"status":"registered", "document": payload["document"]}))
            }
            "mt::state::checkpoint" => {
                let input = args.get_mut(0).ok_or("Missing checkpoint")?.take();
                let closing = input["closeTransactionId"].as_str().map(str::to_owned);
                let mut session = self.editing_session(label, Some(&input));
                #[cfg(feature = "parity-tests")]
                crate::test_timing::mark("checkpoint", "apply");
                let result = session.checkpoint(label, input);
                #[cfg(feature = "parity-tests")]
                crate::test_timing::mark("checkpoint", "stored");
                if let Some(transaction) = closing
                    && let Ok(editor) = session.editor_mut(label)
                    && editor.close_transaction.as_ref() == Some(&transaction)
                {
                    editor.close_transaction = None;
                    if let Some(tx) = lock(&self.checkpoints).remove(&transaction) {
                        let _ = tx.try_send(
                            result.is_ok()
                                || (!session.writable
                                    && result.as_ref().err().map(String::as_str)
                                        == Some("storage-unavailable")),
                        );
                    }
                }
                Ok(result.unwrap_or_else(|reason| json!({"status": "failed", "reason": reason})))
            }
            "mt::state::save-document" => {
                let token = string(&args, 0)?;
                if self.editing_session(label, None).editor(label)?.token != token {
                    return Ok(json!({"status":"failed"}));
                }
                let document = string(&args, 1)?;
                Ok(self.save(window, document, arg(&args, 2) == true, false))
            }
            "mt::state::close-documents" => {
                if self.session().editor(label)?.token != string(&args, 0)? {
                    return Ok(json!({"status":"failed"}));
                }
                let ids: Vec<String> =
                    serde_json::from_value(arg(&args, 1).clone()).map_err(|e| e.to_string())?;
                let status = self.close_tabs(window, &ids);
                if status == "failed" {
                    self.report_storage_error(label);
                }
                Ok(json!({"status": status}))
            }
            "mt::set-document-read-only" => {
                let mut session = self.editing_session(label, None);
                let doc = session.editor_mut(label)?.document_mut(string(&args, 0)?)?;
                doc.write_blocked = arg(&args, 1).as_bool().ok_or("Invalid mode")?;
                Ok(Value::Null)
            }
            "mt::preferences::get" => Ok(self.settings().prefs().clone()),
            "mt::preferences::update" => Ok(self.patch(window, arg(&args, 0))),
            "mt::preferences::choose-directory" => Ok(json!(
                rfd::FileDialog::new().set_parent(window).pick_folder()
            )),
            "mt::i18n::load" => Ok(translations(string(&args, 0)?)),
            "mt::i18n::supported" => Ok(json!(LANGUAGES)),
            "mt::i18n::is-supported" => Ok(json!(LANGUAGES.contains(&string(&args, 0)?))),
            "mt::keybinding-get-pref-keybindings" => Ok(json!({
                "defaultKeybindings": DEFAULTS["keybindings"], "userKeybindings": self.settings().overrides,
            })),
            "mt::keybinding-save-user-keybindings" => {
                let saved = self.settings().apply_keys(arg(&args, 0), true);
                if saved {
                    let bindings = self.settings().bindings.clone();
                    self.broadcast("mt::keybindings-response", json!([bindings]));
                }
                Ok(json!(saved))
            }
            "mt::win::is-fullscreen" => Ok(json!(window.is_fullscreen().unwrap_or(false))),
            "mt::menu::set-bar" => {
                crate::input::set_bar(window, args.into_iter().next().ok_or("Missing menu")?)?;
                Ok(Value::Null)
            }
            "mt::win::is-always-on-top" => Ok(json!(window.is_always_on_top().unwrap_or(false))),
            "mt::win::is-maximized" => Ok(json!(window.is_maximized().unwrap_or(false))),
            "mt::get-recently-used-documents"
            | "mt::ask-for-image-path"
            | "mt::ask-for-image-auto-path"
            | "mt::dialog::show-save"
            | "mt::cmd::exists"
            | "mt::pandoc::command"
            | "mt::shell::open-external"
            | "mt::shell::open-path"
            | "mt::paths::is-image"
            | "mt::fs-trash-item" => self.file_invoke(window, channel, &args),
            _ if channel.starts_with("mt::fs::") => self.file_invoke(window, channel, &args),
            _ => Err(format!("Unknown invoke channel: {channel}")),
        }
    }

    pub fn report_storage_error(&self, label: &str) {
        let message = self.settings().t("sideBar.tree.sessionSaveFailed");
        self.event(
            label,
            "mt::show-notification",
            json!([{
                "title":message, "type":"error",
                "message":"Keep this window open and save your documents before quitting."
            }]),
        );
    }

    fn quit(&self, window: &WebviewWindow, restart: bool) -> Result<()> {
        let mut editors = window
            .app_handle()
            .webview_windows()
            .into_iter()
            .filter(|(name, _)| name.starts_with("editor-"))
            .map(|(_, w)| w)
            .collect::<Vec<_>>();
        // Prompt in creation order, independent of window focus.
        editors.sort_by_key(|w| {
            w.label()
                .strip_prefix("editor-")
                .and_then(|id| id.parse::<u32>().ok())
        });
        self.close_windows(&editors, true, restart)
    }

    pub fn send(&self, window: &WebviewWindow, channel: &str, args: Vec<Value>) -> Result<()> {
        let label = window.label();
        let value = arg(&args, 0);
        if label == "settings"
            && matches!(
                channel,
                "mt::window::drop"
                    | "mt::cmd-import-file"
                    | "mt::format-link-click"
                    | "mt::response-print"
                    | "mt::response-export"
                    | "mt::response-pandoc-export"
                    | "mt::ask-for-open-project-in-sidebar"
                    | "mt::open-file"
                    | "mt::open-file-by-window-id"
                    | "mt::open-directory-by-window-id"
                    | "mt::rename"
                    | "mt::response-file-move-to"
                    | "mt::cancel-pending-preview"
                    | "mt::project-renderer-ready"
                    | "mt::window-add-file-path"
                    | "mt::window-tab-closed"
                    | "mt::forget-document"
                    | "mt::add-recently-used-document"
                    | "mt::remove-recently-used-document"
            )
        {
            return Err("Editor context required".into());
        }
        match channel {
            "mt::shell::open-external" => crate::shell::external(window, string(&args, 0)?)?,
            "mt::shell::show-item" => crate::shell::reveal(Path::new(string(&args, 0)?))?,
            "mt::license" => self.license(window, value == true)?,
            "mt::native-edit" => crate::webview::edit(window, string(&args, 0)?)?,
            "mt::state::cancel-close" => {
                let mut watches = lock(&self.close_watches);
                if watches.get(label).map(String::as_str) == value.as_str() {
                    watches.remove(label);
                    #[cfg(all(debug_assertions, feature = "parity-tests"))]
                    if let Some(fixture) = mdre::session::close_fixture(&self.directory) {
                        let _ = File::create_new(fixture.join("input"));
                    }
                }
            }
            "mt::debug-reload" if self.cli.debug => {
                let _operation = lock(&self.operations);
                if label != "settings" {
                    self.flush(label)?;
                }
                // Tauri posts an end callback when the channel is dropped.
                // Send it while the old renderer is still awaiting this
                // acknowledgement, before the new JS context replaces it.
                let old = lock(&self.events).get_mut(label).and_then(Option::take);
                drop(old);
            }
            "mt::debug-tools" if self.cli.debug => {
                if window.is_devtools_open() {
                    window.close_devtools();
                } else {
                    window.open_devtools();
                }
            }
            "mt::add-recently-used-document" => self.record_recent(Path::new(string(&args, 0)?)),
            "mt::remove-recently-used-document" => {
                let path = Path::new(string(&args, 0)?);
                self.recent(|items| items.retain(|v| v != path))?;
            }
            "menu-clear-recently-used" => {
                self.recent(Vec::clear)?;
                self.jump_list.clear();
            }
            // The original screen capture command only exists on macOS.
            "mt::make-screenshot" => {}
            "mt::response-print" => crate::webview::show_print_dialog(window)?,
            "mt::response-export" | "mt::response-pandoc-export" => {
                let _transfer = self.transfers.read().map_err(|_| "busy")?;
                self.export_request(window, value, channel == "mt::response-pandoc-export");
            }
            "mt::cmd-open-file"
            | "mt::window::drop"
            | "mt::cmd-import-file"
            | "mt::cmd-open-folder"
            | "mt::cmd-add-folder"
            | "mt::ask-for-open-project-in-sidebar"
            | "mt::open-file"
            | "mt::open-file-by-window-id"
            | "mt::open-directory-by-window-id"
            | "mt::open-help-document"
            | "mt::open-keybindings-config"
            | "mt::keybinding-debug-dump-keyboard-info"
            | "mt::format-link-click" => {
                if let Err(error) = self.open_request(window, channel, &args) {
                    self.event(
                        label,
                        "mt::show-notification",
                        json!([{"title":"mdRE","type":"error","message":error}]),
                    );
                }
            }
            "mt::project-renderer-ready" => self.project_ready(window)?,
            "mt::window-add-file-path" | "mt::window-tab-closed" | "mt::forget-document" => {
                self.watch_files(label)
            }
            "mt::rg::cancel" => self.cancel_searches(label, Some(string(&args, 0)?)),
            "mt::rename" | "mt::response-file-move-to" => {
                if let Err(error) =
                    self.rename_document(window, value, channel == "mt::response-file-move-to")
                {
                    self.event(
                        label,
                        "mt::show-notification",
                        json!([{"title":"mdRE","type":"error","message":error}]),
                    );
                }
            }
            "mt::app-try-quit" => {
                if let Err(reason) = self.quit(window, false)
                    && reason != "canceled"
                {
                    self.report_storage_error(label);
                }
            }
            "mt::menu::popup" => crate::input::popup(window, value.clone(), arg(&args, 1).clone())?,
            "mt::win::minimize"
            | "mt::win::maximize"
            | "mt::win::unmaximize"
            | "mt::win::toggle-maximize"
            | "mt::win::set-fullscreen"
            | "mt::win::toggle-fullscreen"
            | "mt::window-toggle-always-on-top"
            | "mt::cmd-close-window"
            | "mt::win::close" => windows::control(window, channel, value == true)?,
            "mt::spelling-edit-dictionary" => {
                windows::create(window.app_handle(), "settings", "settings/editor")?
            }
            "mt::open-setting-window" => {
                windows::create(window.app_handle(), "settings", "settings")?
            }
            "mt::cmd-new-editor-window" => {
                let label = {
                    let settings = self.settings();
                    self.session().new_window(&settings, &[], None)
                };
                windows::create(window.app_handle(), &label, "editor")?;
            }
            "mt::get-current-language" => {
                let lang = self.settings().language.clone();
                self.event(label, "mt::current-language", json!([lang]));
            }
            "mt::ask-for-user-preference" | "mt::ask-for-user-data" => {
                let settings = self.settings();
                let requested = if channel == "mt::ask-for-user-data" {
                    settings.data()
                } else {
                    settings.prefs()
                }
                .clone();
                drop(settings);
                self.event(label, "mt::user-preference", json!([requested]));
            }
            "mt::request-keybindings" => {
                let bindings = self.settings().bindings.clone();
                self.event(label, "mt::keybindings-response", json!([bindings]));
            }
            "mt::set-user-preference" => {
                let response = self.patch(window, value);
                if response["status"] == "failed" {
                    return Err(response["reason"].to_string());
                }
            }
            "mt::cmd-toggle-autosave" => {
                let enabled = self.settings().prefs()["autoSave"] != true;
                self.patch(window, &json!({"autoSave": enabled}));
            }
            "mt::set-user-data" => {
                self.settings().patch_data(value)?;
                self.broadcast("mt::user-preference", json!([value]));
            }
            "mt::ask-for-modify-image-folder-path" => {
                let folder = value
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .map(PathBuf::from)
                    .or_else(|| rfd::FileDialog::new().set_parent(window).pick_folder());
                if let Some(path) = folder {
                    let patch = json!({"imageFolderPath":path});
                    self.settings().patch_data(&patch)?;
                    self.broadcast("mt::user-preference", json!([patch]));
                }
            }
            "mt::cancel-pending-preview" => {
                let mut session = self.session();
                let editor = session.editor_mut(label)?;
                editor.canceled_preview = editor
                    .canceled_preview
                    .max(value.as_u64().unwrap_or_default());
            }
            "mt::handle-renderer-error" => {
                if cfg!(debug_assertions) {
                    eprintln!(
                        "Renderer error: {}",
                        value["message"]
                            .as_str()
                            .unwrap_or("Unhandled renderer error")
                    );
                }
            }
            "mt::window-initialized" => {
                let start = lock(&self.opening).remove(label);
                if let Some(cancel_timeout) = start {
                    let _ = cancel_timeout.try_send(());
                    windows::reveal(window)?;
                }
                self.event(
                    label,
                    "mt::window-active-status",
                    json!([{"status":window.is_focused().unwrap_or(true)}]),
                );
            }
            _ => return Err(format!("Unknown send channel: {channel}")),
        }
        Ok(())
    }
}
