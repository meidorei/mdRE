//! Recognize unambiguous MyRE blocks, or defer the whole document to the
//! extension-aware lexer. Inline parsing stays with the live editor.

// Each span contains two UTF-16 offsets and a kind. 1..=6 are ATX levels.
// Keep these values in sync with src/state/blockSpans.ts.
const PARAGRAPH: usize = 0;
const SETEXT: usize = 7;
const RULE: usize = 8;
const FENCE: usize = 9;
const FRONT_MATTER: usize = 14;
const MATH_FENCE: usize = 16;
const MAX_BLOCKS: usize = 32_768;

mod containers;
mod footnotes;
mod isolated;

/// Only recognize optional constructs when explicitly enabled by this parser.
#[derive(Default, Clone, Copy)]
pub struct BlockOptions {
    pub front_matter: bool,
    pub dollar_math: bool,
    pub gfm_math: bool,
    pub alerts: bool,
    pub fenced_quotes: bool,
    pub footnotes: bool,
}

#[derive(Clone, Copy)]
struct Line<'a> {
    text: &'a str,
    start: usize,
    end: usize,
}

fn maybe_list(line: &str) -> bool {
    let marker = line.bytes().take_while(u8::is_ascii_alphanumeric).count();
    if !matches!(line.as_bytes().get(marker), Some(b'.' | b')')) {
        return false;
    }
    // A list marker needs whitespace or the end of the line. Keep text
    // such as "2.two" literal, even with the optional list styles active.
    if line[marker + 1..].starts_with(char::is_alphanumeric) {
        return false;
    }
    // Decimal, single-letter and Roman markers can be lists. A word like
    // "Hello." is unambiguous, even with fancy_lists enabled.
    let prefix = &line[..marker];
    marker == 1
        || prefix.as_bytes()[0].is_ascii_digit()
        || prefix
            .bytes()
            .all(|c| b"IVXLCDM".contains(&c.to_ascii_uppercase()))
}

// Inline syntax remains verbatim in paragraph, quote and list-item text.
// Exclude every spelling that could instead open a block at this position.
fn inline_start(line: &str, first: u8) -> bool {
    match first {
        b'!' => line.starts_with("!["),
        // A leading emoji shortcode is inline text. Require a letter or
        // digit so GFM table delimiters such as ":---:" stay with the lexer.
        b':' => line[1..].split_once(':').is_some_and(|(name, _)| {
            name.bytes().any(|b| b.is_ascii_alphanumeric())
                && name.bytes().all(|b| {
                    b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'+' | b'-')
                })
        }),
        b'+' | b'-' => line[1..].starts_with(char::is_alphanumeric),
        b'\\' => matches!(
            line.as_bytes().get(1),
            Some(b'#' | b'$' | b'*' | b'_' | b'`' | b'~' | b'-' | b'+' | b'>' | b'<' | b'!' | b'|')
        ),
        b'(' => matches!(
            line.as_bytes().get(1),
            Some(b'`' | b'*' | b'_' | b'[' | b'!')
        ),
        b'<' => {
            // A complete inline tag followed by non-space text is not
            // a type 7 HTML block. Do not claim raw tags or block tags.
            let Some((tag, content)) = line[1..].split_once('>') else {
                return false;
            };
            matches!(
                tag,
                "u" | "b"
                    | "i"
                    | "s"
                    | "em"
                    | "strong"
                    | "sup"
                    | "sub"
                    | "mark"
                    | "span"
                    | "kbd"
                    | "code"
                    | "del"
                    | "ins"
                    | "small"
            ) && !content.trim_matches(' ').is_empty()
        }
        b'[' => {
            // A reference definition can continue onto the following line.
            // Only an unescaped, closed inline link or reference is unambiguous.
            let Some((label, rest)) = line[1..].split_once(']') else {
                return false;
            };
            !label.starts_with(['!', '^'])
                && !label.contains(['[', '\\'])
                && rest.starts_with(['(', '['])
        }
        b'*' | b'_' => {
            // Asterisk bullets and spaced thematic breaks outrank emphasis.
            let body = &line[1..];
            !body.starts_with(char::is_whitespace)
                && !body.starts_with('\u{feff}')
                && body.bytes().any(|c| c != first && c != b' ')
        }
        b'`' | b'~' => line.bytes().take_while(|&c| c == first).count() < 3,
        _ => false,
    }
}

