//! Parse document markup and bounded inline substitutions without executing TeX.
mod colors;
mod lex;
mod tables;
mod templates;
use super::{check_len, invalid, md};
use crate::model::{Delimiter, Number};
use std::{fmt::Write, io::Result};

// Adjacent calls can produce *A**B*, where CommonMark treats the middle
// stars as literal text. Coalesce only matching delimiter runs we wrote.
// Leave escaped punctuation and transitions between different marks alone.
fn append_inline(out: &mut String, next: &str) {
    for marker in ["**", "*", "~~"] {
        if let Some(before) = out.strip_suffix(marker)
            && let Some(after) = next.strip_prefix(marker)
            && !before.ends_with(['\\', '*', '~'])
            && !after.starts_with(['*', '~'])
            && !before.is_empty()
            && !after.is_empty()
        {
            out.truncate(before.len());
            out.push_str(after);
            return;
        }
    }
    out.push_str(next);
}

// Recognize literal counter labels without interpreting any TeX macro.
fn list_label(command: &str, value: &str) -> Option<(Number, Delimiter)> {
    let counter = command.trim().strip_prefix(r"\label")?;
    if !matches!(counter, "enumi" | "enumii" | "enumiii" | "enumiv") {
        return None;
    }
    let value = value.trim();
    let (prefix, body) = value.strip_prefix('(').map_or(("", value), |s| ("(", s));
    let (name, rest) = body.strip_prefix('\\')?.split_once('{')?;
    let suffix = rest.strip_prefix(counter)?.strip_prefix('}')?;
    if !matches!((prefix, suffix), ("", ".") | ("", ")") | ("(", ")")) {
        return None;
    }
    let number = match name {
        "alph" => Number::Alpha,
        "Alph" => Number::AlphaUpper,
        "roman" => Number::Roman,
        "Roman" => Number::RomanUpper,
        "arabic" => Number::Decimal,
        _ => return None,
    };
    Some((number, Delimiter::from_parts(prefix, suffix)))
}

fn group<'a>(input: &mut &'a str, open: char, close: char) -> Option<&'a str> {
    let body = input.trim_start().strip_prefix(open)?;
    let mut depth = 1usize;
    let mut braces = 0usize;
    let mut escaped = false;
    for (i, ch) in body.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        if ch == '\\' {
            escaped = true;
            continue;
        }
        if open == '[' {
            match ch {
                '{' => braces += 1,
                '}' => braces = braces.saturating_sub(1),
                _ => (),
            }
            if braces > 0 {
                continue;
            }
        }
        if ch == open {
            depth += 1
        }
        if ch == close {
            depth -= 1;
            if depth == 0 {
                *input = &body[i + 1..];
                return Some(&body[..i]);
            }
        }
    }
    None
}
fn arg<'a>(input: &mut &'a str) -> Result<&'a str> {
    group(input, '{', '}').ok_or_else(|| invalid("Missing or unbalanced LaTeX argument"))
}

/// Undo the escapes used inside texttt and syntax-highlighted listings.
/// In particular, keep the text of unknown commands literal, even if they
/// look like macros that could read files or change the TeX environment.
fn code_text(mut source: &str, depth: usize) -> Result<String> {
    if depth > 16 {
        return Err(invalid("LaTeX highlighting is nested too deeply"));
    }
    let mut out = String::with_capacity(source.len());
    while let Some((prefix, rest)) = source.split_once('\\') {
        out.push_str(prefix);
        source = rest;
        let n = source.bytes().take_while(u8::is_ascii_alphabetic).count();
        if n == 0 {
            if let Some(ch) = source.chars().next()
                && "&%$#_{}\\".contains(ch)
            {
                source = &source[ch.len_utf8()..];
                out.push(ch);
            } else {
                out.push('\\');
            }
            continue;
        }
        let (name, rest) = source.split_at(n);
        source = rest;
        if name.ends_with("Tok")
            && let Some(tok) = group(&mut source, '{', '}')
        {
            out.push_str(&code_text(tok, depth + 1)?);
            continue;
        }
        let symbol = match name {
            "textasciitilde" => '~',
            "textasciicircum" => '^',
            "textbackslash" => '\\',
            "textless" => '<',
            "textgreater" => '>',
            "textquotesingle" => '\'',
            "textquotedbl" => '"',
            "textbar" => '|',
            _ => {
                out.push('\\');
                out.push_str(name);
                continue;
            }
        };
        out.push(symbol);
        source = source.strip_prefix("{}").unwrap_or(source);
    }
    out.push_str(source);
    Ok(out)
}

