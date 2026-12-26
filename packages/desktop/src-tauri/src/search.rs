//! Preserve the existing ripgrep UI protocol. Only typed options become
//! individual arguments, and no input passes through a command interpreter.
mod native;

use crate::storage::Result;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::Arc;
use std::{
    ffi::OsString,
    num::NonZeroUsize,
    path::{Path, PathBuf},
};

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Options {
    is_regexp: bool,
    is_case_sensitive: bool,
    is_whole_word: bool,
    follow_symlinks: bool,
    max_file_size: Value,
    stop_after_paths: Option<NonZeroUsize>,
    include_hidden: bool,
    no_ignore: bool,
    leading_context_line_count: usize,
    trailing_context_line_count: usize,
    inclusions: Vec<String>,
    exclusions: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchRequest {
    pub search_id: String,
    pub mode: String,
    pub directories: Vec<PathBuf>,
    #[serde(default)]
    pattern: String,
    #[serde(default)]
    options: Options,
}

fn globs(patterns: &[String], dir: &Path) -> Vec<String> {
    let name = dir.file_name().unwrap_or_default().to_string_lossy();
    let mut output = Vec::new();
    for pattern in patterns {
        let normalized = pattern.replace('\\', "/");
        if normalized.is_empty() {
            continue;
        }
        if normalized == name {
            output.push("**/*".to_owned());
            continue;
        }
        let pattern = normalized
            .strip_prefix(&format!("{name}/"))
            .unwrap_or(&normalized)
            .trim_end_matches('/');
        let glob = if pattern.starts_with("**/") {
            pattern.to_owned()
        } else {
            format!("**/{pattern}")
        };
        if !glob.ends_with("/**") {
            output.push(glob.clone());
            output.push(glob + "/**");
        } else {
            output.push(glob);
        }
    }
    output
}

impl SearchRequest {
    /// A UI search asks for one extra path so its existing progress handler can
    /// distinguish an exact fit from a truncated list. Other callers stream all.
    pub fn path_limit(&self) -> usize {
        self.options
            .stop_after_paths
            .map_or(usize::MAX, NonZeroUsize::get)
    }

    pub fn args(&self, dir: &Path) -> Result<Vec<OsString>> {
        if !dir.is_absolute() || !dir.is_dir() || !matches!(self.mode.as_str(), "files" | "text") {
            return Err("Invalid search location or mode".into());
        }
        let opts = &self.options;
        let text = self.mode == "text";
        let mut args: Vec<String> = vec![if text { "--json" } else { "--files" }.to_owned()];
        if text {
            if opts.is_regexp {
                let pattern = if self.pattern == "--" {
                    r"\-\-".to_owned()
                } else {
                    self.pattern.replace(r"\/", "/")
                };
                if pattern.contains(r"\n") {
                    args.push("--multiline".into());
                }
                args.push("--regexp".into());
                args.push(pattern);
            } else {
                args.push("--fixed-strings".into());
            }
            args.push(
                if opts.is_case_sensitive {
                    "--case-sensitive"
                } else {
                    "--ignore-case"
                }
                .to_owned(),
            );
            if opts.is_whole_word {
                args.push("--word-regexp".into());
            }
            let size = match &opts.max_file_size {
                Value::Number(n) if n.as_u64().unwrap_or(0) > 0 => Some(n.to_string()),
                Value::String(s) if !s.is_empty() => Some(s.clone()),
                _ => None,
            };
            if let Some(size) = size {
                args.push(format!("--max-filesize={size}"));
            }
            if opts.leading_context_line_count > 0 {
                args.push(format!(
                    "--before-context={}",
                    opts.leading_context_line_count
                ));
            }
            if opts.trailing_context_line_count > 0 {
                args.push(format!(
                    "--after-context={}",
                    opts.trailing_context_line_count
                ));
            }
        }
        if opts.follow_symlinks {
            args.push("--follow".into());
        }
        if opts.include_hidden {
            args.push("--hidden".into());
        }
        if opts.no_ignore {
            args.push("--no-ignore".into());
        }
        for glob in globs(&opts.inclusions, dir) {
            args.push(format!("--iglob={glob}"));
        }
        if text {
            for glob in globs(&opts.exclusions, dir) {
                args.push(format!("--iglob=!{glob}"));
            }
        }
        args.push("--".into());
        if text && !opts.is_regexp {
            args.push(self.pattern.clone());
        }
        let mut args: Vec<OsString> = args.into_iter().map(OsString::from).collect();
        args.push(dir.as_os_str().to_owned());
        Ok(args)
    }
}

#[derive(Deserialize)]
struct Text {
    text: Option<String>,
    bytes: Option<String>,
}

impl Text {
    fn bytes(self) -> Result<Vec<u8>> {
        if let Some(text) = self.text {
            return Ok(text.into_bytes());
        }
        STANDARD
            .decode(self.bytes.ok_or("Missing ripgrep text")?)
            .map_err(|e| e.to_string())
    }

    fn into_text(self) -> Result<String> {
        if let Some(text) = self.text {
            return Ok(text);
        }
        Ok(String::from_utf8_lossy(&self.bytes()?).into_owned())
    }
}

#[derive(Deserialize)]
struct Submatch {
    r#match: Text,
    start: usize,
    end: usize,
}

#[derive(Default, Deserialize)]
struct MatchData {
    path: Option<Text>,
    lines: Option<Text>,
    line_number: Option<usize>,
    submatches: Option<Vec<Submatch>>,
}

#[derive(Deserialize)]
struct Record {
    r#type: String,
    #[serde(default)]
    data: MatchData,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    match_text: String,
    line_text: Arc<str>,
    range: [[usize; 2]; 2],
    leading_context_lines: [(); 0],
    trailing_context_lines: [(); 0],
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum SearchItem {
    File(String),
    Text {
        #[serde(rename = "filePath")]
        file_path: String,
        matches: Vec<Hit>,
    },
}

#[derive(Default)]
pub struct Matches {
    name: String,
    items: Vec<Hit>,
}

// Ripgrep counts UTF-8 bytes. JavaScript counts UTF-16 code units. Keep
// offsets in the original bytes even if invalid input requires U+FFFD.
#[derive(Default)]
struct Cursor {
    byte: usize,
    row: usize,
    col: usize,
    start: usize,
}
impl Cursor {
    fn advance(&mut self, body: &[u8], end: usize, offset: usize) -> Result<[usize; 2]> {
        let part = body
            .get(self.byte..end)
            .ok_or("Invalid search result offset")?;
        for &byte in part {
            if byte == b'\n' {
                self.row += 1;
                self.start = self.byte + 1;
            }
            self.byte += 1;
        }
        let tail = if self.start > end - part.len() {
            self.col = 0;
            &body[self.start..end]
        } else {
            part
        };
        self.col += if tail.is_ascii() {
            tail.len()
        } else {
            String::from_utf8_lossy(tail).encode_utf16().count()
        };
        Ok([self.row + offset, self.col])
    }
}

impl Matches {
    pub fn read(&mut self, line: &[u8]) -> Result<Option<SearchItem>> {
        let Record { r#type: kind, data } =
            serde_json::from_slice(line).map_err(|e| e.to_string())?;
        match kind.as_str() {
            "begin" => {
                self.name = data.path.ok_or("Missing ripgrep file path")?.into_text()?;
                self.items.clear();
            }
            "match" => {
                let body = data.lines.ok_or("Missing ripgrep lines")?.bytes()?;
                let offset = data.line_number.unwrap_or(1).saturating_sub(1);
                let mut cursor = Cursor::default();
                let mut last = None;
                let mut text: Arc<str> = Arc::from("");
                for m in data.submatches.ok_or("Missing submatches")? {
                    let start = cursor.advance(&body, m.start, offset)?;
                    let begin = cursor.start;
                    let end = cursor.advance(&body, m.end, offset)?;
                    // Reuse the same line for all its matches. Re-scanning and
                    // copying a long line per result can otherwise be quadratic.
                    if last != Some((begin, cursor.start)) {
                        let stop = body[cursor.start..]
                            .iter()
                            .position(|&b| b == b'\n')
                            .map_or(body.len(), |n| cursor.start + n);
                        text = Arc::from(String::from_utf8_lossy(&body[begin..stop]).as_ref());
                        last = Some((begin, cursor.start));
                    }
                    self.items.push(Hit {
                        match_text: m.r#match.into_text()?,
                        line_text: text.clone(),
                        range: [start, end],
                        leading_context_lines: [],
                        trailing_context_lines: [],
                    });
                }
            }
            "end" => {
                return Ok(Some(SearchItem::Text {
                    file_path: std::mem::take(&mut self.name),
                    matches: std::mem::take(&mut self.items),
                }));
            }
            _ => (),
        }
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn path_budget_is_optional_and_does_not_change_rg_matching() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut raw = json!({"mode":"files","searchId":"q","directories":[root]});
        let all: SearchRequest = serde_json::from_value(raw.clone()).unwrap();
        assert_eq!(all.path_limit(), usize::MAX);
        raw["options"] = json!({"stopAfterPaths":31});
        let quick: SearchRequest = serde_json::from_value(raw.clone()).unwrap();
        assert_eq!(quick.path_limit(), 31);
        assert_eq!(quick.args(root).unwrap(), all.args(root).unwrap());
        raw["options"]["stopAfterPaths"] = json!(0);
        assert!(serde_json::from_value::<SearchRequest>(raw).is_err());
    }

    #[test]
    fn utf16_ranges_survive_emoji_and_multiple_submatches() {
        let mut state = Matches::default();
        state
            .read(br#"{"type":"begin","data":{"path":{"bytes":"dGVzdC5tZA=="}}}"#)
            .unwrap();
        let line = json!({"type":"match","data":{"line_number":5,"lines":{"text":"中文📝a文a\n"},
            "submatches":[{"start":10,"end":11,"match":{"text":"a"}},{"start":14,"end":15,"match":{"text":"a"}}]}});
        state.read(line.to_string().as_bytes()).unwrap();
        let result = state.read(br#"{"type":"end"}"#).unwrap().unwrap();
        let result = serde_json::to_value(result).unwrap();
        assert_eq!(result["filePath"], "test.md");
        assert_eq!(result["matches"][0]["range"], json!([[4, 4], [4, 5]]));
        assert_eq!(result["matches"][1]["range"], json!([[4, 6], [4, 7]]));
    }

    #[test]
    fn multiline_and_lossy_offsets_refer_to_original_bytes() {
        let mut state = Matches::default();
        let line = json!({"type":"match","data":{"line_number":8,
            "lines":{"text":"ab🐾\n第二行\nnext\n"},
            "submatches":[{"start":2,"end":10,"match":{"text":"🐾\n第"}},
            {"start":13,"end":16,"match":{"text":"行"}}]}});
        state.read(line.to_string().as_bytes()).unwrap();
        assert_eq!(state.items[0].range, [[7, 2], [8, 1]]);
        assert_eq!(&*state.items[0].line_text, "ab🐾\n第二行");
        assert_eq!(state.items[1].range, [[8, 2], [8, 3]]);
        assert_eq!(&*state.items[1].line_text, "第二行");
        let line = json!({"type":"match","data":{"line_number":10,
            "lines":{"bytes": STANDARD.encode([0xff, b'X', 0xff, b'X', b'\n'])},
            "submatches":[{"start":1,"end":2,"match":{"text":"X"}},
            {"start":3,"end":4,"match":{"text":"X"}}]}});
        state.read(line.to_string().as_bytes()).unwrap();
        assert_eq!(state.items[2].range, [[9, 1], [9, 2]]);
        assert_eq!(state.items[3].range, [[9, 3], [9, 4]]);
        assert_eq!(&*state.items[3].line_text, "�X�X");
        assert!(Arc::ptr_eq(
            &state.items[2].line_text,
            &state.items[3].line_text
        ));
    }

    #[test]
    fn literal_flags_stay_patterns_and_globs_are_root_relative() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let filter = format!(r"{}\drafts\", root.file_name().unwrap().to_string_lossy());
        assert_eq!(globs(&[filter], root), ["**/drafts", "**/drafts/**"]);
        let query: SearchRequest = serde_json::from_value(
            json!({"mode":"text","searchId":"1","directories":[root],"pattern":"--hidden"}),
        )
        .unwrap();
        let args = query.args(root).unwrap();
        assert_eq!(args[args.len() - 3], "--");
        assert_eq!(args[args.len() - 2], "--hidden");
    }
}
