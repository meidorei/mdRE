//! Lightweight text formats use the same parsed blocks and the same resolved
//! resource links. Keep their syntax and escaping separate from Markdown.
mod latex;
mod structure;

use crate::{
    Format::{self, *},
    invalid,
    model::*,
    xml::escape,
};
use std::{collections::HashSet, fmt::Write, io::Result};

struct Writer<'a> {
    fmt: Format,
    doc: &'a Document,
    notes: HashSet<usize>,
    in_note: bool,
    substitutions: Vec<String>,
}

fn wiki_math(tex: &str) -> std::borrow::Cow<'_, str> {
    // Math is a raw extension tag. Escape real tag boundaries and entity
    // spellings, while keeping comparisons and matrix separators as TeX.
    static MARKUP: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"<(?:[/!?]|[A-Za-z][A-Za-z0-9:-]*(?:[\s/>]|$))|&(?:amp|lt|gt|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);").unwrap()
    });
    if MARKUP.is_match(tex) {
        escape(tex)
    } else {
        std::borrow::Cow::Borrowed(tex)
    }
}

fn indent(text: &str, prefix: &str) -> String {
    text.lines()
        .map(|s| {
            if s.is_empty() {
                String::new()
            } else {
                format!("{prefix}{s}")
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn lang(language: &str) -> &str {
    if language.len() <= 64
        && language
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'_' | b'.' | b'#'))
    {
        language
    } else {
        ""
    }
}

fn bounded(text: &str) -> Result<()> {
    if text.len() > 128 * 1024 * 1024 {
        return Err(invalid("Text export exceeds the conversion limit"));
    }
    Ok(())
}

fn url(s: &str) -> String {
    s.replace(' ', "%20")
        .replace('[', "%5B")
        .replace(']', "%5D")
        .replace('<', "%3C")
        .replace('>', "%3E")
        .replace('"', "%22")
}

// Several readers only recognize ASCII punctuation as a boundary. Keep
// the original CJK punctuation and use the target's own inline separators.
fn touches_markup(c: char) -> bool {
    c.is_alphanumeric() || (!c.is_ascii() && !c.is_whitespace() && c != '\u{200b}')
}

fn textile_brackets(out: &str, next: Option<&Run>) -> bool {
    out.ends_with(touches_markup)
        || match next {
            Some(Run::Text(s)) => s.starts_with(touches_markup),
            Some(Run::Break) | None => false,
            _ => true,
        }
}

fn needs_list_tags(list: &List, format: Format) -> bool {
    list.start.is_some_and(|start| {
        start != 1 && format == MediaWiki
            || list.number != Number::Decimal
            || list.delimiter != Delimiter::Period
    }) || list
        .items
        .iter()
        .flat_map(|i| &i.blocks)
        .any(|b| matches!(b, Block::List(child) if needs_list_tags(child,format)))
}

impl Writer<'_> {
    fn literal(&self, s: &str) -> String {
        match self.fmt {
            Latex => latex::escape(s),
            Rst => s
                .replace('\\', "\\\\")
                .replace('*', "\\*")
                .replace('`', "\\`")
                .replace('|', "\\|"),
            MediaWiki => escape(s)
                .replace("[[", "&#91;&#91;")
                .replace("{{", "&#123;&#123;")
                .replace('|', "&#124;"),
            Textile => escape(s).replace('|', "&#124;"),
            Org => s.replace("[[", "[\\["),
            _ => unreachable!(),
        }
    }

    fn span(&self, mark: Mark, s: &str) -> String {
        use Mark::*;
        match (self.fmt, mark) {
            (Latex, _) => {
                let name = match mark {
                    Strong => "textbf",
                    Emphasis => "emph",
                    Strike => "sout",
                    Superscript => "textsuperscript",
                    Subscript => "textsubscript",
                    Underline => "underline",
                    Highlight => return format!(r"\colorbox{{yellow}}{{{s}}}"),
                    Addition => return format!(r"\colorbox{{mdreAddition}}{{\underline{{{s}}}}}"),
                    Removal => return format!(r"\colorbox{{mdreRemoval}}{{\sout{{{s}}}}}"),
                };
                format!("\\{name}{{{s}}}")
            }
            (Rst, Strong | Highlight) => format!("**{s}**"),
            (Org, Highlight) => format!("*{s}*"),
            (Rst | Org, Addition | Removal) => {
                let style = if mark == Addition { Underline } else { Strike };
                let value = s.trim();
                if value.is_empty() {
                    return s.to_owned();
                }
                format!(
                    "{}{}{}",
                    &s[..s.len() - s.trim_start().len()],
                    self.span(style, value),
                    &s[s.trim_end().len()..]
                )
            }
            (MediaWiki | Textile, Highlight | Addition | Removal) => {
                let (open, close) = mark.html();
                format!("{open}{s}{close}")
            }
            (Rst, Emphasis) | (Org | Textile, Strong) => format!("*{s}*"),
            (Rst, Strike) => format!("[STRIKEOUT:{s}]"),
            (Rst, Superscript) => format!(":sup:`{s}`"),
            (Rst, Subscript) => format!(":sub:`{s}`"),
            (Rst, Underline) => format!(":underline:`{s}`"),
            (Org, Emphasis) => format!("/{s}/"),
            (Org, Strike) => format!("+{s}+"),
            (Org, Underline) | (Textile, Emphasis) => format!("_{s}_"),
            (Org, Superscript) => format!("^{{{s}}}"),
            (Org, Subscript) => format!("_{{{s}}}"),
            (Textile, Strike) => format!("-{s}-"),
            (Textile, Superscript) => format!("^{s}^"),
            (Textile, Subscript) => format!("~{s}~"),
            (Textile, Underline) => format!("+{s}+"),
            (MediaWiki, Strong) => format!("'''{s}'''"),
            (MediaWiki, Emphasis) => format!("''{s}''"),
            (MediaWiki, Strike) => format!("<s>{s}</s>"),
            (MediaWiki, Superscript) => format!("<sup>{s}</sup>"),
            (MediaWiki, Subscript) => format!("<sub>{s}</sub>"),
            (MediaWiki, Underline) => format!("<u>{s}</u>"),
            _ => unreachable!(),
        }
    }

    fn note(&mut self, id: &str) -> Result<String> {
        let Some(n) = self.doc.note_number(id) else {
            return Ok(self.literal(&format!("[^{id}]")));
        };
        if self.in_note {
            return Ok(format!("[{n}]"));
        }
        let first = self.notes.insert(n);
        Ok(match self.fmt {
            Latex | MediaWiki if first => {
                self.in_note = true;
                let body = self.blocks(&self.doc.notes[n - 1].1, "")?;
                self.in_note = false;
                if self.fmt == Latex {
                    format!(r"\footnote[{n}]{{{body}}}")
                } else {
                    format!(r#"<ref name="fn{n}">{body}</ref>"#)
                }
            }
            Latex => format!(r"\footnotemark[{n}]"),
            MediaWiki => format!(r#"<ref name="fn{n}"/>"#),
            Org => format!("[fn:{n}]"),
            Rst => format!(" [{n}]_"),
            Textile => format!("[{n}]"),
            _ => unreachable!(),
        })
    }

    fn image(&mut self, index: usize, info: &Picture) -> String {
        let src = &self.doc.images[index];
        let link = url(src);
        let alt = info.alt.replace(['\n', '\r'], " ");
        match self.fmt {
            Latex => latex::image(src, &alt, info.size),
            Rst => {
                let n = self.substitutions.len() + 1;
                let mut definition = format!(".. |image{n}| image:: {link}\n   :alt: {alt}");
                for (key, dimension) in [("width", info.size.width), ("height", info.size.height)] {
                    if let Some(dim) = dimension {
                        write!(definition, "\n   :{key}: {dim}").unwrap();
                    }
                }
                self.substitutions.push(definition);
                format!("|image{n}|")
            }
            Org => {
                if link.contains("://") {
                    format!("[[{link}]]")
                } else {
                    format!("[[file:{link}]]")
                }
            }
            MediaWiki => {
                let width = info
                    .size
                    .width
                    .map(|w| w.pixels().to_string())
                    .unwrap_or_default();
                let height = info
                    .size
                    .height
                    .map(|v| format!("x{}", v.pixels()))
                    .unwrap_or_default();
                let dims = if width.is_empty() && height.is_empty() {
                    String::new()
                } else {
                    format!("{width}{height}px|")
                };
                let alignment = info
                    .wrap
                    .map_or(String::new(), |w| format!("{}|", w.side()));
                format!(
                    "[[File:{}|{alignment}{dims}{}]]",
                    link.replace('|', "%7C"),
                    self.literal(&alt)
                )
            }
            Textile => format!(
                "!{}({})!",
                link.replace('!', "%21"),
                self.literal(&alt).replace(')', "&#41;")
            ),
            _ => unreachable!(),
        }
    }

    fn inline(&mut self, runs: &[Run]) -> Result<String> {
        self.inline_content(runs, false)
    }

    fn inline_content(&mut self, runs: &[Run], rst_emphasis: bool) -> Result<String> {
        let mut out = String::new();
        let mut previous_markup = false;
        for (i, run) in runs.iter().enumerate() {
            let mut markup = match self.fmt {
                Rst => matches!(
                    run,
                    Run::Code(_)
                        | Run::Span(..)
                        | Run::Image { .. }
                        | Run::Link { .. }
                        | Run::Math { display: false, .. }
                ),
                Org => matches!(
                    run,
                    Run::Code(_)
                        | Run::Span(
                            Mark::Strong
                                | Mark::Emphasis
                                | Mark::Strike
                                | Mark::Underline
                                | Mark::Highlight
                                | Mark::Addition
                                | Mark::Removal,
                            _
                        )
                ),
                _ => false,
            };
            let part = match run {
                Run::Text(s) => self.literal(s),
                Run::Group(group, body) => {
                    let content = self.inline_content(body, rst_emphasis)?;
                    match self.fmt {
                        MediaWiki | Textile => group.wrap(&content),
                        _ => content,
                    }
                }
                Run::TextBox(frame, body) => {
                    let content = self.inline_content(body, rst_emphasis)?;
                    match self.fmt {
                        MediaWiki | Textile => frame.wrap(&content),
                        _ => format!("〔{content}〕"),
                    }
                }
                Run::Styled(font, body) => {
                    let content = self.inline_content(body, rst_emphasis)?;
                    match self.fmt {
                        Latex => latex::styled(font, content),
                        MediaWiki | Textile => font.wrap(content),
                        _ => content,
                    }
                }
                Run::Review(change, body) => {
                    let (left, right) = change.kind.delimiters();
                    format!(
                        "{}{}{}",
                        self.literal(left),
                        self.inline_content(body, rst_emphasis)?,
                        self.literal(right)
                    )
                }
                Run::Code(s) => match self.fmt {
                    Latex => format!(r"\texttt{{{}}}", latex::escape(s)),
                    Rst => format!("``{}``", s.replace("``", "`\\`")),
                    Org => {
                        if s.contains('=') {
                            format!("~{s}~")
                        } else {
                            format!("={s}=")
                        }
                    }
                    MediaWiki => format!("<code>{}</code>", self.literal(s)),
                    Textile => {
                        // A word followed directly by @name looks like an
                        // email address. Encode the preceding letter, never
                        // the first character inside the verbatim span.
                        if s.starts_with(char::is_alphanumeric)
                            && out.ends_with(char::is_alphanumeric)
                            && let Some(c) = out.pop()
                        {
                            write!(out, "&#{};", c as u32).unwrap();
                        }
                        format!("@{}@", self.literal(s).replace('@', "&#64;"))
                    }
                    _ => unreachable!(),
                },
                Run::Span(mark @ (Mark::Addition | Mark::Removal), inner)
                    if matches!(self.fmt, MediaWiki | Textile)
                        && matches!(inner.as_slice(), [Run::Text(_)]) =>
                {
                    let mut literal = String::new();
                    for c in plain(inner).chars() {
                        if c.is_ascii_punctuation() {
                            write!(literal, "&#{};", c as u32).unwrap();
                        } else {
                            literal.push(c);
                        }
                    }
                    self.span(*mark, &literal)
                }
                Run::Span(mark @ (Mark::Addition | Mark::Removal), inner)
                    if matches!(self.fmt, Rst | Org)
                        && let [Run::Text(value)] = inner.as_slice()
                        && value.contains([
                            '*', '[', ']', '<', '>', '$', '`', '|', '_', '\\', '+', '=', '~',
                        ]) =>
                {
                    // Verbatim text is safer than nesting markup under a
                    // strike or underline in a format without inline diffs.
                    let sign = if *mark == Mark::Addition { '+' } else { '-' };
                    let literal = format!("{{{sign}{value}{sign}}}");
                    self.inline(&[Run::Code(literal)])?
                }
                Run::Span(Mark::Highlight, inner)
                    if matches!(self.fmt, Rst | Org)
                        && inner.iter().any(|r| !matches!(r, Run::Text(_))) =>
                {
                    // An outer emphasis around code, links or other markup
                    // would change the inner syntax in both formats.
                    self.inline_content(inner, rst_emphasis)?
                }
                Run::Span(mark, inner) => {
                    // reStructuredText has no nested emphasis. Keep the
                    // enclosing emphasis without leaking asterisks into text.
                    let emphasis = self.fmt == Rst
                        && matches!(mark, Mark::Strong | Mark::Emphasis | Mark::Highlight);
                    let s = self.inline_content(inner, rst_emphasis || emphasis)?;
                    if rst_emphasis && emphasis {
                        markup = false;
                        s
                    } else if self.fmt == Textile
                        && matches!(
                            mark,
                            Mark::Strong | Mark::Emphasis | Mark::Underline | Mark::Strike
                        )
                        && textile_brackets(&out, runs.get(i + 1))
                    {
                        format!("[{}]", self.span(*mark, &s))
                    } else {
                        self.span(*mark, &s)
                    }
                }
                Run::Link { label, href, .. } => {
                    let s = self.inline(label)?;
                    let link = url(href);
                    match self.fmt {
                        Latex => format!(r"\href{{{}}}{{{s}}}", latex::url(&link)),
                        Rst => format!("`{s} <{link}>`__"),
                        Org => format!("[[{link}][{s}]]"),
                        MediaWiki if link.contains(':') => {
                            format!("[{} {s}]", link.replace('|', "%7C"))
                        }
                        MediaWiki => format!("[[{}|{s}]]", link.replace('|', "%7C")),
                        Textile => {
                            let body = format!("\"{}\":{link}", s.replace('"', "&quot;"));
                            // The closing bracket terminates the URL without
                            // inserting a space before adjacent prose.
                            match runs.get(i + 1) {
                                None | Some(Run::Break) => body,
                                Some(Run::Text(t)) if t.starts_with(char::is_whitespace) => body,
                                _ => format!("[{body}]"),
                            }
                        }
                        _ => unreachable!(),
                    }
                }
                Run::Image { index, info } => self.image(*index, info),
                Run::Break => match self.fmt {
                    Latex | Org => "\\\\\n",
                    Rst | Textile => "\n",
                    MediaWiki => "<br />",
                    _ => unreachable!(),
                }
                .into(),
                Run::Math { tex, display } => match self.fmt {
                    Latex => latex::math(tex, *display),
                    Org => {
                        if *display {
                            format!("\\[{tex}\\]")
                        } else {
                            format!("\\({tex}\\)")
                        }
                    }
                    Rst if *display => format!("\n\n.. math::\n\n{}\n\n", indent(tex, "   ")),
                    Rst => format!(":math:`{}`", tex.replace('`', "\\`")),
                    MediaWiki => format!(
                        "<math display=\"{}\">{}</math>",
                        if *display { "block" } else { "inline" },
                        wiki_math(tex)
                    ),
                    Textile => {
                        let class = if *display { "math display" } else { "math" };
                        format!("<span class=\"{class}\">{}</span>", escape(tex))
                    }
                    _ => unreachable!(),
                },
                Run::Note { id, .. } => self.note(id)?,
            };
            if !part.is_empty() {
                // reST discards an escaped space. Org recognizes a zero
                // width space as an emphasis/code boundary on either side.
                if markup && (previous_markup || out.ends_with(touches_markup))
                    || previous_markup && part.starts_with(touches_markup)
                {
                    out.push_str(if self.fmt == Org { "\u{200b}" } else { "\\ " });
                }
                previous_markup = markup || self.fmt == Rst && matches!(run, Run::Note { .. });
            }
            out.push_str(&part);
            bounded(&out)?;
        }
        Ok(out)
    }

    fn aligned(&self, body: String, layout: Layout, heading: bool) -> String {
        let Some(align) = layout.align else {
            return body;
        };
        match self.fmt {
            Latex if matches!(align, "left" | "center" | "right") => {
                let env = match align {
                    "center" => "center",
                    "right" => "flushright",
                    _ => "flushleft",
                };
                format!("\\begin{{{env}}}\n{body}\n\\end{{{env}}}")
            }
            Textile => {
                let sign = match align {
                    "center" => "=",
                    "right" => ">",
                    "justify" => "<>",
                    _ => "<",
                };
                if heading {
                    body.replacen(". ", &format!("{sign}. "), 1)
                } else {
                    format!("p{sign}. {body}")
                }
            }
            Org if !heading && align == "center" => format!("#+begin_center\n{body}\n#+end_center"),
            Rst if !heading && !body.contains('\n') => format!(".. class:: text-{align}\n\n{body}"),
            MediaWiki if !heading && !body.contains('\n') => {
                format!("<div style=\"text-align: {align};\">{body}</div>")
            }
            _ => body,
        }
    }

    fn heading(&self, level: u8, s: String) -> String {
        let n = usize::from(level);
        match self.fmt {
            Latex => {
                let cmd = [
                    "section",
                    "subsection",
                    "subsubsection",
                    "paragraph",
                    "subparagraph",
                    "subparagraph",
                ][n - 1];
                format!("\\{cmd}{{{s}}}")
            }
            Rst => format!(
                "{s}\n{}",
                ["=", "-", "~", "^", "\"", "'"][n - 1].repeat(
                    s.chars()
                        .map(|c| if c.is_ascii() { 1 } else { 2 })
                        .sum::<usize>()
                        .max(1)
                )
            ),
            Org => format!("{} {s}", "*".repeat(n)),
            MediaWiki => {
                let marks = "=".repeat(n);
                format!("{marks} {s} {marks}")
            }
            Textile => format!("h{level}. {s}"),
            _ => unreachable!(),
        }
    }

    fn code(&self, language: &str, text: &str) -> String {
        let language = lang(language);
        match self.fmt {
            Latex => latex::verbatim(text),
            Rst => format!(".. code:: {language}\n\n{}", indent(text, "   ")),
            Org => {
                let (start, end) = if language.is_empty() {
                    ("example".to_owned(), "example")
                } else {
                    (format!("src {language}"), "src")
                };
                let body = text
                    .lines()
                    .map(|line| {
                        if line.trim_start_matches(',').starts_with('*')
                            || line.trim_start().trim_start_matches(',').starts_with("#+")
                        {
                            format!(",{line}")
                        } else {
                            line.to_owned()
                        }
                    })
                    .collect::<Vec<_>>()
                    .join("\n");
                format!("#+begin_{start}\n{body}\n#+end_{end}")
            }
            MediaWiki => {
                if language.is_empty() {
                    format!("<pre>{}</pre>", escape(text))
                } else {
                    format!(
                        r#"<syntaxhighlight lang="{language}">{}</syntaxhighlight>"#,
                        text.replace("</", "&lt;/")
                    )
                }
            }
            Textile => {
                // Several Textile readers treat bc(lang). as prose and
                // preserve literal <code> tags inside a preformatted block.
                if !language.is_empty() {
                    format!(r#"<pre class="{language}">{}</pre>"#, escape(text))
                } else if text.contains("\n\n") {
                    format!("<pre>{}</pre>", escape(text))
                } else {
                    format!("bc. {}", escape(text))
                }
            }
            _ => unreachable!(),
        }
    }

    // MediaWiki and Textile prefixes cannot represent every start value
    // or a switch to alphabetic/Roman labels. When
    // one level needs HTML, use list tags for the entire tree. Mixing a
    // '#' line with a closing </li> would put the tag in the item text.
    fn tagged_list(&mut self, list: &List) -> Result<String> {
        let mut out = String::new();
        let end = if let Some(start) = list.start {
            let class = list.delimiter.html_class();
            writeln!(
                out,
                r#"<ol start="{start}" type="{}"{class}>"#,
                list.number.html()
            )
            .unwrap();
            "</ol>"
        } else {
            out.push_str("<ul>\n");
            "</ul>"
        };
        for item in &list.items {
            out.push_str("<li>");
            if let Some(checked) = item.checked {
                out.push_str(if checked { "☒ " } else { "☐ " });
            }
            for (i, block) in item.blocks.iter().enumerate() {
                if let Block::List(child) = block {
                    if !out.ends_with('\n') {
                        out.push('\n');
                    }
                    out.push_str(&self.tagged_list(child)?);
                    out.push('\n');
                } else {
                    if i > 0 {
                        out.push_str("\n\n");
                    }
                    out.push_str(&self.blocks(std::slice::from_ref(block), "")?);
                }
                bounded(&out)?;
            }
            out.push_str("</li>\n");
        }
        out.push_str(end);
        Ok(out)
    }

    fn list(&mut self, list: &List, prefix: &str) -> Result<String> {
        let mut out = String::new();
        let ordered = list.start.is_some();
        let kind = if ordered { "enumerate" } else { "itemize" };
        let symbol = if ordered { '#' } else { '*' };
        let markers = if self.fmt == Textile {
            symbol.to_string().repeat(prefix.len() + 1)
        } else {
            format!("{prefix}{symbol}")
        };
        if self.fmt == Latex {
            writeln!(out, "\\begin{{{kind}}}").unwrap();
            if let Some(n) = list.start {
                let level = prefix.matches('#').count().min(3);
                let counter = ["enumi", "enumii", "enumiii", "enumiv"][level];
                let name = match list.number {
                    Number::Alpha => "alph",
                    Number::AlphaUpper => "Alph",
                    Number::Roman => "roman",
                    Number::RomanUpper => "Roman",
                    Number::Decimal => "arabic",
                };
                let label = list.delimiter.wrap(&format!("\\{name}{{{counter}}}"));
                writeln!(out,"\\renewcommand{{\\label{counter}}}{{{label}}}\n\\setcounter{{{counter}}}{{{}}}",i64::from(n)-1).unwrap();
            }
        }
        if matches!(self.fmt, MediaWiki | Textile) && needs_list_tags(list, self.fmt) {
            return self.tagged_list(list);
        }
        if self.fmt == Org
            && ordered
            && (list.number != Number::Decimal || list.delimiter == Delimiter::TwoParens)
        {
            let class = if list.delimiter == Delimiter::TwoParens {
                " :class two-parens"
            } else {
                ""
            };
            writeln!(out, "#+attr_html: :type {}{class}", list.number.html()).unwrap();
        }
        for (i, item) in list.items.iter().enumerate() {
            let n = list.start.unwrap_or(1).saturating_add(i as u32);
            let marker = match self.fmt {
                Latex => "\\item ".into(),
                Textile if i == 0 && ordered && n != 1 => format!("{markers}{n} "),
                MediaWiki | Textile => format!("{markers} "),
                Rst if ordered => format!("{} ", list.delimiter.markdown(list.number, n)),
                Org if ordered => {
                    let end = if list.delimiter == Delimiter::Period {
                        '.'
                    } else {
                        ')'
                    };
                    if n != 1 && i == 0 {
                        format!("{n}{end} [@{n}] ")
                    } else {
                        format!("{n}{end} ")
                    }
                }
                Org | Rst => "- ".into(),
                _ => unreachable!(),
            };
            out.push_str(&marker);
            if let Some(checked) = item.checked {
                out.push_str(match (self.fmt, checked) {
                    (Latex, true) => r"{\(\boxtimes\)} ",
                    (Latex, false) => r"{\(\square\)} ",
                    (Org, true) => "[X] ",
                    (Org, false) => "[ ] ",
                    (_, true) => "☒ ",
                    (_, false) => "☐ ",
                });
            }
            let body = self.blocks(&item.blocks, &markers)?;
            if matches!(self.fmt, Rst | Org) {
                let width = marker
                    .split_once(" [@")
                    .map_or(marker.len(), |(s, _)| s.len() + 1);
                let indent = " ".repeat(width);
                out.push_str(&body.replace('\n', &format!("\n{indent}")));
            } else {
                out.push_str(&body);
            }
            out.push('\n');
            if list.loose && matches!(self.fmt, Rst | Org) {
                out.push('\n');
            }
            bounded(&out)?;
        }
        if self.fmt == Latex {
            write!(out, "\\end{{{kind}}}").unwrap();
        }
        Ok(out.trim_end().to_owned())
    }

    fn table(&mut self, t: &Table) -> Result<String> {
        let mut out = String::new();
        let n = t.columns.len();
        let caption = self.inline(&t.caption)?.replace('\n', " ");
        let latex_align = |a: Alignment| match a {
            Alignment::Right => 'r',
            Alignment::Center => 'c',
            _ => 'l',
        };
        match self.fmt {
            Latex => {
                let align: String = if t.widths.is_empty() {
                    t.columns.iter().copied().map(latex_align).collect()
                } else {
                    latex::columns(t)
                };
                writeln!(out, r"\begin{{longtable}}{{{align}}}").unwrap();
                if !caption.is_empty() {
                    writeln!(out, r"\caption{{{caption}}} \\").unwrap();
                }
                out.push_str("\\hline\n");
            }
            Rst if t.merged() => {
                return crate::rst_grid::write(t, &caption, false, |line| self.inline(line));
            }
            Rst => {
                out.push_str(".. list-table::");
                if !caption.is_empty() {
                    write!(out, " {caption}").unwrap();
                }
                writeln!(
                    out,
                    "\n   :header-rows: {}\n{}",
                    t.headers,
                    crate::rst_grid::column_option(t)
                )
                .unwrap();
            }
            MediaWiki => {
                out.push_str("{| class=\"wikitable\"\n");
                if !caption.is_empty() {
                    writeln!(out, "|+ {caption}").unwrap();
                }
            }
            Org => {
                // Org's table.el grid describes spans using the actual
                // borders. Plain pipe tables stay easy to edit in Org mode.
                if t.merged() {
                    return crate::rst_grid::write(t, &caption, true, |line| {
                        self.inline(line).map(|s| s.replace('|', r"\vert{}"))
                    });
                }
                if !caption.is_empty() {
                    writeln!(out, "#+CAPTION: {caption}").unwrap();
                }
                if !t.widths.is_empty() || t.columns.iter().any(|a| *a != Alignment::Default) {
                    out.push('|');
                    for (x, a) in t.columns.iter().enumerate() {
                        let align = match a {
                            Alignment::Left => "l",
                            Alignment::Right => "r",
                            Alignment::Center => "c",
                            _ => "",
                        };
                        let width = t
                            .widths
                            .get(x)
                            .map(|w| ((*w + 50) / 100).max(1).to_string())
                            .unwrap_or_default();
                        if align.is_empty() && width.is_empty() {
                            out.push_str("   |");
                        } else {
                            write!(out, " <{align}{width}> |").unwrap();
                        }
                    }
                    out.push('\n');
                }
            }
            Textile if t.merged() || !t.caption.is_empty() || t.headers > 1 => {
                // Textile processors disagree on simultaneous horizontal and
                // vertical modifiers. A static table is valid Textile, too.
                return crate::html::structure::markup(t, |body| {
                    Ok(crate::html::structure::inline(body, &self.doc.images))
                });
            }
            _ => {}
        }
        for (i, row) in t.rows.iter().enumerate() {
            let mut cells = Vec::with_capacity(n);
            for (column, c) in row.iter().enumerate() {
                let mut body = self.inline(&c.body)?.replace('\n', " ");
                if self.fmt == Latex {
                    if c.dx > 0 {
                        continue;
                    }
                    if c.rowspan > 1 && c.dy == 0 {
                        body = format!(r"\multirow{{{}}}{{*}}{{{body}}}", c.rowspan);
                    }
                    if c.colspan > 1
                        || c.align != Alignment::Default && c.align != t.columns[column]
                    {
                        body = format!(
                            r"\multicolumn{{{}}}{{{}}}{{{body}}}",
                            c.colspan,
                            latex_align(c.align)
                        );
                    }
                }
                cells.push(body);
            }
            match self.fmt {
                Latex => {
                    writeln!(out, r"{} \\", cells.join(" & ")).unwrap();
                    if i + 1 == t.headers {
                        out.push_str("\\hline\n\\endhead\n");
                    }
                }
                Org => {
                    writeln!(
                        out,
                        "| {} |",
                        cells
                            .iter()
                            .map(|s| s.replace('|', "\\vert{}"))
                            .collect::<Vec<_>>()
                            .join(" | ")
                    )
                    .unwrap();
                    if i + 1 == t.headers {
                        writeln!(out, "|{}|", vec!["---"; n].join("+")).unwrap();
                    }
                }
                Rst => {
                    for (j, cell) in cells.iter().enumerate() {
                        writeln!(out, "   {} - {cell}", if j == 0 { "*" } else { " " }).unwrap();
                    }
                }
                MediaWiki => {
                    out.push_str("|-\n");
                    for (x, (cell, c)) in cells
                        .iter()
                        .zip(row)
                        .enumerate()
                        .filter(|(_, (_, c))| c.origin())
                    {
                        out.push(if c.header { '!' } else { '|' });
                        if c.colspan > 1 {
                            write!(out, r#" colspan="{}""#, c.colspan).unwrap();
                        }
                        if c.rowspan > 1 {
                            write!(out, r#" rowspan="{}""#, c.rowspan).unwrap();
                        }
                        let width = t.widths.get(x).filter(|_| c.colspan == 1);
                        let style = width.is_some() || c.align != Alignment::Default;
                        if style {
                            out.push_str(" style=\"");
                            if let Some(a) = c.align.value() {
                                write!(out, "text-align: {a};").unwrap();
                            }
                            if let Some(w) = width {
                                write!(out, "width: {}%;", f64::from(*w) / 100.).unwrap();
                            }
                            out.push('"');
                        }
                        if c.rowspan > 1 || c.colspan > 1 || style {
                            out.push('|');
                        }
                        writeln!(out, " {cell}").unwrap();
                    }
                }
                Textile => {
                    for (x, (cell, c)) in cells.iter().zip(row).enumerate() {
                        out.push('|');
                        if c.header {
                            out.push('_');
                        }
                        if !c.header {
                            out.push_str(match c.align {
                                Alignment::Left => "<",
                                Alignment::Right => ">",
                                Alignment::Center => "=",
                                _ => "",
                            });
                        }
                        if i == 0
                            && let Some(w) = t.widths.get(x)
                        {
                            write!(out, "{{width:{}%;}}", f64::from(*w) / 100.).unwrap();
                        }
                        if !out.ends_with('|') {
                            out.push_str(". ");
                        }
                        out.push_str(cell);
                    }
                    out.push_str("|\n");
                }
                _ => unreachable!(),
            }
            bounded(&out)?;
        }
        if self.fmt == Latex {
            out.push_str("\\hline\n\\end{longtable}");
        }
        if self.fmt == MediaWiki {
            out.push_str("|}");
        }
        Ok(out.trim_end().to_owned())
    }

    fn blocks(&mut self, blocks: &[Block], prefix: &str) -> Result<String> {
        let mut out = String::new();
        for block in blocks {
            let body = match block {
                Block::Heading(level, runs) => {
                    let heading = self.inline(runs)?;
                    self.aligned(self.heading(*level, heading), runs.layout, true)
                }
                Block::Paragraph(line) => {
                    let s = self.inline(line)?;
                    let body = match self.fmt {
                        Rst if s.contains('\n') && !s.contains(".. math::") => indent(&s, "| "),
                        Rst if s.starts_with(".. ") => format!("\\{s}"),
                        Org if s.starts_with("#+") || s.starts_with('*') && s.trim_start_matches('*').starts_with(' ') => {
                            format!(",{s}")
                        }
                        _ => s,
                    };
                    self.aligned(body, line.layout, false)
                }
                Block::Code { language, text } => self.code(language, text),
                Block::List(list) => self.list(list, prefix)?,
                Block::Table(table) => self.table(table)?,
                Block::Quote(children) => {
                    let s = self.blocks(children, prefix)?;
                    match self.fmt {
                        Latex => format!("\\begin{{quote}}\n{s}\n\\end{{quote}}"),
                        Org => format!("#+begin_quote\n{s}\n#+end_quote"),
                        Textile if s.contains("\n\n") => format!("<blockquote>\n\n{s}\n\n</blockquote>"),
                        Textile => format!("bq. {s}"),
                        // A blank line alone does not end a list-table or code
                        // directive before an indented quotation in reST.
                        Rst => format!("..\n\n{}", indent(&s, "   ")),
                        MediaWiki => format!("<blockquote>{s}</blockquote>"),
                        _ => unreachable!(),
                    }
                }
                Block::Definitions(parts)=>self.definitions(parts)?,
                Block::Figure{body,caption}=>self.figure(body,caption)?,
                Block::Section(s) if self.fmt==Org=>format!("#+begin_export html\n{}\n#+end_export",s.html()),
                Block::Section(s) if !matches!(self.fmt, Latex | Rst)=>s.html(),
                Block::Section(s) if matches!(s.start, page::Break::Continuous|page::Break::Column)=>String::new(),
                Block::PageBreak|Block::Section(_)=>match self.fmt{
                    Latex=>r"\newpage",
                    Org=>"#+begin_export html\n<div class=\"page-break\" style=\"page-break-after: always;\"></div>\n#+end_export",
                    Rst=>".. class:: page-break\n\n   ..",
                    _=>PAGE_BREAK
                }.into(),
                Block::Rule => match self.fmt {
                    Latex => r"\par\noindent\rule{\linewidth}{0.4pt}\par",
                    Org => "-----",
                    Textile => "<hr />",
                    _ => "----",
                }
                .into(),
            };
            if !out.is_empty() {
                if !prefix.is_empty() && matches!(self.fmt, MediaWiki | Textile) {
                    out.push('\n');
                } else {
                    out.push_str("\n\n");
                }
            }
            out.push_str(&body);
            bounded(&out)?;
        }
        Ok(out)
    }
}

pub fn write(fmt: Format, doc: &Document) -> Result<String> {
    let mut writer = Writer {
        fmt,
        doc,
        in_note: false,
        notes: HashSet::new(),
        substitutions: Vec::new(),
    };
    let mut text = writer.blocks(&doc.blocks, "")?;
    if fmt == Latex {
        return Ok(latex::document(doc, &text));
    }
    if fmt == MediaWiki && !writer.notes.is_empty() {
        text.push_str("\n\n<references />")
    }
    if matches!(fmt, Rst | Org | Textile) {
        writer.in_note = true;
        for (i, (_, blocks)) in doc.notes.iter().enumerate() {
            let n = i + 1;
            let note = writer.blocks(blocks, "")?;
            match fmt {
                Rst => write!(text, "\n\n.. [{n}]\n{}", indent(&note, "   ")),
                Org => write!(text, "\n\n[fn:{n}] {note}"),
                _ => write!(text, "\n\nfn{n}. {note}"),
            }
            .unwrap();
        }
    }
    for substitution in writer.substitutions {
        write!(text, "\n\n{substitution}").unwrap();
    }
    text.push('\n');
    Ok(text)
}
