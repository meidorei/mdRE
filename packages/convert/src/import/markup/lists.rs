//! MediaWiki and Textile allow HTML list containers with native markup
//! inside the items. Use the DOM for the hierarchy and each reader for its text.
use super::{Reader, check_len, checkbox, invalid, md};
use crate::html;
use dom_query::NodeRef;
use regex::Regex;
use std::{io::Result, sync::LazyLock};

impl Reader {
    pub(super) fn tagged_list(
        &mut self,
        lines: &[&str],
        next: &mut usize,
        depth: usize,
    ) -> Result<String> {
        static TAG: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"(?i)</?[ou]l(?:\s[^>]*)?>").unwrap());
        let start = *next - 1;
        let mut level = 0;
        for (i, line) in lines.iter().enumerate().skip(start) {
            for tag in TAG.find_iter(line) {
                if tag.as_str().starts_with("</") {
                    level -= 1;
                } else {
                    level += 1;
                }
                if !(0..=24).contains(&level) {
                    return Err(invalid("Invalid HTML list nesting"));
                }
            }
            if level == 0 {
                *next = i + 1;
                let input = lines[start..*next].join("\n");
                // HTML parsers do not honor the self-closing form of a custom
                // element. Close a repeated reference before it can consume
                // the rest of the item as a second note definition.
                static REFERENCE: LazyLock<Regex> =
                    LazyLock::new(|| Regex::new(r"(<ref(?:\s[^>\n]*?)?)\s*/>").unwrap());
                let input = REFERENCE.replace_all(&input, "$1></ref>");
                let dom = html::parse(&input)?;
                let mut blocks = Vec::new();
                for root in dom.select("body").nodes() {
                    for node in root.children_it(false) {
                        if node.has_name("ol") || node.has_name("ul") {
                            blocks.push(self.list_items(node, depth)?);
                        } else if !node.text().trim().is_empty() {
                            blocks.push(self.inline(node.html().trim())?);
                        }
                    }
                }
                return Ok(blocks.join("\n\n"));
            }
        }
        Err(invalid("Unclosed HTML list"))
    }

    fn list_items(&mut self, list: NodeRef<'_>, depth: usize) -> Result<String> {
        if depth > 24 {
            return Err(invalid("HTML lists are nested too deeply"));
        }
        let mut out = String::new();
        let ordered = list.has_name("ol");
        let (kind, delimiter) = html::list_style(list);
        let mut next = list
            .attr("start")
            .and_then(|n| n.parse().ok())
            .unwrap_or(1u32);
        for item in list.children_it(false) {
            if !item.has_name("li") {
                if !item.text().trim().is_empty() {
                    return Err(invalid("Text outside a list item"));
                }
                continue;
            }
            let marker = if ordered {
                let n = item
                    .attr("value")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(next);
                next = n.saturating_add(1);
                delimiter.markdown(kind, n)
            } else {
                "-".into()
            };
            let mut content = Vec::new();
            let mut raw = String::new();
            for child in item.children_it(false) {
                if child.has_name("ol") || child.has_name("ul") {
                    if !raw.trim().is_empty() {
                        content.push(self.blocks(raw.trim(), depth + 1)?);
                    }
                    raw.clear();
                    content.push(self.list_items(child, depth + 1)?);
                } else {
                    raw.push_str(&child.html());
                }
            }
            if !raw.trim().is_empty() {
                content.push(self.blocks(raw.trim(), depth + 1)?);
            }
            if !out.is_empty() {
                out.push('\n');
            }
            out.push_str(&md::item(&marker, &checkbox(&content.join("\n"))));
            check_len(out.len())?;
        }
        Ok(out)
    }
}

// Org's numeric markers describe the hierarchy even in readers without
// alphabetical lists. Restore the requested style from #+attr_html and
// adjust a child's indentation to the width of its actual Markdown parent.
#[derive(Default)]
pub(super) struct OrgLists(Vec<OrgLevel>);

struct OrgLevel {
    indent: usize,
    number: crate::model::Number,
    delimiter: crate::model::Delimiter,
    delta: isize,
    counter: Option<u32>,
}

impl OrgLists {
    pub fn reset(&mut self) {
        self.0.clear();
    }

    pub fn attributes(line: &str) -> Option<(&str, bool)> {
        let (name, rest) = line.trim().split_once(':')?;
        if !name.eq_ignore_ascii_case("#+attr_html") {
            return None;
        }
        let mut words = rest.split_whitespace();
        let mut ty = None;
        let mut paired = false;
        while let Some(key) = words.next() {
            match key {
                ":type" => {
                    ty = words
                        .next()
                        .filter(|v| matches!(*v, "1" | "A" | "a" | "I" | "i"))
                }
                ":class" => paired = words.next() == Some("two-parens"),
                _ => {}
            }
        }
        ty.map(|v| (v, paired))
    }

    pub fn marker(
        &mut self,
        indent: usize,
        label: &str,
        counter: Option<u32>,
        attrs: Option<(&str, bool)>,
        after_blank: bool,
    ) -> Result<String> {
        use crate::model::{Delimiter, Number};
        let end = if label.ends_with(')') {
            Delimiter::OneParen
        } else {
            Delimiter::Period
        };
        let current = label[..label.len() - 1].parse::<u32>().ok();
        let mut existing = None;
        while self.0.last().is_some_and(|l| l.indent >= indent) {
            existing = self.0.pop();
        }
        let offset = self.0.last().map_or(0, |parent| parent.delta);
        if self.0.len() >= 64 {
            return Err(invalid("Excessive Org list depth"));
        }
        let mut level = existing
            .filter(|l| {
                l.indent == indent
                    && attrs.is_none()
                    && current.is_some()
                    && (l.delimiter == end || l.delimiter == Delimiter::TwoParens)
                    && !(after_blank && current == Some(1) && counter.is_none())
            })
            .unwrap_or_else(|| {
                let (style, paired) = attrs.unwrap_or(("1", false));
                OrgLevel {
                    indent,
                    number: Number::from_html(Some(style)),
                    delimiter: if paired { Delimiter::TwoParens } else { end },
                    delta: 0,
                    counter: None,
                }
            });
        let marker = if let Some(current) = current {
            let n = counter.or(level.counter).unwrap_or(current);
            if counter.is_some() || level.counter.is_some() {
                level.counter = Some(n.saturating_add(1));
            }
            level.delimiter.markdown(level.number, n)
        } else {
            label.to_owned()
        };
        level.delta = offset + marker.len() as isize - label.len() as isize;
        self.0.push(level);
        let padding = " ".repeat(indent.saturating_add_signed(offset));
        Ok(format!("{padding}{marker}"))
    }
}
