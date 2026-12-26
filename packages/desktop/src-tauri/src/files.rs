use crate::{
    desktop::{Host, arg, lock, resources, string},
    lifecycle::save_dialog,
    scope::Access,
    shell,
};
use mdre::{filesystem as files, storage::Result};
use serde_json::{Value, json};
use std::{
    fs, io,
    path::{Path, PathBuf},
};
use tauri::{
    Manager, WebviewWindow,
    ipc::{InvokeBody, Request, Response},
};

// Keep large attachments off the JSON path. Calling the same operation via
// desktop_invoke still works for text and callers using the generic bridge.
#[tauri::command]
pub async fn desktop_read_file(window: WebviewWindow, path: String) -> Result<Response> {
    tauri::async_runtime::spawn_blocking(move || {
        window
            .state::<Host>()
            .authorize(window.label(), Path::new(&path), Access::Read)?;
        fs::read(path).map(Response::new).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn desktop_write_file(window: WebviewWindow, request: Request<'_>) -> Result<()> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err("Invalid binary body".into());
    };
    let name = request
        .headers()
        .get("x-mdre-file")
        .ok_or("Missing destination")?;
    let path = url::form_urlencoded::parse(name.as_bytes())
        .find(|(k, _)| k == "path")
        .map(|(_, v)| PathBuf::from(v.as_ref()))
        .ok_or("Missing destination")?;
    let create = request
        .headers()
        .get("x-mdre-parents")
        .is_some_and(|v| v == "1");
    let data = data.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        window
            .state::<Host>()
            .authorize(window.label(), &path, Access::Write)?;
        files::write(&path, &data, create).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn io_value<T: serde::Serialize>(value: io::Result<T>) -> Result<Value> {
    value.map(|v| json!(v)).map_err(|e| e.to_string())
}

fn image_choices(value: &Value) -> Result<Value> {
    let src = value["src"].as_str().unwrap_or("");
    if src.is_empty() {
        return Ok(json!({"files":[],"key":""}));
    }
    let base = Path::new(value["pathname"].as_str().unwrap_or(""))
        .parent()
        .unwrap_or(Path::new(""));
    let path = base.join(src);
    let (dir, key) = if src.ends_with(['/', '\\']) {
        (path.as_path(), String::new())
    } else {
        (
            path.parent().unwrap_or(Path::new(".")),
            path.file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
        )
    };
    let files = files::list(dir)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|file| {
            if file == "$RECYCLE.BIN" {
                return None;
            }
            let full = dir.join(&file);
            let kind = if full.is_dir() {
                "directory"
            } else if files::IMAGES.contains(&files::extension(&full).as_str()) && full.is_file() {
                "image"
            } else {
                return None;
            };
            Some(json!({"file":file,"type":kind}))
        })
        .collect::<Vec<_>>();
    Ok(json!({"files":files,"key":key}))
}

impl Host {
    pub fn recent(&self, update: impl FnOnce(&mut Vec<PathBuf>)) -> Result<Value> {
        let _guard = lock(&self.recents);
        io_value(files::recent(&self.directory, update))
    }

    pub fn record_recent(&self, path: &Path) {
        self.jump_list.add(path);
        if let Err(error) = self.recent(|items| items.insert(0, path.to_owned())) {
            eprintln!("Failed to write recent documents: {error}");
        }
    }

    pub fn file_invoke(
        &self,
        window: &WebviewWindow,
        channel: &str,
        args: &[Value],
    ) -> Result<Value> {
        let value = arg(args, 0);
        match channel {
            "mt::get-recently-used-documents" => return self.recent(|_| {}),
            "mt::ask-for-image-path" => {
                return Ok(json!(
                    rfd::FileDialog::new()
                        .set_parent(window)
                        .add_filter("Images", files::IMAGES)
                        .pick_file()
                        .unwrap_or_default()
                ));
            }
            "mt::ask-for-image-auto-path" => return image_choices(value),
            "mt::dialog::show-save" => {
                let mut dialog = save_dialog(
                    window,
                    Path::new(value["defaultPath"].as_str().unwrap_or("")),
                );
                if let Some(title) = value["title"].as_str() {
                    dialog = dialog.set_title(title);
                }
                if let Some(filters) = value["filters"].as_array() {
                    for filter in filters {
                        if let (Some(name), Some(exts)) =
                            (filter["name"].as_str(), filter["extensions"].as_array())
                        {
                            let exts = exts.iter().filter_map(Value::as_str).collect::<Vec<_>>();
                            if !exts.is_empty() {
                                dialog = dialog.add_filter(name, &exts);
                            }
                        }
                    }
                }
                let choose = || dialog.save_file();
                #[cfg(all(debug_assertions, feature = "parity-tests"))]
                let choose = || crate::test_dialogs::save(&self.directory).unwrap_or_else(choose);
                let selected = choose();
                if let Some(path) = &selected {
                    self.grant_destination(window.label(), path)?;
                }
                return Ok(json!(selected));
            }
            "mt::cmd::exists" => return Ok(json!(files::command(string(args, 0)?).is_some())),
            "mt::pandoc::command" => return Ok(json!({"command":files::pandoc(&resources())})),
            "mt::shell::open-external" => {
                return Ok(json!(shell::external(window, string(args, 0)?).is_ok()));
            }
            _ => (),
        }
        let path = Path::new(string(args, 0)?);
        let label = window.label();
        match channel {
            "mt::fs-trash-item" | "mt::fs::empty-dir" | "mt::fs::unlink" => {
                self.authorize(label, path, Access::ChangeTree)?;
            }
            "mt::fs::copy" => {
                self.authorize(label, path, Access::Read)?;
                self.authorize(label, Path::new(string(args, 1)?), Access::ChangeTree)?;
            }
            "mt::fs::copy-with-content-hash" => {
                if !files::IMAGES.contains(&files::extension(path).as_str()) {
                    return Err("Expected an image".into());
                }
                self.authorize(label, Path::new(string(args, 1)?), Access::Write)?;
            }
            "mt::fs::write-file" | "mt::fs::output-file" | "mt::fs::ensure-dir" => {
                self.authorize(label, path, Access::Write)?;
            }
            "mt::fs::read-file" | "mt::fs::stat" | "mt::fs::readdir" => {
                self.authorize(label, path, Access::Read)?;
            }
            _ => (),
        }
        match channel {
            "mt::shell::open-path" => Ok(json!(
                self.open_path(window, path).err().unwrap_or_default()
            )),
            "mt::paths::is-image" => Ok(json!(
                files::IMAGES.contains(&files::extension(path).as_str()) && path.is_file()
            )),
            "mt::fs-trash-item" => Ok(json!(self.trash(window, path)?)),
            "mt::fs::is-executable" | "mt::fs::is-file" => Ok(json!(path.is_file())),
            "mt::fs::is-directory" => Ok(json!(path.is_dir())),
            "mt::fs::path-exists" => Ok(json!(path.exists())),
            "mt::fs::empty-dir" => io_value(files::empty(path)),
            "mt::fs::copy" => io_value(files::copy(path, Path::new(string(args, 1)?))),
            "mt::fs::copy-with-content-hash" => {
                io_value(files::copy_hashed(path, Path::new(string(args, 1)?)))
            }
            "mt::fs::ensure-dir" => io_value(fs::create_dir_all(path)),
            "mt::fs::output-file" | "mt::fs::write-file" => {
                let data = arg(args, 1);
                let create = channel == "mt::fs::output-file";
                if let Some(text) = data.as_str() {
                    return io_value(files::write(path, text.as_bytes(), create));
                }
                let bytes: Vec<u8> =
                    serde_json::from_value(data.clone()).map_err(|e| e.to_string())?;
                io_value(files::write(path, &bytes, create))
            }
            "mt::fs::stat" => io_value(files::stat(path)),
            "mt::fs::read-file" => {
                let bytes = fs::read(path).map_err(|e| e.to_string())?;
                if let Some(encoding) = arg(args, 1).as_str() {
                    io_value(files::read_encoded(&bytes, encoding))
                } else {
                    Ok(json!(bytes))
                }
            }
            "mt::fs::unlink" => io_value(fs::remove_file(path)),
            "mt::fs::readdir" => io_value(files::list(path)),
            _ => Err(format!("Unknown filesystem channel: {channel}")),
        }
    }
}
