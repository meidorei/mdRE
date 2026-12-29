//! Windows host for native document conversion. The renderer still uses the
//! existing IPC and preference keys shared with the Electron comparison build.
mod svg;

use crate::{
    filesystem::extension,
    settings::DEFAULTS,
    storage::{Baseline, Result, atomic_write, canonical},
};
use mdre_convert::{Format as Target, MAX_ASSETS, MAX_IMAGE, Options};
use serde::Deserialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    fs::File,
    io::Read,
    path::{Component, Path, PathBuf},
    sync::LazyLock,
};

#[derive(Deserialize, Debug)]
pub struct Format {
    pub id: String,
    pub label: String,
    pub target: String,
    pub extension: String,
}

pub static FORMATS: LazyLock<Vec<Format>> = LazyLock::new(|| {
    serde_json::from_value(DEFAULTS["pandocExport"].clone()).expect("Invalid export formats")
});
pub static IMPORT: LazyLock<Vec<String>> = LazyLock::new(|| {
    serde_json::from_value(DEFAULTS["pandocImport"].clone()).expect("Invalid import formats")
});

impl Format {
    pub fn links_media(&self) -> bool {
        Target::from_target(&self.target).is_some_and(Target::linked)
    }
}

fn read_bounded(path: &Path, max: usize) -> Result<Vec<u8>> {
    let file = File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let before = file.metadata().map_err(|e| e.to_string())?;
    if !before.is_file() || before.len() > max as u64 {
        return Err(format!("Invalid or oversized file: {}", path.display()));
    }
    let mut data = Vec::with_capacity(before.len() as usize);
    (&file)
        .take(max as u64 + 1)
        .read_to_end(&mut data)
        .map_err(|e| e.to_string())?;
    let after = file.metadata().map_err(|e| e.to_string())?;
    if data.len() as u64 != before.len()
        || after.len() != before.len()
        || after.modified().ok() != before.modified().ok()
    {
        return Err(format!("File changed while reading: {}", path.display()));
    }
    Ok(data)
}

pub fn import(path: &Path) -> Result<String> {
    read_document(path, false)
}

pub fn import_with_review(path: &Path) -> Result<String> {
    read_document(path, true)
}

fn read_document(path: &Path, review: bool) -> Result<String> {
    let kind = extension(path);
    if !IMPORT.contains(&kind) || (review && !matches!(kind.as_str(), "docx" | "odt")) {
        return Err("Unsupported import format".into());
    }
    let bytes = read_bounded(path, mdre_convert::MAX_INPUT)?;
    let parse = if review {
        mdre_convert::import_with_review
    } else {
        mdre_convert::import
    };
    parse(&kind, &bytes).map_err(|e| e.to_string())
}

fn language(locale: &str) -> &str {
    let mut parts = locale.trim().split(['-', '_']);
    if !parts.next().is_some_and(|l| l.eq_ignore_ascii_case("zh")) {
        return locale;
    }
    match parts.next().unwrap_or("").to_ascii_lowercase().as_str() {
        "hant" | "tw" | "hk" | "mo" => "zh-Hant",
        _ => "zh-Hans",
    }
}

pub struct Export<'a> {
    pub format: &'a Format,
    pub payload: &'a Value,
    pub source: Option<&'a Path>,
    pub title: &'a str,
    pub locale: &'a str,
}

pub struct PreparedExport<'a> {
    source: Option<&'a Path>,
    target: Target,
    document: mdre_convert::Export,
}

