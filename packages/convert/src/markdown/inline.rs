use super::{Reader, malformed};
use crate::{html, invalid, model::*};
use pulldown_cmark::{Event, LinkType, Tag, TagEnd};
use regex::Regex;
use std::{io::Result, sync::LazyLock};

pub(super) fn is_inline(event: &Event<'_>) -> bool {
    matches!(
        event,
        Event::Text(_)
            | Event::Code(_)
            | Event::SoftBreak
            | Event::HardBreak
            | Event::FootnoteReference(_)
            | Event::InlineMath(_)
            | Event::DisplayMath(_)
            | Event::InlineHtml(_)
            | Event::TaskListMarker(_)
            | Event::Start(
                Tag::Emphasis
                    | Tag::Strong
                    | Tag::Strikethrough
                    | Tag::Subscript
                    | Tag::Superscript
                    | Tag::Link { .. }
                    | Tag::Image { .. }
            )
    )
}

fn text(out: &mut Line, value: &str) {
    if value.is_empty() {
        return;
    }
    if !matches!(out.last(), Some(Run::Text(_))) {
        out.push(Run::Text(String::new()));
    }
    if let Some(Run::Text(s)) = out.last_mut() {
        let mut whitespace = s.ends_with(' ');
        for ch in value.chars() {
            if matches!(ch, ' ' | '\t' | '\r' | '\n') {
                if !whitespace {
                    s.push(' ');
                }
                whitespace = true;
            } else {
                s.push(ch);
                whitespace = false
            }
        }
    }
}

pub(super) static AUTO: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:(?:https?://|www\.)[^\s<>\[\]|`\\，。；！？、」』”》]+|[\w.+-]+@[a-z0-9.-]+\.[a-z]{2,})").unwrap()
});

fn trim_link(s: &str) -> &str {
    let mut label = s.trim_end_matches([
        '.', ',', ';', ':', '!', '?', '*', '~', '_', '"', '\'', '。', '，', '、', '）',
    ]);
    let open = label.matches('(').count();
    let close = label.matches(')').count();
    for _ in open..close {
        let Some(rest) = label.strip_suffix(')') else {
            break;
        };
        label = rest;
    }
    label
}

pub(super) fn autolink(s: &str) -> Run {
    let href = if s
        .get(..4)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("www."))
    {
        format!("http://{s}")
    } else if !s.contains("://") && s.contains('@') {
        format!("mailto:{s}")
    } else {
        s.to_owned()
    };
    if !html::safe_link(&href) {
        return Run::Text(s.to_owned());
    }
    Run::Link {
        label: vec![Run::Text(s.to_owned())],
        href,
        title: String::new(),
    }
}

// Emphasis, character references and script markers otherwise split a
// bare GFM URL across several events. Protect only those URLs. Explicit
// links, code and reference definitions have priority in normalize().
pub(super) fn web_links(input: &str, highlight: bool) -> impl Iterator<Item = (usize, &str)> {
    AUTO.find_iter(input).filter_map(move |hit| {
        let raw = hit.as_str();
        if !raw.contains(['_', '*', '~', '&', '^']) {
            return None;
        }
        let mut label = trim_link(raw);
        if highlight && input[..hit.start()].ends_with("==") {
            label = label.strip_suffix("==").unwrap_or(label);
        }
        (!label.ends_with("://") && label.len() > 4).then_some((hit.start(), label))
    })
}

fn autolinks(out: &mut Line, raw: &str) {
    if !raw.contains([':', '@', '.']) {
        text(out, raw);
        return;
    }
    let mut last = 0;
    for hit in AUTO.find_iter(raw) {
        let s = trim_link(hit.as_str());
        text(out, &raw[last..hit.start()]);
        out.push(autolink(s));
        last = hit.start() + s.len();
    }
    text(out, &raw[last..]);
}

fn prose(out: &mut Line, value: &str, auto: bool) {
    if auto {
        autolinks(out, value);
    } else {
        text(out, value);
    }
}

// Pair literal delimiters in the same inline container after CommonMark
// has resolved code, link destinations, escapes and math. A provisional
// opener stays visible when the closer is missing.
#[derive(Default)]
struct Highlight(Option<(usize, usize, usize)>);

