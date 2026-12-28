//! Reader preferences that need source positions before the CommonMark pass.
use super::Options;
use crate::{
    invalid,
    model::{Delimiter, Mark, Number, Run},
};
use pulldown_cmark::{Event, Parser, Tag};
use regex::Regex;
use std::{
    borrow::Cow,
    collections::{BTreeMap, VecDeque},
    io::Result,
    sync::LazyLock,
};

#[derive(Clone, Copy)]
pub(super) struct Marker {
    pub style: Number,
    pub start: u32,
    pub delimiter: Delimiter,
    // One Roman digit may be an alphabetical item, depending on the
    // style selected by the first item.
    roman_digit: bool,
}

impl Marker {
    pub(super) fn continues(self, style: Number, delimiter: Delimiter) -> bool {
        self.delimiter == delimiter
            && (self.style == style
                || self.roman_digit
                    && matches!(
                        (style, self.style),
                        (Number::Alpha, Number::Roman)
                            | (Number::AlphaUpper, Number::RomanUpper)
                            | (Number::Roman, Number::Alpha)
                            | (Number::RomanUpper, Number::AlphaUpper)
                    ))
    }
}

pub(super) type Lists = BTreeMap<usize, Marker>;

// HTML and lightweight markup serializers can leave literal "= =" (without
// the space) or diff examples in prose. Protect just those openers from the
// optional editor grammar, without rewriting a URL, equation or code sample.
pub(crate) fn protect_literals(src: String) -> String {
    if !["==", "{+", "{-", "[+", "[-"]
        .iter()
        .any(|x| src.contains(x))
    {
        return src;
    }
    let mut out = String::new();
    let mut last = 0;
    let mut skip = 0;
    let mut literal_tag = false;
    let flags = pulldown_cmark::Options::ENABLE_MATH | pulldown_cmark::Options::ENABLE_TABLES;
    for (e, r) in Parser::new_ext(&src, flags).into_offset_iter() {
        if r.start < skip {
            continue;
        }
        match e {
            Event::Start(Tag::CodeBlock(_) | Tag::HtmlBlock | Tag::Image { .. }) => {
                skip = r.end;
            }
            Event::InlineHtml(s) => match s.as_ref() {
                "<code>" | "<kbd>" => literal_tag = true,
                "</code>" | "</kbd>" => literal_tag = false,
                _ => {}
            },
            Event::Text(s)
                if !literal_tag && src[r.clone()] == *s && s.contains(['=', '[', '{']) =>
            {
                let mut urls = super::inline::AUTO.find_iter(&s).peekable();
                for (i, c) in s.match_indices(['=', '[', '{']) {
                    let pos = r.start + i;
                    let next = src.as_bytes().get(pos + 1);
                    if !(if c == "=" {
                        next == Some(&b'=')
                    } else {
                        matches!(next, Some(b'+' | b'-'))
                    }) || src[..pos].ends_with('\\')
                        || pos < last
                    {
                        continue;
                    }
                    while urls.peek().is_some_and(|u| u.end() <= i) {
                        urls.next();
                    }
                    if urls.peek().is_some_and(|u| u.start() <= i) {
                        continue;
                    }
                    out.push_str(&src[last..pos]);
                    out.push_str(match c {
                        "[" => "&#91;",
                        "{" => r"\{",
                        _ => r"\=",
                    });
                    last = pos + 1;
                }
            }
            _ => {}
        }
    }
    if last == 0 {
        return src;
    }
    out.push_str(&src[last..]);
    out
}

