//! Read the visible running text and layout of each body section. Only
//! explicit internal header/footer relationships may supply the content.
use super::{
    Archive, HashMap, Relationships, Styles, attr, character, child, children, fields::Fields,
    paragraph_props, tag, xml,
};
use crate::invalid;
use crate::model::{
    Alignment,
    page::{
        Band, Break, Column, Columns, MAX_COLUMNS, MAX_SECTIONS, PAGE, PAGES, Page, Running,
        Section,
    },
};
use roxmltree::{Node, NodeId};
use std::io::Result;

fn field(code: &str, label: &str) -> String {
    match code
        .split_whitespace()
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase()
        .as_str()
    {
        "PAGE" => PAGE.to_owned(),
        "NUMPAGES" => PAGES.to_owned(),
        _ => label.to_owned(),
    }
}

fn content(n: Node<'_, '_>, out: &mut String, fields: &mut Fields, styles: &Styles) -> Result<()> {
    for c in children(n) {
        match tag(c) {
            "r" if character::Format::resolve(styles, c).hidden() => (),
            "r" | "hyperlink" | "sdt" | "sdtContent" | "ins" | "moveTo" | "smartTag" => {
                content(c, out, fields, styles)?
            }
            "fldChar" | "instrText" => fields.control(c, out, field)?,
            _ if !fields.visible() => (),
            "fldSimple" => {
                let mut s = String::new();
                content(c, &mut s, &mut Fields::default(), styles)?;
                out.push_str(&field(attr(c, "instr").unwrap_or(""), &s));
            }
            "t" => out.push_str(&Band::literal(c.text().unwrap_or_default())),
            "tab" => out.push('\t'),
            "br" | "cr" => out.push(' '),
            _ => (),
        }
    }
    Ok(())
}
fn band(zip: &Archive, styles: &Styles, target: &str, kind: &str) -> Result<Band> {
    let doc = xml(zip.text(target)?)?;
    let root = doc.root_element();
    if tag(root) != if kind == "header" { "hdr" } else { "ftr" } {
        return Ok(Band::default());
    }
    let mut result = Band::default();
    for p in root.descendants().filter(|p| {
        tag(*p) == "p"
            && !p
                .ancestors()
                .any(|a| matches!(tag(a), "del" | "moveFrom" | "txbxContent" | "Fallback"))
    }) {
        let mut s = String::new();
        content(p, &mut s, &mut Fields::default(), styles)?;
        if s.trim().is_empty() {
            continue;
        }
        if result.text.is_empty() {
            result.align =
                Alignment::parse(paragraph_props(styles, p).layout.align.unwrap_or_default());
        } else {
            result.text.push(' ');
        }
        result.text.push_str(&s);
        if result.text.len() > 65536 {
            return Err(invalid("Word header or footer exceeds the text limit"));
        }
    }
    Ok(result)
}

#[derive(Default)]
pub(super) struct Pages {
    pub first: Page,
    pub breaks: HashMap<NodeId, String>,
}

fn layout(
    section: Node<'_, '_>,
    main: Running,
    first: Option<Running>,
    even: Option<Running>,
) -> Page {
    let get = |node, key| attr(node, key)?.parse::<i32>().ok();
    let size = child(section, "pgSz").and_then(|s| Some([get(s, "w")?, get(s, "h")?]));
    let m = child(section, "pgMar");
    let margins = m.and_then(|p| {
        Some([
            get(p, "top")?,
            get(p, "right")?,
            get(p, "bottom")?,
            get(p, "left")?,
        ])
    });
    let distances = m.and_then(|p| Some([get(p, "header")?, get(p, "footer")?]));
    let number = child(section, "pgNumType");
    let columns = child(section, "cols").and_then(|cols| {
        let rule = matches!(attr(cols, "sep"), Some("true" | "1" | "on"));
        if matches!(attr(cols, "equalWidth"), Some("0" | "false" | "off")) {
            let tracks = children(cols)
                .filter(|c| tag(*c) == "col")
                .take(MAX_COLUMNS + 1)
                .map(|c| {
                    Some(Column {
                        width: get(c, "w")?,
                        after: get(c, "space").unwrap_or(0),
                    })
                })
                .collect::<Option<Vec<_>>>()?;
            return Some(Columns::custom(tracks, rule));
        }
        Some(Columns::equal(
            attr(cols, "num")?.parse().ok()?,
            get(cols, "space").unwrap_or(720),
            rule,
        ))
    });
    Page {
        start: number.and_then(|n| attr(n, "start")?.parse().ok()),
        numbering: number
            .and_then(|n| attr(n, "fmt"))
            .map(crate::model::Number::from_word),
        size,
        margins,
        distances,
        columns,
        main,
        first,
        even,
    }
    .normalize()
}

