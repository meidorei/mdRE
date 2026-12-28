//! Word fields are not executable here. Read the displayed result, never
//! evaluate instructions or follow a file reference. A small set of fields
//! can safely recover link targets or a running page number.
use super::{attr, md, tag};
use roxmltree::Node;
use std::{collections::HashMap, io::Result};

struct Field {
    code: String,
    start: Option<usize>,
    valid: bool,
}

#[derive(Default)]
pub(super) struct Fields(Vec<Field>);

impl Fields {
    pub(super) fn visible(&self) -> bool {
        self.0.iter().all(|f| f.start.is_some())
    }
    pub(super) fn control(
        &mut self,
        n: Node<'_, '_>,
        out: &mut String,
        render: impl FnOnce(&str, &str) -> String,
    ) -> Result<()> {
        if matches!(tag(n), "instrText" | "delInstrText") {
            if let Some(f) = self.0.last_mut().filter(|f| f.start.is_none() && f.valid) {
                let value = n.text().unwrap_or_default();
                if f.code.len() + value.len() <= 8192 {
                    f.code.push_str(value)
                } else {
                    f.valid = false
                }
            }
            return Ok(());
        }
        match attr(n, "fldCharType") {
            Some("begin") => {
                if self.0.len() >= 32 {
                    return Err(crate::invalid("Word field nesting limit exceeded"));
                }
                if let Some(f) = self.0.last_mut().filter(|f| f.start.is_none()) {
                    f.valid = false;
                }
                self.0.push(Field {
                    code: String::new(),
                    start: None,
                    valid: true,
                });
            }
            Some("separate") => {
                if let Some(f) = self.0.last_mut() {
                    f.start.get_or_insert(out.len());
                }
            }
            Some("end") => {
                if let Some(f) = self.0.pop()
                    && f.valid
                    && self.visible()
                {
                    let offset = f.start.unwrap_or(out.len());
                    let result = render(f.code.trim(), &out[offset..]);
                    out.truncate(offset);
                    out.push_str(&result);
                }
            }
            _ => (),
        }
        Ok(())
    }
}

// The cached label is the fallback for malformed codes, unsupported switches,
// stale references, dynamic instructions and potentially unsafe URL schemes.
pub(super) fn link(
    code: &str,
    label: &str,
    bookmarks: &HashMap<String, String>,
    notes: &HashMap<String, String>,
) -> String {
    fn token<'a>(rest: &mut &'a str) -> Option<&'a str> {
        let s = rest.trim_start();
        if s.is_empty() {
            return None;
        }
        if let Some(raw) = s.strip_prefix('"') {
            let (v, tail) = raw.split_once('"')?;
            *rest = tail;
            return Some(v);
        }
        let n = s.find(char::is_whitespace).unwrap_or(s.len());
        *rest = &s[n..];
        Some(&s[..n])
    }
    fn resolve(code: &str, label: &str, bookmarks: &HashMap<String, String>) -> Option<String> {
        if code.len() > 8192 || label.is_empty() || label.contains("](") {
            return None;
        }
        let mut input = code;
        let cmd = token(&mut input)?.to_ascii_uppercase();
        let mut url = None;
        let mut anchor = None;
        let mut title = None;
        match cmd.as_str() {
            "HYPERLINK" => {
                while !input.trim().is_empty() {
                    let item = token(&mut input)?;
                    match item {
                        r"\l" => anchor = Some(token(&mut input)?),
                        r"\o" => title = Some(token(&mut input)?),
                        r"\t" | r"\*" => {
                            token(&mut input)?;
                        }
                        r"\n" | r"\m" => (),
                        s if !s.starts_with('\\') && url.is_none() => url = Some(s),
                        _ => return None,
                    }
                }
            }
            "REF" | "PAGEREF" => {
                let key = token(&mut input)?;
                if !input.split_whitespace().any(|s| s == r"\h") || !bookmarks.contains_key(key) {
                    return None;
                }
                anchor = Some(key);
            }
            _ => return None,
        }
        let mut href = url.unwrap_or_default().to_owned();
        if let Some(a) = anchor {
            let target = if href.is_empty() {
                bookmarks.get(a).map_or(a, String::as_str)
            } else {
                a
            };
            href.push('#');
            href.push_str(target);
        }
        Some(md::titled_link(label, &href, title))
    }
    let mut pieces = code.split_whitespace();
    if pieces
        .next()
        .is_some_and(|k| k.eq_ignore_ascii_case("NOTEREF"))
        && let Some(key) = pieces.next()
        && let Some(id) = notes.get(key.trim_matches('"'))
    {
        return format!("[^{id}]");
    }
    resolve(code, label, bookmarks).unwrap_or_else(|| label.to_owned())
}

// Bind NOTEREF only to a real bookmarked note, never to its cached number.
// IDs can change when an office suite saves a copy.
pub(super) fn notes(
    body: Node<'_, '_>,
    review: bool,
    styles: &super::Styles,
) -> HashMap<String, String> {
    let mut targets = HashMap::new();
    for reference in body
        .descendants()
        .filter(|c| matches!(tag(*c), "footnoteReference" | "endnoteReference"))
    {
        if !review
            && reference
                .ancestors()
                .any(|n| matches!(tag(n), "del" | "moveFrom"))
        {
            continue;
        }
        let Some(id) = attr(reference, "id").and_then(|v| v.parse::<u32>().ok()) else {
            continue;
        };
        let prefix = if tag(reference) == "endnoteReference" {
            "end"
        } else {
            ""
        };
        let Some(run) = reference.parent_element() else {
            continue;
        };
        if super::character::Format::resolve(styles, run).hidden() {
            continue;
        }
        for mark in run
            .prev_siblings()
            .skip(1)
            .take(24)
            .filter(Node::is_element)
            .take_while(|e| matches!(tag(*e), "bookmarkStart" | "proofErr" | "commentRangeStart"))
        {
            if let Some(name) = attr(mark, "name").filter(|s| s.len() <= 256) {
                targets.insert(name.to_owned(), format!("{prefix}{id}"));
            }
        }
    }
    targets
}