fn fancy(rest: &str, previous: &str) -> Option<(usize, usize, Marker)> {
    static FANCY: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
        r"^([ \t]*(?:> *)*)(?:\(([A-Za-z]{1,15}|[0-9]{1,9})\)|([A-Za-z]{1,15}|[0-9]{1,9})([.)]))([ \t]+)"
    ).unwrap()
    });
    let c = FANCY.captures(rest)?;
    let text = c.get(2).or_else(|| c.get(3))?.as_str();
    let delimiter = if c.get(2).is_some() {
        Delimiter::TwoParens
    } else if &c[4] == ")" {
        Delimiter::OneParen
    } else {
        Delimiter::Period
    };
    let decimal = text.as_bytes()[0].is_ascii_digit();
    let body = &rest[c[0].len()..];
    if delimiter == Delimiter::Period
        && &c[5] == " "
        && (text.len() == 1 && text.starts_with(char::is_uppercase)
            || text == "p" && body.as_bytes().first().is_some_and(u8::is_ascii_digit))
    {
        return None;
    }
    let (style, start) = if decimal {
        (Number::Decimal, text.parse().ok()?)
    } else {
        number(text)?
    };
    // Ordinary decimal lists already have CommonMark's interruption rules.
    // A new fancy marker cannot interrupt a plain prose paragraph.
    let prev = previous.trim_start();
    if (!decimal || delimiter == Delimiter::TwoParens)
        && !prev.is_empty()
        && !FANCY.is_match(previous)
        && ![
            "- ", "* ", "+ ", "#", "```", "~~~", ">", "---", "***", "___",
        ]
        .iter()
        .any(|prefix| prev.starts_with(*prefix))
        && !prev.ends_with("-->")
    {
        return None;
    }
    let roman_digit = text.len() == 1 && "ivxlcdmIVXLCDM".contains(text);
    Some((
        c[1].len(),
        c.get(5)?.start(),
        Marker {
            style,
            start,
            delimiter,
            roman_digit,
        },
    ))
}

fn number(marker: &str) -> Option<(Number, u32)> {
    let upper = marker.starts_with(char::is_uppercase);
    let lower = marker.to_ascii_lowercase();
    let roman = if upper {
        Number::RomanUpper
    } else {
        Number::Roman
    };
    let mut total = 0;
    let mut last = 0;
    for c in lower.chars().rev() {
        let n = match c {
            'i' => 1,
            'v' => 5,
            'x' => 10,
            'l' => 50,
            'c' => 100,
            'd' => 500,
            'm' => 1000,
            _ => {
                total = 0;
                break;
            }
        };
        if n < last {
            total -= n;
        } else {
            total += n;
            last = n;
        }
    }
    if total > 0
        && (lower == "i" || lower.len() > 1)
        && (roman.format(total as u32) == marker || matches!(marker, "IIII" | "iiii"))
    {
        Some((roman, total as u32))
    } else if marker.len() == 1 && marker.as_bytes()[0].is_ascii_alphabetic() {
        Some((
            if upper {
                Number::AlphaUpper
            } else {
                Number::Alpha
            },
            u32::from(lower.as_bytes()[0] - b'a') + 1,
        ))
    } else {
        None
    }
}

/// A pair of standalone >>> lines is a single GitLab quote in Muya, not
/// two empty three-level CommonMark quotes. Keep the fences visible when
/// the preference is off. A code example cannot open or close a quote.
pub(super) fn quotes<'a>(input: &'a str, options: &Options) -> Cow<'a, str> {
    if !input.contains("\n>>>") {
        return Cow::Borrowed(input);
    }
    static FENCE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^>>>[ \t]*\r?$").unwrap());
    let mut protected = Parser::new_ext(input, options.flags())
        .into_offset_iter()
        .filter_map(|(event, r)| {
            matches!(
                event,
                Event::Start(Tag::CodeBlock(_) | Tag::HtmlBlock)
                    | Event::Code(_)
                    | Event::DisplayMath(_)
                    | Event::InlineMath(_)
            )
            .then_some(r)
        })
        .peekable();
    let mut out = String::new();
    let mut last = 0;
    let mut open = None;
    for fence in FENCE.find_iter(input) {
        while protected.peek().is_some_and(|r| r.end <= fence.start()) {
            protected.next();
        }
        if protected.peek().is_some_and(|r| r.start <= fence.start()) {
            continue;
        }
        let Some(first) = open.take() else {
            open = Some(fence);
            continue;
        };
        if first.end() + 1 == fence.start() {
            open = Some(first);
            continue;
        }
        out.push_str(&input[last..first.start()]);
        let body = &input[first.end() + 1..fence.start()];
        if options.multiline_blockquote {
            for line in body.split_inclusive('\n') {
                out.push_str("> ");
                out.push_str(line);
            }
        } else {
            out.push('\\');
            out.push_str(&input[first.start()..fence.start()]);
            out.push('\\');
            out.push_str(fence.as_str());
        }
        last = fence.end();
    }
    if last == 0 {
        return Cow::Borrowed(input);
    }
    out.push_str(&input[last..]);
    Cow::Owned(out)
}