fn paragraph_or_heading(line: &str) -> Option<usize> {
    let first = *line.as_bytes().first()?;
    if first == b'#' {
        let level = line.bytes().take_while(|&b| b == b'#').count();
        let next = line.as_bytes().get(level);
        if level <= 6 && matches!(next, None | Some(b' ')) {
            return Some(level);
        }
        // "#." and "#)" are optional list markers. Non-ASCII spaces
        // can still open headings in the extension-aware lexer.
        return (level > 6 || next.is_some_and(u8::is_ascii_alphanumeric)).then_some(PARAGRAPH);
    }
    // Indentation and punctuation can start other blocks or extensions.
    if first.is_ascii() {
        let plain = if first.is_ascii_alphanumeric() {
            !maybe_list(line)
        } else {
            inline_start(line, first)
        };
        if !plain {
            return None;
        }
    } else if line.starts_with(char::is_whitespace) || line.starts_with('\u{feff}') {
        return None;
    }
    Some(PARAGRAPH)
}

// An unindented ATX heading or a solid thematic break terminates the outer
// list. Let the document scanner consume it, retaining the original range.
pub(super) fn interrupts_list(line: &str) -> bool {
    match line.as_bytes().first() {
        Some(b'#') => matches!(paragraph_or_heading(line), Some(1..=6)),
        Some(&first @ (b'-' | b'*' | b'_')) => line.len() >= 3 && line.bytes().all(|b| b == first),
        _ => false,
    }
}

fn starts_adjacent_list(previous: Option<usize>, line: &str) -> bool {
    match previous {
        // Only a nonempty bullet or a literal 1 can interrupt a paragraph.
        // Require a space: Marked's Setext lookahead treats a tab differently.
        Some(PARAGRAPH) => line.split_once(' ').is_some_and(|(marker, text)| {
            matches!(marker, "-" | "*" | "+" | "1." | "1)")
                && !text.trim_start_matches([' ', '\t']).is_empty()
        }),
        Some(1..=6 | RULE) => true,
        _ => false,
    }
}

fn fence_marker(line: &str, options: BlockOptions) -> Option<(&str, usize)> {
    let first = line.as_bytes()[0];
    let width = line.bytes().take_while(|&b| b == first).count();
    let info = line[width..].trim_matches(' ');
    // GFM math is option-dependent. Let the original lexer handle info
    // strings with escapes, attributes, entities, or unusual whitespace.
    if width < 3
        || (info == "math" && !options.gfm_math)
        || !info
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._#+-".contains(&b))
    {
        return None;
    }
    Some((
        &line[..width],
        if info == "math" { MATH_FENCE } else { FENCE },
    ))
}

// MyRE permits a closing marker inside a line. Only recognize a first,
// standalone closing marker followed by a blank line or the final LF.
fn metadata_end(markdown: &str, enabled: bool) -> Option<usize> {
    let (open, close) = match markdown.split_once('\n') {
        Some((tag @ ("---" | "+++" | ";;;"), _)) => (tag, tag),
        Some(("{", _)) => ("{", "}"),
        _ => return Some(0),
    };
    if !enabled {
        return None;
    }
    let body = &markdown[open.len() + 1..];
    let pos = body.find(close)?;
    let rest = &body[pos + close.len()..];
    if !body[..pos].ends_with('\n') || (rest != "\n" && !rest.starts_with("\n\n")) {
        return None;
    }
    Some(markdown.len() - rest.len())
}

/// Option-independent subset, also useful for callers without editor settings.
pub fn block_spans(markdown: &str) -> Option<Vec<[usize; 3]>> {
    block_spans_with_options(markdown, BlockOptions::default())
}

