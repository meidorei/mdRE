//! Translate the MathML tree to editable Office Math. Unsupported constructs
//! fail as a unit so the caller can preserve the complete TeX expression.
use crate::xml::escape;
use roxmltree::Node;
use std::fmt::Write;

fn name<'a>(n: Node<'a, '_>) -> &'a str {
    n.tag_name().name()
}
fn is_large(value: &str) -> bool {
    matches!(
        value,
        "∑" | "∏"
            | "∐"
            | "∫"
            | "∬"
            | "∭"
            | "∮"
            | "⋃"
            | "⋂"
            | "⋀"
            | "⋁"
            | "⨁"
            | "⨂"
            | "⨀"
    )
}
fn sequence(out: &mut String, parts: &[Node<'_, '_>]) -> Option<()> {
    let mut nodes = parts.iter().copied().peekable();
    while let Some(n) = nodes.next() {
        if matches!(
            name(n),
            "msubsup" | "munderover" | "msub" | "msup" | "munder" | "mover"
        ) && let Some(op) = n.first_element_child()
            && name(op) == "mo"
            && is_large(op.text().unwrap_or_default())
        {
            let arg = nodes.next_if(|a| !matches!(name(*a), "mo" | "mspace"));
            nary(out, n, arg)?;
        } else {
            element(out, n)?;
        }
    }
    Some(())
}
fn nary(out: &mut String, n: Node<'_, '_>, operand: Option<Node<'_, '_>>) -> Option<()> {
    let mut parts = n.children().filter(Node::is_element);
    let symbol = parts.next()?.text()?;
    let kind = name(n);
    let sub = if matches!(kind, "mover" | "msup") {
        None
    } else {
        Some(parts.next()?)
    };
    let sup = if matches!(kind, "munder" | "msub") {
        None
    } else {
        Some(parts.next()?)
    };
    if parts.next().is_some() {
        return None;
    }
    let pos = if matches!(kind, "munder" | "mover" | "munderover") {
        "undOvr"
    } else {
        "subSup"
    };
    write!(out,r#"<m:nary><m:naryPr><m:chr m:val="{symbol}"/><m:limLoc m:val="{pos}"/><m:subHide m:val="{}"/><m:supHide m:val="{}"/></m:naryPr>"#,u8::from(sub.is_none()),u8::from(sup.is_none())).unwrap();
    for (field, body) in [("sub", sub), ("sup", sup), ("e", operand)] {
        write!(out, "<m:{field}>").unwrap();
        if let Some(body) = body {
            element(out, body)?;
        }
        write!(out, "</m:{field}>").unwrap();
    }
    out.push_str("</m:nary>");
    Some(())
}
fn matrix(out: &mut String, table: Node<'_, '_>, rows: &[Node<'_, '_>]) -> Option<()> {
    let width = rows.first()?.children().filter(Node::is_element).count();
    if !(1..=64).contains(&width) || rows.len() > 256 {
        return None;
    }
    out.push_str(r#"<m:m><m:mPr><m:baseJc m:val="center"/><m:plcHide m:val="1"/><m:mcs>"#);
    let mut columns = table
        .attribute("columnalign")
        .unwrap_or("center")
        .split_whitespace();
    let mut align = columns.next()?;
    for i in 0..width {
        if i > 0 {
            align = columns.next().unwrap_or(align);
        }
        if !matches!(align, "left" | "center" | "right") {
            return None;
        }
        write!(
            out,
            r#"<m:mc><m:mcPr><m:count m:val="1"/><m:mcJc m:val="{align}"/></m:mcPr></m:mc>"#
        )
        .unwrap();
    }
    out.push_str("</m:mcs></m:mPr>");
    for row in rows {
        if name(*row) != "mtr" || row.children().filter(Node::is_element).count() != width {
            return None;
        }
        out.push_str("<m:mr>");
        for c in row.children().filter(Node::is_element) {
            if name(c) != "mtd" {
                return None;
            }
            out.push_str("<m:e>");
            element(out, c)?;
            out.push_str("</m:e>");
        }
        out.push_str("</m:mr>");
    }
    out.push_str("</m:m>");
    Some(())
}

fn literal(out: &mut String, n: Node<'_, '_>) {
    let tag = name(n);
    let text = if tag == "mspace" {
        match n.attribute("width") {
            Some("-0.167em") => return,
            Some("1.000em") => "\u{2003}",
            Some("2.000em") => "\u{2003}\u{2003}",
            _ => "\u{2009}",
        }
    } else {
        n.text().unwrap_or_default()
    };
    let variant = n.attribute("mathvariant").unwrap_or("");
    let style = match variant {
        "bold" => "b",
        "bold-italic" => "bi",
        "italic" => "i",
        "normal" | "double-struck" | "fraktur" | "script" | "sans-serif" | "monospace" => "p",
        _ if matches!(tag, "mo" | "mtext") || tag == "mi" && text.len() > 1 && text.is_ascii() => {
            "p"
        }
        _ => "",
    };
    out.push_str("<m:r>");
    if tag == "mtext" {
        // OMML normal text and a math style are mutually exclusive.
        out.push_str("<m:rPr><m:nor/></m:rPr>");
    } else if !style.is_empty() {
        out.push_str("<m:rPr>");
        if matches!(
            variant,
            "double-struck" | "script" | "fraktur" | "sans-serif" | "monospace"
        ) {
            write!(out, r#"<m:scr m:val="{variant}"/>"#).unwrap();
        }
        write!(out, r#"<m:sty m:val="{style}"/></m:rPr>"#).unwrap();
    }
    write!(
        out,
        r#"<m:t xml:space="preserve">{}</m:t></m:r>"#,
        escape(text)
    )
    .unwrap();
}
fn accent(value: &str) -> Option<&'static str> {
    Some(match value {
        "→" | "⃗" => "⃗",
        "←" | "⃖" => "⃖",
        "^" | "ˆ" | "̂" => "̂",
        "¯" | "‾" | "̅" => "̅",
        "˙" | "̇" => "̇",
        "¨" | "̈" => "̈",
        "~" | "˜" | "̃" => "̃",
        "ˇ" | "̌" => "̌",
        "´" | "́" => "́",
        "˘" | "̆" => "̆",
        "`" | "̀" => "̀",
        _ => return None,
    })
}
// Word stores one shared separator in dPr and the arguments in sibling e
// elements. Delimiters inside nested expressions belong to that expression.
fn fence(out: &mut String, parts: &[Node<'_, '_>]) -> Option<()> {
    let left = parts.first()?.text().unwrap_or_default();
    let right = parts.last()?.text().unwrap_or_default();
    if left.chars().count() > 1 || right.chars().count() > 1 {
        return None;
    }
    let body = &parts[1..parts.len() - 1];
    let items;
    let body = if body.len() == 1
        && name(body[0]) == "mrow"
        && body[0]
            .children()
            .any(|c| c.attribute("separator") == Some("true"))
    {
        items = body[0]
            .children()
            .filter(Node::is_element)
            .collect::<Vec<_>>();
        &items[..]
    } else {
        body
    };
    let is_sep = |n: &Node<'_, '_>| n.attribute("separator") == Some("true");
    let mut markers = body.iter().filter(|n| is_sep(n));
    write!(out, r#"<m:d><m:dPr><m:begChr m:val="{}"/>"#, escape(left)).unwrap();
    // Mixed separators cannot share a sepChr. Leave them inline.
    let shared = if let Some(sep) = markers.next()
        && markers.all(|other| other.text() == sep.text())
    {
        write!(
            out,
            r#"<m:sepChr m:val="{}"/>"#,
            escape(sep.text().unwrap_or_default())
        )
        .unwrap();
        true
    } else {
        false
    };
    write!(
        out,
        r#"<m:endChr m:val="{}"/><m:grow/></m:dPr>"#,
        escape(right)
    )
    .unwrap();
    for arg in body.split(|n| shared && is_sep(n)) {
        out.push_str("<m:e>");
        sequence(out, arg)?;
        out.push_str("</m:e>");
    }
    out.push_str("</m:d>");
    Some(())
}

fn enclosure(out: &mut String, n: Node<'_, '_>) -> Option<()> {
    let notation = n.attribute("notation")?;
    out.push_str("<m:borderBox>");
    if notation != "box" {
        out.push_str(r#"<m:borderBoxPr><m:hideTop/><m:hideBot/><m:hideLeft/><m:hideRight/>"#);
        for line in notation.split_whitespace() {
            out.push_str(match line {
                "updiagonalstrike" => "<m:strikeBLTR/>",
                "downdiagonalstrike" => "<m:strikeTLBR/>",
                _ => return None,
            });
        }
        out.push_str("</m:borderBoxPr>");
    }
    out.push_str("<m:e>");
    let parts: Vec<_> = n.children().filter(Node::is_element).collect();
    sequence(out, &parts)?;
    out.push_str("</m:e></m:borderBox>");
    Some(())
}

fn element(out: &mut String, n: Node<'_, '_>) -> Option<()> {
    let parts: Vec<_> = n.children().filter(Node::is_element).collect();
    let (tag, fields): (&str, &[&str]) = match name(n) {
        "mrow"
            if parts.len() > 2
                && parts[0].attribute("form") == Some("prefix")
                && parts.last()?.attribute("form") == Some("postfix")
                && parts[0].attribute("stretchy") == Some("true") =>
        {
            return fence(out, &parts);
        }
        "math" | "mrow" | "mstyle" | "mtd" => return sequence(out, &parts),
        "menclose" => return enclosure(out, n),
        "mphantom" => {
            out.push_str(r#"<m:phant><m:phantPr><m:show m:val="0"/></m:phantPr><m:e>"#);
            sequence(out, &parts)?;
            out.push_str("</m:e></m:phant>");
            return Some(());
        }
        "mtable" => return matrix(out, n, &parts),
        "mn" | "mi" | "mo" | "mtext" | "mspace" => {
            literal(out, n);
            return Some(());
        }
        "mover" | "munder"
            if parts.len() == 2
                && name(parts[1]) == "mo"
                && matches!(parts[1].text(), Some("⏞" | "⏟" | "⏜" | "⏝" | "⎴" | "⎵")) =>
        {
            let (pos, base) = if name(n) == "mover" {
                ("top", "bot")
            } else {
                ("bot", "top")
            };
            write!(out, r#"<m:groupChr><m:groupChrPr><m:chr m:val="{}"/><m:pos m:val="{pos}"/><m:vertJc m:val="{base}"/></m:groupChrPr><m:e>"#,parts[1].text()?).unwrap();
            element(out, parts[0])?;
            out.push_str("</m:e></m:groupChr>");
            return Some(());
        }
        "mover" | "munder"
            if parts.len() == 2
                && parts[1].attribute("accent") == Some("true")
                && parts[1].text() == Some("_") =>
        {
            let position = if name(n) == "mover" { "top" } else { "bot" };
            write!(
                out,
                r#"<m:bar><m:barPr><m:pos m:val="{position}"/></m:barPr><m:e>"#
            )
            .unwrap();
            element(out, parts[0])?;
            out.push_str("</m:e></m:bar>");
            return Some(());
        }
        "mover" if parts.len() == 2 && parts[1].attribute("accent") == Some("true") => {
            let mark = accent(parts[1].text()?)?;
            write!(
                out,
                r#"<m:acc><m:accPr><m:chr m:val="{mark}"/></m:accPr><m:e>"#
            )
            .unwrap();
            element(out, parts[0])?;
            out.push_str("</m:e></m:acc>");
            return Some(());
        }
        "msqrt" => {
            out.push_str(r#"<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>"#);
            sequence(out, &parts)?;
            out.push_str("</m:e></m:rad>");
            return Some(());
        }
        "mroot" if parts.len() == 2 => {
            out.push_str("<m:rad><m:deg>");
            element(out, parts[1])?;
            out.push_str("</m:deg><m:e>");
            element(out, parts[0])?;
            out.push_str("</m:e></m:rad>");
            return Some(());
        }
        "mfrac" => ("f", &["num", "den"]),
        "msub" => ("sSub", &["e", "sub"]),
        "msup" => ("sSup", &["e", "sup"]),
        "msubsup" => ("sSubSup", &["e", "sub", "sup"]),
        "munderover" if parts.len() == 3 => {
            out.push_str("<m:limUpp><m:e><m:limLow><m:e>");
            element(out, parts[0])?;
            out.push_str("</m:e><m:lim>");
            element(out, parts[1])?;
            out.push_str("</m:lim></m:limLow></m:e><m:lim>");
            element(out, parts[2])?;
            out.push_str("</m:lim></m:limUpp>");
            return Some(());
        }
        "munder" => ("limLow", &["e", "lim"]),
        "mover" => ("limUpp", &["e", "lim"]),
        _ => return None,
    };
    if parts.len() != fields.len() {
        return None;
    }
    write!(out, "<m:{tag}>").unwrap();
    if tag == "f" && n.attribute("linethickness") == Some("0") {
        out.push_str(r#"<m:fPr><m:type m:val="noBar"/></m:fPr>"#);
    }
    for (part, field) in parts.into_iter().zip(fields) {
        write!(out, "<m:{field}>").unwrap();
        element(out, part)?;
        write!(out, "</m:{field}>").unwrap();
    }
    write!(out, "</m:{tag}>").unwrap();
    Some(())
}

pub(crate) fn word(tex: &str, display: bool) -> Option<String> {
    word_with_control(tex, display, None)
}

// Only the DOCX revision writer supplies control markup, never the TeX input.
pub(crate) fn word_with_control(tex: &str, display: bool, control: Option<&str>) -> Option<String> {
    super::convert(tex, display, |root| {
        const NS: &str = r#"xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math""#;
        let mut out = if display {
            format!(
                r#"<m:oMathPara {NS}><m:oMathParaPr><m:jc m:val="center"/></m:oMathParaPr><m:oMath>"#
            )
        } else {
            format!("<m:oMath {NS}>")
        };
        if let Some(change) = control {
            write!(
                out,
                "<m:box><m:boxPr><m:ctrlPr>{change}</m:ctrlPr></m:boxPr><m:e>"
            )
            .unwrap();
        }
        element(&mut out, root)?;
        if control.is_some() {
            out.push_str("</m:e></m:box>");
        }
        out.push_str("</m:oMath>");
        if display {
            out.push_str("</m:oMathPara>");
        }
        Some(out)
    })
}
