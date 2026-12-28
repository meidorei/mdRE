use crate::{desktop::Host, lifecycle::save_dialog, scope::Access, webview, windows};
use base64::{Engine, engine::general_purpose::STANDARD};
use mdre::{
    conversion::{Export, FORMATS, IMPORT, import, import_with_review},
    filesystem::extension,
    profile::is_markdown,
    storage::{Baseline, Result, atomic_write, canonical},
};
use rfd::FileDialog;
use serde_json::{Value, json};
use std::path::Path;
use tauri::{Manager, WebviewWindow};

fn safe_name(name: &str) -> String {
    let clean = name.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "-");
    let name = clean.trim();
    if name.is_empty() {
        "Untitled".into()
    } else {
        name.into()
    }
}

fn same(source: &Path, destination: &Path) -> bool {
    if source == destination || same_file::is_same_file(source, destination).unwrap_or(false) {
        return true;
    }
    matches!((canonical(source),canonical(destination)),(Ok(a),Ok(b)) if a==b)
}

fn pdf_options(options: &Value) -> Result<Value> {
    let size = |key: &str| -> Result<f64> {
        let n = options[key]
            .as_f64()
            .or_else(|| options[key].as_str()?.parse().ok())
            .filter(|x| x.is_finite() && *x > 0.0)
            .ok_or("Invalid page size")?;
        Ok(n / 25.4)
    };
    let (width, height) = match options["pageSize"].as_str().unwrap_or("A4") {
        "A3" => (297.0 / 25.4, 420.0 / 25.4),
        "A4" => (210.0 / 25.4, 297.0 / 25.4),
        "A5" => (148.0 / 25.4, 210.0 / 25.4),
        "Legal" => (8.5, 14.0),
        "Letter" => (8.5, 11.0),
        "Tabloid" => (11.0, 17.0),
        "custom" => (size("pageSizeWidth")?, size("pageSizeHeight")?),
        _ => return Err("Unknown page size".into()),
    };
    Ok(json!({
        "printBackground": true, "generateTaggedPDF":true, "generateDocumentOutline":true,
        "paperWidth":width,"paperHeight":height,"landscape": options["isLandscape"]==true,
    }))
}

fn summary(text: &str, more: &str) -> String {
    let lines: Vec<_> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    let escape = |s: &str| {
        s.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
    };
    let mut shown: Vec<_> = lines.iter().take(5).map(|s| escape(s)).collect();
    if lines.len() > 5 {
        shown.push(escape(
            &more.replace("{count}", &(lines.len() - 5).to_string()),
        ));
    }
    shown.join("<br>")
}

