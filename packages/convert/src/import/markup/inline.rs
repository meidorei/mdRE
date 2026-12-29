use super::{Kind::*, Reader, check_len, entities, invalid, md};
use crate::html;
use regex::{Captures, Regex};
use std::{io::Result, sync::LazyLock};

// These forms are also accepted in HTML and EPUB. Diff text is literal,
// including any markup-like characters between the two tags.
fn rich_spans(rest: &str) -> Regex {
    let marks = r#"<mark>.*?</mark>|<ins class="idiff addition">.*?</ins>|<del class="idiff deletion">.*?</del>"#;
    let face = r#"<span (?:style|data-size-cs)="[^"\n]*"[^>\n]*>|</span>"#;
    Regex::new(&format!("{marks}|{rest}|{face}")).unwrap()
}

// Older Org and Textile writers put delimiters directly after Chinese
// punctuation. A path such as “：/usr/bin” still has no closing boundary.
const CJK_OPEN: &str = "、。，；：！？（【「『《〈“‘";
fn delimited(pattern: &str, nested: bool) -> Regex {
    let prefix = r"(^|[\s(\[{\u{200b}";
    let extra = if nested { "*" } else { "" };
    Regex::new(&format!("{prefix}{CJK_OPEN}{extra}]){pattern}")).unwrap()
}

fn markup(s: &str, f: super::Kind) -> String {
    static STRONG: LazyLock<Regex> = LazyLock::new(|| delimited(r"\*([^*\n]+)\*", false));
    static EMPH: LazyLock<Regex> = LazyLock::new(|| delimited(r"/([^\n/]+)/", true));
    static PLUS: LazyLock<Regex> = LazyLock::new(|| delimited(r"\+([^+\n]+)\+", false));
    static DASH: LazyLock<Regex> = LazyLock::new(|| delimited(r"-([^-\n]+)-", false));
    static UNDER: LazyLock<Regex> = LazyLock::new(|| delimited(r"_([^_\n]+)_", true));
    static ITALIC: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(^|[^:/])//([^/\n]+)//").unwrap());
    let rewrite = |reg: &Regex, s: &str, a: &str, b: &str| {
        reg.replace_all(s, |c: &Captures<'_>| {
            let (lead, body) = (&c[1], &c[2]);
            if matches!(f, Org | Textile)
                && !lead.is_empty()
                && CJK_OPEN.contains(lead)
                && (body != body.trim()
                    || s[c.get(0).unwrap().end()..].starts_with(char::is_alphanumeric))
            {
                return c[0].to_owned();
            }
            format!("{lead}{a}{body}{b}")
        })
        .into_owned()
    };
    match f {
        Org | Textile => {
            let text = rewrite(&STRONG, s, "**", "**");
            if f == Org {
                // In ordinary Org prose a literal <r50> or <label> is not
                // an HTML element. Protect it before emitting our own tags.
                static ANGLES: LazyLock<Regex> =
                    LazyLock::new(|| Regex::new(r"</?[a-zA-Z0-9_-]+(?:[\s/][^>\n]*)?>").unwrap());
                let text = ANGLES.replace_all(&text, |m: &Captures<'_>| md::escape(&m[0]));
                let text = rewrite(&EMPH, &text, "*", "*");
                let text = rewrite(&UNDER, &text, "<u>", "</u>");
                let text = rewrite(&PLUS, &text, "~~", "~~");
                if !text.contains('\u{200b}') {
                    return text;
                }
                // Only consume zero-width spacing touching a recognized
                // delimiter. Literal prose, code content and URLs keep it.
                static JOIN: LazyLock<Regex> = LazyLock::new(|| {
                    Regex::new(r"\u{200b}?(\*\*[^*\n]+\*\*|\*[^*\n]+\*|~~[^~\n]+~~|<u>[^\n]*?</u>)\u{200b}?").unwrap()
                });
                JOIN.replace_all(&text, "$1").into_owned()
            } else {
                let text = rewrite(&UNDER, &text, "*", "*");
                let text = rewrite(&PLUS, &text, "<u>", "</u>");
                entities(&rewrite(&DASH, &text, "~~", "~~"))
            }
        }
        Mediawiki => entities(
            &s.replace("'''", "**")
                .replace("''", "*")
                .replace("<s>", "~~")
                .replace("</s>", "~~")
                .replace("<del>", "~~")
                .replace("</del>", "~~"),
        ),
        Doku => {
            static UNDERLINE: LazyLock<Regex> =
                LazyLock::new(|| Regex::new(r"__([^\n]+?)__").unwrap());
            let text = rewrite(&ITALIC, s, "*", "*");
            UNDERLINE
                .replace_all(&text, "<u>$1</u>")
                .replace("<del>", "~~")
                .replace("</del>", "~~")
        }
        Rst => {
            static ESCAPE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\\[\\| ]").unwrap());
            ESCAPE
                .replace_all(s, |c: &Captures<'_>| match &c[0] {
                    "\\ " => "",
                    "\\|" => "|",
                    _ => "\\\\",
                })
                .into_owned()
        }
    }
}

