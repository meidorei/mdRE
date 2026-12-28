use super::{Reader, invalid, md};
use regex::Regex;
use std::{io::Result, sync::LazyLock};

fn indented(lines: &[&str], i: &mut usize) -> String {
    let start = *i;
    let mut indent = usize::MAX;
    let mut end = start;
    while *i < lines.len() {
        let s = lines[*i];
        if !s.trim().is_empty() {
            let width = s.len() - s.trim_start_matches([' ', '\t']).len();
            if width == 0 {
                break;
            }
            indent = indent.min(width);
            end = *i + 1;
        }
        *i += 1;
    }
    *i = end;
    lines[start..end]
        .iter()
        .map(|s| {
            if s.trim().is_empty() {
                ""
            } else {
                &s[indent..]
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}
fn is_bar(s: &str) -> Option<char> {
    let c = s.chars().next()?;
    if s.len() >= 2 && "=-~^\"'`+*#_:".contains(c) && s.chars().all(|ch| ch == c) {
        Some(c)
    } else {
        None
    }
}
fn is_simple(line: &str) -> bool {
    line.starts_with("==")
        && line.matches(' ').count() >= 1
        && line.chars().all(|c| matches!(c, '=' | ' '))
        && line.split_whitespace().count() > 1
}
pub(super) fn is_grid(line: &str) -> bool {
    line.starts_with('+')
        && line.ends_with('+')
        && line.contains('-')
        && line.chars().all(|c| matches!(c, '+' | '-' | '=' | ':'))
}

fn image<'a>(src: &str, fallback: &str, props: impl Iterator<Item = &'a str>) -> String {
    use crate::model::{Length, Picture};
    let mut p = Picture {
        alt: fallback.to_owned(),
        ..Picture::default()
    };
    for prop in props {
        let s = prop.trim();
        if let Some(v) = s.strip_prefix(":width:") {
            p.size.width = Length::parse(v);
        }
        if let Some(v) = s.strip_prefix(":height:") {
            p.size.height = Length::parse(v);
        }
        if let Some(v) = s.strip_prefix(":alt:") {
            p.alt = v.trim().to_owned();
        }
        if let Some(v) = s.strip_prefix(":align:") {
            p.wrap = crate::model::Wrap::new(v.trim(), None);
        }
    }
    md::image(&p, src.trim())
}

fn table_with_options(mut table: crate::model::Table<String>, input: &str) -> Result<String> {
    if let Some(value) = input
        .lines()
        .take_while(|s| s.starts_with(':') || s.is_empty())
        .find_map(|s| s.strip_prefix(":widths:"))
    {
        let widths: Vec<_> = value
            .split(|c: char| c == ',' || c.is_whitespace())
            .filter(|v| !v.is_empty())
            .take(crate::model::MAX_COLUMNS + 1)
            .map(|v| v.trim_end_matches('%').parse::<f64>().unwrap_or_default())
            .collect();
        table.set_widths(&widths);
    }
    md::render_grid(table)
}

impl Reader {
    pub(super) fn read_definitions(&mut self, lines: &[&str]) -> Result<()> {
        for (i, line) in lines.iter().enumerate() {
            if let Some((key, src)) = line
                .strip_prefix(".. |")
                .and_then(|l| l.split_once("| image::"))
            {
                let img = image(
                    src,
                    key,
                    lines[i + 1..].iter().copied().take_while(|s| {
                        s.starts_with([' ', '\t']) && s.trim_start().starts_with(':')
                    }),
                );
                self.substitutions.insert(key.to_owned(), img);
            } else if let Some((key, target)) =
                line.strip_prefix(".. _").and_then(|l| l.split_once(": "))
            {
                self.refs
                    .insert(key.trim_matches('`').to_owned(), target.trim().to_owned());
            }
        }
        Ok(())
    }

    fn rst_heading(&mut self, mark: char, line: &str) -> Result<String> {
        if !self.heading_marks.contains(&mark) {
            self.heading_marks.push(mark)
        }
        let level = self.heading_marks.iter().position(|&m| m == mark).unwrap() + 1;
        Ok(format!(
            "{} {}",
            "#".repeat(level.min(6)),
            self.inline(line)?
        ))
    }

    fn rst_table(&mut self, rows: &[&str]) -> Result<String> {
        if rows[0].trim_start().starts_with('+') {
            return md::render_grid(crate::rst_grid::read(rows, String::new(), |s| {
                self.inline(s)
            })?);
        }
        let mut cells = Vec::new();
        for line in &rows[1..] {
            if is_simple(line) {
                continue;
            }
            let mut row = Vec::new();
            {
                let mut rest = *line;
                let widths = rows[0].split_whitespace().map(str::len);
                let count = widths.clone().count();
                for (idx, width) in widths.enumerate() {
                    let mut offset = rest.len();
                    if idx + 1 < count {
                        let mut len = 0;
                        for (pos, c) in rest.char_indices() {
                            if len >= width {
                                offset = pos;
                                break;
                            }
                            len += if c.is_ascii() { 1 } else { 2 };
                        }
                    }
                    row.push(self.inline(rest[..offset].trim())?);
                    rest = rest[offset..].trim_start();
                }
            }
            cells.push(row);
        }
        md::table(&cells, &[])
    }

    pub(super) fn rst_block(
        &mut self,
        lines: &[&str],
        i: &mut usize,
        depth: usize,
    ) -> Result<Option<String>> {
        let start = *i - 1;
        let line = lines[start].trim_end();
        let s = line.trim_start();
        if let Some(rest) = s
            .strip_prefix("- ")
            .filter(|s| s.starts_with(['☑', '☒', '☐']))
        {
            return Ok(Some(format!(
                "{}- {}",
                " ".repeat(line.len() - s.len()),
                super::checkbox(&self.inline(rest)?)
            )));
        }
        if s == ".."
            || s.starts_with(".. |") && s.contains("| image::")
            || s.starts_with(".. _") && s.contains(": ")
        {
            while *i < lines.len()
                && lines[*i].trim_start().starts_with(':')
                && lines[*i].starts_with(' ')
            {
                *i += 1
            }
            return Ok(Some(String::new()));
        }
        if is_grid(s) || is_simple(s) {
            while *i < lines.len() && !lines[*i].trim().is_empty() {
                let l = lines[*i].trim();
                if s.starts_with('+') && !l.starts_with(['|', '+']) {
                    break;
                }
                *i += 1;
            }
            return Ok(Some(self.rst_table(&lines[start..*i])?));
        }
        if let Some(mark) = is_bar(s)
            && *i + 1 < lines.len()
            && !lines[*i].trim().is_empty()
            && is_bar(lines[*i + 1]) == Some(mark)
        {
            *i += 2;
            return Ok(Some(self.rst_heading(mark, lines[*i - 2])?));
        }
        if let Some(mark) = lines.get(*i).and_then(|l| is_bar(l.trim_end())) {
            *i += 1;
            return Ok(Some(self.rst_heading(mark, s)?));
        }
        // A nested enumerator is indented like a quotation, including after
        // an empty line. Preserve the marker and continuation column.
        static ENUM: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(
                r"^([ \t]*)(\(?(?:[0-9]{1,9}|[A-Za-z]|[ivxlcdmIVXLCDM]{2,15}|#)[.)])([ \t]+)(.*)$",
            )
            .unwrap()
        });

        if s == ".. class:: page-break"
            && lines.get(*i).is_some_and(|s| s.is_empty())
            && lines.get(*i + 1).is_some_and(|line| line.trim() == "..")
        {
            *i += 2;
            return Ok(Some(crate::model::PAGE_BREAK.into()));
        }
        // A definition starts immediately after its term. A quotation is
        // separated from preceding prose by a blank line.
        if line == s
            && ![".. ", "- ", "+ ", "* "].iter().any(|p| s.starts_with(p))
            && !s.ends_with("::")
            && !ENUM.is_match(s)
            && !is_simple(s)
            && is_bar(s).is_none()
            && lines
                .get(*i)
                .is_some_and(|s| s.starts_with(' ') && !s.trim().is_empty())
        {
            let mut entries = vec![(true, self.inline(s)?)];
            let definitions = indented(lines, i);
            for part in definitions.split("\n\n").filter(|s| !s.trim().is_empty()) {
                entries.push((false, self.inline(part.trim())?));
            }
            return Ok(Some(md::definitions(&entries)?));
        }
        if let Some(m) = ENUM.captures(line) {
            let marker = m[2].replace('#', "1");
            let gap = if marker.len() == 2
                && marker.ends_with('.')
                && marker.as_bytes()[0].is_ascii_uppercase()
            {
                "  "
            } else {
                &m[3]
            };
            return Ok(Some(format!(
                "{}{marker}{gap}{}",
                &m[1],
                super::checkbox(&self.inline(&m[4])?)
            )));
        }
        if let Some((id, first)) = s.strip_prefix(".. [").and_then(|l| l.split_once(']')) {
            let rest = indented(lines, i);
            let note = self.inline(format!("{} {rest}", first.trim()).trim())?;
            return Ok(Some(format!("[^{id}]: {}", note.replace('\n', "\n    "))));
        }

        if let Some((name, arg)) = s.strip_prefix(".. ").and_then(|s| s.split_once("::")) {
            if name == "class"
                && let Some(align @ ("left" | "center" | "right" | "justify")) =
                    arg.trim().strip_prefix("text-")
            {
                let mut next = *i;
                while lines.get(next).is_some_and(|s| s.trim().is_empty()) {
                    next += 1;
                }
                let begin = next;
                while lines.get(next).is_some_and(|s| !s.trim().is_empty()) {
                    next += 1;
                }
                if begin < next {
                    let body = self.blocks(lines[begin..next].join("\n").trim(), depth + 1)?;
                    *i = next;
                    return Ok(Some(super::super::layout::aligned(&body, align)?));
                }
            }
            let rest = indented(lines, i);
            let (arg, rest) = if matches!(name, "image" | "figure") && arg.trim().is_empty() {
                rest.split_once('\n').unwrap_or((&rest, ""))
            } else {
                (arg, rest.as_str())
            };
            let content = rest
                .lines()
                .skip_while(|s| s.starts_with(':') || s.is_empty())
                .collect::<Vec<_>>()
                .join("\n");
            let block = match name {
                "centered" => {
                    let body = self.inline(format!("{} {content}", arg.trim()).trim())?;
                    super::super::layout::aligned(&body, "center")?
                }
                "code" | "code-block" | "sourcecode" => md::fence(&content, arg.trim()),
                "math" => crate::math::literal(
                    &format!("{}\n{content}", arg.trim()).trim().to_owned(),
                    true,
                ),
                "image" | "figure" => {
                    let pic = image(
                        arg,
                        "",
                        rest.lines().take_while(|s| s.trim_start().starts_with(':')),
                    );
                    if name == "figure" {
                        md::figure(&pic, &self.inline(&content)?)?
                    } else if content.is_empty() {
                        pic
                    } else {
                        format!("{pic}\n\n{}", self.inline(&content)?)
                    }
                }
                "table" if content.lines().next().is_some_and(is_grid) => {
                    let caption = self.inline(arg.trim())?;
                    table_with_options(
                        crate::rst_grid::read(
                            &content.lines().collect::<Vec<_>>(),
                            caption,
                            |s| self.inline(s),
                        )?,
                        rest,
                    )?
                }
                "list-table" => {
                    let mut rows: Vec<Vec<String>> = vec![];
                    for line in content.lines() {
                        let field = if let Some(first) = line.strip_prefix("* -") {
                            rows.push(Vec::new());
                            first
                        } else if let Some(other) = line.trim_start().strip_prefix('-') {
                            other
                        } else {
                            if let Some(cell) = rows.last_mut().and_then(|r| r.last_mut()) {
                                cell.push(' ');
                                cell.push_str(&self.inline(line.trim())?);
                            }
                            continue;
                        };
                        rows.last_mut()
                            .ok_or_else(|| invalid("Invalid reStructuredText list-table"))?
                            .push(self.inline(field.trim())?);
                    }
                    let n = rest
                        .lines()
                        .find_map(|s| s.strip_prefix(":header-rows:"))
                        .map(|v| v.trim().parse::<usize>())
                        .transpose()
                        .map_err(|_| invalid("Invalid list-table headers"))?
                        .unwrap_or(0);
                    let rows = rows
                        .into_iter()
                        .enumerate()
                        .map(|(i, r)| {
                            r.into_iter()
                                .map(|v| crate::model::Cell {
                                    header: i < n,
                                    ..crate::model::Cell::new(v)
                                })
                                .collect()
                        })
                        .collect();
                    table_with_options(
                        crate::model::Table::layout(rows, self.inline(arg.trim())?)?,
                        rest,
                    )?
                }
                "note" | "warning" | "important" | "tip" | "caution" => {
                    let body = self.blocks(format!("{arg}\n{content}").trim(), depth + 1)?;
                    format!("> [!{}]\n{}", name.to_uppercase(), md::quote(&body))
                }
                // Includes, file-backed directives and raw code stay literal.
                _ => md::fence(&lines[start..*i].join("\n"), "rst"),
            };
            return Ok(Some(block));
        }
        if let Some(prefix) = s.strip_suffix("::") {
            let body = indented(lines, i);
            if !body.is_empty() {
                let code = md::fence(&body, "");
                return Ok(Some(if prefix.is_empty() {
                    code
                } else {
                    format!("{}:\n\n{code}", self.inline(prefix)?)
                }));
            }
        }
        if let Some(first) = s.strip_prefix("| ") {
            let mut rest = self.inline(first)?;
            while let Some(line) = lines.get(*i).and_then(|s| s.strip_prefix("| ")) {
                *i += 1;
                rest.push_str("  \n");
                rest.push_str(&self.inline(line)?);
            }
            return Ok(Some(rest));
        }
        if line.starts_with("   ")
            && !s.starts_with(['-', '*', '+'])
            && !s.starts_with(|c: char| c.is_ascii_digit())
            && (start == 0 || lines[start - 1].trim().is_empty())
        {
            *i = start;
            let body = indented(lines, i);
            return Ok(Some(md::quote(&self.blocks(&body, depth + 1)?)));
        }
        if is_bar(s).is_some() {
            return Ok(Some("---".into()));
        }
        Ok(None)
    }
}
