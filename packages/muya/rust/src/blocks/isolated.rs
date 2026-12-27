//! Leaf blocks that occupy a complete section bounded by blank lines.
//! A partial match anywhere in a section invalidates the whole block index.

use super::{Line, RULE};
use std::iter::Peekable;

const INDENTED_CODE: usize = 19;
const REFERENCES: usize = 20;
const HTML: usize = 21;

pub(super) enum Section<'a> {
    IndentedCode,
    References,
    Html(&'a str),
    Rule,
}

fn indented(line: &str) -> bool {
    line.strip_prefix("    ")
        .is_some_and(|text| !text.trim_matches(' ').is_empty())
}

// The original text remains a paragraph. Do not resolve or normalize a path
// here: the transaction's reference collector handles labels and URLs.
fn reference(line: &str) -> bool {
    let Some((label, target)) = line.strip_prefix('[').and_then(|s| s.split_once("]: ")) else {
        return false;
    };
    let path = if let Some((path, title)) = target.split_once(' ') {
        // Titles on another line, escapes and other delimiters need the lexer.
        let Some(title) = title.strip_prefix('"').and_then(|s| s.strip_suffix('"')) else {
            return false;
        };
        if title.contains(['"', '\\']) {
            return false;
        }
        path
    } else {
        target
    };
    !label.is_empty()
        && label.encode_utf16().count() <= 999
        && label
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_'))
        && path.contains(['.', '/', '#'])
        && path
            .chars()
            .all(|c| c.is_alphanumeric() || ".-_/+%?&=#~:".contains(c))
}

fn html_tag(line: &str) -> Option<&str> {
    // Only the CommonMark type 6 tags below end unconditionally at the
    // next blank line. Leave raw tags, comments and isolated images alone.
    let rest = line.strip_prefix('<')?;
    let end = rest.find([' ', '>'])?;
    let tag = &rest[..end];
    matches!(
        tag,
        "address"
            | "article"
            | "aside"
            | "blockquote"
            | "caption"
            | "center"
            | "details"
            | "dialog"
            | "div"
            | "dl"
            | "fieldset"
            | "figcaption"
            | "figure"
            | "footer"
            | "form"
            | "header"
            | "main"
            | "nav"
            | "ol"
            | "p"
            | "section"
            | "summary"
            | "table"
            | "ul"
    )
    .then_some(tag)
}

fn spaced_rule(line: &str) -> bool {
    let s = line.trim_start_matches(' ');
    if line.len() - s.len() > 3 || !line.contains(' ') {
        return false;
    }
    let Some(&marker @ (b'-' | b'*' | b'_')) = s.as_bytes().first() else {
        return false;
    };
    s.bytes().all(|c| c == marker || c == b' ')
        && s.bytes().filter(|&c| c == marker).take(3).count() == 3
}

pub(super) fn opening(line: &str) -> Option<Section<'_>> {
    match line.as_bytes().first()? {
        b' ' if indented(line) => Some(Section::IndentedCode),
        b'[' if reference(line) => Some(Section::References),
        b'<' => html_tag(line).map(Section::Html),
        b' ' | b'-' | b'_' | b'*' if spaced_rule(line) => Some(Section::Rule),
        _ => None,
    }
}

impl<'a> Section<'a> {
    pub(super) fn parse(
        self,
        first: Line<'a>,
        lines: &mut Peekable<impl Iterator<Item = Line<'a>>>,
    ) -> Option<[usize; 3]> {
        let mut last = first;
        let kind = match self {
            Self::Rule => {
                if lines.peek().is_some_and(|next| !next.text.is_empty()) {
                    return None;
                }
                RULE
            }
            Self::IndentedCode => {
                loop {
                    while let Some(line) = lines.next_if(|line| indented(line.text)) {
                        last = line;
                    }
                    if lines.peek().is_some_and(|line| !line.text.is_empty()) {
                        return None;
                    }
                    // Blank lines inside indented code remain part of this span.
                    while lines.next_if(|line| line.text.is_empty()).is_some() {}
                    if lines.peek().is_none_or(|line| !indented(line.text)) {
                        break;
                    }
                }
                INDENTED_CODE
            }
            Self::References => {
                while let Some(line) = lines.next_if(|line| !line.text.is_empty()) {
                    if !reference(line.text) {
                        return None;
                    }
                    last = line;
                }
                REFERENCES
            }
            Self::Html(tag) => {
                while let Some(line) = lines.next_if(|line| !line.text.is_empty()) {
                    if line.text.trim_matches(' ').is_empty() {
                        return None;
                    }
                    last = line;
                }
                if !last.text.ends_with(&format!("</{tag}>")) {
                    return None;
                }
                HTML
            }
        };
        Some([first.start, last.end, kind])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::block_spans;

    #[test]
    fn preserves_complete_sections_but_rejects_partial_matches() {
        for (source, kind) in [
            ("    code\n        📝\n\n    more", INDENTED_CODE),
            (
                "[a]: https://example.org\n[b]: http://localhost/",
                REFERENCES,
            ),
            (
                "[说明]: ../笔记.md#示例 \"标题 📝\"\n[b]: ./file.md",
                REFERENCES,
            ),
            ("<div>\n**hello**\n</div>", HTML),
            ("  * *   *", RULE),
        ] {
            assert_eq!(
                block_spans(source).unwrap(),
                [[0, source.encode_utf16().count(), kind]]
            );
        }
        for source in [
            "    text\nmore",
            "- list\n\n    continuation",
            "[a]: https://example.org\n  \"title\"",
            "[a]: ../note.md \"incomplete",
            "[a]: ../note.md \"escaped\\\"title\"",
            "[a]: ../has spaces.md",
            "[^a]: https://example.org",
            "<div>\n\n</div>",
            "<pre>\nabc\n</pre>",
            "  - - x",
        ] {
            assert!(block_spans(source).is_none(), "{source:?}");
        }
    }
}