fn uri(s: &str) -> String {
    let s = s
        .strip_prefix(r"\detokenize{")
        .and_then(|s| s.strip_suffix('}'))
        .unwrap_or(s);
    s.replace(r"\#", "#")
        .replace(r"\&", "&")
        .replace(r"\%", "%")
        .replace(r"\_", "_")
}

// Match delimiters at TeX token boundaries. Literal examples and comments
// containing \end{document} do not cut off the rest of the article.
fn environment<'a>(input: &mut &'a str, name: &str) -> Result<&'a str> {
    let source = *input;
    let mut s = source;
    let mut depth = 1usize;
    if lex::verbatim(name) {
        let (body, rest) = s
            .split_once(&format!(r"\end{{{name}}}"))
            .ok_or_else(|| invalid("Missing LaTeX environment end"))?;
        *input = rest;
        return Ok(body);
    }
    while let Some(i) = s.find(['\\', '%']) {
        let start = source.len() - s.len() + i;
        if s.as_bytes()[i] == b'%' {
            s = s[i..].split_once('\n').map_or("", |(_, tail)| tail);
            continue;
        }
        s = &s[i + 1..];
        let n = s.bytes().take_while(u8::is_ascii_alphabetic).count();
        if n == 0 {
            if let Some(c) = s.chars().next() {
                s = &s[c.len_utf8()..];
            }
            continue;
        }
        let token = &s[..n];
        s = &s[n..];
        if lex::skip_literal(token, &mut s) {
            continue;
        }
        if matches!(token, "begin" | "end")
            && let Some(key) = group(&mut s, '{', '}')
        {
            if token == "begin" && lex::verbatim(key) {
                environment(&mut s, key)?;
            } else if key == name {
                if token == "begin" {
                    depth += 1;
                } else {
                    depth -= 1;
                    if depth == 0 {
                        *input = s;
                        return Ok(&source[..start]);
                    }
                }
            }
        }
    }
    Err(invalid("Missing LaTeX environment end"))
}

fn split_fields(s: &str) -> Vec<&str> {
    let mut fields = vec![];
    let mut start = 0usize;
    let mut escaped = false;
    let mut depth = 0usize;
    for (i, c) in s.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        match c {
            '\\' => escaped = true,
            '{' => depth += 1,
            '}' => depth = depth.saturating_sub(1),
            '&' if depth == 0 => {
                fields.push(&s[start..i]);
                start = i + 1;
            }
            _ => {}
        }
    }
    fields.push(&s[start..]);
    fields
}
/// Share the work budget across a Markdown parse, while keeping the
/// definitions declared inside each individual formula local to it.
#[derive(Default)]
pub(crate) struct FormulaMacros(templates::Templates);
impl FormulaMacros {
    pub(crate) fn equation(&mut self, source: &str) -> Result<String> {
        self.0.equation(source)
    }
}

struct Tex {
    templates: templates::Templates,
    notes: Vec<(String, String)>,
    chapter: bool,
}

impl Tex {
    fn definitions(&mut self, body: &str, depth: usize) -> Result<String> {
        let mut parts = Vec::new();
        let mut fields = body.split(r"\item");
        let first = fields
            .next()
            .unwrap_or_default()
            .trim()
            .trim_start_matches(r"\tightlist")
            .trim();
        if !first.is_empty() {
            parts.push((false, self.parse(first, depth + 1, None)?));
        }
        for mut field in fields {
            if let Some(name) = group(&mut field, '[', ']') {
                if !name.trim().is_empty() {
                    parts.push((true, self.parse(name.trim(), depth + 1, None)?));
                }
            }
            for value in field.split("\n\n").map(str::trim).filter(|s| !s.is_empty()) {
                parts.push((false, self.parse(value, depth + 1, None)?));
            }
        }
        md::definitions(&parts)
    }

