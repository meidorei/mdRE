//! Emit the same Office Math objects as DOCX. Word consumes the editable
//! destination and skips its alternate representation. A reader without
//! Office Math support still sees the original TeX in the fallback group.
use super::literal;
use crate::math;
use roxmltree::{Document, Node};
use std::fmt::Write;

fn value<'a>(node: Node<'a, '_>) -> Option<&'a str> {
    node.attributes()
        .find(|a| a.name() == "val")
        .map(|a| a.value())
}

fn run(out: &mut String, n: Node<'_, '_>) -> Option<()> {
    // Without an explicit math italic style Word coalesces variables
    // into the preceding upright function (e.g. "sin" and "x").
    let mut style = r"\msty2";
    // Word can carry mscr across sibling groups and even separate
    // equations. Explicitly reset the alphabet after e.g. a script A.
    let mut script = r"\mscr0";
    let mut text = None;
    for part in n.children().filter(Node::is_element) {
        if part.has_tag_name("t") {
            text = Some(part.text().unwrap_or_default());
            continue;
        }
        if !part.has_tag_name("rPr") {
            return None;
        }
        for prop in part.children().filter(Node::is_element) {
            match prop.tag_name().name() {
                "nor" => style = r"\mnor",
                "sty" => {
                    style = match value(prop)? {
                        "p" => r"\msty0",
                        // Word also uses the run's character properties
                        // for Unicode, in particular Greek identifiers.
                        "b" => r"\msty1\b",
                        "i" => r"\msty2",
                        "bi" => r"\msty3\b\i",
                        _ => return None,
                    }
                }
                "scr" => {
                    script = match value(prop)? {
                        "script" => r"\mscr1",
                        "fraktur" => r"\mscr2",
                        "double-struck" => r"\mscr3",
                        "sans-serif" => r"\mscr4",
                        "monospace" => r"\mscr5",
                        _ => return None,
                    }
                }
                _ => return None,
            }
        }
    }
    write!(out, r"{{\mr{script}{style} ").unwrap();
    literal(out, text?);
    out.push('}');
    Some(())
}

// Only the internal OMML vocabulary produced by math::word can become
// control words. Character data, including delimiters, is always escaped.
fn object(out: &mut String, n: Node<'_, '_>) -> Option<()> {
    let tag = n.tag_name().name();
    match tag {
        "r" => return run(out, n),
        "oMath" | "oMathPara" => write!(out, r"{{\*\m{tag} ").unwrap(),
        "oMathParaPr" | "nary" | "naryPr" | "m" | "mPr" | "mcs" | "mc" | "mcPr" | "mr" | "d"
        | "bar" | "barPr" | "fPr" | "dPr" | "acc" | "accPr" | "rad" | "radPr" | "f" | "sSub"
        | "sSup" | "sSubSup" | "limLow" | "limUpp" | "e" | "num" | "den" | "sub" | "sup"
        | "deg" | "lim" | "groupChr" | "groupChrPr" | "borderBox" | "borderBoxPr" | "phant"
        | "phantPr" => write!(out, r"{{\m{tag}").unwrap(),
        "jc" => out.push_str(r"{\mjc2"),
        "grow" | "plcHide" | "degHide" | "subHide" | "supHide" | "show" | "hideTop" | "hideBot"
        | "hideLeft" | "hideRight" | "strikeBLTR" | "strikeTLBR" => {
            let state = if value(n) == Some("0") { "off" } else { "on" };
            write!(out, r"{{\m{tag} {state}").unwrap();
        }
        "chr" | "begChr" | "endChr" | "sepChr" | "limLoc" | "baseJc" | "mcJc" | "count" | "pos"
        | "vertJc" | "type" => {
            write!(out, r"{{\m{tag} ").unwrap();
            literal(out, value(n)?);
        }
        _ => return None,
    }
    for item in n.children().filter(Node::is_element) {
        object(out, item)?;
    }
    out.push('}');
    Some(())
}

pub(super) fn write(out: &mut String, tex: &str, display: bool) {
    let fallback = math::literal(tex, display);
    let start = out.len();
    let supported = math::word(tex, display).and_then(|xml| {
        let doc = Document::parse(&xml).ok()?;
        out.push_str(r"{\mmath");
        object(out, doc.root_element())
    });
    if supported.is_some() {
        out.push_str(r"{\mmathPict ");
        literal(out, &fallback);
        out.push_str("}}");
    } else {
        out.truncate(start);
        out.push_str(r"{\cs10 ");
        literal(out, &fallback);
        out.push('}');
    }
}
