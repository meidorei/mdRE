//! Follow the master pages selected by the body. In ODF the header/footer bounding boxes
//! occupy part of the body margins used by Word and RTF.
use super::{Styles, attr, child, children, tag};
use crate::invalid;
use crate::model::{
    Alignment,
    page::{
        Band, Break, Column, Columns, MAX_COLUMNS, MAX_SECTIONS, PAGE, PAGES, Page, Running,
        Section, distance,
    },
};
use roxmltree::{Node, NodeId};
use std::{collections::HashMap, io::Result};

fn columns(c: Node<'_, '_>, width: i32) -> Option<Columns> {
    let count = attr(c, "column-count")?.parse::<u8>().ok()?;
    let gap = attr(c, "column-gap").and_then(distance);
    let rule = child(c, "column-sep").is_some_and(|line| attr(line, "style") != Some("none"));
    let mut raw = vec![];
    let mut total = 0.;
    for item in children(c).filter(|n| tag(*n) == "column") {
        let weight = attr(item, "rel-width")?
            .strip_suffix('*')?
            .parse::<f64>()
            .ok()?;
        if !weight.is_finite() || weight <= 0. || weight > 1e9 || raw.len() >= MAX_COLUMNS {
            return None;
        }
        total += weight;
        let indent = |key| attr(item, key).map_or(Some(0), distance);
        raw.push((total, indent("start-indent")?, indent("end-indent")?));
    }
    if raw.is_empty() {
        return Some(Columns::equal(count, gap.unwrap_or(720), rule));
    }
    if raw.len() != usize::from(count) {
        return None;
    }
    // ODF 1.3 §§17.12–13 and 19.235. Each width includes that column's
    // indents. The two adjacent indents together form one actual gap.
    let fallback = if raw.iter().all(|&(_, start, end)| start == 0 && end == 0) {
        gap.unwrap_or(0)
    } else {
        0
    };
    let width = width - fallback * (i32::from(count) - 1);
    let mut tracks: Vec<Column> = Vec::new();
    let mut previous = 0;
    for (cumulative, start, end) in raw {
        let edge = (cumulative * f64::from(width) / total).round() as i32;
        if let Some(col) = tracks.last_mut() {
            col.after += start;
        }
        tracks.push(Column {
            width: edge - previous - start - end,
            after: end + fallback,
        });
        previous = edge;
    }
    Some(Columns::custom(tracks, rule))
}

fn content(p: Node<'_, '_>, out: &mut String) {
    for n in p.children() {
        if n.is_text() {
            out.push_str(&Band::literal(n.text().unwrap_or_default()));
            continue;
        }
        match tag(n) {
            "span" | "a" => content(n, out),
            "page-number" => out.push_str(PAGE),
            "page-count" => out.push_str(PAGES),
            "tab" => out.push('\t'),
            "s" | "line-break" => out.push(' '),
            _ => (),
        }
    }
}

fn band(master: Node<'_, '_>, kind: &str, styles: &Styles) -> Band {
    let mut result = Band::default();
    if let Some(container) = child(master, kind).filter(|n| attr(*n, "display") != Some("false")) {
        for p in container.descendants().filter(|p| {
            tag(*p) == "p"
                && !p
                    .ancestors()
                    .any(|n| matches!(tag(n), "annotation" | "text-box"))
        }) {
            let mut line = String::new();
            content(p, &mut line);
            if line.trim().is_empty() {
                continue;
            }
            if result.text.is_empty() {
                result.align = Alignment::parse(styles.paragraph(p).1);
            } else {
                result.text.push(' ');
            }
            result.text.push_str(&line);
        }
    }
    result
}

