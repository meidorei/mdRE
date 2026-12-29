use crate::desktop::Host;
use mdre::{
    filesystem::{IMAGES, command, extension},
    storage::{Result, now},
};
use regex::Regex;
use serde_json::{Value, json};
use std::{
    fs,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::Command,
    sync::LazyLock,
};
use tauri::{
    Manager, WebviewWindow,
    ipc::{InvokeBody, Request},
};

fn picgo_url(output: &str) -> Option<String> {
    static ANSI: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\x1b\[[0-9;]*m").unwrap());
    static SUCCESS: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)(?:success|succeeded|uploaded)\s*:?\s*(https?://\S+)").unwrap()
    });
    let clean = ANSI.replace_all(output, "");
    for line in clean.lines().map(str::trim).filter(|s| !s.is_empty()) {
        if line.starts_with('{')
            && let Ok(data) = serde_json::from_str::<Value>(line)
            && data["success"] == true
            && let Some(url) = data["imgUrl"]
                .as_str()
                .or_else(|| data["result"].as_array()?.last()?.as_str())
                .or_else(|| data["url"].as_str())
        {
            return Some(url.to_owned());
        }
        if let Some(caps) = SUCCESS.captures(line) {
            return Some(caps[1].to_owned());
        }
    }
    let (_, candidate) = clean.rsplit_once("[PicGo SUCCESS]:")?;
    let url = candidate.trim();
    let lower = url.to_ascii_lowercase();
    (lower.starts_with("http://") || lower.starts_with("https://")).then(|| url.to_owned())
}

fn upload(config: &Value, path: &Path) -> Result<String> {
    // The selected CLI is read from the profile. Document data can supply
    // exactly one filename, never an executable, argument list or shell string.
    let picgo = config["currentUploader"] == "picgo";
    let executable = if picgo {
        command("picgo").ok_or("PicGo command not found in PATH")?
    } else if config["currentUploader"] == "cliScript" {
        let path = PathBuf::from(config["cliScript"].as_str().unwrap_or_default());
        if !path.is_absolute() || !path.is_file() {
            return Err("Image uploader script not found".into());
        }
        path
    } else {
        return Err("Unsupported uploader".into());
    };
    let mut cmd = Command::new(executable);
    if picgo {
        cmd.arg("u");
    }
    let output = cmd
        .arg(path)
        .creation_flags(0x08000000)
        .output()
        .map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err(format!("Image uploader exited with {}", output.status));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    if picgo {
        let stderr = String::from_utf8_lossy(&output.stderr);
        picgo_url(&format!("{stdout}\n{stderr}"))
            .ok_or_else(|| "PicGo upload error: cannot parse output".to_owned())
    } else {
        Ok(stdout.trim().to_owned())
    }
}

fn temporary_upload(dir: &Path, config: &Value, name: &str, bytes: &[u8]) -> Result<String> {
    let temp = tempfile::Builder::new()
        .prefix("marktext-upload-")
        .tempdir_in(dir)
        .map_err(|e| e.to_string())?;
    let mut path = temp.path().join(now().to_string());
    if let Some(suffix) = Path::new(name).extension() {
        if suffix.to_string_lossy().contains([':', '\0']) {
            return Err("Invalid image filename".into());
        }
        path.set_extension(suffix);
    }
    fs::write(&path, bytes).map_err(|e| e.to_string())?;
    upload(config, &path)
}

impl Host {
    fn uploader_config(&self) -> Value {
        let prefs = self.settings();
        let data = prefs.data();
        json!({"currentUploader":data["currentUploader"], "cliScript":data["cliScript"]})
    }

    pub fn upload_path(&self, request: &Value) -> Result<Value> {
        let image = request["image"].as_str().ok_or("Expected image path")?;
        let document = Path::new(request["pathname"].as_str().unwrap_or_default());
        let path = document.parent().unwrap_or(Path::new("")).join(image);
        let absolute = std::path::absolute(path).map_err(|e| e.to_string())?;
        if !IMAGES.contains(&extension(&absolute).as_str()) || !absolute.is_file() {
            return Ok(json!(image));
        }
        upload(&self.uploader_config(), &absolute).map(Value::String)
    }
}

// The prefix is the little-endian byte length of the UTF-8 JSON metadata.
// This keeps image data binary, including for HTML clipboard representations
// whose metadata may exceed WebView2's HTTP header size limit.
fn split(data: &[u8]) -> Result<(Value, &[u8])> {
    let (size, rest) = data.split_at_checked(4).ok_or("Missing image metadata")?;
    let size = u32::from_le_bytes(size.try_into().unwrap()) as usize;
    let (meta, bytes) = rest.split_at_checked(size).ok_or("Invalid image length")?;
    let options = serde_json::from_slice(meta).map_err(|e| e.to_string())?;
    Ok((options, bytes))
}

#[tauri::command]
pub async fn desktop_image(window: WebviewWindow, request: Request<'_>) -> Result<Value> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err("Expected binary image".into());
    };
    let data = data.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let (meta, bytes) = split(&data)?;
        let host = window.state::<Host>();
        let _transfer = host.transfers.read().map_err(|_| "busy")?;
        host.session().editor(window.label())?;
        match meta["action"].as_str() {
            Some("copy") => Ok(json!(
                host.copy_image(&window, bytes, &meta["options"]).is_some()
            )),
            Some("upload") => {
                let name = meta["name"].as_str().unwrap_or_default();
                temporary_upload(&host.directory, &host.uploader_config(), name, bytes)
                    .map(Value::String)
            }
            _ => Err("Unknown image request".into()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_picgo_cli_formats() {
        for input in [
            "status\n\u{1b}[32m[PicGo SUCCESS]:\nhttps://test.invalid/a\u{1b}[0m\n",
            r#"{"success":true,"result":["old","https://test.invalid/a"]}"#,
            r#"{"success":true,"imgUrl":"https://test.invalid/a"}"#,
            r#"{"success":true,"url":"https://test.invalid/a"}"#,
            "uploaded: https://test.invalid/a",
        ] {
            assert_eq!(picgo_url(input).as_deref(), Some("https://test.invalid/a"));
        }
        assert!(picgo_url(r#"{"success":false,"url":"error"}"#).is_none());
    }

    #[test]
    fn rejects_truncated_image_headers() {
        assert!(split(&[1, 2]).is_err());
        assert!(split(&[255; 12]).is_err());
        let (_, data) = split(&[2, 0, 0, 0, b'{', b'}', 0, 128, 255]).unwrap();
        assert_eq!(data, &[0, 128, 255]);
    }

    #[test]
    fn removes_only_its_own_temporary_upload_on_failure() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("original.png"), "keep").unwrap();
        let config = json!({"currentUploader":"cliScript"});
        assert!(temporary_upload(root.path(), &config, "original.png", b"temporary").is_err());
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
        assert_eq!(fs::read(root.path().join("original.png")).unwrap(), b"keep");
    }
}
