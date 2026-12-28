use crate::desktop::{Host, string};
use base64::{Engine, engine::general_purpose::STANDARD};
use mdre::{filesystem::extension, storage::Result};
use reqwest::{
    blocking::{Client, Response},
    redirect::Policy,
};
use serde_json::{Value, json};
use std::{fs, io::Read, path::PathBuf, sync::OnceLock, time::Duration};
use url::Url;

const MAX_IMAGE: usize = 20 * 1024 * 1024;
const MAX_HTML: usize = 1024 * 1024;
const APPROVED_DEFAULT: &str = "https://www.plantuml.com/plantuml";

fn file_path(text: &str) -> Result<PathBuf> {
    let mut url = Url::parse(text).map_err(|e| e.to_string())?;
    if url.scheme() != "file" || !url.username().is_empty() || url.password().is_some() {
        return Err("Invalid image URL".into());
    }
    url.set_query(None);
    url.set_fragment(None);
    let path = url.to_file_path().map_err(|_| "Invalid image path")?;
    if !path.is_absolute() || path.to_string_lossy().contains('\0') {
        return Err("Invalid image path".into());
    }
    Ok(path)
}

fn local(text: &str, limit: Option<usize>) -> Result<(String, Vec<u8>)> {
    let path = file_path(text)?;
    let mime = match extension(&path).as_str() {
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "svg" => "image/svg+xml",
        "png" | "apng" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        _ => return Err("Unsupported image source".into()),
    };
    let meta = path.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("Invalid image path".into());
    }
    if limit.is_some_and(|n| meta.len() > n as u64) {
        return Err("Image too large".into());
    }
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    if limit.is_some_and(|n| bytes.len() > n) {
        return Err("Image too large".into());
    }
    Ok((mime.to_owned(), bytes))
}

pub fn protocol(
    request: tauri::http::Request<Vec<u8>>,
    valid: bool,
) -> tauri::http::Response<Vec<u8>> {
    use tauri::http::{Method, Response};
    let mut response = Response::builder()
        .header("Access-Control-Allow-Origin", "http://tauri.localhost")
        .header("Cache-Control", "no-store")
        .header(
            "Content-Security-Policy",
            "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
        )
        .header("X-Content-Type-Options", "nosniff");
    let fields: std::collections::HashMap<_, _> =
        url::form_urlencoded::parse(request.uri().query().unwrap_or_default().as_bytes()).collect();
    if valid && request.method() == Method::GET {
        match request.uri().path() {
            "/same-file" => {
                let same = match (fields.get("a"), fields.get("b")) {
                    (Some(a), Some(b)) if a.to_lowercase() == b.to_lowercase() => {
                        same_file::is_same_file(a.as_ref(), b.as_ref()).unwrap_or(false)
                    }
                    _ => false,
                };
                return response
                    .header("Content-Type", "application/json")
                    .body(same.to_string().into_bytes())
                    .unwrap();
            }
            "/image" => {
                if let Some((mime, body)) = fields.get("src").and_then(|src| local(src, None).ok())
                {
                    return response.header("Content-Type", mime).body(body).unwrap();
                }
            }
            _ => (),
        }
    }
    response = response.status(404);
    response.body(Vec::new()).unwrap()
}

fn client(redirect: bool) -> Result<&'static Client> {
    static FOLLOW: OnceLock<Result<Client>> = OnceLock::new();
    static DIRECT: OnceLock<Result<Client>> = OnceLock::new();
    let cell = if redirect { &FOLLOW } else { &DIRECT };
    cell.get_or_init(|| {
        Client::builder()
            .timeout(Duration::from_secs(15))
            .redirect(if redirect {
                Policy::limited(20)
            } else {
                Policy::none()
            })
            .referer(false)
            .build()
            .map_err(|e| e.to_string())
    })
    .as_ref()
    .map_err(Clone::clone)
}

fn http(text: &str) -> Result<Url> {
    let url = Url::parse(text).map_err(|_| "Invalid URL")?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Unsupported URL".into());
    }
    Ok(url)
}

fn capped(response: Response, max: usize) -> Result<Vec<u8>> {
    if response.content_length().is_some_and(|n| n > max as u64) {
        return Err("Response too large".into());
    }
    let mut data = Vec::new();
    response
        .take(max as u64 + 1)
        .read_to_end(&mut data)
        .map_err(|e| e.to_string())?;
    if data.len() > max {
        return Err("Response too large".into());
    }
    Ok(data)
}

fn mime(response: &Response) -> String {
    response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_owned()
}

pub fn link_html(text: &str) -> String {
    let result = (|| -> Result<String> {
        let response = client(true)?
            .get(http(text)?)
            .timeout(Duration::from_millis(1500))
            .send()
            .map_err(|_| "Request failed")?;
        if response.status().as_u16() != 200
            || !mime(&response)
                .split(';')
                .next()
                .unwrap_or("")
                .trim()
                .eq_ignore_ascii_case("text/html")
        {
            return Ok(String::new());
        }
        let bytes = capped(response, MAX_HTML)?;
        Ok(String::from_utf8_lossy(&bytes)
            .trim_start_matches('\u{feff}')
            .to_string())
    })();
    result.unwrap_or_default()
}