// Only the top-level list scanner accounts for tab stops. Locate each tab
// once, in source coordinates, without expanding or copying the document.
fn tab_offsets(markdown: &str) -> impl Iterator<Item = usize> {
    let mut offset = 0;
    markdown.split_inclusive('\t').map_while(move |chunk| {
        let text = chunk.strip_suffix('\t')?;
        offset += text.encode_utf16().count() + 1;
        Some(offset - 1)
    })
}

/// Return [start, end, kind] for each block. A list or table is immediately
/// followed by its item or cell ranges. All offsets are UTF-16 code units.
pub fn block_spans_with_options(markdown: &str, options: BlockOptions) -> Option<Vec<[usize; 3]>> {
    if markdown.contains(['\r', '\0', '\u{2028}', '\u{2029}']) {
        return None; // possible lexer normalization
    }
    let mut tabs = tab_offsets(markdown).peekable();
    let mut spans: Vec<[usize; 3]> = Vec::new();
    let meta = metadata_end(markdown, options.front_matter)?;
    let mut offset = markdown[..meta].encode_utf16().count();
    if meta > 0 {
        spans.push([0, offset, FRONT_MATTER]);
    }
    // Remember only top-level text, ATX headings and solid rules. The last
    // raw span can instead be a child item or a table cell with the same kind.
    let mut previous_leaf = None;
    let mut has_pipe = false;
    let mut fence: Option<(&str, usize, usize)> = None;
    let mut lines = markdown[meta..]
        .split('\n')
        .map(|text| {
            let start = offset;
            let end = start + text.encode_utf16().count();
            offset = end + 1;
            Line { text, start, end }
        })
        .peekable();
    let mut previous_end = None;
    while let Some(current) = lines.next() {
        let Line {
            text: line,
            start,
            end,
        } = current;
        let previous = previous_leaf.take();
        let continued = previous == Some(PARAGRAPH);
        let separated = previous_end.is_none_or(|prev| start > prev + 1);
        if !line.is_empty() {
            previous_end = Some(end);
        }

        if let Some((marker, opening, kind)) = fence {
            if line.trim_start_matches(' ').starts_with(marker) {
                // A mismatched length, indentation or trailing text may
                // change where marked closes the block.
                if line != marker {
                    return None;
                }
                spans.push([opening, end, kind]);
                fence = None;
            }
            continue;
        }
        if line.is_empty() {
            continue;
        }
        if spans.len() == MAX_BLOCKS {
            return None;
        }
        if options.footnotes && line.starts_with("[^") {
            previous_end = Some(footnotes::parse(current, &mut lines, &mut spans)?);
            continue;
        }
        if separated && let Some(section) = isolated::opening(line) {
            let block = section.parse(current, &mut lines)?;
            previous_end = Some(block[1]);
            spans.push(block);
            continue;
        }
        if let Some(kind) = containers::opening(line, options)
            && (separated
                || (matches!(kind, containers::Opening::List(_))
                    && starts_adjacent_list(previous, line)))
        {
            let list = matches!(kind, containers::Opening::List(_));
            let end = containers::parse(kind, current, &mut lines, &mut spans)?;
            if list {
                while let Some(tab) = tabs.next_if(|&tab| tab < end) {
                    if tab < start {
                        return None;
                    }
                }
            }
            previous_end = Some(end);
            continue;
        }
        let first = line.as_bytes()[0];
        if line.starts_with("```") || line.starts_with("~~~") {
            let (marker, kind) = fence_marker(line, options)?;
            fence = Some((marker, start, kind));
            continue;
        }
        if matches!(first, b'-' | b'=' | b'*' | b'_') && line.bytes().all(|b| b == first) {
            if continued && matches!(first, b'-' | b'=') {
                // A single-column GFM table may also have a dash separator.
                if first == b'-' && has_pipe {
                    return None;
                }
                let last = spans.last_mut()?;
                last[1] = end;
                last[2] = SETEXT;
            } else if first != b'=' && line.len() >= 3 {
                spans.push([start, end, RULE]);
                previous_leaf = Some(RULE);
            } else {
                return None;
            }
            continue;
        }
        let level = paragraph_or_heading(line)?;
        has_pipe = (continued && has_pipe) || line.contains('|');
        if continued && level == PARAGRAPH {
            spans.last_mut()?[1] = end;
        } else {
            spans.push([start, end, level]);
        }
        previous_leaf = Some(level);
    }
    (fence.is_none() && !spans.is_empty() && tabs.next().is_none()).then_some(spans)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_soft_breaks_raw_titles_and_utf16_boundaries() {
        let input = "\n# 标题 ###  \n📝 a  \n文\n\n\n## 二\n尾\n";
        let spans = block_spans(input).unwrap();
        let units: Vec<_> = input.encode_utf16().collect();
        let blocks: Vec<_> = spans
            .into_iter()
            .map(|[start, end, level]| (String::from_utf16(&units[start..end]).unwrap(), level))
            .collect();
        assert_eq!(
            blocks,
            [
                ("# 标题 ###  ".to_owned(), 1),
                ("📝 a  \n文".to_owned(), 0),
                ("## 二".to_owned(), 2),
                ("尾".to_owned(), 0),
            ]
        );
        assert_eq!(
            block_spans("a\n#\nb\n###### c"),
            Some(vec![[0, 1, 0], [2, 3, 1], [4, 5, 0], [6, 14, 6]])
        );
    }

    #[test]
    fn keeps_setext_rules_and_literal_fence_contents_separate() {
        for (input, kind) in [
            ("Title\n===", SETEXT),
            ("first\nsecond\n---", SETEXT),
            ("***", RULE),
            ("___", RULE),
            ("~~~rust\n# heading\n\n---\n~~~", FENCE),
            ("````js\n```\n````", FENCE),
            ("Hello. World!", PARAGRAPH),
            ("#not-a-heading", PARAGRAPH),
            ("####### x", PARAGRAPH),
            ("\\*escaped\\*", PARAGRAPH),
            ("<u>text</u>", PARAGRAPH),
        ] {
            let end = input.encode_utf16().count();
            assert_eq!(block_spans(input), Some(vec![[0, end, kind]]));
        }
        let multiple = block_spans("# h\n\nx\n---\n\n---\n\n```rs\n📝\n```\nend").unwrap();
        assert_eq!(
            multiple.iter().map(|s| s[2]).collect::<Vec<_>>(),
            [1, SETEXT, RULE, FENCE, PARAGRAPH]
        );
    }

    #[test]
    fn inline_markup_does_not_hide_list_and_quote_boundaries() {
        let md = "**bold** text\n[link](a)\n\n- `code`\n- *abc*\n\n> ![pic](path)\n\n| a |\n|---|\n| C:\\data |";
        let spans = block_spans(md).unwrap();
        assert_eq!(spans[0], [0, 23, PARAGRAPH]);
        assert_eq!(spans.len(), 9);
        for text in ["* * *", "** *", "_ _ _"] {
            assert_eq!(block_spans(text).unwrap(), [[0, text.len(), RULE]]);
        }
        for text in ["* *", "_ _", "[a]: b", "[a\\](x)]: url", "> [!NOTE]"] {
            assert!(block_spans(text).is_none(), "{text:?}");
        }
    }

    #[test]
    fn shortcodes_do_not_claim_table_separators_or_incomplete_input() {
        for text in [":heart: :smile: :tada:", ":+1: 📝", ":-1:", ":snake_case:"] {
            assert_eq!(
                block_spans(text).unwrap(),
                [[0, text.encode_utf16().count(), PARAGRAPH]]
            );
        }
        for text in [":", "::", ":todo", ":---:", "a | b\n:---: | ---", "a\n:--:"] {
            assert!(block_spans(text).is_none(), "{text:?}");
        }
    }

    #[test]
    fn requires_content_and_a_valid_first_marker_when_interrupting_a_paragraph() {
        for (marker, text) in [
            ("1.", "list"),
            ("1)", "x"),
            ("*", "x"),
            ("+", "x"),
            ("-", "x"),
        ] {
            let input = format!("first\n\nsecond\n{marker} {text}\n\nlast");
            let end = 14 + marker.len() + 1 + text.len();
            assert_eq!(
                block_spans(&input).unwrap(),
                [
                    [0, 5, PARAGRAPH],
                    [7, 13, PARAGRAPH],
                    [14, end, 11],
                    [end - text.len(), end, PARAGRAPH],
                    [end + 2, end + 6, PARAGRAPH],
                ]
            );
        }
        for text in [
            "text\n1. a",
            "正文📝\n- 甲\n- 乙\n# 结束",
            "text\n* item\n---",
            "# title\n2. ordered",
            "- first\n---\n- second",
        ] {
            assert!(block_spans(text).is_some(), "{text:?}");
        }
        for text in ["-one", "+中文", "2.two", "1)one"] {
            assert_eq!(
                block_spans(text).unwrap(),
                [[0, text.encode_utf16().count(), PARAGRAPH]]
            );
        }
    }

    #[test]
    fn requires_the_relevant_extension_on_each_call() {
        let enabled = BlockOptions {
            front_matter: true,
            dollar_math: true,
            gfm_math: true,
            alerts: true,
            fenced_quotes: true,
            footnotes: true,
        };
        for input in [
            "---\ntitle: text\n---\n\nintro",
            "+++\ntitle='📔'\n+++\n",
            ";;;\n{}\n;;;\n",
            "{\n\"x\":1\n}\n",
            "$$\ny = 1\n$$",
            "``` math \n\\frac{1}{2}\n```",
            "> [!IMPORTANT]\n> text",
            "> [!TIP]\n> > nested",
            ">>>\ntext\nmore\n>>>",
        ] {
            assert!(block_spans(input).is_none(), "{input:?}");
            assert!(
                block_spans_with_options(input, enabled).is_some(),
                "{input:?}"
            );
        }
        for text in [
            "---\nabc\n---",
            "---\nabc---\n\nend",
            "---\nabc\n---\nend",
            "$$\nx\\\n$$",
            "$$\n\n$$",
            "> [!TIP]",
            "> [!TIP]\n> > nested\n> lazy",
            ">>>\n# nested\n>>>",
        ] {
            assert!(
                block_spans_with_options(text, enabled).is_none(),
                "{text:?}"
            );
        }
    }

    #[test]
    fn rejects_the_entire_document_when_a_line_is_ambiguous() {
        for line in [
            "  indent",
            " ",
            "2. list",
            "01. list",
            "1. ",
            "IV) list",
            "a.",
            "(A) x",
            "1)",
            "- ",
            "* ",
            "[link]: url",
            "===   ",
            "---   ",
            "| -- |",
            ":---",
            "<p>",
            "~~~",
            "```",
            "> quote",
            ">>>",
            "+++",
            "[^note]: x",
            "$$",
            "\\[",
            "#. list",
            "#) list",
            "#\u{a0}title",
            "\u{feff}# title",
            "a\tb",
            "a\r",
            "\u{a0}x",
            "x\0y",
        ] {
            let input = format!("first\n\nsecond\n{line}\n\nlast");
            assert!(block_spans(&input).is_none(), "{input:?}");
        }
        assert!(block_spans("\n\n").is_none());
        for input in [
            "---\ntitle: hi\n---\n",
            "| a |\n---\n",
            "```math\nx\n```",
            "```rust {#id}\ntext\n```",
            "~~~\nx\n ~~~\n~~~",
            "~~~\nx\n~~~~",
            "~~~\nx\n",
        ] {
            assert!(block_spans(input).is_none(), "{input:?}");
        }
        assert!(block_spans(&"# x\n".repeat(MAX_BLOCKS + 1)).is_none());
    }
}