/// Diff bodies are literal even when they look like Markdown, HTML or a
/// local image. Never feed their punctuation back into the parser as syntax.
/// Cache a failed search for each delimiter to bound malformed input.
#[derive(Default)]
struct Diffs([usize; 4]);

impl Diffs {
    fn read(&mut self, pos: usize, rest: &str) -> Option<(usize, Run)> {
        let (slot, end, mark) = match rest.as_bytes().get(..2)? {
            b"{+" => (0, "+}", Mark::Addition),
            b"[+" => (1, "+]", Mark::Addition),
            b"{-" => (2, "-}", Mark::Removal),
            b"[-" => (3, "-]", Mark::Removal),
            _ => return None,
        };
        if pos < self.0[slot] {
            return None;
        }
        let tail = &rest[2..];
        let mut i = 0;
        loop {
            let Some(n) = tail[i..].find([char::from(end.as_bytes()[0]), '\n', '\r']) else {
                self.0[slot] = pos + rest.len();
                return None;
            };
            i += n;
            if tail[i..].starts_with(end) {
                break;
            }
            if matches!(tail.as_bytes()[i], b'\n' | b'\r') {
                self.0[slot] = pos + 2 + i;
                return None;
            }
            i += 1;
        }
        let body = &tail[..i];
        if body.trim().is_empty() {
            return None;
        }
        Some((i + 4, Run::Span(mark, vec![Run::Text(body.to_owned())])))
    }
}

#[derive(Default)]
struct Equations([usize; 4]);

// A retained '>' is a mathematical operator. Remove only the container
// prefixes present on the opening line, even inside a nested quote.
fn strip_quote(s: &str) -> Option<&str> {
    let rest = s.trim_start_matches([' ', '\t']).strip_prefix('>')?;
    Some(rest.strip_prefix([' ', '\t']).unwrap_or(rest))
}

impl Equations {
    fn read(&mut self, pos: usize, input: &str, width: usize) -> Option<(usize, Run)> {
        let rest = &input[pos..];
        let (closer, display) = match rest.as_bytes().get(width)? {
            b'(' => (')', false),
            b'[' => (']', true),
            _ => return None,
        };
        let slot = (width - 1) * 2 + usize::from(display);
        if pos < self.0[slot] {
            return None;
        }
        let tail = &rest[width + 1..];
        let mut lines = String::new();
        let mut start = 0;
        let mut prefix = None;
        for (end, matched) in tail.match_indices([closer, '\n']) {
            if matched == "\n" {
                let (levels, standalone) = *prefix.get_or_insert_with(|| {
                    let mut line = input[..pos].rsplit('\n').next().unwrap_or_default();
                    let mut levels = 0;
                    while let Some(rest) = strip_quote(line) {
                        levels += 1;
                        line = rest;
                    }
                    (levels, display && line.trim().is_empty())
                });
                let mut body = &tail[end + 1..];
                for _ in 0..levels {
                    let Some(rest) = strip_quote(body) else {
                        self.0[slot] = pos + width + 1 + end;
                        return None;
                    };
                    body = rest;
                }
                let next = body.trim_start_matches([' ', '\t', '\r']);
                if next.starts_with('\n')
                    || next.starts_with('>') && levels == 0 && !standalone
                    || next.starts_with("```")
                    || next.starts_with("~~~")
                {
                    self.0[slot] = pos + width + 1 + end;
                    return None;
                }
                if levels > 0 {
                    lines.push_str(&tail[start..=end]);
                    start = tail.len() - body.len();
                }
                continue;
            }
            // A single slash escapes the next character. In double-slash
            // mode the first literal pair before the closer always wins.
            let count = tail[..end]
                .bytes()
                .rev()
                .take_while(|b| *b == b'\\')
                .count();
            if count < width || width == 1 && count.is_multiple_of(2) {
                continue;
            }
            lines.push_str(&tail[start..end - width]);
            return (!lines.is_empty()).then(|| {
                (
                    width + 1 + end + 1,
                    Run::Math {
                        tex: lines,
                        display,
                    },
                )
            });
        }
        self.0[slot] = pos + rest.len();
        None
    }
}