impl<'a> Export<'a> {
    /// Parse only the flushed buffer before the save dialog. Cancelling must
    /// not read pictures, make network requests or publish any output.
    pub fn prepare(&self) -> Result<PreparedExport<'a>> {
        let target = Target::from_target(&self.format.target).ok_or("Unknown export format")?;
        let payload = self.payload;
        let options = Options {
            tex_math_dollars: payload["texMathDollars"] == true,
            tex_math_gfm: payload["texMathGfm"] == true,
            tex_math_single_backslash: payload["texMathSingleBackslash"] == true,
            tex_math_double_backslash: payload["texMathDoubleBackslash"] == true,
            github_alerts: payload["githubAlerts"] == true,
            super_sub_script: payload["superSubScript"] == true,
            footnote: payload["footnote"] == true,
            fancy_lists: payload["fancyLists"] == true,
            cjk_emphasis: payload["cjkEmphasis"] != false,
            highlight_syntax: payload["highlightSyntax"] == true,
            inline_diff: payload["inlineDiff"] == true,
            multiline_blockquote: payload["multilineBlockquote"] == true,
        };
        let input = payload["markdown"].as_str().ok_or("Missing Markdown")?;
        let document =
            mdre_convert::Export::new(target, input, self.title, language(self.locale), options)
                .map_err(|e| e.to_string())?;
        Ok(PreparedExport {
            document,
            target,
            source: self.source,
        })
    }
}

fn remote(src: &str) -> Option<String> {
    if src.starts_with("//") {
        return Some(format!("https:{src}"));
    }
    let url = url::Url::parse(src).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.to_string())
}

fn local(src: &str, source: Option<&Path>) -> Result<PathBuf> {
    let path = if src
        .get(..5)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("file:"))
    {
        let url = url::Url::parse(src).map_err(|_| "Invalid file URL")?;
        if url.host_str().is_some() || !url.username().is_empty() || url.password().is_some() {
            return Err("Expected a local image".into());
        }
        url.to_file_path().map_err(|_| "Invalid file path")?
    } else {
        let src = src.split(['?', '#']).next().unwrap_or_default();
        let path = mdre_convert::decode_path(src).map_err(|e| e.to_string())?;
        PathBuf::from(path)
    };
    let network = [r"\\", "//"]
        .iter()
        .any(|prefix| path.to_string_lossy().starts_with(*prefix));
    let invalid_name = path.components().any(|c| {
        matches!(c,Component::Normal(name) if name.as_encoded_bytes().contains(&b':') || name.as_encoded_bytes().contains(&0))
    });
    if network || invalid_name {
        return Err("Invalid image path".into());
    }
    let absolute = if path.is_absolute() {
        path
    } else if path.has_root() || matches!(path.components().next(), Some(Component::Prefix(_))) {
        return Err("Ambiguous image path".into());
    } else {
        source
            .and_then(Path::parent)
            .ok_or("Save the document before exporting relative pictures")?
            .join(path)
    };
    if !matches!(
        extension(&absolute).as_str(),
        "jpg" | "jpeg" | "jfif" | "png" | "apng" | "gif" | "webp" | "bmp" | "ico" | "svg"
    ) {
        return Err("Unsupported image extension".into());
    }
    canonical(&absolute).map_err(|e| e.to_string())
}

fn same(a: &Path, b: &Path) -> bool {
    a == b || same_file::is_same_file(a, b).unwrap_or(false)
}

fn image_path(
    path: &Path,
    source: Option<&Path>,
    output: &Path,
    index: usize,
    ext: &str,
) -> PathBuf {
    // Preserve a useful relative layout where it cannot address a parent
    // directory, alternate stream, drive or TeX metacharacter.
    let suffix = extension(path);
    let matches = suffix == ext || (suffix == "jpeg" && ext == "jpg");
    if matches
        && let Some(base) = source.and_then(Path::parent)
        && let Ok(root) = canonical(base)
        && let Ok(relative) = path.strip_prefix(root)
        && !relative.as_os_str().is_empty()
        && relative
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
        && !relative
            .to_string_lossy()
            .contains([':', '%', '#', '{', '}', '^', '!', '|', '[', ']'])
    {
        return relative.to_path_buf();
    }
    let stem = output.file_stem().unwrap_or_default().to_string_lossy();
    let name: String = stem
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { '_' })
        .take(60)
        .collect();
    PathBuf::from(format!("{name}.media/image{}.{ext}", index + 1))
}

struct Linked {
    files: HashMap<PathBuf, Vec<u8>>,
    bytes: usize,
}