pub(super) fn read(
    zip: &Archive,
    rels: &Relationships,
    styles: &Styles,
    body: Node<'_, '_>,
) -> Result<Pages> {
    let settings = super::part_of(rels, "settings", "word/settings.xml");
    let even = if zip.get(&settings).is_some() {
        let config = xml(zip.text(&settings)?)?;
        super::enabled(config.root_element(), "evenAndOddHeaders")
    } else {
        false
    };
    // Section properties live at the END of the section. A missing
    // relationship means "same as previous"; an explicit empty part clears
    // the old value. Do not open parts for disabled cover or verso variants.
    let mut targets = [[None; 2]; 3];
    let mut cache = HashMap::new();
    let mut pages = Pages::default();
    let mut previous = None;
    let mut size = 0;
    let sections = children(body)
        .filter(|n| tag(*n) == "p")
        .filter_map(|p| Some((Some(p.id()), child(child(p, "pPr")?, "sectPr")?)))
        .chain(child(body, "sectPr").map(|s| (None, s)));
    for (index, (end, section)) in sections.enumerate() {
        if index >= MAX_SECTIONS {
            return Err(invalid("Too many Word document sections"));
        }
        for n in children(section) {
            let (k, kind) = match tag(n) {
                "headerReference" => (0, "header"),
                "footerReference" => (1, "footer"),
                _ => continue,
            };
            let v = match attr(n, "type").unwrap_or("default") {
                "default" => 0,
                "first" => 1,
                "even" => 2,
                _ => continue,
            };
            targets[v][k] = attr(n, "id")
                .and_then(|id| rels.get(id))
                .filter(|rel| !rel.external && rel.kind == kind)
                .map(|rel| rel.target.as_str());
        }
        let mut running = |v: usize| -> Result<Running> {
            let mut get = |k: usize, kind: &'static str| -> Result<Band> {
                let Some(target) = targets[v][k] else {
                    return Ok(Band::default());
                };
                let value = match cache.entry((kind, target)) {
                    std::collections::hash_map::Entry::Occupied(item) => item.into_mut(),
                    std::collections::hash_map::Entry::Vacant(item) => {
                        item.insert(band(zip, styles, target, kind)?)
                    }
                };
                size += value.text.len();
                if size > 4 * 1024 * 1024 {
                    return Err(invalid("Word running text exceeds the limit"));
                }
                Ok(value.clone())
            };
            Ok(Running {
                header: get(0, "header")?,
                footer: get(1, "footer")?,
            })
        };
        let page = layout(
            section,
            running(0)?,
            super::enabled(section, "titlePg")
                .then(|| running(1))
                .transpose()?,
            even.then(|| running(2)).transpose()?,
        );
        if let Some(id) = previous {
            let start = child(section, "type")
                .and_then(|c| attr(c, "val"))
                .and_then(Break::parse)
                .unwrap_or_default();
            pages.breaks.insert(id, Section { start, page }.html());
        } else {
            pages.first = page;
        }
        previous = end;
    }
    if let Some(id) = previous {
        // The trailing sectPr is optional. Preserve the last boundary.
        pages.breaks.insert(id, crate::model::PAGE_BREAK.to_owned());
    }
    Ok(pages)
}
