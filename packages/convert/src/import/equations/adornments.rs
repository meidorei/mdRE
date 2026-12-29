//! Recover the semantic distinction between a script and an annotation.
//! Word and MathML producers use both a grouping character and a nested
//! limit for the same brace. A second script on the same side is invalid TeX.
use super::{Node, atom, attr, child, children, concat, delimit, render, script};

fn group(mark: &str) -> Option<&'static str> {
    Some(match mark {
        "⏞" => "overbrace",
        "⏟" => "underbrace",
        "⏜" => "overparen",
        "⏝" => "underparen",
        "⎴" => "overbracket",
        "⎵" => "underbracket",
        _ => return None,
    })
}

pub(super) fn stacked(base: String, mark: String, above: bool) -> String {
    if let Some(cmd) = group(&mark) {
        return format!(r"\{cmd}{{{base}}}");
    }
    if mark.is_empty() {
        return base;
    }
    let side = if above { "^" } else { "_" };
    if base.starts_with(r"\operatorname{") && base.ends_with('}') && !base.contains(r"\limits") {
        return format!(r"{base}\limits{side}{{{mark}}}");
    }
    if matches!(
        base.as_str(),
        r"\sum"
            | r"\prod"
            | r"\coprod"
            | r"\lim"
            | r"\limsup"
            | r"\liminf"
            | r"\max"
            | r"\min"
            | r"\inf"
            | r"\sup"
            | r"\int"
            | r"\oint"
    ) || [
        r"\overbrace{",
        r"\underbrace{",
        r"\overparen{",
        r"\underparen{",
        r"\overbracket{",
        r"\underbracket{",
    ]
    .iter()
    .any(|cmd| base.starts_with(cmd) && !base.contains(&format!("}}{side}{{")))
        || (base.contains(r"\limits_{") && above && !base.contains("}^{"))
    {
        return format!("{base}{side}{{{mark}}}");
    }
    if above && matches!(base.as_str(), r"\to" | r"\leftarrow") {
        let dir = if base == r"\to" { "right" } else { "left" };
        return format!(r"\x{dir}arrow{{{mark}}}");
    }
    let cmd = if above { "overset" } else { "underset" };
    format!(r"\{cmd}{{{mark}}}{{{base}}}")
}

pub(super) fn group_char(n: Node<'_, '_>, base: String) -> String {
    let prop = |key| {
        child(n, "groupChrPr")
            .and_then(|pr| child(pr, key))
            .and_then(|c| attr(c, "val"))
    };
    let above = prop("pos") == Some("top");
    let mark = prop("chr").unwrap_or(if above { "⏞" } else { "⏟" });
    // Word's ODT reader turns a labelled arrow into groupChr. When
    // vertJc points to the arrow, its argument is the label, not the base.
    if matches!(mark, "→" | "←") {
        if above == (prop("vertJc") != Some("bot")) {
            return stacked(atom(mark), base, !above);
        }
        if above {
            let direction = if mark == "→" { "right" } else { "left" };
            return format!(r"\over{direction}arrow{{{base}}}");
        }
    }
    stacked(base, atom(mark), above)
}

pub(super) fn border(n: Node<'_, '_>, body: String) -> String {
    let on = |key| {
        child(n, "borderBoxPr")
            .and_then(|pr| child(pr, key))
            .is_some_and(|c| !matches!(attr(c, "val"), Some("0" | "false" | "off")))
    };
    let up = on("strikeBLTR");
    let down = on("strikeTLBR");
    let hide = ["hideTop", "hideBot", "hideLeft", "hideRight"]
        .iter()
        .all(|k| on(k));
    enclosed(body, !hide, up, down)
}

pub(super) fn enclosed(mut body: String, boxed: bool, up: bool, down: bool) -> String {
    let crossing = match (up, down) {
        (true, true) => "xcancel",
        (true, false) => "cancel",
        (false, true) => "bcancel",
        _ => "",
    };
    if !crossing.is_empty() {
        body = format!(r"\{crossing}{{{body}}}");
    }
    if boxed {
        format!(r"\boxed{{{body}}}")
    } else {
        body
    }
}

pub(super) fn word_fence(n: Node<'_, '_>, view: super::View) -> String {
    let prop = |name| {
        child(n, "dPr")
            .and_then(|p| child(p, name))
            .and_then(|v| attr(v, "val"))
    };
    let sep = prop("sepChr").unwrap_or("|");
    let sep = match sep {
        "" => String::new(),
        "|" | "‖" | "[" | "]" | "(" | ")" | "{" | "}" | "⟨" | "⟩" | "⌈" | "⌉" | "⌊" | "⌋" =>
        {
            format!(r"\middle{}", atom(sep))
        }
        _ if sep.chars().count() == 1 => atom(sep),
        _ => String::from("|"),
    };
    let body = concat(
        children(n)
            .filter(|c| c.has_tag_name("e"))
            .map(|e| render(e, view))
            .enumerate()
            .flat_map(|(i, s)| [if i == 0 { String::new() } else { sep.clone() }, s]),
    );
    delimit(
        prop("begChr").unwrap_or("("),
        body,
        prop("endChr").unwrap_or(")"),
    )
}

pub(super) fn scripts(base: String, sub: String, sup: String) -> String {
    let value = match base.as_str() {
        "" | "\u{200b}" => String::from("{}"),
        _ if base.chars().count() == 1
            || base.starts_with(r"\left")
            || base.starts_with(r"\begin{") =>
        {
            base
        }
        _ if built_up(&base) => format!("{{{base}}}"),
        _ => base,
    };
    format!("{value}{}{}", script("_", sub), script("^", sup))
}

fn built_up(base: &str) -> bool {
    let mut depth = 0usize;
    // Keep multi-term bases grouped. Operators inside a fraction, a root
    // or an accent belong to that command's argument.
    for c in base.chars() {
        match c {
            '{' => depth += 1,
            '}' => depth = depth.saturating_sub(1),
            '+' | '-' | '=' | '^' | '_' | '*' | '/' if depth == 0 => return true,
            _ => (),
        }
    }
    false
}