pub(super) fn image(alt: &str, url: &str) -> String {
    let url = url.trim();
    if !html::safe_link(url) && !url.starts_with("data:image/") {
        return md::escape(alt);
    }
    format!(
        "![{}]({})",
        md::escape(alt),
        url.replace(' ', "%20")
            .replace('(', "%28")
            .replace(')', "%29")
    )
}

fn doku_image(inner: &str) -> String {
    let (src, alt) = inner.split_once('|').unwrap_or((inner, ""));
    let src = src.trim();
    let mut info = crate::model::Picture {
        alt: alt.trim().to_owned(),
        ..Default::default()
    };
    // A DokuWiki size looks like ?120 or ?120x80. Do not remove
    // arbitrary URL parameters (remote media may need them).
    if let Some((path, query)) = src.rsplit_once('?') {
        let (w, h) = query.split_once('x').unwrap_or((query, ""));
        let number = |s: &str| s.chars().all(|c| c.is_ascii_digit());
        if number(w) && number(h) && !(w.is_empty() && h.is_empty()) {
            info.size.width = crate::model::Length::parse(w);
            info.size.height = crate::model::Length::parse(h);
            return md::image(&info, path);
        }
    }
    md::image(&info, src)
}

impl Reader {
    pub(super) fn inline(&mut self, raw: &str) -> Result<String> {
        self.inline_part(raw, 0)
    }
    fn inline_part(&mut self, raw: &str, depth: usize) -> Result<String> {
        if depth > 12 {
            return Err(invalid("Inline markup is nested too deeply"));
        }
        static ORG: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(
            r"\[\[[^\]\n]+(?:\]\[[^\]\n]*)?\]\]|\[fn:[^\]\n]+\]|\\\(.+?\\\)|\\\[(?s:.+?)\\\]|==[^=\n]+==|=[^=\n]+=|~[^~\n]+~|\^\{[^}\n]+\}|_\{[^}\n]+\}").unwrap()
        });
        static WIKI: LazyLock<Regex> = LazyLock::new(|| {
            rich_spans(
                r#"\[\[[^\]\n]+\]\]|\[(?:https?|mailto|ftp):[^\]\n]+\]|<ref(?:\s[^>]*)?/>|<ref(?:\s[^>]*)?>.*?</ref>|<math[^>]*>(?s:.*?)</math>|<code>.*?</code>|<nowiki>.*?</nowiki>|<br\s*/?>"#,
            )
        });
        static DOKU: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(r"\[\[[^\]\n]+\]\]|\{\{[^}\n]+\}\}|''.+?''|%%.+?%%|<nowiki>.*?</nowiki>|\(\(.+?\)\)|\\\\(?:\s|$)")
                .unwrap()
        });
        static TEXTILE: LazyLock<Regex> = LazyLock::new(|| {
            rich_spans(
                r#"\["[^"\n]+":[^\]\s]+\]|"[^"\n]+":[^\s，。！？、；：（）“”《》【】\[]+|![^!\n]+!|@[^@\n]+@|\[(?:\*[^*\n]+\*|_[^_\n]+_|\+[^+\n]+\+|-[^-\n]+-)\]|\[\d+\]|~[^~\s]+~|\^[^\^\s]+\^|<span class="math(?: display| inline)?">(?s:.*?)</span>|<br\s*/?>"#,
            )
        });
        static RST: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(
            r"``[^`]+``|`[^`]+`__?|:(?:math|sub|sup|underline|code):`[^`]*`|\[STRIKEOUT:[^\]\n]+\]|\[[^]]+\]_\b|\|[^|\n]+\|").unwrap()
        });
        let kind = self.kind;
        let pattern = match kind {
            Org => &ORG,
            Mediawiki => &WIKI,
            Doku => &DOKU,
            Textile => &TEXTILE,
            Rst => &RST,
        };
        let mut out = String::new();
        let mut last = 0;
        let mut fonts = Vec::new();
        for m in pattern.find_iter(raw) {
            let s = m.as_str();
            let org_code = kind == Org && s.starts_with(['=', '~']) && !s.starts_with("==");
            let before = &raw[last..m.start()];
            // The separator lives outside the verbatim token. Never strip
            // a character inside the token, even next to a delimiter.
            let before = if org_code {
                before.strip_suffix('\u{200b}').unwrap_or(before)
            } else {
                before
            };
            out.push_str(&markup(before, kind));
            last = m.end();
            if org_code && raw[last..].starts_with('\u{200b}') {
                last += '\u{200b}'.len_utf8();
            }
            let part = if s.starts_with("<span style=") || s.starts_with("<span data-size-cs=") {
                if fonts.len() >= 32 {
                    return Err(invalid("Too many nested text styles"));
                }
                let doc = dom_query::Document::from(s);
                let font = doc
                    .select("span")
                    .nodes()
                    .first()
                    .map(|n| crate::model::Typeface::read(*n, false))
                    .unwrap_or_default();
                fonts.push(!font.is_empty());
                if font.is_empty() {
                    String::new()
                } else {
                    format!("<span{}>", font.attrs(false))
                }
            } else if s == "</span>" {
                match fonts.pop() {
                    Some(true) => s.to_owned(),
                    Some(false) => String::new(),
                    None => markup(s, kind),
                }
            } else if let Some(body) = s
                .strip_prefix("<mark>")
                .and_then(|s| s.strip_suffix("</mark>"))
            {
                format!("<mark>{}</mark>", self.inline_part(body, depth + 1)?)
            } else if s.starts_with("<ins class=") || s.starts_with("<del class=") {
                let mark = if s.starts_with("<ins") {
                    crate::model::Mark::Addition
                } else {
                    crate::model::Mark::Removal
                };
                let (open, close) = mark.html();
                let text = md::escape(&entities(&s[open.len()..s.len() - close.len()]));
                format!("{open}{text}{close}")
            } else if s.starts_with("[[") {
                let content = &s[2..s.len() - 2];
                let (url, label) = if kind == Org {
                    content.split_once("][")
                } else {
                    content.split_once('|')
                }
                .unwrap_or((content, content));
                let path = url.strip_prefix("file:").unwrap_or(url);
                let lower = path.to_ascii_lowercase();
                if kind == Mediawiki && (lower.starts_with("file:") || lower.starts_with("image:"))
                {
                    let filename = path.split_once(':').unwrap().1;
                    let mut info = crate::model::Picture::default();
                    let figure = label
                        .split('|')
                        .any(|v| matches!(v.trim(), "thumb" | "frame"));
                    let mut caption = None;
                    if label != url {
                        for part in label.split('|') {
                            if let Some(d) = part.trim().strip_suffix("px")
                                && d.chars().all(|c| c.is_ascii_digit() || c == 'x')
                            {
                                let (w, h) = d.split_once('x').unwrap_or((d, ""));
                                info.size.width = crate::model::Length::parse(w);
                                info.size.height = crate::model::Length::parse(h);
                            } else if let Some(s) = part.strip_prefix("alt=") {
                                info.alt = entities(s);
                            } else if let Some(wrap) = crate::model::Wrap::new(part.trim(), None) {
                                info.wrap = Some(wrap);
                            } else if !matches!(
                                part.trim(),
                                "thumb" | "center" | "right" | "left" | "frameless" | "frame"
                            ) {
                                if figure {
                                    caption = Some(self.inline_part(part, depth + 1)?);
                                } else {
                                    info.alt = entities(part);
                                }
                            }
                        }
                    }
                    let img = md::image(&info, filename);
                    if let Some(caption) = caption {
                        md::figure(&img, &caption)?
                    } else {
                        img
                    }
                } else if kind == Org
                    && [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp"]
                        .iter()
                        .any(|ext| lower.ends_with(ext))
                {
                    image(if label == url { "" } else { label }, path)
                } else {
                    md::link(&markup(label, kind), path)
                }
            } else if s.starts_with("<br") {
                "  \n".into()
            } else if s.starts_with("<math") || s.starts_with("<span") {
                let (start, tail) = s.split_once('>').unwrap();
                let content = tail.rsplit_once('<').unwrap().0;
                let display = start.contains(r#"display="block""#)
                    || start.contains(r#"class="math display""#);
                crate::math::literal(&entities(content), display)
            } else {
                match kind {
                    Org if s.starts_with("[fn:") => format!("[^{}]", &s[4..s.len() - 1]),
                    Org if s.starts_with('\\') => {
                        crate::math::literal(&s[2..s.len() - 2], s.starts_with("\\["))
                    }
                    Org if s.starts_with(['^', '_']) => {
                        let marker = if s.starts_with('^') { "sup" } else { "sub" };
                        format!("<{marker}>{}</{marker}>", &s[2..s.len() - 1])
                    }
                    Textile if s.starts_with(['~', '^']) => {
                        let tag = if s.starts_with('~') { "sub" } else { "sup" };
                        format!("<{tag}>{}</{tag}>", &s[1..s.len() - 1])
                    }
                    Org if s.starts_with("==") => md::escape(s),
                    Org | Textile if s.starts_with(['=', '~', '@']) => {
                        md::code(&entities(&s[1..s.len() - 1]))
                    }
                    Mediawiki if s.starts_with("<ref") => {
                        let (attr, body) = s.split_once('>').unwrap();
                        let id = attr
                            .split_once("name=")
                            .map(|(_, v)| {
                                v.trim_matches(['"', '\'', '/', ' '])
                                    .trim_start_matches("fn")
                            })
                            .filter(|id| {
                                !id.is_empty()
                                    && id.chars().all(|c| c.is_alphanumeric() || c == '-')
                            })
                            .map_or_else(|| (self.notes.len() + 1).to_string(), str::to_owned);
                        if let Some(body) =
                            body.strip_suffix("</ref>").filter(|s| !s.trim().is_empty())
                        {
                            let value = self.inline_part(body, depth + 1)?;
                            self.notes.push((id.clone(), value));
                        }
                        format!("[^{id}]")
                    }
                    Mediawiki if s.starts_with('[') => {
                        let inner = &s[1..s.len() - 1];
                        let (url, label) = inner
                            .split_once(char::is_whitespace)
                            .unwrap_or((inner, inner));
                        md::link(&markup(label, kind), &entities(url))
                    }
                    Mediawiki if s.starts_with("<code>") => md::code(&entities(&s[6..s.len() - 7])),
                    Mediawiki if s.starts_with("<nowiki>") => {
                        md::escape(&entities(&s[8..s.len() - 9]))
                    }
                    Doku if s.starts_with("{{") => doku_image(&s[2..s.len() - 2]),
                    Doku if s.starts_with("''") => {
                        let code = &s[2..s.len() - 2];
                        md::code(
                            code.strip_prefix("%%")
                                .and_then(|v| v.strip_suffix("%%"))
                                .unwrap_or(code),
                        )
                    }
                    Doku if s.starts_with("%%") => md::escape(&s[2..s.len() - 2]),
                    Doku if s.starts_with("<nowiki>") => md::escape(&s[8..s.len() - 9]),
                    Doku if s.starts_with("((") => {
                        let body = self.inline_part(&s[2..s.len() - 2], depth + 1)?;
                        let n = (self.notes.len() + 1).to_string();
                        self.notes.push((n.clone(), body));
                        format!("[^{n}]")
                    }
                    Doku => "  \n".into(),

                    Textile if s.starts_with('!') => {
                        let (path, alt) = s[1..s.len() - 1]
                            .split_once('(')
                            .unwrap_or((&s[1..s.len() - 1], ""));
                        image(alt.trim_end_matches(')'), path)
                    }
                    Textile if s.starts_with("[\"") => {
                        let (label, url) = s[2..s.len() - 1].split_once("\":").unwrap();
                        md::link(&entities(label), &entities(url))
                    }
                    Textile if s.starts_with('"') => {
                        let (label, url) = s[1..].split_once("\":").unwrap();
                        let trimmed = url.trim_end_matches(['.', ',', ';', ':', '!', '?']);
                        format!(
                            "{}{}",
                            md::link(&entities(label), &entities(trimmed)),
                            &url[trimmed.len()..]
                        )
                    }
                    Textile if s.starts_with('[') && !s.as_bytes()[1].is_ascii_digit() => {
                        self.inline_part(&s[1..s.len() - 1], depth + 1)?
                    }
                    Textile if s.starts_with('[') => format!("[^{}]", &s[1..s.len() - 1]),
                    Rst if s.starts_with("``") => md::code(&s[2..s.len() - 2]),
                    Rst if s.starts_with('`') => {
                        let body = s.trim_end_matches('_').trim_matches('`');
                        if let Some((label, path)) =
                            body.strip_suffix('>').and_then(|b| b.rsplit_once('<'))
                        {
                            md::link(label.trim(), path.trim())
                        } else if let Some(path) = self.refs.get(body) {
                            md::link(body, path)
                        } else {
                            body.to_owned()
                        }
                    }
                    Rst if s.starts_with(':') => {
                        let (role, body) = s.split_once('`').unwrap();
                        let value = body.trim_end_matches('`');
                        match role {
                            ":math:" => crate::math::literal(value, false),
                            ":sub:" => format!("<sub>{value}</sub>"),
                            ":sup:" => format!("<sup>{value}</sup>"),
                            ":underline:" => format!("<u>{value}</u>"),
                            _ => md::code(value),
                        }
                    }
                    Rst if s.starts_with('|') => self
                        .substitutions
                        .get(&s[1..s.len() - 1])
                        .cloned()
                        .unwrap_or_else(|| s.to_owned()),
                    Rst if s.starts_with("[STRIKEOUT:") => format!("~~{}~~", &s[11..s.len() - 1]),
                    Rst if s.starts_with('[') => {
                        // reST requires a separator before a footnote marker.
                        // It is not a space in the prose (especially in CJK).
                        if out.ends_with(' ') {
                            out.pop();
                        }
                        format!("[^{}]", &s[1..s.len() - 2])
                    }
                    _ => s.to_owned(),
                }
            };
            self.expanded = self.expanded.saturating_add(part.len());
            check_len(self.expanded)?;
            out.push_str(&part);
        }
        out.push_str(&markup(&raw[last..], kind));
        for open in fonts.into_iter().rev() {
            if open {
                out.push_str("</span>");
            }
        }
        Ok(out)
    }
}
