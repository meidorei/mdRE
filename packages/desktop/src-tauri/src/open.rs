use crate::{
    desktop::{Host, arg, lock, string},
    shell, windows,
};
use mdre::{
    documents::Document,
    profile::{MARKDOWN, is_markdown},
    storage::{Baseline, Location, Result, atomic_write, write_json},
};
use rfd::FileDialog;
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    sync::LazyLock,
};
use tauri::{AppHandle, Manager, WebviewWindow};

fn decode_path(text: &str) -> String {
    let mut bytes = Vec::with_capacity(text.len());
    let mut input = text.bytes();
    while let Some(b) = input.next() {
        if b == b'%' {
            let Some(a) = input.next().and_then(|c| (c as char).to_digit(16)) else {
                return text.to_owned();
            };
            let Some(b) = input.next().and_then(|c| (c as char).to_digit(16)) else {
                return text.to_owned();
            };
            bytes.push((a * 16 + b) as u8);
        } else {
            bytes.push(b);
        }
    }
    String::from_utf8(bytes).unwrap_or_else(|_| text.to_owned())
}

fn local_link<'a>(dir: &Path, text: &'a str) -> (PathBuf, &'a str) {
    let resolve = |s: &str| {
        let decoded = decode_path(s);
        if Path::new(s).is_absolute() || dir.as_os_str().is_empty() {
            PathBuf::from(decoded)
        } else {
            let mut path = dir.as_os_str().to_owned();
            path.push(r"\");
            path.push(decoded);
            PathBuf::from(path)
        }
    };
    let whole = resolve(text);
    match text.split_once('#') {
        Some((name, fragment)) if !name.is_empty() && !whole.is_file() => (resolve(name), fragment),
        _ => (whole, ""),
    }
}

impl Host {
    pub fn create_editor(
        &self,
        app: &AppHandle,
        files: &[PathBuf],
        read_only_files: Option<&[PathBuf]>,
    ) -> Result<()> {
        let label = {
            let settings = self.settings();
            self.session().new_window(&settings, files, read_only_files)
        };
        if let Err(e) = windows::create(app, &label, "editor") {
            self.session().windows.remove(&label);
            return Err(e);
        }
        for path in files {
            self.record_recent(path);
        }
        Ok(())
    }

    pub fn open_tab(
        &self,
        label: &str,
        path: &Path,
        mut options: Value,
        selected: bool,
        allow_missing: bool,
    ) -> Result<()> {
        if !options.is_object() {
            options = json!({});
        }
        let request = options["requestId"].as_u64();
        if let Some(number) = request {
            let mut state = self.session();
            let editor = state.editor_mut(label)?;
            editor.canceled_preview = editor.canceled_preview.max(number.saturating_sub(1));
        }
        let obsolete = || {
            request.is_some_and(|number| {
                self.session()
                    .editor(label)
                    .is_ok_and(|editor| number <= editor.canceled_preview)
            })
        };
        let _operation = lock(&self.operations);
        #[cfg(feature = "parity-tests")]
        crate::test_timing::mark("open", "locked");
        if options["preview"] == true && obsolete() {
            return Ok(());
        }
        let location = Location::new(path)?;
        let existing = {
            let session = self.session();
            session.editor(label)?.docs.iter().find_map(|d| {
                d.snapshot
                    .location()
                    .filter(|l| l.key == location.key)
                    .map(|l| l.path.clone())
            })
        };
        if let Some(found) = existing {
            self.flush(label)?;
            if options["preview"] != true || !obsolete() {
                self.event(
                    label,
                    "mt::switch-tab-by-file_path",
                    json!([found, options]),
                );
            }
            return Ok(());
        }
        let prefs = self.settings().prefs().clone();
        #[cfg(feature = "parity-tests")]
        crate::test_timing::mark("open", "read");
        let doc = Document::open(
            &location.path,
            &prefs,
            allow_missing,
            options["readOnly"].as_bool(),
        )?;
        #[cfg(feature = "parity-tests")]
        crate::test_timing::mark("open", "loaded");
        if options["preview"] == true && obsolete() {
            return Ok(());
        }
        // Capture the renderer after the potentially slow read, so an edit made
        // during that read cannot be retired with a previously empty preview.
        self.flush(label)?;
        #[cfg(feature = "parity-tests")]
        crate::test_timing::mark("open", "flushed");
        if options["preview"] == true && obsolete() {
            return Ok(());
        }
        if prefs["openFilesInPreviewMode"] != true {
            options["preview"] = json!(false);
        }
        let (payload, failed) = {
            let mut session = self.session();
            let editor = session.editor_mut(label)?;
            let payload = editor.open(doc, selected, &options);
            (payload, session.persist(label, false).is_err())
        };
        if failed {
            self.report_storage_error(label);
        }
        #[cfg(feature = "parity-tests")]
        crate::test_timing::mark("open", "send");
        self.event(label, "mt::state::document-opened", [&payload]);
        #[cfg(feature = "parity-tests")]
        crate::test_timing::mark("open", "sent");
        self.watch_files(label);
        self.record_recent(&location.path);
        Ok(())
    }

    pub fn open_path_in_editor(
        &self,
        window: &WebviewWindow,
        path: &Path,
        options: Value,
    ) -> Result<()> {
        let label = window.label();
        // ProjectRoots uses the canonical directory as its identity but shows
        // and watches the user's chosen path, including a Windows junction.
        let resolved = dunce::canonicalize(path).map_err(|e| e.to_string())?;
        let folder = resolved.is_dir();
        let path = if folder {
            std::path::absolute(path).map_err(|e| e.to_string())?
        } else {
            resolved
        };
        let key = if folder {
            "openFolderInNewWindow"
        } else {
            "openFilesInNewWindow"
        };
        if label == "settings" || self.settings().prefs()[key] == true {
            let files = [path];
            return self.create_editor(
                window.app_handle(),
                &files,
                (options["readOnly"] == true).then_some(&files),
            );
        }
        if folder {
            self.change_folder(label, &path, true)
        } else {
            self.open_tab(label, &path, options, true, false)
        }
    }

    fn link(&self, window: &WebviewWindow, payload: &Value) -> Result<()> {
        static EXTERNAL: LazyLock<regex::Regex> = LazyLock::new(|| {
            regex::Regex::new(
            r"(?i)^https?://([a-z0-9\-._~]+\.[a-z]{2,}|[0-9.]+|localhost|\[[a-f0-9.:]+\])(:[0-9]{1,5})?(/\S+)?"
        ).unwrap()
        });
        let data = &payload["data"];
        let Some(raw) = data["href"]
            .as_str()
            .filter(|s| !s.is_empty())
            .or_else(|| data["text"].as_str())
            .filter(|s| !s.is_empty())
        else {
            return Ok(());
        };
        let target = raw
            .strip_prefix('<')
            .and_then(|v| v.strip_suffix('>'))
            .unwrap_or(raw);
        if target == raw && raw.chars().any(char::is_whitespace) {
            self.event(window.label(),"mt::show-notification",json!([{
              "title":"Links cannot contain spaces","type":"error",
              "message":"Either URI encode: <code>My%20Link.md</code> <br> or wrap it in brackets: <br> <code><./My Link.md></code>. <br> See CommonMark #488 for details."
            }]));
            return Ok(());
        }
        if EXTERNAL.is_match(target) {
            return shell::external(window, target);
        }
        if target
            .split_once("://")
            .is_some_and(|(scheme, _)| scheme.chars().all(|c| c.is_ascii_alphanumeric()))
        {
            return Ok(());
        }
        let (path, anchor) =
            local_link(Path::new(payload["dirname"].as_str().unwrap_or("")), target);
        if is_markdown(&path) && path.is_file() {
            self.open_path_in_editor(
                window,
                &path,
                json!({"anchor":anchor,"readOnly":payload["readOnly"]}),
            )
        } else {
            self.open_path(window, &path)
        }
    }

    pub fn open_request(
        &self,
        window: &WebviewWindow,
        channel: &str,
        args: &[Value],
    ) -> Result<()> {
        let label = window.label();
        match channel {
            "mt::window::drop" => {
                return self.import_files(window, crate::export::Import::Drop(arg(args, 0)));
            }
            "mt::cmd-import-file" => {
                let action = match args {
                    [] => crate::export::Import::Open,
                    [mode] if mode == "review" => crate::export::Import::Review,
                    _ => return Err("Unknown import mode".into()),
                };
                return self.import_files(window, action);
            }
            "mt::cmd-open-file" => {
                let Some(paths) = FileDialog::new()
                    .set_parent(window)
                    .add_filter("Markdown document", MARKDOWN)
                    .pick_files()
                else {
                    return Ok(());
                };
                if self.settings().prefs()["openFilesInNewWindow"] == true {
                    self.create_editor(window.app_handle(), &paths, None)?;
                } else {
                    for (i, path) in paths.iter().filter(|p| is_markdown(p)).enumerate() {
                        self.open_tab(label, path, json!({}), i == 0, false)?;
                    }
                }
            }
            "mt::cmd-open-folder"
            | "mt::cmd-add-folder"
            | "mt::ask-for-open-project-in-sidebar" => {
                let mut dialog = FileDialog::new().set_parent(window);
                let add = channel != "mt::cmd-open-folder";
                if add {
                    dialog = dialog.set_title(self.settings().t("menu.file.addFolder"));
                }
                let choose = || dialog.pick_folder();
                #[cfg(all(debug_assertions, feature = "parity-tests"))]
                let choose = || crate::test_dialogs::folder(&self.directory).unwrap_or_else(choose);
                if let Some(folder) = choose() {
                    if add {
                        self.change_folder(label, &folder, false)?;
                    } else {
                        self.open_path_in_editor(window, &folder, json!({}))?;
                    }
                }
            }
            "mt::open-file" => {
                let path = Path::new(string(args, 0)?);
                if path.is_dir() {
                    self.open_path_in_editor(window, path, json!({}))?;
                } else {
                    self.open_tab(label, path, arg(args, 1).clone(), true, false)?;
                }
            }
            "mt::open-file-by-window-id" | "mt::open-directory-by-window-id" => {
                self.open_path_in_editor(
                    window,
                    Path::new(string(args, 1)?),
                    arg(args, 2).clone(),
                )?;
            }
            "mt::open-help-document" => {
                let filename = match string(args, 0)? {
                    "user-guide" => "docs/user/README.md",
                    "markdown-syntax" => "docs/user/MARKDOWN_SYNTAX.md",
                    _ => return Err("Invalid help document".into()),
                };
                self.open_path_in_editor(
                    window,
                    &shell::resource(filename),
                    json!({"readOnly":true}),
                )?;
            }
            "mt::open-keybindings-config" => {
                let path = self.directory.join("keybindings.json");
                if !path.exists() {
                    atomic_write(&path, b"{\n\n\n}\n", Some(&Baseline::default()))
                        .map_err(|e| e.to_string())?;
                }
                self.open_path(window, &path)?;
            }
            "mt::keybinding-debug-dump-keyboard-info" => {
                let path = std::env::temp_dir().join("marktext_keyboard_info.json");
                write_json(&path, &crate::input::keyboard(window)?).map_err(|e| e.to_string())?;
                self.open_path(window, &path)?;
            }
            "mt::format-link-click" => self.link(window, arg(args, 0))?,
            _ => return Err(format!("Unknown open channel: {channel}")),
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn decode_only_target_and_keep_fragment_if_it_is_a_file_name() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("%20");
        std::fs::create_dir(&dir).unwrap();
        std::fs::write(dir.join("C#.md"), "").unwrap();
        assert_eq!(local_link(&dir, "C#.md"), (dir.join("C#.md"), ""));
        assert_eq!(
            local_link(&dir, "a+b%20c.md#part%201"),
            (dir.join("a+b c.md"), "part%201")
        );
        assert_eq!(local_link(&dir, "bad%zz.md"), (dir.join("bad%zz.md"), ""));
    }
}
