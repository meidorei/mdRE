//! Markdown conversion against the same Pandoc readers as the Windows editor.
use crate::{
    settings::DEFAULTS,
    storage::{Baseline, Result, atomic_write, canonical},
};
use serde::Deserialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    fs,
    io::Write,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
    sync::{LazyLock, Mutex},
    thread,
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
        matches!(
            self.target.as_str(),
            "latex" | "rst" | "org" | "mediawiki" | "textile"
        )
    }
}

fn process(binary: &Path) -> Command {
    let mut cmd = Command::new(binary);
    cmd.creation_flags(0x08000000).stdin(Stdio::null());
    cmd
}

fn check(output: Output) -> Result<Output> {
    if output.status.success() {
        return Ok(output);
    }
    let message = String::from_utf8_lossy(&output.stderr);
    Err(if message.trim().is_empty() {
        format!("pandoc exited with {}", output.status)
    } else {
        message.trim().to_owned()
    })
}

fn convert(cmd: &mut Command, markdown: &str) -> Result<Output> {
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut stdin = child.stdin.take().ok_or("Missing Pandoc stdin")?;
    // Drain both output streams while writing. A diagnostic can fill stderr
    // before a large input has been consumed, or the process may exit early.
    thread::scope(|scope| {
        let writer = scope.spawn(move || stdin.write_all(markdown.as_bytes()));
        let result = check(child.wait_with_output().map_err(|e| e.to_string())?)?;
        writer
            .join()
            .map_err(|_| "Pandoc input stopped")?
            .map_err(|e| e.to_string())?;
        Ok(result)
    })
}

pub fn import(binary: &Path, source: &Path) -> Result<String> {
    let output = process(binary)
        .arg("-s")
        .arg(source)
        .args(["-t", "markdown"])
        .output()
        .map_err(|e| e.to_string())?;
    String::from_utf8(check(output)?.stdout).map_err(|e| e.to_string())
}

struct Extensions {
    gfm: HashMap<String, bool>,
    markdown: Vec<(String, bool)>,
}

fn list(binary: &Path, reader: &str) -> Option<Vec<(String, bool)>> {
    let result = process(binary)
        .arg(format!("--list-extensions={reader}"))
        .output()
        .ok()?;
    if !result.status.success() {
        return None;
    }
    let entries: Vec<_> = String::from_utf8(result.stdout)
        .ok()?
        .lines()
        .filter_map(|line| {
            let line = line.trim();
            let name = line.strip_prefix(['+', '-'])?.trim();
            (!name.is_empty()).then(|| (name.to_owned(), line.starts_with('+')))
        })
        .collect();
    (!entries.is_empty()).then_some(entries)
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

fn reader(options: &Value, ext: Option<&Extensions>) -> String {
    let single = options["texMathSingleBackslash"] == true;
    let double = options["texMathDoubleBackslash"] == true;
    let fancy = options["fancyLists"] == true;
    let super_sub = options["superSubScript"] == true;
    let alerts = options["githubAlerts"] == true;
    let footnotes = options["footnote"] == true;
    let dollars = options["texMathDollars"] == true;
    if single || double || fancy {
        let mut result = "markdown".to_owned();
        if let Some(ext) = ext {
            for (name, default) in &ext.markdown {
                let want = match name.as_str() {
                    "superscript" | "subscript" => super_sub,
                    "footnotes" => footnotes,
                    "tex_math_dollars" => dollars,
                    "tex_math_single_backslash" => single,
                    "tex_math_double_backslash" => double,
                    "fancy_lists" => fancy,
                    "alerts" => alerts,
                    "all_symbols_escapable"
                    | "backtick_code_blocks"
                    | "escaped_line_breaks"
                    | "fenced_code_blocks"
                    | "intraword_underscores"
                    | "lists_without_preceding_blankline"
                    | "shortcut_reference_links"
                    | "space_in_atx_header"
                    | "startnum" => true,
                    _ => ext.gfm.get(name).copied().unwrap_or(false),
                };
                if want != *default {
                    result.push(if want { '+' } else { '-' });
                    result.push_str(name);
                }
            }
        } else {
            if !dollars {
                result.push_str("-tex_math_dollars");
            }
            if single {
                result.push_str("+tex_math_single_backslash");
            }
            if double {
                result.push_str("+tex_math_double_backslash");
            }
        }
        return result;
    }
    let mut result = "gfm".to_owned();
    if ext.is_some_and(|e| e.gfm.contains_key("alerts")) {
        result.push_str(if alerts { "+alerts" } else { "-alerts" });
    }
    if super_sub {
        result.push_str("+superscript+subscript");
    }
    if !footnotes {
        result.push_str("-footnotes");
    }
    if !dollars {
        result.push_str("-tex_math_dollars");
    }
    if ext.is_some_and(|e| e.gfm.contains_key("tex_math_gfm")) {
        result.push_str(if options["texMathGfm"] == true {
            "+tex_math_gfm"
        } else {
            "-tex_math_gfm"
        });
    }
    result
}

fn resolve_reader(binary: &Path, payload: &Value) -> String {
    static CACHE: LazyLock<Mutex<HashMap<PathBuf, Extensions>>> = LazyLock::new(Mutex::default);
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if !cache.contains_key(binary) {
        let (gfm, markdown) = thread::scope(|scope| {
            let gfm = scope.spawn(|| list(binary, "gfm"));
            let markdown = list(binary, "markdown");
            (gfm.join().ok().flatten(), markdown)
        });
        if let (Some(gfm), Some(markdown)) = (gfm, markdown) {
            cache.insert(
                binary.to_owned(),
                Extensions {
                    gfm: gfm.into_iter().collect(),
                    markdown,
                },
            );
        }
    }
    reader(payload, cache.get(binary))
}

fn visit_images(node: &Value, test: &impl Fn(&str) -> bool) -> bool {
    match node {
        Value::Object(map) if node["t"] == "Image" => {
            node["c"][2][0].as_str().is_none_or(test) && map.values().all(|v| visit_images(v, test))
        }
        Value::Object(map) => map.values().all(|v| visit_images(v, test)),
        Value::Array(items) => items.iter().all(|v| visit_images(v, test)),
        _ => true,
    }
}

fn should_mirror(
    binary: &Path,
    from: &str,
    markdown: &str,
    source: Option<&Path>,
    output: &Path,
) -> bool {
    if source.is_some_and(|path| same_file::is_same_file(path, output).unwrap_or(path == output)) {
        return false;
    }
    let Ok(ast) = convert(process(binary).args(["-f", from, "-t", "json"]), markdown) else {
        return false;
    };
    let Ok(tree) = serde_json::from_slice::<Value>(&ast.stdout) else {
        return false;
    };
    visit_images(&tree, &|url| {
        let lower = url.to_ascii_lowercase();
        !lower.starts_with("https://")
            && !lower.starts_with("http://")
            && !lower.starts_with("//")
            && (source.is_some() || Path::new(url).has_root())
    })
}

// Pandoc may copy several resources. Stage the set before publishing anything
// so an unsuccessful conversion or colliding filename cannot replace a source.
fn media_files(
    base: &Path,
    folder: &Path,
    output: &Path,
    files: &mut Vec<(PathBuf, PathBuf)>,
) -> Result<()> {
    for entry in fs::read_dir(folder).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let src = entry.path();
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        if kind.is_dir() {
            media_files(base, &src, output, files)?;
        } else if kind.is_file() {
            let path = output.join(src.strip_prefix(base).map_err(|e| e.to_string())?);
            let target = canonical(&path).map_err(|e| e.to_string())?;
            if !target.starts_with(output) {
                return Err("Invalid media path".into());
            }
            let existing = Baseline::inspect(&target).map_err(|e| e.to_string())?;
            if existing.exists {
                if !existing.matches(&Baseline::inspect(&src).map_err(|e| e.to_string())?) {
                    return Err(format!("File already exists: {}", path.display()));
                }
            } else {
                files.push((src, target));
            }
        }
    }
    Ok(())
}