impl Linked {
    fn add(&mut self, dir: &Path, output: &Path, relative: &Path, data: Vec<u8>) -> Result<()> {
        self.bytes += data.len();
        if self.bytes > MAX_ASSETS {
            return Err("Linked images exceed the export limit".into());
        }
        let target = canonical(&dir.join(relative)).map_err(|e| e.to_string())?;
        if !target.starts_with(dir) || same(&target, output) {
            return Err("Invalid linked image destination".into());
        }
        if target.exists() {
            if read_bounded(&target, MAX_IMAGE)? != data {
                return Err(format!("File already exists: {}", target.display()));
            }
        } else if let Some(previous) = self.files.get(&target) {
            if *previous != data {
                return Err("Two different images have the same export name".into());
            }
        } else {
            self.files.insert(target, data);
        }
        Ok(())
    }
}

impl PreparedExport<'_> {
    pub fn write_with(
        self,
        output: &Path,
        baseline: &Baseline,
        authorize: impl Fn(&Path) -> Result<()>,
        fetch: impl Fn(&str) -> Result<Vec<u8>>,
    ) -> Result<()> {
        let output = canonical(output).map_err(|e| e.to_string())?;
        if self.source.is_some_and(|src| same(src, &output)) {
            return Err("Cannot overwrite the source document".into());
        }
        if !baseline.matches(&Baseline::inspect(&output).map_err(|e| e.to_string())?) {
            return Err("File changed on disk".into());
        }
        let dir = output.parent().ok_or("Missing export directory")?;
        let read = |src: &str| -> Result<(PathBuf, Vec<u8>)> {
            let path = local(src, self.source)?;
            if same(&path, &output) {
                return Err("Cannot overwrite a source picture".into());
            }
            authorize(&path)?;
            let data = read_bounded(&path, MAX_IMAGE)?;
            Ok((path, data))
        };
        let mut linked = Linked {
            files: HashMap::new(),
            bytes: 0,
        };
        let mut document = self.document;
        let mut rasterizer = svg::Rasterizer::default();
        if self.target.linked() {
            for i in 0..document.image_sources().len() {
                let src = &document.image_sources()[i];
                if let Some(url) = remote(src) {
                    document.set_image_link(i, url).map_err(|e| e.to_string())?;
                    continue;
                }
                let (path, data) = if src.starts_with("data:") {
                    (
                        PathBuf::new(),
                        mdre_convert::decode_url(src).map_err(|e| e.to_string())?,
                    )
                } else {
                    read(src)?
                };
                let ext = mdre_convert::image_extension(&data).map_err(|e| e.to_string())?;
                let original = image_path(&path, self.source, &output, i, ext);
                // Standard TeX graphics drivers can use PNG and JPEG without
                // shell escape. Keep the original next to the PNG preview.
                let relative = if self.target == Target::Latex && !matches!(ext, "png" | "jpg") {
                    let preview = original.with_added_extension("png");
                    let png =
                        mdre_convert::png_preview(&data, |bytes, w, h| rasterizer.png(bytes, w, h))
                            .map_err(|e| e.to_string())?;
                    linked.add(dir, &output, &preview, png)?;
                    preview
                } else {
                    original.clone()
                };
                linked.add(dir, &output, &original, data)?;
                document
                    .set_image_link(i, relative.to_string_lossy().replace('\\', "/"))
                    .map_err(|e| e.to_string())?;
            }
        }
        let bytes = document
            .render_with_rasterizer(
                |src| {
                    if let Some(url) = remote(src) {
                        fetch(&url).map_err(std::io::Error::other)
                    } else {
                        read(src)
                            .map(|(_, bytes)| bytes)
                            .map_err(std::io::Error::other)
                    }
                },
                |data, width, height| rasterizer.png(data, width, height),
            )
            .map_err(|e| e.to_string())?;
        // Only publish after the complete conversion and conflict checks.
        // A concurrent file creator wins. Existing media are never replaced.
        for (file, data) in linked.files {
            if !canonical(&file)
                .map_err(|e| e.to_string())?
                .starts_with(dir)
            {
                return Err("Media path changed during export".into());
            }
            atomic_write(&file, &data, Some(&Baseline::default())).map_err(|e| e.to_string())?;
        }
        atomic_write(&output, &bytes, Some(baseline)).map_err(|e| e.to_string())
    }
}