fn source_path(payload: &Value) -> Option<&Path> {
    payload["pathname"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(Path::new)
}

pub(crate) enum Import<'a> {
    Open,
    Review,
    Drop(&'a Value),
}

impl Host {
    pub(crate) fn import_files(&self, window: &WebviewWindow, action: Import<'_>) -> Result<()> {
        let label = window.label();
        let candidate = if let Import::Drop(files) = action {
            let entries = files.as_array().ok_or("Expected file list")?;
            let confirmed = webview::consume_drop(self, label, entries);
            let mut target = None;
            for entry in entries {
                let Some(path) = entry.as_str().map(Path::new) else {
                    continue;
                };
                if is_markdown(path) && path.is_file() {
                    self.open_path_in_editor(window, path, json!({}))?;
                } else if IMPORT.contains(&extension(path)) {
                    if !confirmed {
                        self.authorize(label, path, Access::Read)?;
                    }
                    if path.is_file() {
                        target = Some(path.to_path_buf());
                        break;
                    }
                }
            }
            let Some(path) = target else { return Ok(()) };
            Some(path)
        } else {
            None
        };
        // Only the explicit menu action opens a review picker. No pathname
        // provided by the webview can select the private revision history.
        let review = matches!(action, Import::Review);
        let Some(path) = candidate.or_else(|| {
            let dialog = FileDialog::new().set_parent(window);
            if review {
                dialog
                    .set_title(self.settings().t("menu.file.importReview"))
                    .add_filter("Word / OpenDocument", &["docx", "odt"])
                    .pick_file()
            } else {
                dialog.add_filter("All Files", &IMPORT[..]).pick_file()
            }
        }) else {
            return Ok(());
        };
        let markdown = if review {
            import_with_review(&path)?
        } else {
            import(&path)?
        };
        let new_window = self.settings().prefs()["openFilesInNewWindow"] == true;
        if new_window {
            let label = {
                let settings = self.settings();
                let mut session = self.session();
                let label = session.new_window(&settings, &[], None);
                let editor = session.editor_mut(&label)?;
                editor.docs.clear();
                editor.untitled_count = 0;
                editor.add_untitled("", &markdown, settings.prefs(), true);
                label
            };
            if let Err(e) = windows::create(window.app_handle(), &label, "editor") {
                self.session().windows.remove(&label);
                return Err(e);
            }
        } else {
            self.event(label, "mt::new-untitled-tab", json!([true, markdown]));
        }
        Ok(())
    }

    fn export_document(
        &self,
        window: &WebviewWindow,
        payload: &Value,
        convert: bool,
    ) -> Result<()> {
        let label = window.label();
        let source = source_path(payload);
        let title = payload["title"].as_str().unwrap_or_default();
        let (file_type, filter, suffix, format) = if convert {
            let format = FORMATS
                .iter()
                .find(|f| payload["target"] == f.id)
                .ok_or("Unknown export target")?;
            (
                format.id.as_str(),
                format.label.as_str(),
                format.extension.as_str(),
                Some(format),
            )
        } else {
            match payload["type"].as_str() {
                Some("pdf") => ("pdf", "Portable Document Format", ".pdf", None),
                Some("styledHtml") => ("styledHtml", "Hypertext Markup Language", ".html", None),
                _ => return Err("Unknown export format".into()),
            }
        };
        let stem = safe_name(
            source
                .and_then(|p| {
                    if convert {
                        p.file_stem()
                    } else {
                        p.file_name()
                    }
                })
                .and_then(|s| s.to_str())
                .map(|s| {
                    if convert {
                        s
                    } else {
                        s.strip_suffix(".md").unwrap_or(s)
                    }
                })
                .unwrap_or(title),
        );
        let locale;
        let conversion = if let Some(format) = format {
            locale = self.settings().language.clone();
            let request = Export {
                format,
                payload,
                source,
                title: if title.is_empty() { &stem } else { title },
                locale: &locale,
            };
            if let Some(path) = source {
                self.authorize(label, path, Access::Read)?;
            }
            Some((format, request.prepare()?))
        } else {
            None
        };
        let dir = source
            .and_then(Path::parent)
            .map(Path::to_path_buf)
            .or_else(|| window.path().document_dir().ok())
            .unwrap_or_default();
        let choose = || {
            save_dialog(window, &dir.join(format!("{stem}{suffix}")))
                .add_filter(filter, &[suffix.trim_start_matches('.')])
                .save_file()
        };
        #[cfg(all(debug_assertions, feature = "parity-tests"))]
        let choose = || crate::test_dialogs::save(&self.directory).unwrap_or_else(choose);
        let Some(path) = choose() else {
            return Ok(());
        };
        if source.is_some_and(|src| same(src, &path)) {
            return Err(self.settings().t("readingMode.exportSource"));
        }
        let baseline = Baseline::inspect(&path).map_err(|e| e.to_string())?;
        let mut success = json!({"type":file_type,"filePath":path});
        if let Some((format, plan)) = conversion {
            plan.write_with(
                &path,
                &baseline,
                |asset| self.authorize(label, asset, Access::Read),
                crate::media::export_image,
            )?;
            success["linksMedia"] = json!(format.links_media());
        } else {
            let data;
            let bytes = if file_type == "pdf" {
                let result = webview::devtools(
                    window,
                    "Page.printToPDF",
                    pdf_options(&payload["pageOptions"])?,
                )?;
                data = STANDARD
                    .decode(result["data"].as_str().ok_or("No PDF generated")?)
                    .map_err(|e| e.to_string())?;
                if !data.starts_with(b"%PDF-") {
                    return Err("Invalid PDF output".into());
                }
                data.as_slice()
            } else {
                payload["content"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .ok_or("No HTML content found.")?
                    .as_bytes()
            };
            atomic_write(&path, bytes, Some(&baseline)).map_err(|e| e.to_string())?;
        }
        self.event(label, "mt::export-success", json!([success]));
        Ok(())
    }

    fn export_notice(&self, label: &str, title: String, kind: &str, text: &str) {
        let message = summary(text, &self.settings().t("dialog.exportWarningMore"));
        self.event(
            label,
            "mt::show-notification",
            json!([{"title":title,"type":kind,"message":message}]),
        );
    }

    pub fn export_request(&self, window: &WebviewWindow, payload: &Value, convert: bool) {
        let result = self.export_document(window, payload, convert);
        if !convert && payload["type"] == "pdf" {
            self.event(window.label(), "mt::print-service-clearup", json!([]));
        }
        if let Err(error) = result {
            let title = FORMATS
                .iter()
                .find(|f| payload["target"] == f.id)
                .map(|f| {
                    self.settings()
                        .t("editor.export.failed")
                        .replace("{type}", &f.label)
                })
                .unwrap_or_else(|| "Export failure".into());
            self.export_notice(window.label(), title, "error", &error);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn source_cannot_be_replaced_through_an_alias() {
        let dir = tempfile::tempdir().unwrap();
        let original = dir.path().join("source.md");
        std::fs::write(&original, "source").unwrap();
        let alias = dir.path().join("export.html");
        std::fs::hard_link(&original, &alias).unwrap();
        assert!(same(&original, &alias));
        assert!(!same(&original, &dir.path().join("other.html")));
    }

    #[test]
    fn pdf_sizes_and_warning_escaping() {
        assert_eq!(safe_name("  A:B/C  "), "A-B-C");
        assert_eq!(safe_name("  "), "Untitled");
        let options=pdf_options(&json!({"pageSize":"custom","pageSizeWidth":254,"pageSizeHeight":"381","isLandscape":true})).unwrap();
        assert_eq!(options["paperWidth"], 10.0);
        assert_eq!(options["paperHeight"], 15.0);
        assert_eq!(options["landscape"], true);
        assert!(pdf_options(&json!({"pageSize":"custom","pageSizeWidth":-1})).is_err());
        assert_eq!(
            summary("<tag>\n&\n3\n4\n5\n\n6\n7", "+{count}"),
            "&lt;tag&gt;<br>&amp;<br>3<br>4<br>5<br>+2"
        );
    }
}
