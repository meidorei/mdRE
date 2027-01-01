//! Leaf blocks that occupy a complete section bounded by blank lines.
//! A partial match anywhere in a section invalidates the whole block index.

use super::{Line, PARAGRAPH, RULE};
use std::iter::Peekable;

const INDENTED_CODE: usize = 19;
const REFERENCES: usize = 20;
const HTML: usize = 21;
const MULTILINE_REFERENCE: usize = 36;

pub(super) enum Section<'a> {
    IndentedCode,
    References,
    MultilineReference,
    Html(&'a str),
    SingleLine(usize),
}

fn indented(line: &str) -> bool {
    line.strip_prefix("    ")
        .is_some_and(|text| !text.trim_matches(' ').is_empty())
}

// Match the live lexer's UTF-16 limit without folding or rewriting the label.
// Do not claim footnotes, alerts, escapes or leading/trailing whitespace.
fn reference_label(label: &str) -> bool {
    !label.is_empty()
        && !label.starts_with(' ')
        && !label.ends_with(' ')
        && label.encode_utf16().take(1000).count() <= 999
        && label
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '+' | '.'))
}

fn shortcut(line: &str) -> bool {
    line.strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .is_some_and(reference_label)
}

// A colon or @ before the first space rules out a tag name and attributes.
// Only classify the block. The inline parser decides whether to make a link.
fn angle_address(line: &str) -> bool {
    let Some(address) = line.strip_prefix('<').and_then(|s| s.strip_suffix('>')) else {
        return false;
    };
    let Some((head, tail)) = address.split_once([':', '@']) else {
        return false;
    };
    head.as_bytes()
        .first()
        .is_some_and(u8::is_ascii_alphanumeric)
        && head
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"+.-_".contains(&b))
        && !tail.is_empty()
        && !tail.contains(['<', '>', '\\'])
        && !tail.contains(char::is_whitespace)
}

// The original text remains a paragraph. Do not resolve or normalize a path
// here: the transaction's reference collector handles labels and URLs.
fn reference(line: &str) -> bool {
    let Some((label, target)) = line.strip_prefix('[').and_then(|s| s.split_once("]: ")) else {
        return false;
    };
    let target = target.trim_start_matches(' ');
    let path = if let Some((path, title)) = target.split_once(' ') {
        // Only a matching ASCII quote can close a one-line title.
        // Leave escapes and parenthesized titles to the full lexer.
        let title = title.trim_start_matches(' ');
        let Some(quote @ ('"' | '\'')) = title.chars().next() else {
            return false;
        };
        let Some(title) = title[1..].strip_suffix(quote) else {
            return false;
        };
        if title.contains([quote, '\\']) {
            return false;
        }
        path
    } else {
        target
    };
    reference_label(label) && reference_path(path)
}

fn reference_path(path: &str) -> bool {
    path.contains(['.', '/', '#'])
        && path
            .chars()
            .all(|c| c.is_alphanumeric() || ".-_/+%?&=#~:".contains(c))
}

fn reference_target(line: &str) -> Option<&str> {
    let (label, rest) = line.strip_prefix('[')?.split_once("]:")?;
    reference_label(label).then(|| rest.trim_start_matches(' '))
}

// One complete definition, isolated from the surrounding paragraphs.
// Keep the line endings and all marker characters in one UTF-16 range.
fn multiline_reference<'a>(
    first: Line<'a>,
    lines: &mut Peekable<impl Iterator<Item = Line<'a>>>,
) -> Option<usize> {
    let mut last = first;
    let mut target = reference_target(first.text)?;
    if target.is_empty() {
        last = lines.next()?;
        target = last.text.trim_start_matches(' ');
    }
    let mut title = if let Some(rest) = target.strip_prefix('<') {
        let (path, tail) = rest.split_once('>')?;
        if path.contains(['<', '\\']) || (!tail.is_empty() && !tail.starts_with(' ')) {
            return None;
        }
        tail.trim_start_matches(' ')
    } else {
        let (path, tail) = target.split_once(' ').unwrap_or((target, ""));
        if !reference_path(path) {
            return None;
        }
        tail.trim_start_matches(' ')
    };
    if title.is_empty() && lines.peek().is_some_and(|line| !line.text.is_empty()) {
        last = lines.next()?;
        title = last.text.trim_start_matches(' ');
        if title.is_empty() {
            return None;
        }
    }
    if !title.is_empty() {
        let quote @ ('"' | '\'') = title.chars().next()? else {
            return None;
        };
        let mut part = &title[1..];
        loop {
            if part.contains('\\') {
                return None;
            }
            if let Some((_, tail)) = part.split_once(quote) {
                if !tail.trim_matches(' ').is_empty() {
                    return None;
                }
                break;
            }
            last = lines.next()?;
            if last.text.trim_matches(' ').is_empty() {
                return None;
            }
            part = last.text;
        }
    }
    (last.start > first.start && lines.peek()?.text.is_empty()).then_some(last.end)
}

// Editors use an isolated "<!-- -->" to separate runs of the same list.
// Keep the complete comment verbatim and leave ambiguous closers to Marked.
fn comment(line: &str) -> bool {
    line.strip_prefix("<!--")
        .and_then(|s| s.strip_suffix("-->"))
        .is_some_and(|s| !s.contains(['<', '>']) && !s.contains("--") && !s.ends_with('-'))
}