impl Highlight {
    fn write(&mut self, out: &mut Line, raw: &str, before: &str, depth: usize, auto: bool) {
        let mut last = 0;
        let mut urls = AUTO.find_iter(if auto { raw } else { "" }).peekable();
        for (i, _) in raw.match_indices("==") {
            let at = before.len() + i;
            while urls.peek().is_some_and(|url| url.end() <= i) {
                urls.next();
            }
            if self.0.is_none() && urls.peek().is_some_and(|url| url.start() < i) {
                continue;
            }
            if i == 0 && before.bytes().rev().take_while(|&c| c == b'\\').count() % 2 == 1 {
                continue;
            }
            if let Some((start, offset, level)) = self.0 {
                let prev = if i == 0 { before } else { &raw[..i] };
                if level != depth || at <= offset + 2 || prev.ends_with(char::is_whitespace) {
                    continue;
                }
                prose(out, &raw[last..i], auto);
                let mut body = out.split_off(start + 1);
                out.pop();
                if matches!(body.first(), Some(Run::Text(s)) if s.is_empty()) {
                    body.remove(0);
                }
                out.push(Run::Span(Mark::Highlight, body));
                self.0 = None;
            } else if raw[i + 2..].starts_with(char::is_whitespace) {
                continue;
            } else {
                prose(out, &raw[last..i], auto);
                self.0 = Some((out.len(), at, depth));
                out.push(Run::Text("==".into()));
                out.push(Run::Text(String::new()));
            }
            last = i + 2;
        }
        prose(out, &raw[last..], auto);
    }
}

struct Span {
    tag: String,
    start: usize,
    review: Option<Review>,
    font: Option<Box<crate::model::Typeface>>,
    frame: Option<Box<crate::model::TextBox>>,
    group: Option<Box<crate::model::Group>>,
    diff: Option<Mark>,
}