fn read_master(master: Node<'_, '_>, layout: Option<Node<'_, '_>>, styles: &Styles) -> Page {
    let main = Running {
        header: band(master, "header", styles),
        footer: band(master, "footer", styles),
    };
    let variant = |header: &str, footer: &str| {
        let present = |key| {
            child(master, key).is_some_and(|n| !matches!(attr(n, "display"), Some("false" | "0")))
        };
        (present(header) || present(footer)).then(|| Running {
            header: if present(header) {
                band(master, header, styles)
            } else {
                main.header.clone()
            },
            footer: if present(footer) {
                band(master, footer, styles)
            } else {
                main.footer.clone()
            },
        })
    };
    let mut page = Page {
        first: variant("header-first", "footer-first"),
        even: variant("header-left", "footer-left"),
        main,
        ..Page::default()
    };
    if let Some(layout) = layout
        && let Some(props) = child(layout, "page-layout-properties")
    {
        let get = |key| attr(props, key).and_then(distance);
        page.start = attr(props, "first-page-number").and_then(|s| s.parse().ok());
        page.numbering =
            attr(props, "num-format").map(|s| crate::model::Number::from_html(Some(s)));
        page.size = get("page-width")
            .zip(get("page-height"))
            .map(|(w, h)| [w, h]);
        let height = |kind| {
            children(layout)
                .find(|n| tag(*n) == kind)
                .and_then(|s| child(s, "header-footer-properties"))
                .and_then(|p| attr(p, "min-height").or_else(|| attr(p, "height")))
                .and_then(distance)
                .unwrap_or_default()
        };
        let margin = |key| get(key).or_else(|| get("margin"));
        if let (Some(t), Some(r), Some(b), Some(l)) = (
            margin("margin-top"),
            margin("margin-right"),
            margin("margin-bottom"),
            margin("margin-left"),
        ) {
            let head = height("header-style");
            let foot = height("footer-style");
            page.margins = Some([t + head, r, b + foot, l]);
            if head > 0 || foot > 0 {
                page.distances = Some([t, b]);
            }
        }
        if let Some(c) = child(props, "columns") {
            page = page.normalize();
            page.columns = columns(c, page.area(0).width as i32);
        }
    }
    page.normalize()
}

#[derive(Default)]
pub(super) struct Pages {
    pub first: Page,
    pub breaks: HashMap<NodeId, String>,
}

// Resolve only master pages actually used in the text. Reading unused
// templates could introduce headers from a different part of the source.
pub(super) fn read(
    root: Option<Node<'_, '_>>,
    styles: &Styles,
    body: Node<'_, '_>,
) -> Result<Pages> {
    let mut pages = Pages::default();
    let mut masters = HashMap::new();
    let mut layouts = HashMap::new();
    let mut default = None;
    if let Some(root) = root {
        for n in root.descendants().filter(Node::is_element) {
            if tag(n) == "master-page" {
                let name = attr(n, "name").unwrap_or_default();
                default.get_or_insert(name);
                masters.insert(name, n);
            } else if tag(n) == "page-layout"
                && let Some(name) = attr(n, "name")
            {
                layouts.insert(name, n);
            }
        }
    }
    let mut used = HashMap::new();
    let mut previous = default;
    let mut total = 0;
    let blocks =
        children(body).filter(|n| matches!(tag(*n), "p" | "h" | "table" | "list" | "section"));
    for (i, n) in blocks.enumerate() {
        let mut style = attr(n, "style-name").unwrap_or_default();
        let (mut name, mut restart) = (None, None);
        for _ in 0..12 {
            let Some(item) = styles.formats.get(style) else {
                break;
            };
            if !item.master_page.is_empty() && name.is_none() {
                name = Some(item.master_page.as_str());
            }
            restart = restart.or(item.page_number.filter(|&n| n <= 32767));
            style = &item.parent;
        }
        if i > 0 {
            // A number on a normal paragraph does not start a page.
            // Honor it at a real page boundary or a master-page switch.
            let switched = name != previous && name.is_some_and(|v| masters.contains_key(v));
            if !switched && (restart.is_none() || !styles.break_before(n, false)) {
                continue;
            }
        }
        let selected = name.filter(|v| masters.contains_key(v)).or(previous);
        let mut page = if let Some(name) = selected
            && let Some(master) = masters.get(name).copied()
        {
            used.entry(name)
                .or_insert_with(|| {
                    let layout = attr(master, "page-layout-name")
                        .and_then(|key| layouts.get(key))
                        .copied();
                    read_master(master, layout, styles)
                })
                .clone()
        } else {
            Page::default()
        };
        if let Some(value) = restart {
            page.start = Some(value);
        }
        if i == 0 {
            pages.first = page;
        } else {
            if pages.breaks.len() + 1 >= MAX_SECTIONS {
                return Err(invalid("Too many OpenDocument sections"));
            }
            let marker = Section {
                start: Break::Next,
                page,
            }
            .html();
            total += marker.len();
            if total > 4 * 1024 * 1024 {
                return Err(invalid("OpenDocument page settings exceed the limit"));
            }
            pages.breaks.insert(n.id(), marker);
        }
        previous = selected;
    }
    Ok(pages)
}
