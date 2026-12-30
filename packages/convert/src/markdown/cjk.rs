//! Match MyRE's CJK emphasis boundaries without changing the Unicode
//! punctuation rules for ordinary words. Only mark the extra boundaries,
//! leaving nesting and delimiter pairing to the CommonMark parser.
use super::{MAX_EVENTS, Options, inline::AUTO};
use crate::invalid;
use pulldown_cmark::{Event, LinkType, Parser, Tag};
use regex::Regex;
use std::{io::Result, sync::LazyLock};

// Keep in sync with packages/myre/src/utils/inlineCharacters.ts.
fn cjk(c: char) -> bool {
    matches!(c, '\u{3040}'..='\u{30ff}' | '\u{3400}'..='\u{4dbf}' |
        '\u{4e00}'..='\u{9fff}' | '\u{f900}'..='\u{faff}' | '\u{ac00}'..='\u{d7af}' |
        '\u{ff66}'..='\u{ff9d}' | '\u{20000}'..='\u{2ffff}')
}

fn punctuation(c: char) -> bool {
    static PUNCT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{P}\p{S}]").unwrap());
    PUNCT.is_match(c.encode_utf8(&mut [0; 4]))
}

fn mark(input: &str, start: usize, out: &mut Vec<usize>) {
    let key = input.as_bytes()[start];
    // Unpaired delimiters arrive as individual text events. Classify
    // their complete run once, rather than treating '*' as a neighbour.
    if !matches!(key, b'*' | b'_' | b'~') || input.as_bytes()[..start].last() == Some(&key) {
        return;
    }
    let end = start
        + input.as_bytes()[start..]
            .iter()
            .take_while(|&&b| b == key)
            .count();
    if key == b'~' && end - start != 2 {
        return;
    }
    let mut left = input[..start].chars().rev();
    let Some(before) = left.next() else { return };
    let Some(after) = input[end..].chars().next() else {
        return;
    };
    if cjk(before) && !after.is_whitespace() && (key == b'_' || punctuation(after)) {
        out.push(start);
    }
    let label = key == b'*'
        && end - start == 2
        && before == '：'
        && left.next().is_some_and(cjk)
        && after.is_ascii_alphanumeric();
    if label || cjk(after) && !before.is_whitespace() && (key == b'_' || punctuation(before)) {
        out.push(end);
    }
}

pub(super) fn boundaries(input: &str, options: &Options) -> Result<Vec<usize>> {
    let mut out = Vec::new();
    if !options.cjk_emphasis || !input.contains(['*', '_', '~']) || !input.contains(cjk) {
        return Ok(out);
    }
    static RUNS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\*+|_+|~+").unwrap());
    let mut skip = 0;
    for (event, r) in Parser::new_ext(input, options.flags()).into_offset_iter() {
        if r.start < skip {
            continue;
        }
        match event {
            Event::Start(Tag::CodeBlock(_) | Tag::HtmlBlock | Tag::Image { .. }) => skip = r.end,
            // Changing a shortcut label would invalidate the reference.
            Event::Start(Tag::Link { link_type, .. })
                if !matches!(link_type, LinkType::Inline | LinkType::Reference) =>
            {
                skip = r.end
            }
            Event::Text(t) if input[r.clone()] == *t && t.contains(['*', '_', '~']) => {
                let mut urls = AUTO.find_iter(&t).peekable();
                for token in RUNS.find_iter(&t) {
                    while urls.peek().is_some_and(|u| u.end() <= token.start()) {
                        urls.next();
                    }
                    if urls.peek().is_some_and(|u| u.start() <= token.start()) {
                        continue;
                    }
                    let start = r.start + token.start();
                    if input[..start]
                        .bytes()
                        .rev()
                        .take_while(|&b| b == b'\\')
                        .count()
                        % 2
                        == 0
                    {
                        mark(input, start, &mut out);
                    }
                }
            }
            // A standard span can become two adjacent CJK spans when its
            // opening delimiter now closes an earlier run, and vice versa.
            Event::Start(tag @ (Tag::Strong | Tag::Emphasis | Tag::Strikethrough)) => {
                let width = if matches!(tag, Tag::Emphasis)
                    || matches!(tag, Tag::Strikethrough) && !input[r.clone()].starts_with("~~")
                {
                    1
                } else {
                    2
                };
                mark(input, r.start, &mut out);
                mark(input, r.end - width, &mut out);
            }
            _ => (),
        }
        if out.len() > MAX_EVENTS {
            return Err(invalid("Too many Markdown emphasis delimiters"));
        }
    }
    out.sort_unstable();
    out.dedup();
    Ok(out)
}