// A numeric reference produces a single text event. The offset (not its
// value) identifies an opaque inline run, so a user-written reference or
// U+FFFC cannot impersonate it. Never expose an unconsumed marker.
// None contributes a punctuation boundary to the parser but no text.
pub(super) type Atoms = VecDeque<(usize, Option<Run>)>;
pub(super) const OBJECT: &str = "&#xfffc;";

pub(super) struct Normalized<'a> {
    pub source: Cow<'a, str>,
    pub lists: Lists,
    pub atoms: Atoms,
}

pub(super) fn normalize<'a>(input: &'a str, options: &Options) -> Result<Normalized<'a>> {
    static SCRIPT: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^(?:~([^~\s]+)~|\^([^\^\s]+)\^)").unwrap());
    let mut lists = Lists::new();
    let mut atoms = Atoms::new();
    let mut boundaries = super::cjk::boundaries(input, options)?
        .into_iter()
        .peekable();
    let mut urls = super::inline::web_links(input, options.highlight_syntax).peekable();
    if boundaries.peek().is_none()
        && urls.peek().is_none()
        && !(options.fancy_lists
            || options.inline_diff
            || options.super_sub_script
            || options.tex_math_single_backslash
            || options.tex_math_double_backslash
            || options.tex_math_gfm && !options.tex_math_dollars)
    {
        return Ok(Normalized {
            source: Cow::Borrowed(input),
            lists,
            atoms,
        });
    }
    // Protect individual source ranges. A code span must not disable all
    // extensions on the same line or change contents inside a fenced block.
    let mut flags = pulldown_cmark::Options::empty();
    flags.set(
        pulldown_cmark::Options::ENABLE_MATH,
        options.tex_math_dollars || options.tex_math_gfm,
    );
    let parser = Parser::new_ext(input, flags);
    let mut definitions = parser
        .reference_definitions()
        .iter()
        .map(|(_, def)| def.span.clone())
        .collect::<Vec<_>>();
    definitions.sort_unstable_by_key(|r| r.start);
    let mut definitions = definitions.into_iter().peekable();
    let mut literal = parser
        .into_offset_iter()
        .filter_map(|(e, r)| {
            let keep = match e {
                Event::Start(
                    Tag::CodeBlock(_) | Tag::HtmlBlock | Tag::Image { .. } | Tag::Link { .. },
                )
                | Event::Code(_)
                | Event::InlineHtml(_) => true,
                Event::InlineMath(_) | Event::DisplayMath(_) => {
                    options.tex_math_dollars || input[r.clone()].starts_with("$`")
                }
                _ => false,
            };
            keep.then_some(r)
        })
        .peekable();
    let mut out = String::with_capacity(input.len());
    let mut p = 0usize;
    let mut diffs = Diffs::default();
    let mut equations = Equations::default();
    let mut protected_until = 0usize;
    while p < input.len() {
        // An inline diff or backslash equation consumes its entire body.
        while boundaries.peek().is_some_and(|&at| at < p) {
            boundaries.next();
        }
        if boundaries.next_if_eq(&p).is_some() {
            atoms.push_back((out.len(), None));
            out.push_str(OBJECT);
        }
        while definitions.peek().is_some_and(|r| r.start <= p) {
            protected_until = protected_until.max(definitions.next().unwrap().end);
        }
        while literal.peek().is_some_and(|r| r.start <= p) {
            protected_until = protected_until.max(literal.next().unwrap().end);
        }
        if p < protected_until {
            // CJK boundaries may occur in a link label. Never rewrite a
            // destination, a code span or a literal reference definition.
            let end = boundaries
                .peek()
                .map_or(protected_until, |&at| at.min(protected_until));
            out.push_str(&input[p..end]);
            p = end;
            continue;
        }
        while urls.peek().is_some_and(|&(at, _)| at < p) {
            urls.next();
        }
        let rest = &input[p..];
        let atom = match rest.as_bytes()[0] {
            _ if urls.peek().is_some_and(|&(at, _)| at == p) => {
                let (_, url) = urls.next().unwrap();
                Some((url.len(), super::inline::autolink(url)))
            }
            b'{' | b'[' if options.inline_diff => diffs.read(p, rest),
            b'\\' if rest.starts_with("\\\\") && options.tex_math_double_backslash => {
                equations.read(p, input, 2)
            }
            b'\\' if options.tex_math_single_backslash => equations.read(p, input, 1),
            _ => None,
        };
        if let Some((n, run)) = atom {
            if atoms.len() >= super::MAX_EVENTS {
                return Err(invalid("Too many inline extensions"));
            }
            atoms.push_back((out.len(), Some(run)));
            out.push_str(OBJECT);
            p += n;
            continue;
        }
        let start = p == 0 || input.as_bytes()[p - 1] == b'\n';
        if options.fancy_lists && start {
            let prior = &input[..p.saturating_sub(1)];
            let previous = prior.rsplit_once('\n').map_or(prior, |(_, s)| s).trim_end();
            if let Some((prefix, end, marker)) = fancy(rest, previous) {
                out.push_str(&rest[..prefix]);
                lists.insert(out.len(), marker);
                if marker.style == Number::Decimal && marker.delimiter != Delimiter::TwoParens {
                    out.push_str(&rest[prefix..end]);
                } else {
                    // CommonMark accepts one trailing delimiter. Keep the
                    // original body column so that indented children stay nested.
                    out.push_str(if marker.delimiter == Delimiter::Period {
                        "1."
                    } else {
                        "1)"
                    });
                    let spaces = rest[end..]
                        .bytes()
                        .take_while(|&b| b == b' ')
                        .take(4)
                        .count();
                    out.push_str(&" ".repeat((end - prefix - 2).min(4 - spaces)));
                }
                p += end;
                continue;
            }
        }
        if rest.starts_with('\\') {
            if rest
                .as_bytes()
                .get(1)
                .is_some_and(|c| c.is_ascii_punctuation())
            {
                out.push_str(&rest[..2]);
                p += 2;
                continue;
            }
        }
        if options.super_sub_script
            && rest.starts_with(['~', '^'])
            && !rest.starts_with("~~")
            && (p == 0 || input.as_bytes()[p - 1] != rest.as_bytes()[0])
            && let Some(c) = SCRIPT.captures(rest)
            && (rest
                .as_bytes()
                .get(c[0].len())
                .is_none_or(|ch| *ch != rest.as_bytes()[0]))
            && !c[0].contains(['<', '>', '\\', '`', '$', '[', ']'])
            && !input[..p].ends_with('[')
        {
            let (open, value, close) = if let Some(sub) = c.get(1) {
                ("<sub>", sub.as_str(), "</sub>")
            } else {
                ("<sup>", &c[2], "</sup>")
            };
            out.push_str(open);
            out.push_str(value);
            out.push_str(close);
            p += c[0].len();
            continue;
        }
        let ch = rest.chars().next().unwrap();
        if ch == '$' && !options.tex_math_dollars {
            out.push('\\');
        }
        out.push(ch);
        p += ch.len_utf8();
    }
    Ok(Normalized {
        source: Cow::Owned(out),
        lists,
        atoms,
    })
}
