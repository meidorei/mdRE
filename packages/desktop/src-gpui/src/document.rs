//! Immutable input to the GPUI reader. The ranges returned by muya-text are
//! UTF-16 offsets, including the child spans inside lists and tables.
use crate::inline::Rich;
use muya_text::{BlockOptions, WordCount, block_spans_with_options, word_count};
use percent_encoding::percent_decode_str;
use pulldown_cmark::{Event, Options, Parser};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Arc,
};

#[derive(Debug)]
pub enum Kind {
    Heading(usize),
    Paragraph,
    Quote,
    Item(Marker),
    Rule,
    Code,
    Table(Table),
    Literal,
}

#[derive(Debug)]
pub enum Marker {
    Task(bool),
    Bullet,
    Number(String),
}

#[derive(Debug)]
pub struct Block {
    pub kind: Kind,
    pub text: String,
    pub gap: f32,
}

#[derive(Debug)]
pub struct Heading {
    pub row: usize,
    pub level: usize,
    pub title: String,
    fragment: String,
}

#[derive(Debug)]
pub struct Table {
    pub rows: Vec<Vec<String>>,
    pub align: Vec<Alignment>,
}

#[derive(Debug, Clone, Copy)]
pub enum Alignment {
    Left,
    Center,
    Right,
}

#[derive(Debug)]
pub struct Document {
    pub path: Option<PathBuf>,
    pub title: String,
    pub count: WordCount,
    pub blocks: Arc<[Block]>,
    pub headings: Vec<Heading>,
}

impl Document {
    pub fn resolve_anchor(&self, target: &str) -> Option<usize> {
        let fragment = percent_decode_str(target).decode_utf8().ok()?;
        self.headings
            .iter()
            .find(|h| h.fragment == fragment)
            .map(|h| h.row)
    }

    pub fn blank(index: usize) -> Self {
        Self::parse(None, format!("Untitled-{index}"), "")
    }

    pub fn open(path: &Path) -> Result<Self, String> {
        let path = std::path::absolute(path).map_err(|e| e.to_string())?;
        let title = path
            .file_name()
            .ok_or("无法识别文件名")?
            .to_string_lossy()
            .into_owned();
        if !path.is_file() {
            return Err(format!("无法打开文件\n{}", path.display()));
        }
        let bytes = fs::read(&path).map_err(|e| format!("{title}\n{e}"))?;
        let (mut text, _) =
            crate::reader::decode_file(bytes, true).map_err(|error| format!("{title}\n{error}"))?;
        if text.contains('\0') {
            return Err(format!("{title} 包含二进制数据，无法作为文本打开。"));
        }
        crate::reader::normalize_newlines(&mut text);
        if text.contains('\r') {
            text = text.replace('\r', "\n");
        }
        Ok(Self::parse(Some(path), title, &text))
    }

    pub fn parse(path: Option<PathBuf>, title: String, text: &str) -> Self {
        let units: Vec<_> = text.encode_utf16().collect();
        let count = word_count(units.iter().copied());
        let mut blocks = Vec::new();
        if let Some(spans) = scan(text) {
            project(&units, &spans, &mut blocks);
        } else {
            // A construct that needs the full Muya lexer must not make an
            // unrelated part disappear. Keep ambiguous sections as source.
            project_sections(text, &mut blocks);
        }
        let headings = blocks
            .iter()
            .enumerate()
            .filter_map(|(row, block)| {
                let Kind::Heading(level) = block.kind else {
                    return None;
                };
                let title = Rich::new(&block.text).text.trim().to_owned();
                let mut fragment = String::new();
                for ch in title.to_lowercase().chars() {
                    if ch.is_alphanumeric() || ch == '_' {
                        fragment.push(ch);
                    } else if (ch.is_whitespace() || ch == '-') && !fragment.ends_with('-') {
                        fragment.push('-');
                    }
                }
                Some(Heading {
                    row,
                    level,
                    title,
                    fragment,
                })
            })
            .collect();
        Self {
            path,
            title,
            count,
            blocks: blocks.into(),
            headings,
        }
    }
}

fn scan(text: &str) -> Option<Vec<[usize; 3]>> {
    block_spans_with_options(
        text,
        BlockOptions {
            front_matter: true,
            ..BlockOptions::default()
        },
    )
}

fn project(units: &[u16], mut spans: &[[usize; 3]], blocks: &mut Vec<Block>) {
    let before = blocks.len();
    while let Some((&[start, end, kind], rest)) = spans.split_first() {
        let Some(raw) = units
            .get(start..end)
            .and_then(|s| String::from_utf16(s).ok())
        else {
            // A mismatched offset or split surrogate must not silently drop text.
            blocks.truncate(before);
            project_one(&String::from_utf16_lossy(units), usize::MAX, None, blocks);
            return;
        };
        let count = rest.iter().take_while(|span| span[0] < end).count();
        let (children, next) = rest.split_at(count);
        let table = if kind == 13 {
            table(units, children, raw.lines().count())
        } else {
            None
        };
        project_one(&raw, kind, table, blocks);
        spans = next;
    }
}

