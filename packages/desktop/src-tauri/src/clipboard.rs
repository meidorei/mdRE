use crate::desktop::{Host, arg, lock, string};
use clipboard_win::{
    self as clip, Clipboard,
    formats::{FileList, Html},
    options::NoClear,
    raw,
};
use image::{ImageFormat, ImageReader};
use mdre::storage::Result;
use serde_json::{Value, json};
use std::io::Cursor;
use tauri::WebviewWindow;

#[derive(Default)]
pub struct Copies {
    number: u64,
    owner: Option<(String, u32)>,
}

fn sequence() -> u32 {
    clip::seq_num().map_or(0, |value| value.get())
}

impl Copies {
    fn begin(&mut self, label: &str, marker: Option<&str>) -> Option<u64> {
        self.owner = None;
        let _clipboard = Clipboard::new_attempts(10).ok()?;
        if let Some(marker) = marker.filter(|s| !s.is_empty()) {
            let html: String = clip::get(Html::new()?).ok()?;
            if !html.contains(&format!(r#"data-marktext-copy="{marker}""#)) {
                return None;
            }
        }
        self.number += 1;
        self.owner = Some((label.to_owned(), sequence()));
        Some(self.number)
    }
    pub fn cancel(&mut self, label: &str, number: Option<u64>) {
        if number.is_none_or(|n| self.number == n)
            && self.owner.as_ref().is_some_and(|(owner, _)| owner == label)
        {
            self.owner = None;
        }
    }
    fn accepts(&self, label: &str, ticket: u64, sequence: u32) -> bool {
        self.number == ticket
            && self
                .owner
                .as_ref()
                .is_some_and(|(owner, seq)| owner == label && *seq == sequence)
    }
}

// CF_DIBV5 is consumed by Windows applications that don't advertise PNG.
// Store a top-down BGRA surface with explicit alpha and color masks.
fn dib(png: &[u8]) -> Option<Vec<u8>> {
    let (width, height) = ImageReader::with_format(Cursor::new(png), ImageFormat::Png)
        .into_dimensions()
        .ok()?;
    let pixels = width.checked_mul(height)?;
    if pixels == 0 || pixels > 40_000_000 {
        return None;
    }
    let bitmap = image::load_from_memory_with_format(png, ImageFormat::Png)
        .ok()?
        .into_rgba8();
    let mut bytes = Vec::with_capacity(124 + pixels as usize * 4);
    for field in [
        124_u32,
        width,
        (-(height as i32)) as u32,
        0x0020_0001,
        3,
        pixels * 4,
        0,
        0,
        0,
        0,
        0x00ff_0000,
        0x0000_ff00,
        0x0000_00ff,
        0xff00_0000,
        0x73524742,
    ] {
        bytes.extend_from_slice(&field.to_le_bytes());
    }
    bytes.resize(124, 0);
    bytes[108..112].copy_from_slice(&4_u32.to_le_bytes());
    for p in bitmap.pixels() {
        let [r, g, b, a] = p.0;
        let scale = |v: u8| ((v as u16 * a as u16 + 127) / 255) as u8;
        bytes.extend_from_slice(&[scale(b), scale(g), scale(r), a]);
    }
    Some(bytes)
}

impl Host {
    pub(crate) fn copy_image(
        &self,
        window: &WebviewWindow,
        png: &[u8],
        options: &Value,
    ) -> Option<()> {
        let dib = dib(png)?;
        let png_format = clip::register_format("PNG")?.get();
        let mut copies = lock(&self.copies);
        let _board = Clipboard::new_attempts_for(window.hwnd().ok()?.0.cast(), 10).ok()?;
        if let Some(ticket) = options.get("ticket")
            && !copies.accepts(window.label(), ticket.as_u64()?, sequence())
        {
            return None;
        }
        copies.owner = None;
        clip::empty().ok()?;
        raw::set_without_clear(png_format, png).ok()?;
        raw::set_without_clear(17, &dib).ok()?;
        if let Some(text) = options["text"].as_str() {
            raw::set_string_with(text, NoClear).ok()?;
        }
        if let Some(html) = options["html"].as_str() {
            raw::set_html_with(Html::new()?.code(), html, NoClear).ok()?;
        }
        Some(())
    }

    pub fn clipboard(
        &self,
        window: &WebviewWindow,
        channel: &str,
        args: &[Value],
    ) -> Result<Value> {
        let label = window.label();
        match channel {
            "mt::clipboard::read-text" => {
                Ok(json!(clip::get_clipboard_string().unwrap_or_default()))
            }
            "mt::clipboard::write-text" => {
                let mut copies = lock(&self.copies);
                copies.owner = None;
                Ok(json!(clip::set_clipboard_string(string(args, 0)?).is_ok()))
            }
            "mt::clipboard::guess-file-path" => {
                let items: Vec<String> = clip::get_clipboard(FileList).unwrap_or_default();
                Ok(json!(items.first().map(String::as_str).unwrap_or("")))
            }
            "mt::clipboard::begin-image-copy" => Ok(json!(
                lock(&self.copies).begin(label, arg(args, 0).as_str())
            )),
            "mt::clipboard::cancel-image-copy" => {
                let ticket = arg(args, 0).as_u64().ok_or("Invalid ticket")?;
                lock(&self.copies).cancel(label, Some(ticket));
                Ok(Value::Null)
            }
            "mt::clipboard::write-image" => {
                let bytes: Vec<u8> =
                    serde_json::from_value(arg(args, 0).clone()).map_err(|e| e.to_string())?;
                Ok(json!(
                    self.copy_image(window, &bytes, arg(args, 1)).is_some()
                ))
            }
            _ => Err(format!("Unknown clipboard action {channel}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn superseded_ticket_or_different_owner_cannot_commit() {
        let mut requests = Copies {
            number: 9,
            owner: Some(("editor-1".into(), 77)),
        };
        assert!(requests.accepts("editor-1", 9, 77));
        assert!(!requests.accepts("editor-2", 9, 77));
        assert!(!requests.accepts("editor-1", 9, 78));
        assert!(!requests.accepts("editor-1", 8, 77));
        requests.cancel("editor-2", Some(9));
        assert!(requests.accepts("editor-1", 9, 77));
        requests.cancel("editor-1", Some(9));
        assert!(!requests.accepts("editor-1", 9, 77));
    }
    #[test]
    fn bitmap_header_and_pixel_count_fit_the_source_without_writing_the_clipboard() {
        let bytes = dib(include_bytes!("../../static/logo-96px.png")).unwrap();
        assert_eq!(bytes.len(), 124 + 96 * 96 * 4);
        assert_eq!(&bytes[0..4], &124_u32.to_le_bytes());
        assert_eq!(&bytes[4..8], &96_i32.to_le_bytes());
        assert_eq!(&bytes[8..12], &(-96_i32).to_le_bytes());
        assert!(dib(&[0, 1, 2]).is_none());
    }
}
