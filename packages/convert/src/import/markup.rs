//! Readers for line-oriented markup. Parse blocks before inline substitutions
//! so that source code, quotes, tables and literal escapes remain distinct.
mod inline;
mod latex;
pub(crate) use latex::FormulaMacros;
mod lists;
mod rst;
mod structure;
mod tables;

use super::{check_len, invalid, markdown as md};
use regex::Regex;
use std::{collections::HashMap, fmt::Write, io::Result, sync::LazyLock};

#[derive(Copy, Clone, Eq, PartialEq)]
enum Kind {
    Org,
    Rst,
    Mediawiki,
    Doku,
    Textile,
}
use Kind::*;

struct Reader {
    kind: Kind,
    substitutions: HashMap<String, String>,
    refs: HashMap<String, String>,
    notes: Vec<(String, String)>,
    heading_marks: Vec<char>,
    expanded: usize,
}

fn entities(s: &str) -> String {
    quick_xml::escape::unescape(s).map_or_else(|_| s.to_owned(), |s| s.into_owned())
}

/// A display equation can contain blank lines, table punctuation, and
/// literal double backslashes. Do not interpret them as markup line by line.
fn display_block(kind: Kind, lines: &[&str], start: usize) -> Option<(String, usize)> {
    let line = lines[start].trim_start();
    let close = match kind {
        Org if line.starts_with(r"\[") => r"\]",
        Mediawiki if line.starts_with("<math>") || line.starts_with("<math ") => "</math>",
        Textile if line.starts_with(r#"<span class="math display">"#) => "</span>",
        _ => return None,
    };
    if line.contains(close) {
        return None;
    }
    let mut bytes = line.len();
    for (index, s) in lines.iter().enumerate().skip(start + 1).take(256) {
        bytes += s.len() + 1;
        if bytes > 65536 {
            break;
        }
        if s.contains(close) {
            return Some((lines[start..=index].join("\n"), index + 1));
        }
    }
    None
}
fn checkbox(s: &str) -> String {
    if let Some(rest) = s
        .strip_prefix("☒ ")
        .or_else(|| s.strip_prefix("☑ "))
        .or_else(|| s.strip_prefix("[X] "))
    {
        format!("[x] {rest}")
    } else if let Some(rest) = s.strip_prefix("☐ ") {
        format!("[ ] {rest}")
    } else {
        s.to_owned()
    }
}
fn is_table(kind: Kind, s: &str) -> bool {
    s.starts_with('|') && s.ends_with('|') && s.len() > 1
        || kind == Doku && s.starts_with(['^', '|']) && s.ends_with(['^', '|']) && s.len() > 1
}
fn pipe_cells(line: &str, kind: Kind) -> Vec<&str> {
    // Literal and TeX spans may themselves contain both DokuWiki
    // delimiters. Only shield complete spans, never the rest of a row.
    static LITERAL: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"%%.+?%%|''.+?''|<nowiki>.*?</nowiki>|\$(?:\\\||[^$\n|])+\$|\(\(.+?\)\)")
            .unwrap()
    });
    let mut spans = LITERAL
        .find_iter(if kind == Doku { line } else { "" })
        .peekable();
    let mut start = 0usize;
    let mut cells = Vec::new();
    let mut stop = None;
    let mut chars = line.char_indices().peekable();
    while let Some((i, c)) = chars.next() {
        while spans.peek().is_some_and(|s| i >= s.end()) {
            spans.next();
        }
        if spans.peek().is_some_and(|s| i >= s.start()) {
            continue;
        }
        if c == '\\' {
            chars.next();
            continue;
        }
        if matches!(c, '[' | '{' | ']' | '}') && chars.peek().is_some_and(|(_, next)| *next == c) {
            if stop == Some(c) {
                stop = None;
                chars.next();
                continue;
            }
            if stop.is_none() && matches!(c, '[' | '{') {
                stop = Some(if c == '[' { ']' } else { '}' });
                chars.next();
                continue;
            }
        }
        if stop.is_none() && (c == '|' || kind == Doku && c == '^') {
            cells.push(&line[start..i]);
            start = i + 1;
        }
    }
    cells.push(&line[start..]);
    cells
}
fn collect_until(lines: &[&str], i: &mut usize, stop: &str) -> Result<String> {
    let start = *i;
    while *i < lines.len() && !lines[*i].trim().eq_ignore_ascii_case(stop) {
        *i += 1
    }
    if *i == lines.len() {
        return Err(invalid(format!("Missing {stop}")));
    }
    let text = lines[start..*i].join("\n");
    *i += 1;
    Ok(text)
}