fn project_one(raw: &str, kind: usize, table: Option<Table>, blocks: &mut Vec<Block>) {
    // Kind numbers follow packages/muya/src/state/blockSpans.ts.
    let (style, text) = match kind {
        0 => (Kind::Paragraph, raw.to_owned()),
        1..=6 if let Some(content) = raw.get(kind..) => {
            let body = content.trim_end();
            let stripped = body.trim_end_matches('#');
            let title = if stripped.ends_with([' ', '\t']) {
                stripped
            } else {
                body
            };
            (Kind::Heading(kind), title.trim().to_owned())
        }
        7 if let Some((text, marker)) = raw.rsplit_once('\n') => (
            Kind::Heading(if marker.starts_with('=') { 1 } else { 2 }),
            text.to_owned(),
        ),
        8 => (Kind::Rule, String::new()),
        9 if let Some((_, rest)) = raw.split_once('\n')
            && let Some((text, _)) = rest.rsplit_once('\n') =>
        {
            (Kind::Code, text.to_owned())
        }
        10 => (
            Kind::Quote,
            raw.lines()
                .map(|line| {
                    line.strip_prefix("> ")
                        .or_else(|| line.strip_prefix('>'))
                        .unwrap_or(line)
                })
                .collect::<Vec<_>>()
                .join("\n"),
        ),
        11 | 12
            if let Some(items) = raw
                .lines()
                .filter(|s| !s.is_empty())
                .map(item)
                .collect::<Option<Vec<_>>>() =>
        {
            for (i, (marker, text)) in items.into_iter().enumerate() {
                let gap =
                    if i == 0 && matches!(blocks.last().map(|b| &b.kind), Some(Kind::Heading(_))) {
                        16.
                    } else if i == 0 || kind == 12 {
                        8.
                    } else {
                        0.
                    };
                blocks.push(Block {
                    kind: Kind::Item(marker),
                    text: text.to_owned(),
                    gap,
                });
            }
            return;
        }
        13 if let Some(table) = table => (Kind::Table(table), String::new()),
        _ => (Kind::Literal, raw.to_owned()),
    };
    let gap = if matches!(style, Kind::Table(_)) {
        24.
    } else if matches!(blocks.last().map(|b| &b.kind), Some(Kind::Table(_))) {
        30.
    } else if matches!(style, Kind::Heading(_))
        || matches!(blocks.last().map(|b| &b.kind), Some(Kind::Heading(_)))
    {
        16.
    } else {
        8.
    };
    blocks.push(Block {
        kind: style,
        text,
        gap,
    });
}

fn item(line: &str) -> Option<(Marker, &str)> {
    let (marker, text) = line.split_once(' ')?;
    let text = text.trim_start();
    if matches!(marker, "-" | "+" | "*") {
        if let Some(text) = text.strip_prefix("[ ] ") {
            return Some((Marker::Task(false), text));
        }
        if let Some(text) = text
            .strip_prefix("[x] ")
            .or_else(|| text.strip_prefix("[X] "))
        {
            return Some((Marker::Task(true), text));
        }
        return Some((Marker::Bullet, text));
    }
    let digits = marker.strip_suffix(['.', ')'])?;
    digits.parse::<usize>().ok()?;
    Some((Marker::Number(marker.to_owned()), text))
}

fn table(units: &[u16], cells: &[[usize; 3]], lines: usize) -> Option<Table> {
    // The scanner already identified escaped pipes, cell boundaries and
    // alignment. A separator row is not part of the visible rows.
    if lines < 2 || cells.is_empty() || !cells.len().is_multiple_of(lines) {
        return None;
    }
    let mut rows = Vec::with_capacity(lines - 1);
    let mut align = Vec::new();
    for (i, row) in cells.chunks_exact(cells.len() / lines).enumerate() {
        if i == 1 {
            align.extend(row.iter().map(|cell| match cell[2] {
                2 => Alignment::Right,
                3 => Alignment::Center,
                _ => Alignment::Left,
            }));
        } else {
            let mut contents = Vec::with_capacity(row.len());
            for &[start, end, _] in row {
                let text = String::from_utf16(units.get(start..end)?).ok()?;
                contents.push(text.trim().replace("\\|", "|"));
            }
            rows.push(contents);
        }
    }
    Some(Table { rows, align })
}

fn project_sections(text: &str, blocks: &mut Vec<Block>) {
    // Muya can reject a whole file for one extension or a very large number
    // of spans. Ask CommonMark for outer boundaries only, then rescan each
    // section with Muya. Preserve raw HTML, references and unfinished fences.
    let flags = Options::ENABLE_TABLES
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_YAML_STYLE_METADATA_BLOCKS
        | Options::ENABLE_PLUSES_DELIMITED_METADATA_BLOCKS;
    let source = |raw: &str, blocks: &mut Vec<Block>| {
        if !raw.trim().is_empty() {
            project_one(raw.trim_matches('\n'), usize::MAX, None, blocks);
        }
    };
    let mut offset = 0;
    for (event, range) in Parser::new_ext(text, flags).into_offset_iter() {
        if range.start < offset || !matches!(event, Event::Start(_) | Event::Rule) {
            continue;
        }
        source(&text[offset..range.start], blocks);
        offset = range.end;
        let raw = text[range].trim_end_matches('\n');
        if let Some(spans) = scan(raw) {
            project(&raw.encode_utf16().collect::<Vec<_>>(), &spans, blocks);
        } else {
            source(raw, blocks);
        }
    }
    source(&text[offset..], blocks);
}
