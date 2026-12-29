use crate::{math as formula, model::Document};
use std::fmt::Write;

pub(super) fn styled(font: &crate::model::Typeface, mut body: String) -> String {
    if let Some(rgb) = font.color {
        body = format!(r"\textcolor[HTML]{{{rgb}}}{{{body}}}");
    }
    if let Some(rgb) = font.background() {
        body = format!(r"\colorbox[HTML]{{{rgb}}}{{{body}}}");
    }
    if let Some(n) = font.size {
        let size = f64::from(n) / 2.;
        let line = (size * 12.).round() / 10.;
        body = format!(r"{{\fontsize{{{size}pt}}{{{line}pt}}\selectfont {body}}}");
    }
    body
}

pub(super) fn escape(text: &str) -> String {
    let mut out = String::new();
    for ch in text.chars() {
        match ch {
            '\\' => out.push_str(r"\textbackslash{}"),
            '&' | '%' | '$' | '#' | '_' | '{' | '}' => {
                out.push('\\');
                out.push(ch);
            }
            '~' => out.push_str(r"\textasciitilde{}"),
            '^' => out.push_str(r"\textasciicircum{}"),
            '<' => out.push_str(r"\textless{}"),
            '>' => out.push_str(r"\textgreater{}"),
            _ => out.push(ch),
        }
    }
    out
}

pub(super) fn url(s: &str) -> String {
    s.replace('\\', "%5C")
        .replace('{', "%7B")
        .replace('}', "%7D")
        .replace('^', "%5E")
        .replace('%', "\\%")
        .replace('#', "\\#")
        .replace('&', "\\&")
}

pub(super) fn image(path: &str, alt: &str, size: crate::model::Size) -> String {
    if path.contains("://")
        || path.contains(['{', '}', '\\', '^', '%', '#', '\n', '\r'])
        || path.starts_with("data:")
    {
        if path.starts_with("data:") {
            return format!(r"\textit{{{}}}", escape(alt));
        }
        return format!(
            r"\href{{{}}}{{{}}}",
            url(path),
            escape(if alt.is_empty() { path } else { alt })
        );
    }
    let mut opts = Vec::new();
    if let Some(w) = size.width {
        opts.push(format!("width={}", w.tex("linewidth")));
    }
    if let Some(h) = size.height {
        opts.push(format!("height={}", h.tex("textheight")));
    }
    if opts.is_empty() {
        opts.push(r"width=0.8\linewidth".into());
    }
    if opts.len() == 1 {
        opts.push("keepaspectratio".into());
    }
    format!(
        r"\includegraphics[{}]{{\detokenize{{{path}}}}}",
        opts.join(",")
    )
}

pub(super) fn verbatim(text: &str) -> String {
    if text.contains(r"\end{verbatim}") || text.contains("^^") {
        let lines = text
            .split('\n')
            .map(escape)
            .collect::<Vec<_>>()
            .join("\\\\\n");
        return format!(r"\texttt{{{lines}}}");
    }
    format!("\\begin{{verbatim}}\n{text}\n\\end{{verbatim}}")
}

// Do not copy arbitrary TeX commands into compilable output. Accept common
// notation with balanced groups. Preserve other formulas as escaped source.
fn notation(tex: &str) -> bool {
    let mut depth = 0usize;
    if tex.contains("^^") {
        return false;
    }
    let mut env = Vec::new();
    let mut rest = tex;
    while let Some(c) = rest.chars().next() {
        rest = &rest[c.len_utf8()..];
        match c {
            '{' => depth += 1,
            '}' => {
                if depth == 0 || env.last().is_some_and(|&(_, d)| d == depth) {
                    return false;
                }
                depth -= 1;
            }
            '%' | '#' | '$' => return false,
            '&' if env.is_empty() => return false,
            '\\' => {
                let n = rest.bytes().take_while(u8::is_ascii_alphabetic).count();
                let cmd = &rest[..n];
                rest = &rest[n..];
                match cmd {
                    "" => {
                        let Some(ch) = rest.chars().next() else {
                            return false;
                        };
                        if !(matches!(
                            ch,
                            '{' | '}'
                                | ','
                                | '!'
                                | ':'
                                | ';'
                                | ' '
                                | '_'
                                | '&'
                                | '|'
                                | '%'
                                | '$'
                                | '#'
                        ) || ch == '\\' && !env.is_empty())
                        {
                            return false;
                        }
                        rest = &rest[ch.len_utf8()..];
                    }
                    "begin" | "end" => {
                        let Some((name, after)) =
                            rest.strip_prefix('{').and_then(|s| s.split_once('}'))
                        else {
                            return false;
                        };
                        if !formula::grid_environment(name) {
                            return false;
                        }
                        if cmd == "begin" {
                            if env.len() >= 32 {
                                return false;
                            }
                            env.push((name, depth));
                        } else if env.pop() != Some((name, depth)) {
                            return false;
                        }
                        rest = after;
                        if cmd == "begin" && name == "array" {
                            let Some((columns, tail)) = rest
                                .trim_start()
                                .strip_prefix('{')
                                .and_then(|s| s.split_once('}'))
                            else {
                                return false;
                            };
                            if columns.is_empty()
                                || columns.len() > 64
                                || !columns
                                    .bytes()
                                    .all(|b| matches!(b, b'l' | b'r' | b'c' | b' '))
                            {
                                return false;
                            }
                            rest = tail;
                        }
                    }
                    _ if !formula::command(cmd) => return false,
                    _ => {}
                }
            }
            _ => {}
        }
    }
    depth == 0 && env.is_empty()
}