pub struct Export<'a> {
    pub format: &'a Format,
    pub payload: &'a Value,
    pub source: Option<&'a Path>,
    pub title: &'a str,
    pub locale: &'a str,
}

impl Export<'_> {
    pub fn write(&self, binary: &Path, output: &Path, baseline: &Baseline) -> Result<String> {
        let source = self.source.and_then(Path::parent);
        let dir = canonical(output.parent().ok_or("Invalid export directory")?)
            .map_err(|e| e.to_string())?;
        let markdown = self.payload["markdown"]
            .as_str()
            .ok_or("Missing Markdown")?;
        let reader = resolve_reader(binary, self.payload);
        let mirror =
            self.format.links_media() && should_mirror(binary, &reader, markdown, source, &dir);
        let mut cmd = process(binary);
        cmd.args(["-f", &reader, "-t", &self.format.target, "-s"]);
        if self.format.target == "epub3" {
            cmd.arg(format!("--metadata=title:{}", self.title));
        }
        cmd.arg(format!("--metadata=lang:{}", language(self.locale)));
        let temp = if mirror {
            let stage = tempfile::Builder::new()
                .prefix(".mdre-export-")
                .tempdir_in(&dir)
                .map_err(|e| e.to_string())?;
            cmd.current_dir(stage.path()).arg("--extract-media=.");
            if let Some(path) = source {
                cmd.arg(format!("--resource-path={}", path.display()));
            }
            Some(stage)
        } else {
            if let Some(path) = source {
                cmd.current_dir(path);
            }
            None
        };
        let converted = convert(cmd.args(["-o", "-"]), markdown)?;
        if let Some(stage) = temp {
            let mut files = Vec::new();
            media_files(stage.path(), stage.path(), &dir, &mut files)?;
            for (src, dest) in files {
                if dest == output {
                    return Err("An image has the export file name".into());
                }
                if let Some(parent) = dest.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                crate::storage::move_new(&src, &dest).map_err(|e| e.to_string())?;
            }
        }
        atomic_write(output, &converted.stdout, Some(baseline)).map_err(|e| e.to_string())?;
        Ok(String::from_utf8_lossy(&converted.stderr).trim().to_owned())
    }
}