fn remote(url: Url, diagram: bool) -> Result<(String, Vec<u8>)> {
    let response = client(!diagram)?
        .get(url)
        .send()
        .map_err(|e| e.without_url().to_string())?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status().as_u16()));
    }
    let header = mime(&response);
    let media = header
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let generic = media.is_empty() || media == "application/octet-stream";
    if !media.starts_with("image/") && (diagram || !generic) {
        return Err(format!("Unexpected content type {header}"));
    }
    Ok((
        if generic {
            "application/octet-stream".to_owned()
        } else {
            header
        },
        capped(response, MAX_IMAGE)?,
    ))
}

fn diagram_url(server: &str, encoded: &str, format: &str, configured: &str) -> Result<Url> {
    let mut allowed = configured.trim().trim_end_matches('/');
    if allowed.is_empty() {
        allowed = APPROVED_DEFAULT;
    }
    if server.trim_end_matches('/') != allowed
        || server.len() > 520
        || server.chars().any(char::is_whitespace)
        || server.contains(['?', '#', '@', '\\'])
        || !matches!(format, "svg" | "png")
        || !(1..=20000).contains(&encoded.len())
        || !encoded
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
    {
        return Err("Invalid PlantUML request".into());
    }
    http(&format!("{allowed}/{format}/{encoded}"))
}

/// Document conversion uses the same HTTP(S) policy, size cap and timeout
/// as a picture inserted in the editor. Local files use the window scope.
pub(crate) fn export_image(url: &str) -> Result<Vec<u8>> {
    remote(http(url)?, false).map(|(_, bytes)| bytes)
}

fn image_data(text: &str) -> Result<(String, Vec<u8>)> {
    if text.len() > MAX_IMAGE * 3 / 2 || !text.starts_with("data:image/") {
        return Err("Unsupported image source".into());
    }
    let (header, body) = text[5..].split_once(',').ok_or("Invalid image data")?;
    let (mime, bytes) = if let Some(mime) = header.strip_suffix(";base64") {
        (
            mime,
            STANDARD.decode(body).map_err(|_| "Invalid image data")?,
        )
    } else {
        let plain = url::form_urlencoded::parse(
            format!("v={}", body.replace('+', "%2B").replace('&', "%26")).as_bytes(),
        )
        .next()
        .ok_or("Invalid image data")?
        .1
        .into_owned();
        (header, plain.into_bytes())
    };
    if bytes.len() > MAX_IMAGE {
        return Err("Image too large".into());
    }
    Ok((mime.into(), bytes))
}

fn read_image(text: &str) -> Result<(String, Vec<u8>)> {
    if text.starts_with("data:") {
        return image_data(text);
    }
    let url = Url::parse(text).map_err(|_| "Invalid image source")?;
    if url.scheme() == "file" {
        return local(text, Some(MAX_IMAGE));
    }
    if url.host_str() == Some("mdre.localhost") && url.path() == "/image" {
        let (_, src) = url
            .query_pairs()
            .find(|(key, _)| key == "src")
            .ok_or("Missing source")?;
        return local(&src, Some(MAX_IMAGE));
    }
    remote(http(text)?, false)
}

impl Host {
    pub fn image(&self, args: &[Value], diagram: bool) -> Result<Value> {
        let source = string(args, 0)?;
        let result = if diagram {
            let configured = self.settings().prefs()["plantumlServer"]
                .as_str()
                .unwrap_or_default()
                .to_owned();
            diagram_url(source, string(args, 1)?, string(args, 2)?, &configured)
                .and_then(|url| remote(url, true))
        } else {
            read_image(source)
        };
        // Base64 avoids constructing a serde_json::Value for every image byte.
        Ok(match result {
            Ok((mime, bytes)) => json!({"ok":true,"mime":mime,"base64":STANDARD.encode(bytes)}),
            Err(message) => json!({"ok":false,"error":message}),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_configured_endpoint_and_declines_other_targets() {
        let base = "http://127.0.0.1:8200/diagrams/";
        assert!(diagram_url(base, "abc_X-y", "svg", base).is_ok());
        assert!(diagram_url(base, "abc", "svg", "").is_err());
        assert!(diagram_url(base, "../other", "png", base).is_err());
        assert!(diagram_url(base, "abc", "html", base).is_err());
        assert!(diagram_url(APPROVED_DEFAULT, "test", "png", "").is_ok());
        assert!(read_image("data:text/plain;base64,YWJj").is_err());
        assert_eq!(read_image("data:image/png;base64,YWJj").unwrap().1, b"abc");
    }
    #[test]
    fn tokenized_image_is_not_an_arbitrary_document_server() {
        let dir = tempfile::tempdir().unwrap();
        for (name, status) in [("新 #1.svg", 200), ("notes.md", 404)] {
            let path = dir.path().join(name);
            fs::write(&path, "<svg/>").unwrap();
            let url = Url::from_file_path(path).unwrap();
            let uri =
                Url::parse_with_params("http://mdre.localhost/image", [("src", url.as_str())])
                    .unwrap();
            let request = tauri::http::Request::builder()
                .uri(uri.as_str())
                .body(Vec::new())
                .unwrap();
            assert_eq!(protocol(request, true).status(), status);
        }
    }
}