    fn figure(&mut self, mut body: &str, depth: usize) -> Result<String> {
        group(&mut body, '[', ']');
        let mut caption = String::new();
        let mut picture = String::new();
        if let Some((before, mut after)) = body.split_once(r"\caption") {
            picture.push_str(&self.parse(before.trim(), depth + 1, None)?);
            group(&mut after, '[', ']');
            caption = self.parse(arg(&mut after)?, depth + 1, None)?;
            body = after;
        }
        picture.push_str(&self.parse(body.trim(), depth + 1, None)?);
        md::figure(picture.trim(), caption.trim())
    }

    fn env(&mut self, name: &str, mut body: &str, depth: usize) -> Result<String> {
        if depth > 28 {
            return Err(invalid("Too many nested LaTeX environments"));
        }
        if let Some(expanded) = self.templates.environment(name, body)? {
            return self.parse(&expanded, depth, None);
        }
        Ok(match name {
            "figure" | "figure*" => self.figure(body, depth)?,
            "description" => self.definitions(body, depth)?,
            "center" | "flushleft" | "flushright" => {
                let text = self.parse(body, depth, None)?;
                super::super::layout::aligned(&text, name.trim_start_matches("flush"))?
            }
            "document" | "table" | "table*" | "Shaded" => self.parse(body, depth, None)?,
            "equation" | "equation*" | "displaymath" => {
                crate::math::literal(&self.templates.equation(body.trim())?, true)
            }
            "align" | "align*" | "gather" | "gather*" | "multline" | "multline*" => {
                let matrix = if name.starts_with("align") {
                    "aligned"
                } else {
                    "gathered"
                };
                let content = self.templates.equation(body.trim())?;
                crate::math::literal(
                    &format!(r"\begin{{{matrix}}}{content}\end{{{matrix}}}"),
                    true,
                )
            }
            "quote" | "quotation" | "verse" => md::quote(self.parse(body, depth, None)?.trim()),
            "Highlighting" => {
                group(&mut body, '[', ']');
                md::fence(&code_text(body.trim_matches('\n'), 0)?, "")
            }
            "verbatim" | "Verbatim" | "lstlisting" | "minted" => {
                let options = group(&mut body, '[', ']').unwrap_or("");
                let lang = if name == "minted" {
                    arg(&mut body)?
                } else {
                    options
                        .split(',')
                        .find_map(|opt| opt.trim().strip_prefix("language="))
                        .unwrap_or("")
                };
                md::fence(body.trim_matches('\n'), lang)
            }
            "itemize" | "enumerate" => {
                group(&mut body, '[', ']');
                self.parse(body.trim(), depth, Some(name == "enumerate"))?
            }
            "tabular" | "longtable" | "tabular*" => self.table(body, depth)?,
            _ => md::fence(&format!("\\begin{{{name}}}{body}\\end{{{name}}}"), "latex"),
        })
    }

    fn parse(&mut self, s: &str, depth: usize, list: Option<bool>) -> Result<String> {
        if depth > 28 {
            return Err(invalid("LaTeX is nested too deeply"));
        }
        self.templates.enter();
        let content = self.parse_group(s, depth, list);
        self.templates.leave();
        content
    }