impl Reader<'_, '_, '_> {
    pub(super) fn line(
        &mut self,
        stop: Option<TagEnd>,
        checked: &mut Option<bool>,
        auto: bool,
    ) -> Result<Line> {
        let mut out = Vec::new();
        let mut spans: Vec<Span> = Vec::new();
        let mut highlight = Highlight::default();
        while let Some(event) = self.peek() {
            if stop.is_none() && !is_inline(event) {
                break;
            }
            let (event, range) = self.events.pop_front().ok_or_else(malformed)?;
            match event {
                Event::End(end) if stop == Some(end) => return Ok(out),
                Event::TaskListMarker(value) => *checked = Some(value),
                Event::Text(t) => {
                    if self
                        .atoms
                        .front()
                        .is_some_and(|(pos, _)| *pos == range.start)
                        && &self.source[range.clone()] == super::extensions::OBJECT
                    {
                        if let Some((_, Some(run))) = self.atoms.pop_front() {
                            out.push(run);
                        }
                        continue;
                    }
                    let diff = spans.last().is_some_and(|s| s.diff.is_some());
                    if diff {
                        if let Some(Run::Text(s)) = out.last_mut() {
                            s.push_str(&t);
                        } else {
                            out.push(Run::Text(t.into_string()));
                        }
                    } else if self.options.highlight_syntax
                        && t.contains("==")
                        && self.source[range.clone()] == *t
                    {
                        highlight.write(
                            &mut out,
                            &t,
                            &self.source[..range.start],
                            spans.len(),
                            auto,
                        );
                    } else {
                        prose(&mut out, &t, auto);
                    }
                }
                Event::Code(t) => out.push(Run::Code(t.to_string())),
                Event::SoftBreak => text(&mut out, " "),
                Event::HardBreak => out.push(Run::Break),
                Event::FootnoteReference(name) => out.push(Run::Note {
                    id: name.to_string(),
                    primary: false,
                }),
                Event::InlineMath(ref t) | Event::DisplayMath(ref t) => {
                    let display = matches!(event, Event::DisplayMath(_));
                    if !display
                        && self
                            .source
                            .as_bytes()
                            .get(range.end)
                            .is_some_and(u8::is_ascii_digit)
                        && !(self.options.tex_math_gfm && t.starts_with('`') && t.ends_with('`'))
                    {
                        text(&mut out, &self.source[range]);
                        continue;
                    }
                    let tex = if self.options.tex_math_gfm
                        && t.len() > 1
                        && t.starts_with('`')
                        && t.ends_with('`')
                    {
                        &t[1..t.len() - 1]
                    } else {
                        t.as_ref()
                    };
                    out.push(Run::Math {
                        tex: self.formulas.equation(tex)?,
                        display,
                    });
                }
                Event::Start(Tag::Link {
                    link_type,
                    dest_url,
                    title,
                    ..
                }) => {
                    let label = self.line(Some(TagEnd::Link), checked, false)?;
                    let href = if link_type == LinkType::Email {
                        format!("mailto:{dest_url}")
                    } else {
                        dest_url.to_string()
                    };
                    if !html::safe_link(&href) {
                        return Err(invalid("Unsupported hyperlink scheme"));
                    }
                    out.push(Run::Link {
                        label,
                        href,
                        title: title.to_string(),
                    });
                }
                Event::Start(Tag::Image {
                    dest_url, title, ..
                }) => {
                    let alt = plain(&self.line(Some(TagEnd::Image), checked, false)?);
                    out.push(self.image(
                        &dest_url,
                        Picture {
                            alt,
                            title: title.into_string(),
                            ..Default::default()
                        },
                    )?);
                }
                Event::Start(t) => {
                    let mark = match &t {
                        Tag::Emphasis => Mark::Emphasis,
                        Tag::Strong => Mark::Strong,
                        Tag::Strikethrough => Mark::Strike,
                        Tag::Subscript => Mark::Subscript,
                        Tag::Superscript => Mark::Superscript,
                        _ => return Err(malformed()),
                    };
                    out.push(Run::Span(mark, self.line(Some(t.to_end()), checked, auto)?));
                }
                Event::InlineHtml(raw) => {
                    let tag = raw
                        .trim_start_matches('<')
                        .split([' ', '\t', '\n', '>'])
                        .next()
                        .unwrap_or("")
                        .trim_end_matches('/')
                        .to_ascii_lowercase();
                    if tag == "br" {
                        out.push(Run::Break);
                    } else if tag == "img" {
                        let doc = dom_query::Document::from(raw.as_ref());
                        let img = doc.select("img");
                        if let Some(node) = img.nodes().first()
                            && let Some(src) = node.attr("src")
                        {
                            out.push(self.image(&src, Picture::from_html(*node))?);
                        }
                    } else if let Some(close) = tag.strip_prefix('/') {
                        if let Some(span) = spans.pop_if(|s| s.tag == close) {
                            if highlight.0.is_some_and(|(_, _, level)| level > spans.len()) {
                                highlight = Highlight::default();
                            }
                            let mut body = out.split_off(span.start);
                            // The empty run inserted on entry prevents a text
                            // merge across tags. It is not a Word revision.
                            if matches!(body.first(),Some(Run::Text(t)) if t.is_empty()) {
                                body.remove(0);
                            }
                            if let Some(group) = span.group
                                && crate::model::Group::supported(&body)
                            {
                                out.push(Run::Group(group, body));
                                continue;
                            }
                            if let Some(frame) = span.frame
                                && crate::model::TextBox::supports(&body)
                            {
                                out.push(Run::TextBox(frame, body));
                                continue;
                            }
                            if let Some(font) = span.font
                                && !body.is_empty()
                            {
                                body = vec![Run::Styled(font, body)];
                            }
                            if let Some(mark) = span.diff {
                                out.push(Run::Span(mark, body));
                                continue;
                            }
                            if let Some(change) = span.review
                                && (!change.marker()
                                    || body
                                        .iter()
                                        .all(|r| matches!(r, Run::Text(s) if s.is_empty())))
                            {
                                out.push(Run::Review(change, body));
                                continue;
                            }
                            let style = match close {
                                "strong" | "b" => Mark::Strong,
                                "em" | "i" => Mark::Emphasis,
                                "s" | "del" | "strike" => Mark::Strike,
                                "sub" => Mark::Subscript,
                                "sup" => Mark::Superscript,
                                "u" | "ins" => Mark::Underline,
                                "mark" => Mark::Highlight,
                                "code" | "kbd" => {
                                    out.push(Run::Code(plain(&body)));
                                    continue;
                                }
                                _ => {
                                    out.extend(body);
                                    continue;
                                }
                            };
                            out.push(Run::Span(style, body));
                        }
                    } else if matches!(
                        tag.as_str(),
                        "strong"
                            | "b"
                            | "em"
                            | "i"
                            | "s"
                            | "del"
                            | "strike"
                            | "sub"
                            | "sup"
                            | "u"
                            | "ins"
                            | "mark"
                            | "span"
                            | "code"
                            | "kbd"
                    ) {
                        if spans.len() >= 24 {
                            return Err(invalid("HTML is nested too deeply"));
                        }
                        let mut review = None;
                        let mut font = None;
                        let mut frame = None;
                        let mut group = None;
                        let mut diff = None;
                        if matches!(&*tag, "span" | "ins" | "del") {
                            let fragment = dom_query::Document::from(raw.as_ref());
                            if let Some(n) = fragment.select(&tag).nodes().first() {
                                if tag == "span" {
                                    review = Review::from_span(*n);
                                    frame = crate::model::TextBox::read(*n).map(Box::new);
                                    group = crate::model::Group::read(*n).map(Box::new);
                                    let face = crate::model::Typeface::read(*n, false);
                                    if !face.is_empty() {
                                        font = Some(Box::new(face));
                                    }
                                } else {
                                    diff = html::diff(*n);
                                }
                            }
                        }
                        spans.push(Span {
                            tag,
                            start: out.len(),
                            review,
                            frame,
                            group,
                            font,
                            diff,
                        });
                        // Keep text in this HTML span separate from preceding
                        // plain text, even when the two touch inside a word.
                        if matches!(out.last(), Some(Run::Text(_))) {
                            out.push(Run::Text(String::new()));
                        }
                    }
                }
                _ => return Err(malformed()),
            }
        }
        if stop.is_some() {
            return Err(malformed());
        }
        Ok(out)
    }
}