pub(super) fn math(tex: &str, display: bool) -> String {
    if !notation(tex) {
        return escape(&formula::literal(tex, display));
    }
    if display {
        format!(r"\[{tex}\]")
    } else {
        format!(r"\({tex}\)")
    }
}

pub(super) fn columns(t: &crate::model::Table) -> String {
    use crate::model::Alignment;
    // Leave a bounded fraction of the line for inter-column glue. Raw
    // p{w\linewidth} plus default tabcolsep would overrun the page.
    let gap = 0.06 / (t.widths.len() - 1) as f64;
    let mut spec = String::from("@{}");
    for (i, (&w, &a)) in t.widths.iter().zip(&t.columns).enumerate() {
        if i > 0 {
            write!(spec, r"@{{\hspace{{{gap:.7}\linewidth}}}}").unwrap();
        }
        let a = match a {
            Alignment::Right => "raggedleft",
            Alignment::Center => "centering",
            _ => "raggedright",
        };
        let width = f64::from(w) * 0.94 / 10000.;
        // An empty group terminates the preamble command for readers
        // that otherwise consume a leading number as its argument.
        write!(
            spec,
            r">{{\{a}\arraybackslash{{}}}}p{{{width:.6}\linewidth}}"
        )
        .unwrap();
    }
    spec.push_str("@{}");
    spec
}

pub(super) fn document(doc: &Document, body: &str) -> String {
    let mut out = String::from(
        r"\documentclass{article}
\usepackage{iftex}
\ifPDFTeX
\usepackage[T1]{fontenc}
\usepackage[utf8]{inputenc}
\else
\usepackage{fontspec}
\ifXeTeX
\IfFileExists{xeCJK.sty}{\usepackage{xeCJK}\IfFontExistsTF{Microsoft YaHei}{\setCJKmainfont{Microsoft YaHei}}{}}{}
\fi
\fi
\usepackage{amsmath,amssymb,graphicx,longtable}
\usepackage[normalem]{ulem}
\usepackage{hyperref}
",
    );
    if body.contains(r"\arraybackslash") {
        out.push_str("\\usepackage{array}\n");
    }
    if body.contains(r"\colorbox") || body.contains(r"\textcolor") {
        out.push_str(
            r"\usepackage{xcolor}
\definecolor{mdreAddition}{rgb}{0.85,0.97,0.87}
\definecolor{mdreRemoval}{rgb}{1,0.88,0.89}
",
        );
    }
    if body.contains(r"\multirow{") {
        out.push_str("\\usepackage{multirow}\n");
    }
    if body.contains(r"\mathscr") {
        out.push_str("\\usepackage{mathrsfs}\n");
    }
    if body.contains(r"\overbracket") || body.contains(r"\underbracket") {
        out.push_str("\\usepackage{mathtools}\n");
    }
    if [r"\cancel", r"\bcancel", r"\xcancel"]
        .iter()
        .any(|cmd| body.contains(cmd))
    {
        out.push_str("\\usepackage{cancel}\n");
    }
    for key in ["title", "author", "date"] {
        if let Some(value) = doc.metadata.get(key) {
            writeln!(out, "\\{key}{{{}}}", escape(value)).unwrap();
        }
    }
    out.push_str("\\begin{document}\n");
    if doc.metadata.contains_key("title") {
        out.push_str("\\maketitle\n");
    }
    writeln!(out, "{body}\n\\end{{document}}").unwrap();
    out
}