fn html_tag(line: &str) -> Option<&str> {
    // Only the CommonMark type 6 tags below end unconditionally at the
    // next blank line. Leave raw tags and isolated images alone.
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
        b'[' if reference_target(line).is_some() => Some(Section::MultilineReference),
        // A standalone shortcut stays a paragraph even without a definition.
        // Require a blank line on both sides to exclude multiline labels.
        b'[' if shortcut(line) => Some(Section::SingleLine(PARAGRAPH)),
        b'<' if comment(line) => Some(Section::SingleLine(HTML)),
        b'<' if angle_address(line) => Some(Section::SingleLine(PARAGRAPH)),
        b'<' => html_tag(line).map(Section::Html),
        b' ' | b'-' | b'_' | b'*' if spaced_rule(line) => Some(Section::SingleLine(RULE)),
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
            Self::SingleLine(kind) => {
                if lines.peek().is_some_and(|next| !next.text.is_empty()) {
                    return None;
                }
                kind
            }
            Self::IndentedCode => {
                loop {
                    while let Some(line) = lines.next_if(|line| indented(line.text)) {
                        last = line;
                    }
                    if lines
                        .peek()
                        .is_some_and(|line| !matches!(line.text, "" | "    "))
                    {
                        return None;
                    }
                    // Blank lines inside indented code remain part of this span.
                    let mut padded = false;
                    while let Some(blank) = lines.next_if(|line| matches!(line.text, "" | "    ")) {
                        padded |= !blank.text.is_empty();
                    }
                    if lines.peek().is_none_or(|line| !indented(line.text)) {
                        if padded {
                            return None; // Never discard spaces outside the range.
                        }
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
            Self::MultilineReference => {
                let end = multiline_reference(first, lines)?;
                return Some([first.start, end, MULTILINE_REFERENCE]);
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
    fn multiline_definition_includes_the_complete_title_and_no_following_blank() {
        for target in ["\n<我的 笔记.md>\n\"📝\"", " /url '\n甲\n乙\n'", "\n/url"] {
            let definition = format!("[id]:{target}");
            let end = definition.encode_utf16().count();
            let source = format!("{definition}\n\n[id]\n");
            assert_eq!(
                block_spans(&source).unwrap(),
                [[0, end, MULTILINE_REFERENCE], [end + 2, end + 6, PARAGRAPH]]
            );
        }
        for unfinished in ["[id]:\n<url\n", "[id]: /url '\n甲\n", "[id]: /url '\n\n乙'"] {
            assert!(block_spans(unfinished).is_none(), "{unfinished:?}");
        }
    }

    #[test]
    fn keeps_isolated_shortcuts_and_raw_definition_runs_in_source_coordinates() {
        let first = "[Foo   Bar]";
        let definitions = "[foo bar]:   ../说明.md  \"📝\"\n[C++]: #code\n[v1.2]: /index";
        let last = "[C++]";
        let md = format!("{first}\n\n{definitions}\n\n{last}\n");
        let start = first.len() + 2;
        let end = start + definitions.encode_utf16().count();
        assert_eq!(
            block_spans(&md).unwrap(),
            [
                [0, first.len(), PARAGRAPH],
                [start, end, REFERENCES],
                [end + 2, end + 2 + last.len(), PARAGRAPH],
            ]
        );
        // Deseret letters use two UTF-16 code units each.
        let label = "𐐀".repeat(499);
        for suffix in ["", ": ./file.md"] {
            assert!(block_spans(&format!("[{label}a]{suffix}")).is_some());
            assert!(block_spans(&format!("[{label}aa]{suffix}")).is_none());
        }
    }

    #[test]
    fn defers_ambiguous_labels_and_incomplete_sections() {
        for label in ["", " ", " a", "a ", "a\tb", "a\\b", "^a", "!NOTE", "[x]"] {
            for suffix in ["", ": ./file.md"] {
                let md = format!("head\n\n[{label}]{suffix}\n\ntail");
                assert!(block_spans(&md).is_none(), "{md:?}");
            }
        }
        for md in [
            "[foo]\n: ./file.md",
            "[foo]\n[bar]: ./file.md",
            "text\n[foo bar]: ./file.md",
            "[foo bar]: ./file.md\n  \"title\"",
            "[foo bar]:   ./file.md   ",
            "[foo bar]: ./file.md\n[bad]:   ./file.md   'open",
            "[foo bar]:   <has spaces.md>",
        ] {
            assert!(block_spans(md).is_none(), "{md:?}");
        }
    }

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
            (
                "[logo]: assets/mdre-icon.png 'mdRE 📝'\n[b]: #here ''",
                REFERENCES,
            ),
            ("<div>\n**hello**\n</div>", HTML),
            ("<https://example.org/笔记📝>", PARAGRAPH),
            ("<me+test@example.org>", PARAGRAPH),
            ("&#35; text\n&amp; more", PARAGRAPH),
            ("<!-- -->", HTML),
            ("<!-- 保留📝 -->", HTML),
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
            "[a]: ../note.md '",
            "[a]: ../note.md 'mismatch\"",
            "[a]: ../note.md 'escaped\\'title'",
            "[a]: ../note.md 'first\nsecond'",
            "[a]: ../note.md 'ok'\n[b]: ./path.md 'open",
            "[a]: ../has spaces.md",
            "[^a]: https://example.org",
            "<div>\n\n</div>",
            "<!-- incomplete",
            "<!-- one --> <!-- two -->",
            "<!-- separator -->\n- list",
            "<pre>\nabc\n</pre>",
            "<https://example.org>\n---",
            "<a href=\"mailto:x@example.org\">",
            "<pre src=\"x:y\">",
            "<https://example.org><b>",
            "<foo @bar.example>",
            "  - - x",
        ] {
            assert!(block_spans(source).is_none(), "{source:?}");
        }
    }
}