pub(super) fn read(ext: &str, input: &str) -> Result<String> {
    if input.lines().take(250_001).count() > 250_000 {
        return Err(invalid("Too many lines in document"));
    }
    let kind = match ext {
        "tex" | "latex" | "ltx" => return latex::read(input),
        "org" => Org,
        "rst" | "rest" => Rst,
        "wiki" => Mediawiki,
        "dokuwiki" => Doku,
        "textile" => Textile,
        _ => return Err(invalid("Unknown source markup")),
    };
    let mut reader = Reader {
        kind,
        substitutions: HashMap::new(),
        refs: HashMap::new(),
        notes: vec![],
        heading_marks: vec![],
        expanded: 0,
    };
    let normalized;
    let input = if kind == Doku && input.contains("\n))") {
        normalized = input.replace("\n))", "))");
        &normalized
    } else {
        input
    };
    let mut output = reader.blocks(input, 0)?;
    for (id, body) in reader.notes {
        write!(output, "\n\n[^{id}]: {}", body.replace('\n', "\n    ")).unwrap();
        check_len(output.len())?;
    }
    Ok(output)
}

impl Reader {
    fn blocks(&mut self, input: &str, depth: usize) -> Result<String> {
        if depth > 24 {
            return Err(invalid("Markup is nested too deeply"));
        }
        static HEAD: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"^h([1-6])(?:\([^)]*\))?\.\s+(.+)").unwrap());
        static TEXTILE_ALIGN: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"^(?:p|h([1-6]))(<>|<|>|=)\.\s+(.+)").unwrap());
        static WIKI_ALIGN: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(
            r#"(?i)^<div\s+style=["']\s*text-align:\s*(left|right|center|justify)\s*;?\s*["']\s*>(.*)</div>$"#
        ).unwrap()
        });
        static CODE: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"^bc(?:\(([^)]*)\))?\.\s?(.*)").unwrap());
        static LIST: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"^([*#]+)([0-9]*)\s+(.+)").unwrap());
        static DOKU_LIST: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"^( {2,})([*-])\s+(.+)").unwrap());
        static ORG_LIST: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"^(\s*)([-+]|\d+[.)])\s+(?:\[@(\d+)\]\s+)?(.+)").unwrap());
        static NOTE: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"^(?:\[fn:([^\]]+)\]|fn(\d+)\.)\s+(.+)").unwrap());
        let lines: Vec<_> = input.lines().collect();
        if self.kind == Rst {
            self.read_definitions(&lines)?;
        }
        let mut out = String::new();
        let mut i = 0;
        let mut numbers = HashMap::new();
        let mut widths = Vec::new();
        let mut org = lists::OrgLists::default();
        while i < lines.len() {
            check_len(out.len())?;
            let raw = lines[i].trim_end();
            let s = raw.trim_start();
            i += 1;
            if s.is_empty() {
                numbers.clear();
                widths.clear();
                if !out.ends_with("\n\n") && !out.is_empty() {
                    out.push('\n');
                }
                continue;
            }
            if self.kind == Org {
                let is_list = ORG_LIST.is_match(raw);
                if lists::OrgLists::attributes(raw).is_some()
                    && lines.get(i).is_some_and(|next| ORG_LIST.is_match(next))
                {
                    continue;
                }
                if !is_list {
                    org.reset();
                }
            }
            if matches!(self.kind, Mediawiki | Textile)
                && ["<ol>", "<ul>", "<ol ", "<ul "]
                    .iter()
                    .any(|tag| s.starts_with(tag))
            {
                writeln!(out, "{}", self.tagged_list(&lines, &mut i, depth)?).unwrap();
                continue;
            }
            if let Some(structure) = self.structured(&lines, &mut i)? {
                writeln!(out, "{structure}").unwrap();
                continue;
            }
            if self.kind == Rst
                && let Some(block) = self.rst_block(&lines, &mut i, depth)?
            {
                if !block.is_empty() {
                    writeln!(out, "{block}").unwrap();
                }
                continue;
            }
            if self.kind == Org && s.starts_with("#+") {
                let lower = s.to_ascii_lowercase();
                let kind = lower.split_whitespace().next().unwrap_or_default();
                if kind == "#+begin_center" {
                    let content = collect_until(&lines, &mut i, "#+end_center")?;
                    let text = self.blocks(&content, depth + 1)?;
                    writeln!(out, "{}", super::layout::aligned(&text, "center")?).unwrap();
                    continue;
                }
                if lower == "#+begin_export html" {
                    let html = collect_until(&lines, &mut i, "#+end_export")?;
                    writeln!(out, "{}\n", crate::html::markdown(&html)?).unwrap();
                    continue;
                }
                if matches!(
                    kind,
                    "#+begin_src" | "#+begin_example" | "#+begin_quote" | "#+begin_verse"
                ) {
                    let stop = kind.replace("begin_", "end_");
                    let text = collect_until(&lines, &mut i, &stop)?;
                    if kind == "#+begin_quote" {
                        writeln!(out, "{}", md::quote(&self.blocks(&text, depth + 1)?)).unwrap();
                    } else {
                        let lang = if kind == "#+begin_src" {
                            s.split_whitespace().nth(1).unwrap_or_default()
                        } else {
                            ""
                        };
                        let content = text
                            .lines()
                            .map(|l| {
                                l.strip_prefix(',')
                                    .filter(|r| {
                                        r.trim_start_matches(',').starts_with('*')
                                            || r.trim_start()
                                                .trim_start_matches(',')
                                                .starts_with("#+")
                                    })
                                    .unwrap_or(l)
                            })
                            .collect::<Vec<_>>()
                            .join("\n");
                        writeln!(out, "{}", md::fence(&content, lang)).unwrap();
                    }
                    continue;
                } else if lower.starts_with("#+title:") {
                    writeln!(out, "# {}\n", self.inline(s[8..].trim())?).unwrap();
                    continue;
                } else if lower.starts_with("#+author:") || lower.starts_with("#+date:") {
                    writeln!(
                        out,
                        "{}\n",
                        self.inline(s.split_once(':').unwrap().1.trim())?
                    )
                    .unwrap();
                    continue;
                }
            }
            if self.kind == Org
                && s.eq_ignore_ascii_case(":PROPERTIES:")
                && lines[i..]
                    .iter()
                    .any(|s| s.trim().eq_ignore_ascii_case(":END:"))
            {
                let _ = collect_until(&lines, &mut i, ":end:")?;
                continue;
            }
            if self.kind == Org && raw.starts_with('*') {
                let rest = raw.trim_start_matches('*');
                if rest.starts_with(' ') {
                    writeln!(
                        out,
                        "{} {}",
                        "#".repeat((raw.len() - rest.len()).min(6)),
                        self.inline(rest.trim())?
                    )
                    .unwrap();
                    continue;
                }
            }
            if self.kind == Org
                && let Some(m) = ORG_LIST.captures(raw)
            {
                let previous = i
                    .checked_sub(2)
                    .and_then(|j| lines.get(j))
                    .copied()
                    .unwrap_or_default();
                let marker = org.marker(
                    m[1].len(),
                    &m[2],
                    m.get(3).and_then(|n| n.as_str().parse().ok()),
                    lists::OrgLists::attributes(previous),
                    previous.trim().is_empty(),
                )?;
                let body = self.inline(&m[4])?;
                writeln!(out, "{marker} {}", checkbox(&body)).unwrap();
                continue;
            }
            if matches!(self.kind, Org | Textile)
                && let Some(m) = NOTE.captures(s)
            {
                let label = m.get(1).or_else(|| m.get(2)).unwrap().as_str();
                writeln!(out, "[^{label}]: {}", self.inline(&m[3])?).unwrap();
                continue;
            }
            if matches!(self.kind, Mediawiki | Doku) && s.starts_with('=') && s.ends_with('=') {
                let left = s.len() - s.trim_start_matches('=').len();
                let right = s.len() - s.trim_end_matches('=').len();
                let count = left.min(right).min(6);
                if s.len() > 2 * count {
                    let level = if self.kind == Doku { 7 - count } else { count };
                    writeln!(
                        out,
                        "{} {}",
                        "#".repeat(level),
                        self.inline(s[count..s.len() - count].trim())?
                    )
                    .unwrap();
                    continue;
                }
            }

            if self.kind == Mediawiki
                && let Some(m) = WIKI_ALIGN.captures(s)
            {
                let body = self.inline(&m[2])?;
                writeln!(out, "{}", super::layout::aligned(&body, &m[1])?).unwrap();
                continue;
            }
            if self.kind == Textile {
                if let Some(m) = TEXTILE_ALIGN.captures(s) {
                    let align = match &m[2] {
                        "=" => "center",
                        "<>" => "justify",
                        ">" => "right",
                        _ => "left",
                    };
                    let mut body = self.inline(&m[3])?;
                    if let Some(level) = m.get(1) {
                        body = format!("{} {body}", "#".repeat(level.as_str().parse().unwrap()));
                    }
                    writeln!(out, "{}", super::layout::aligned(&body, align)?).unwrap();
                    continue;
                }
                if let Some(m) = HEAD.captures(s) {
                    writeln!(
                        out,
                        "{} {}",
                        "#".repeat(m[1].parse().unwrap()),
                        self.inline(&m[2])?
                    )
                    .unwrap();
                    continue;
                }
                if let Some(m) = CODE.captures(s) {
                    let lang = m.get(1).map_or("", |s| s.as_str());
                    let mut code = m[2].to_owned();
                    while i < lines.len() && !lines[i].is_empty() {
                        code.push('\n');
                        code.push_str(lines[i]);
                        i += 1;
                    }
                    writeln!(out, "{}", md::fence(&entities(&code), lang)).unwrap();
                    continue;
                }
                if let Some(rest) = s.strip_prefix("bq. ") {
                    writeln!(out, "> {}", self.inline(rest)?).unwrap();
                    continue;
                }
            }
            if matches!(self.kind, Mediawiki | Textile | Doku) {
                if let Some(name) = [
                    "syntaxhighlight",
                    "source",
                    "pre",
                    "code",
                    "file",
                    "blockquote",
                ]
                .into_iter()
                .find(|name| {
                    if *name == "code" && self.kind == Mediawiki && s.contains("</code>") {
                        return false;
                    }
                    s.starts_with(&format!("<{name}>")) || s.starts_with(&format!("<{name} "))
                }) && let Some((opening, first)) = s.split_once('>')
                {
                    let stop = format!("</{name}>");
                    let mut text = first.to_owned();
                    while !text.contains(&stop) && i < lines.len() {
                        text.push('\n');
                        text.push_str(lines[i]);
                        i += 1;
                    }
                    let (content, after) = text
                        .split_once(&stop)
                        .ok_or_else(|| invalid("Unclosed markup block"))?;
                    if name == "blockquote" {
                        writeln!(
                            out,
                            "{}",
                            md::quote(self.blocks(content, depth + 1)?.trim())
                        )
                        .unwrap();
                    } else {
                        let lang = opening
                            .split_whitespace()
                            .nth(1)
                            .unwrap_or("")
                            .trim_start_matches("lang=")
                            .trim_start_matches("class=")
                            .trim_matches(['"', '\'']);
                        let code = content
                            .strip_prefix("<code>")
                            .and_then(|s| s.strip_suffix("</code>"))
                            .unwrap_or(content);
                        writeln!(
                            out,
                            "{}",
                            md::fence(&entities(code.trim_matches('\n')), lang)
                        )
                        .unwrap();
                    }
                    if !after.is_empty() {
                        writeln!(out, "{}", self.inline(after)?).unwrap();
                    }
                    continue;
                }
            }
            if self.kind == Mediawiki && s.starts_with("{|") {
                let start = i;
                while i < lines.len() && !lines[i].trim().starts_with("|}") {
                    i += 1
                }
                if i == lines.len() {
                    return Err(invalid("Incomplete wiki table"));
                }
                writeln!(out, "{}", self.wiki_table(&lines[start..i])?).unwrap();
                i += 1;
                continue;
            }
            if self.kind == Mediawiki && matches!(s, "<references />" | "<references/>") {
                continue;
            }
            if self.kind == Org
                && (rst::is_grid(s)
                    || s.to_ascii_lowercase().starts_with("#+caption:")
                        && lines.get(i).is_some_and(|l| rst::is_grid(l.trim())))
            {
                let (start, caption) = if rst::is_grid(s) {
                    (i - 1, String::new())
                } else {
                    (i, self.inline(s[10..].trim())?)
                };
                if lines
                    .get(start + 1)
                    .is_some_and(|l| l.trim_start().starts_with('|'))
                {
                    while i < lines.len() && lines[i].trim().starts_with(['|', '+']) {
                        i += 1;
                    }
                    let table = crate::rst_grid::read(&lines[start..i], caption, |s| {
                        self.inline(&s.replace(r"\vert{}", "|"))
                    })?;
                    writeln!(out, "{}", md::render_grid(table)?).unwrap();
                    continue;
                }
            }
            if self.kind == Org
                && let Some(spans) = s.strip_prefix(crate::model::ORG_SPANS)
            {
                let mut caption = String::new();
                if let Some(name) = lines
                    .get(i)
                    .map(|l| l.trim())
                    .filter(|s| s.to_ascii_lowercase().starts_with("#+caption:"))
                {
                    caption = self.inline(name[10..].trim())?;
                    i += 1;
                }
                let start = i;
                while i < lines.len() && is_table(Org, lines[i].trim()) {
                    i += 1;
                }
                if start == i {
                    return Err(invalid("Missing Org table after span coordinates"));
                }
                writeln!(
                    out,
                    "{}",
                    self.pipe_table(&lines[start..i], caption, Some(spans))?
                )
                .unwrap();
                continue;
            }
            if self.kind == Textile && (s.starts_with("<table>") || s.starts_with("<table ")) {
                let start = i - 1;
                while i < lines.len() && !lines[i - 1].trim_end().ends_with("</table>") {
                    i += 1;
                }
                if !lines[i - 1].trim_end().ends_with("</table>") {
                    return Err(invalid("Incomplete Textile table"));
                }
                let html = lines[start..i].join("\n");
                writeln!(out, "{}\n", crate::html::markdown(&html)?).unwrap();
                continue;
            }
            let caption = match self.kind {
                Org if s.to_ascii_lowercase().starts_with("#+caption:") => Some(&s[10..]),
                Textile if s.starts_with("|=. ") => Some(s[4..].trim_end_matches('|')),
                _ => None,
            };
            if let Some(caption) = caption
                && lines.get(i).is_some_and(|s| is_table(self.kind, s.trim()))
            {
                let start = i;
                while i < lines.len() && is_table(self.kind, lines[i].trim()) {
                    i += 1;
                }
                let caption = self.inline(caption.trim())?;
                writeln!(out, "{}", self.pipe_table(&lines[start..i], caption, None)?).unwrap();
                continue;
            }
            if matches!(self.kind, Org | Doku | Textile) && is_table(self.kind, s) {
                let start = i - 1;
                while i < lines.len() && is_table(self.kind, lines[i].trim()) {
                    i += 1;
                }
                let end = i;
                let caption = if self.kind == Org
                    && lines
                        .get(i)
                        .is_some_and(|s| s.trim().to_ascii_lowercase().starts_with("#+caption:"))
                {
                    i += 1;
                    self.inline(lines[end].trim()[10..].trim())?
                } else {
                    String::new()
                };
                writeln!(
                    out,
                    "{}",
                    self.pipe_table(&lines[start..end], caption, None)?
                )
                .unwrap();
                continue;
            }
            let item = match self.kind {
                Mediawiki | Textile => LIST
                    .captures(s)
                    .map(|m| (m[1].len(), m[1].ends_with('#'), m[2].parse::<u32>().ok(), m)),
                Doku => DOKU_LIST
                    .captures(raw)
                    .map(|m| (m[1].len() / 2, &m[2] == "-", None, m)),
                _ => None,
            };
            if let Some((depth, ordered, start, m)) = item {
                if depth > 64 {
                    return Err(invalid("Excessive list nesting"));
                }
                numbers.retain(|&key, _| key <= depth);
                let marker = if ordered {
                    let n = numbers.entry(depth).or_insert(1u32);
                    if let Some(start) = start {
                        *n = start;
                    }
                    let marker = format!("{n}.");
                    *n = n.saturating_add(1);
                    marker
                } else {
                    numbers.remove(&depth);
                    "-".to_owned()
                };
                // Markdown children align with the parent's text, including
                // the full width of multi-digit ordered markers.
                widths.resize(depth, 2);
                widths[depth - 1] = md::marker_width(&marker);
                let indent = " ".repeat(widths[..depth - 1].iter().sum());
                writeln!(out, "{indent}{marker} {}", checkbox(&self.inline(&m[3])?)).unwrap();
                continue;
            }
            if s.len() >= 4 && s.chars().all(|c| c == '-') || s == "<hr />" {
                out.push_str("---\n");
                continue;
            }
            numbers.clear();
            widths.clear();
            if let Some((math, after)) = display_block(self.kind, &lines, i - 1) {
                writeln!(out, "{}", self.inline(&math)?).unwrap();
                i = after;
                continue;
            }
            let org_break = self.kind == Org && raw.ends_with(r"\\");
            let value = if org_break {
                &raw[..raw.len() - 2]
            } else {
                raw
            };
            let line = self.inline(value)?;
            out.push_str(&line);
            if !line.ends_with('\n') {
                if org_break
                    || self.kind == Textile && lines.get(i).is_some_and(|s| !s.trim().is_empty())
                {
                    out.push_str("  ");
                }
                out.push('\n');
            }
        }
        check_len(out.len())?;
        Ok(out.trim_end().to_owned())
    }
}
