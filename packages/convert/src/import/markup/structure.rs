//! Keep block relationships before running the ordinary inline parser.
use super::{Kind::*, Reader, invalid, md};
use crate::model::{Length, PAGE_BREAK, Picture};
use std::io::Result;

fn org_term(line: &str) -> Option<(&str, &str)> {
    let item = line
        .strip_prefix("- ")
        .or_else(|| line.strip_prefix("+ "))?;
    let (term, first) = item.split_once(" ::")?;
    (!term.is_empty() && (first.is_empty() || first.starts_with(' ')))
        .then_some((term, first.trim_start()))
}

impl Reader {
    fn org_figure(&mut self, lines: &[&str], i: &mut usize) -> Result<Option<String>> {
        let mut j = *i - 1;
        let mut caption = None;
        let mut info = Picture::default();
        for _ in 0..2 {
            let Some(s) = lines.get(j).map(|s| s.trim()) else {
                return Ok(None);
            };
            let lower = s.to_ascii_lowercase();
            if lower.starts_with("#+caption:") {
                caption = Some(s[10..].trim());
            } else if lower.starts_with("#+attr_html:") {
                let attrs = s[12..].trim();
                for field in attrs.trim_start_matches(':').split(" :") {
                    if let Some((k, v)) = field.split_once(' ') {
                        match k {
                            "width" => info.size.width = Length::parse(v),
                            "height" => info.size.height = Length::parse(v),
                            "alt" => info.alt = v.trim().to_string(),
                            "align" => info.wrap = crate::model::Wrap::new(v.trim(), None),
                            _ => {}
                        }
                    }
                }
            } else {
                break;
            }
            j += 1;
        }
        if j == *i - 1 {
            return Ok(None);
        }
        let Some(src) = lines
            .get(j)
            .map(|s| s.trim())
            .and_then(|s| s.strip_prefix("[["))
            .and_then(|s| s.strip_suffix("]]"))
            .filter(|s| !s.contains(['[', ']']))
        else {
            return Ok(None);
        };
        let src = src.strip_prefix("file:").unwrap_or(src);
        if !src.starts_with("data:image/")
            && !["png", "svg", "jpeg", "jpg", "gif", "webp", "bmp", "ico"].contains(
                &src.rsplit('.')
                    .next()
                    .unwrap_or("")
                    .to_ascii_lowercase()
                    .as_str(),
            )
        {
            return Ok(None);
        }
        *i = j + 1;
        let picture = md::image(&info, src);
        if let Some(caption) = caption {
            return Ok(Some(md::figure(&picture, &self.inline(caption)?)?));
        }
        Ok(Some(picture))
    }

    pub(super) fn structured(&mut self, lines: &[&str], i: &mut usize) -> Result<Option<String>> {
        let start = *i - 1;
        let line = lines[start].trim_end();
        if line == PAGE_BREAK && matches!(self.kind, Mediawiki | Textile) {
            return Ok(Some(PAGE_BREAK.into()));
        }
        if self.kind == Textile
            && (line.starts_with("<dl>")
                || line.starts_with("<figure>")
                || line.starts_with("<figure "))
        {
            let end = if line.starts_with("<dl>") {
                "</dl>"
            } else {
                "</figure>"
            };
            while *i < lines.len() && !lines[*i - 1].trim_end().ends_with(end) {
                *i += 1;
            }
            if !lines[*i - 1].trim_end().ends_with(end) {
                return Err(invalid("Unclosed Textile HTML block"));
            }
            return Ok(Some(crate::html::markdown(&lines[start..*i].join("\n"))?));
        }
        if self.kind == Org && line.starts_with("#+") {
            return self.org_figure(lines, i);
        }
        let mut entries = Vec::new();
        if self.kind == Mediawiki && line.starts_with(';') {
            let mut j = start;
            while let Some(s) = lines.get(j).filter(|s| s.starts_with([';', ':'])) {
                let term = s.starts_with(';');
                let value = s[1..].trim();
                if term && let Some((name, meaning)) = value.split_once(" : ") {
                    entries.push((true, self.inline(name)?));
                    entries.push((false, self.inline(meaning)?));
                } else {
                    entries.push((term, self.inline(value)?));
                }
                j += 1;
            }
            *i = j;
        } else if self.kind == Org && org_term(line).is_some() {
            let mut j = start;
            while let Some((name, first)) = lines.get(j).and_then(|s| org_term(s)) {
                entries.push((true, self.inline(name)?));
                if !first.is_empty() {
                    entries.push((false, self.inline(first)?));
                }
                j += 1;
                loop {
                    let blank = lines.get(j).is_some_and(|s| s.is_empty());
                    let next = j + usize::from(blank);
                    let Some(s) = lines.get(next).filter(|s| {
                        s.starts_with("  ")
                            && !s.trim().is_empty()
                            && !s.trim_start().starts_with("- ")
                    }) else {
                        break;
                    };
                    entries.push((false, self.inline(s.trim())?));
                    j = next + 1;
                }
            }
            *i = j;
        } else {
            return Ok(None);
        }
        Ok(Some(md::definitions(&entries)?))
    }
}