    fn parse_group(&mut self, mut s: &str, depth: usize, list: Option<bool>) -> Result<String> {
        let mut out = String::new();
        let mut count = 1u32;
        let (mut number, mut delimiter) = (Number::Decimal, Delimiter::Period);
        let mut item_indent = String::new();
        let mut scopes = 0usize;
        while !s.is_empty() {
            check_len(out.len())?;
            let len = s.find(['\\', '%', '{', '}', '$', '~']).unwrap_or(s.len());
            if len > 0 {
                let plain = &s[..len];
                out.push_str(&md::escape(plain));
                s = &s[len..];
                continue;
            }
            match s.as_bytes()[0] {
                b'%' => {
                    s = s.split_once('\n').map_or("", |(_, more)| more);
                    continue;
                }
                b'~' => {
                    out.push('\u{a0}');
                    s = &s[1..];
                    continue;
                }
                b'$' => {
                    let delim = if s.starts_with("$$") { "$$" } else { "$" };
                    let body = &s[delim.len()..];
                    if let Some((formula, rest)) = lex::formula(body, delim) {
                        let formula = self.templates.equation(formula)?;
                        write!(out, "{delim}{formula}{delim}").unwrap();
                        s = rest;
                    } else {
                        out.push_str("\\$");
                        s = &s[1..];
                    }
                    continue;
                }
                b'{' => {
                    let value = arg(&mut s)?;
                    if let Some((font, raw)) = self.templates.colors.declarations(value) {
                        out.push_str(&font.wrap(self.parse(raw, depth + 1, None)?));
                        continue;
                    }
                    let content = match value {
                        r"\(\boxtimes\)" => "[x]".to_owned(),
                        r"\(\square\)" => "[ ]".to_owned(),
                        _ => self.parse(value, depth + 1, None)?,
                    };
                    append_inline(&mut out, &content);
                    continue;
                }
                b'}' => return Err(invalid("Unexpected closing brace in LaTeX")),
                _ => {}
            }
            s = &s[1..];
            let n = s
                .bytes()
                .take_while(|c| c.is_ascii_alphabetic() || *c == b'@')
                .count();
            if n == 0 {
                let Some(ch) = s.chars().next() else {
                    out.push_str("\\\\");
                    break;
                };
                s = &s[ch.len_utf8()..];
                match ch {
                    '\\' => {
                        out.push_str("  \n");
                        s = s.strip_prefix('\n').unwrap_or(s);
                    }
                    '(' | '[' => {
                        let close = if ch == '(' { "\\)" } else { "\\]" };
                        let (formula, rest) = lex::formula(s, close)
                            .ok_or_else(|| invalid("Unterminated LaTeX math"))?;
                        out.push_str(&crate::math::literal(
                            &self.templates.equation(formula)?,
                            ch == '[',
                        ));
                        s = rest;
                    }
                    ',' | ';' | ' ' | ':' => out.push(' '),
                    '!' => {}
                    _ => out.push_str(&md::escape(&ch.to_string())),
                }
                continue;
            }
            let name = &s[..n];
            let mut args = &s[n..];
            let star = s[n..].starts_with('*');
            s = s[n..].strip_prefix('*').unwrap_or(&s[n..]);
            // Pandoc uses a literal \def\labelenumi{...} inside enumerate.
            // Interpret a recognized counter before general substitutions.
            if name == "def" && list == Some(true) && s.starts_with(r"\labelenum") {
                let n = s
                    .bytes()
                    .take(16)
                    .take_while(|c| *c == b'\\' || c.is_ascii_alphabetic())
                    .count();
                let mut rest = &s[n..];
                if let Some(value) = group(&mut rest, '{', '}')
                    && let Some(style) = list_label(&s[..n], value)
                {
                    (number, delimiter) = style;
                    s = rest;
                    continue;
                }
            }
            if let Some(text) = self.templates.call(name, &mut args, 0)? {
                s = args;
                append_inline(&mut out, &self.parse(&text, depth + 1, None)?);
                continue;
            }
            match name {
                "begingroup" => {
                    if scopes >= 24 {
                        return Err(invalid("Too many nested LaTeX groups"));
                    }
                    self.templates.enter();
                    scopes += 1;
                }
                "endgroup" => {
                    if scopes == 0 {
                        return Err(invalid("Unexpected LaTeX group end"));
                    }
                    self.templates.leave();
                    scopes -= 1;
                }
                "begin" => {
                    let env = arg(&mut s)?;
                    if env.len() > 128 {
                        return Err(invalid("Invalid LaTeX environment name"));
                    }
                    let body = environment(&mut s, env)?;
                    let value = self.env(env, body, depth + 1)?;
                    if !item_indent.is_empty() {
                        if matches!(env, "enumerate" | "itemize" | "description") {
                            out.truncate(out.trim_end().len());
                        }
                        out.push('\n');
                        let pad = &item_indent;
                        out.push_str(pad);
                        out.push_str(&value.trim().replace('\n', &format!("\n{pad}")));
                    } else {
                        writeln!(out, "\n{}\n", value.trim()).unwrap();
                    }
                }
                "part" | "chapter" | "section" | "subsection" | "subsubsection" | "paragraph"
                | "subparagraph" => {
                    group(&mut s, '[', ']');
                    let value = self.parse(arg(&mut s)?, depth + 1, None)?;
                    let level = match name {
                        "part" | "chapter" => 1,
                        "section" => 1,
                        "subsection" => 2,
                        "subsubsection" => 3,
                        "paragraph" => 4,
                        _ => 5,
                    };
                    let level =
                        level + usize::from(self.chapter && !matches!(name, "chapter" | "part"));
                    writeln!(out, "\n{} {value}\n", "#".repeat(level)).unwrap();
                }
                "hl" | "colorbox" | "textcolor" => {
                    use crate::model::Mark;
                    let (model, color) = if name == "hl" {
                        ("", "yellow")
                    } else {
                        let model = group(&mut s, '[', ']').unwrap_or_default();
                        (model, arg(&mut s)?)
                    };
                    let raw = arg(&mut s)?;
                    if name == "textcolor"
                        || (name == "colorbox"
                            && !matches!(color, "mdreAddition" | "mdreRemoval" | "yellow"))
                    {
                        let body = self.parse(raw, depth + 1, None)?;
                        let rgb = self.templates.colors.resolve(model, color);
                        let mut font = crate::model::Typeface::default();
                        if name == "textcolor" {
                            font.color = rgb;
                        } else {
                            font.fill = rgb;
                        }
                        out.push_str(&font.wrap(body));
                        continue;
                    }
                    let (mark, prefix) = match (name, color) {
                        (_, "mdreAddition") => (Mark::Addition, r"\underline{"),
                        (_, "mdreRemoval") => (Mark::Removal, r"\sout{"),
                        _ => (Mark::Highlight, ""),
                    };
                    let body = if prefix.is_empty() {
                        raw
                    } else {
                        raw.strip_prefix(prefix)
                            .and_then(|s| s.strip_suffix('}'))
                            .unwrap_or(raw)
                    };
                    let (open, close) = mark.html();
                    out.push_str(open);
                    out.push_str(&self.parse(body, depth + 1, None)?);
                    out.push_str(close);
                }
                "textbf" | "bfseries" | "emph" | "textit" | "textsl" | "sout" | "st"
                | "underline" | "textsuperscript" | "textsubscript" | "textnormal" | "textrm"
                | "textsf" | "caption" | "mbox" | "texttt" | "textsc" | "text" => {
                    if name == "bfseries" && !s.trim_start().starts_with('{') {
                        continue;
                    }
                    let raw = arg(&mut s)?;
                    if name == "texttt" {
                        out.push_str(&md::code(&code_text(raw, 0)?));
                        continue;
                    }
                    let value = self.parse(raw, depth + 1, None)?;
                    let (open, close) = match name {
                        "textbf" | "bfseries" => ("**", "**"),
                        "emph" | "textit" | "textsl" => ("*", "*"),
                        "sout" | "st" => ("~~", "~~"),
                        "underline" => ("<u>", "</u>"),
                        "textsuperscript" => ("<sup>", "</sup>"),
                        "textsubscript" => ("<sub>", "</sub>"),
                        _ => ("", ""),
                    };
                    append_inline(&mut out, &md::wrap(&value, open, close));
                }

                "url" | "href" | "nolinkurl" => {
                    let url = uri(arg(&mut s)?);
                    let label = if name == "href" {
                        self.parse(arg(&mut s)?, depth + 1, None)?
                    } else {
                        md::escape(&url)
                    };
                    out.push_str(&md::link(&label, &url));
                }
                "includegraphics" => {
                    let opts = group(&mut s, '[', ']').unwrap_or("");
                    let alt = opts
                        .split("alt={")
                        .nth(1)
                        .and_then(|s| s.split_once('}'))
                        .map_or("", |(label, _)| label);
                    let url = uri(arg(&mut s)?);
                    let mut info = crate::model::Picture {
                        alt: alt.to_owned(),
                        ..Default::default()
                    };
                    if opts != r"width=0.8\linewidth,keepaspectratio" {
                        for prop in opts.split(',') {
                            if let Some((key, val)) = prop.split_once('=') {
                                match key.trim() {
                                    "width" => {
                                        info.size.width = crate::model::Length::from_tex(val)
                                    }
                                    "height" => {
                                        info.size.height = crate::model::Length::from_tex(val)
                                    }
                                    _ => {}
                                }
                            }
                        }
                    }
                    out.push_str(&md::image(&info, &url));
                }
                "footnote" => {
                    let n = group(&mut s, '[', ']')
                        .and_then(|n| n.parse::<usize>().ok())
                        .unwrap_or(self.notes.len() + 1)
                        .to_string();
                    let body = self.parse(arg(&mut s)?, depth + 1, None)?;
                    write!(out, "[^{n}]").unwrap();
                    self.notes.push((n, body));
                }
                "footnotemark" => {
                    if let Some(n) = group(&mut s, '[', ']') {
                        write!(out, "[^{n}]").unwrap()
                    }
                }
                "item" if list.is_some() => {
                    let label = group(&mut s, '[', ']');
                    while out.ends_with(char::is_whitespace) {
                        out.pop();
                    }
                    if !out.is_empty() {
                        out.push('\n');
                    }
                    item_indent = "  ".into();
                    if let Some(label) = label {
                        match label.trim() {
                            r"$\boxtimes$" | r"\(\boxtimes\)" | "☒" | "☑" => {
                                out.push_str("- [x] ")
                            }
                            r"$\square$" | r"\(\square\)" | "☐" => out.push_str("- [ ] "),
                            _ => write!(out, "- **{}** ", md::escape(label)).unwrap(),
                        }
                    } else if list == Some(true) {
                        let marker = delimiter.markdown(number, count);
                        item_indent = " ".repeat(marker.len() + 1);
                        write!(out, "{marker} ").unwrap();
                        count = count.saturating_add(1);
                    } else {
                        out.push_str("- ");
                    }
                    s = s.trim_start();
                }
                "setcounter" => {
                    let _ = arg(&mut s)?;
                    count = arg(&mut s)?
                        .parse::<i32>()
                        .unwrap_or(0)
                        .saturating_add(1)
                        .max(0) as u32;
                }
                "def" if s.starts_with(r"\LTcaptype{") => {
                    s = &s[r"\LTcaptype".len()..];
                    arg(&mut s)?;
                }
                "ensuremath" => {
                    let body = self.templates.equation(arg(&mut s)?)?;
                    out.push_str(&crate::math::literal(&body, false));
                }
                name if templates::is_declaration(name) => {
                    let mut tail = s;
                    if list == Some(true)
                        && name != "def"
                        && let Some(d) = templates::definition(name, &mut tail)
                        && let Some(style) = list_label(d.command, d.value)
                    {
                        (number, delimiter) = style;
                        s = tail;
                        continue;
                    }
                    let old = s;
                    if !self.templates.declare(name, star, &mut s)? {
                        let rest = &old[..old.len() - s.len()];
                        out.push_str(&md::code(&format!(
                            "\\{name}{}{rest}",
                            if star { "*" } else { "" }
                        )));
                    }
                }
                "rule" => {
                    arg(&mut s)?;
                    arg(&mut s)?;
                    out.push_str("\n\n---\n\n");
                }
                "textbar" | "textasciitilde" | "textasciicircum" | "textbackslash" | "textless"
                | "textgreater" => {
                    s = s.strip_prefix("{}").unwrap_or(s);
                    out.push_str(match name {
                        "textbar" => "|",
                        "textasciitilde" => "\\~",
                        "textasciicircum" => "^",
                        "textbackslash" => "\\\\",
                        "textless" => "\\<",
                        _ => "\\>",
                    });
                }
                "label" | "documentclass" | "usepackage" | "bibliographystyle" | "vspace"
                | "hspace" => {
                    group(&mut s, '[', ']');
                    arg(&mut s)?;
                }
                "verb" => {
                    let mark = s
                        .chars()
                        .next()
                        .ok_or_else(|| invalid("Incomplete verbatim command"))?;
                    let (text, rest) = s[mark.len_utf8()..]
                        .split_once(mark)
                        .ok_or_else(|| invalid("Unterminated verbatim command"))?;
                    out.push_str(&md::code(text));
                    s = rest;
                }
                "newline" | "linebreak" => out.push_str("  \n"),
                "par" => out.push_str("\n\n"),
                "newpage" | "clearpage" => {
                    write!(out, "\n\n{}\n\n", crate::model::PAGE_BREAK).unwrap()
                }
                "LaTeX" | "TeX" => out.push_str(name),
                "noindent" | "tightlist" | "centering" | "maketitle" | "tableofcontents"
                | "protect" | "relax" => {}
                "pandocbounded" | "texorpdfstring" => {
                    out.push_str(&self.parse(arg(&mut s)?, depth + 1, None)?);
                    if name == "texorpdfstring" {
                        arg(&mut s)?;
                    }
                }
                _ => {
                    // Retain unfamiliar source, including input/include directives.
                    let rest = s;
                    for _ in 0..10 {
                        if group(&mut s, '[', ']').is_none() && group(&mut s, '{', '}').is_none() {
                            break;
                        }
                    }
                    out.push_str(&md::code(&format!(
                        "\\{name}{}{}",
                        if star { "*" } else { "" },
                        &rest[..rest.len() - s.len()]
                    )));
                }
            }
        }
        if scopes != 0 {
            return Err(invalid("Unclosed LaTeX group"));
        }
        Ok(out)
    }
}

pub(super) fn read(input: &str) -> Result<String> {
    let source = lex::uncomment(input);
    let input = source.as_ref();
    let mut output = String::new();
    let mut tex = Tex {
        templates: templates::Templates::default(),
        notes: vec![],
        chapter: input.contains(r"\chapter"),
    };
    let body = if let Some(header) = tex.templates.preamble(input)? {
        let mut values = Vec::new();
        for (key, value) in header.fields {
            if !value.is_empty() {
                let expanded = tex.templates.metadata(value)?;
                values.push((key, code_text(&expanded, 0)?));
            }
        }
        md::metadata(&mut output, values.iter().map(|(k, v)| (*k, v.as_str())));
        header.body
    } else {
        // A fragment has no preamble. Declarations apply only from their
        // actual position and obey the brace scope of the fragment.
        tex.templates = templates::Templates::default();
        input
    };
    let content = tex.parse(body.trim(), 0, None)?;
    let mut blank = false;
    let mut fence = false;
    for line in content.trim().lines() {
        if line.trim_start().starts_with("```") {
            fence = !fence;
        }
        if !fence && blank && line.trim().is_empty() {
            continue;
        }
        blank = line.trim().is_empty();
        writeln!(output, "{line}").unwrap();
    }
    for (id, body) in tex.notes {
        writeln!(output, "\n[^{id}]: {}", body.trim().replace('\n', "\n    ")).unwrap();
        check_len(output.len())?;
    }
    Ok(output)
}
