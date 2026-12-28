//! Office Open XML reader. Follow part relationships rather than relying on
//! a particular exporter’s resource names or style IDs.
use super::{
    archive::{Archive, resolve},
    attr, check_len, child, children, descendant, equations, invalid, markdown as md, tag, xml,
};
use crate::model::{Alignment, Cell, Change, Delimiter, MAX_CELLS, MAX_COLUMNS, Number, Review};
use roxmltree::Node;
use std::{
    collections::{HashMap, HashSet},
    fmt::Write,
    io::Result,
};

mod character;
mod fields;
mod page;
mod picture;
mod review;
mod table;
mod theme;
use review::{Comments, change, paragraph_change};

fn val<'a>(n: Node<'a, '_>, name: &str) -> Option<&'a str> {
    child(n, name).and_then(|v| attr(v, "val"))
}
fn enabled(n: Node<'_, '_>, name: &str) -> bool {
    child(n, name).is_some_and(|e| !matches!(attr(e, "val"), Some("0" | "false" | "off")))
}
#[derive(Debug)]
struct Relationship {
    target: String,
    kind: String,
    external: bool,
}
type Relationships = HashMap<String, Relationship>;

fn relationships(zip: &Archive, part: &str) -> Result<Relationships> {
    let path = if part.is_empty() {
        "_rels/.rels".to_owned()
    } else if let Some((folder, file)) = part.rsplit_once('/') {
        format!("{folder}/_rels/{file}.rels")
    } else {
        format!("_rels/{part}.rels")
    };
    let mut rels = HashMap::new();
    if zip.get(&path).is_none() {
        return Ok(rels);
    }
    let doc = xml(zip.text(&path)?)?;
    for n in children(doc.root_element()).filter(|n| tag(*n) == "Relationship") {
        let id = attr(n, "Id").ok_or_else(|| invalid("Missing relationship ID"))?;
        let kind = attr(n, "Type")
            .unwrap_or("")
            .rsplit('/')
            .next()
            .unwrap_or("");
        let target = attr(n, "Target").ok_or_else(|| invalid("Missing relationship target"))?;
        let external = attr(n, "TargetMode") == Some("External") || kind == "hyperlink";
        let target = if external {
            target.to_owned()
        } else {
            resolve(part, target)?
        };
        if rels
            .insert(
                id.to_owned(),
                Relationship {
                    target,
                    kind: kind.to_owned(),
                    external,
                },
            )
            .is_some()
        {
            return Err(invalid("Duplicate document relationship ID"));
        }
    }
    Ok(rels)
}
fn part_of(rels: &Relationships, kind: &str, default: &str) -> String {
    rels.values()
        .find(|r| !r.external && r.kind == kind)
        .map_or_else(|| default.to_owned(), |r| r.target.clone())
}

#[derive(Clone, Default)]
struct Level {
    start: u32,
    format: Option<Number>,
    bullet: String,
}
fn level(node: Node<'_, '_>) -> Level {
    let format = match val(node, "numFmt") {
        Some("bullet" | "none") => None,
        Some(value) => Some(Number::from_word(value)),
        _ => Some(Number::Decimal),
    };
    let start = val(node, "start").and_then(|n| n.parse().ok()).unwrap_or(1);
    let bullet = val(node, "lvlText").unwrap_or("").to_owned();
    Level {
        start,
        format,
        bullet,
    }
}

#[derive(Default)]
struct Numbering {
    widths: [usize; 9],
    defs: HashMap<(u32, usize), Level>,
    ids: HashMap<u32, u32>,
    starts: HashMap<(u32, usize), u32>,
    overrides: HashMap<(u32, usize), Level>,
    current: HashMap<(u32, usize), u32>,
}

impl Numbering {
    fn load(&mut self, zip: &Archive, path: &str) -> Result<()> {
        if zip.get(path).is_none() {
            return Ok(());
        }
        let root = xml(zip.text(path)?)?;
        for n in children(root.root_element()) {
            if tag(n) == "abstractNum" {
                let Some(id) = attr(n, "abstractNumId").and_then(|s| s.parse().ok()) else {
                    continue;
                };
                for l in children(n).filter(|n| tag(*n) == "lvl") {
                    let depth = attr(l, "ilvl").and_then(|s| s.parse().ok()).unwrap_or(0);
                    self.defs.insert((id, depth), level(l));
                }
            } else if tag(n) == "num" {
                let Some(id) = attr(n, "numId").and_then(|s| s.parse().ok()) else {
                    continue;
                };
                if let Some(template) = val(n, "abstractNumId").and_then(|s| s.parse().ok()) {
                    self.ids.insert(id, template);
                }
                for l in children(n).filter(|n| tag(*n) == "lvlOverride") {
                    let depth = attr(l, "ilvl").and_then(|s| s.parse().ok()).unwrap_or(0);
                    if let Some(start) = val(l, "startOverride").and_then(|s| s.parse().ok()) {
                        self.starts.insert((id, depth), start);
                    }
                    if let Some(sub) = child(l, "lvl") {
                        self.overrides.insert((id, depth), level(sub));
                    }
                }
            }
        }
        Ok(())
    }
    fn marker(&mut self, id: u32, depth: usize) -> String {
        let key = (id, depth);
        let template = self.ids.get(&id).copied().unwrap_or(id);
        let Some(level) = self
            .overrides
            .get(&key)
            .or_else(|| self.defs.get(&(template, depth)))
            .or_else(|| self.defs.get(&(template, 0)))
        else {
            return "-".into();
        };
        if let Some(fmt) = level.format {
            for deeper in depth + 1..=8 {
                self.current.remove(&(id, deeper));
            }
            let n = self
                .current
                .entry(key)
                .or_insert_with(|| self.starts.get(&key).copied().unwrap_or(level.start));
            let prefix = if level.bullet.starts_with('(') {
                "("
            } else {
                ""
            };
            let suffix = if level.bullet.ends_with(')') {
                ")"
            } else {
                "."
            };
            let marker = Delimiter::from_parts(prefix, suffix).markdown(fmt, *n);
            *n = n.saturating_add(1);
            marker
        } else {
            match level.bullet.as_str() {
                "☐" | "\u{f0a8}" => "- [ ]",
                "☒" | "☑" | "\u{f0fe}" => "- [x]",
                _ => "-",
            }
            .into()
        }
    }
}

#[derive(Default, Clone)]
struct Style {
    name: String,
    character: character::Format,
    rich_body: bool,
    layout: crate::model::Layout,
    outline: Option<usize>,
    list: Option<(u32, usize)>,
    parent: String,
}
fn list_id(props: Node<'_, '_>) -> Option<(u32, usize)> {
    let p = child(props, "numPr")?;
    let id = val(p, "numId")?.parse().ok()?;
    let depth = val(p, "ilvl")
        .and_then(|s| s.parse().ok())
        .unwrap_or(0usize)
        .min(8);
    Some((id, depth))
}
struct Styles {
    entries: HashMap<String, Style>,
    theme: theme::Theme,
    defaults: character::Format,
}

impl Styles {
    fn get(&self, id: &str) -> Option<&Style> {
        self.entries.get(id)
    }
}

fn styles(zip: &Archive, rels: &Relationships) -> Result<Styles> {
    let path = &part_of(rels, "styles", "word/styles.xml");
    let mut map = Styles {
        entries: HashMap::new(),
        theme: theme::Theme::read(zip, rels)?,
        defaults: character::Format::default(),
    };
    if zip.get(path).is_none() {
        return Ok(map);
    }
    let doc = xml(zip.text(path)?)?;
    if let Some(props) = child(doc.root_element(), "docDefaults")
        .and_then(|p| child(p, "rPrDefault"))
        .and_then(|p| child(p, "rPr"))
    {
        map.defaults = character::Format::read(props, &map.theme);
    }
    for node in children(doc.root_element()).filter(|n| tag(*n) == "style") {
        let Some(key) = attr(node, "styleId") else {
            continue;
        };
        let name = val(node, "name")
            .unwrap_or(key)
            .to_lowercase()
            .replace([' ', '_'], "");
        let parent = val(node, "basedOn").unwrap_or_default().to_owned();
        let p = child(node, "pPr");
        let outline = p
            .and_then(|p| val(p, "outlineLvl"))
            .and_then(|s| s.parse().ok());
        let mut layout = crate::model::Layout::default();
        if let Some(props) = p
            && !matches!(
                name.as_str(),
                "normal" | "bodytext" | "firstparagraph" | "compact" | "title" | "正文"
            )
            && outline.is_none()
            && !name.starts_with("heading")
        {
            layout = super::layout::word(layout, props);
        }
        let style = Style {
            rich_body: attr(node, "type") == Some("paragraph")
                && (matches!(attr(node, "customStyle"), Some("1" | "true" | "on"))
                    || matches!(attr(node, "default"), Some("1" | "true" | "on"))
                    || matches!(
                        name.as_str(),
                        "normal" | "正文" | "bodytext" | "firstparagraph" | "compact"
                    ))
                && outline.is_none()
                && !name.starts_with("heading")
                && !matches!(
                    name.as_str(),
                    "title" | "definitionterm" | "imagecaption" | "tablecaption" | "sourcecode"
                ),
            character: child(node, "rPr")
                .map(|p| character::Format::read(p, &map.theme))
                .unwrap_or_default(),
            layout,
            name,
            outline,
            list: p.and_then(list_id),
            parent,
        };
        if attr(node, "type") == Some("paragraph")
            && matches!(attr(node, "default"), Some("1" | "true" | "on"))
        {
            map.entries.insert(String::new(), style.clone());
        }
        map.entries.insert(key.to_owned(), style);
    }
    Ok(map)
}

struct Reader<'a> {
    zip: &'a Archive,
    rels: Relationships,
    styles: Styles,
    numbering: Numbering,
    media: usize,
    svg_parts: HashMap<String, bool>,
    anchors: HashMap<String, String>,
    review: bool,
    comments: Comments,
    references: HashSet<String>,
    note_bookmarks: HashMap<String, String>,
    row_mirrors: HashSet<roxmltree::NodeId>,
}

struct ParagraphProps {
    name: String,
    layout: crate::model::Layout,
    heading: Option<usize>,
    number: Option<(u32, usize)>,
}

fn paragraph_props(styles: &Styles, p: Node<'_, '_>) -> ParagraphProps {
    paragraph_settings(styles, child(p, "pPr"))
}
fn paragraph_settings(styles: &Styles, props: Option<Node<'_, '_>>) -> ParagraphProps {
    let style_id = props.and_then(|p| val(p, "pStyle")).unwrap_or("");
    let mut style = styles.get(style_id);
    let name = style
        .map_or(style_id, |v| v.name.as_str())
        .to_ascii_lowercase();
    let mut number = props.and_then(list_id);
    let mut outline = props
        .and_then(|p| val(p, "outlineLvl"))
        .and_then(|s| s.parse().ok());
    let mut layout = crate::model::Layout::default();
    for _ in 0..12 {
        let Some(s) = style else { break };
        if layout.is_empty() {
            layout = s.layout;
        }
        number = number.or(s.list);
        outline = outline.or(s.outline);
        style = if s.parent.is_empty() {
            None
        } else {
            styles.get(&s.parent)
        };
    }
    let heading = outline
        .filter(|v| *v < 9)
        .map(|v| v + 1)
        .or_else(|| name.strip_prefix("heading").and_then(|n| n.parse().ok()))
        .or_else(|| (name == "title").then_some(1));
    ParagraphProps {
        layout: props.map_or(layout, |p| super::layout::word(layout, p)),
        name,
        number,
        heading,
    }
}

fn run_text(n: Node<'_, '_>, styles: &Styles) -> String {
    fn collect(text: &mut String, e: Node<'_, '_>, styles: &Styles) {
        match tag(e) {
            "del" | "moveFrom" | "rPr" | "pPr" | "sdtPr" => (),
            "r" if character::Format::resolve(styles, e).hidden() => (),
            "AlternateContent" => {
                if let Some(part) = child(e, "Choice").or_else(|| child(e, "Fallback")) {
                    collect(text, part, styles);
                }
            }
            "t" => text.push_str(e.text().unwrap_or_default()),
            "tab" => text.push('\t'),
            "cr" | "br" => text.push('\n'),
            "noBreakHyphen" => text.push('\u{2011}'),
            _ => {
                for node in children(e) {
                    collect(text, node, styles);
                }
            }
        }
    }
    let mut text = String::new();
    collect(&mut text, n, styles);
    text
}

impl Reader<'_> {
    fn drawing(&mut self, n: Node<'_, '_>) -> Result<String> {
        self.drawing_part(n, None)
    }

    fn drawing_part(
        &mut self,
        n: Node<'_, '_>,
        parent: Option<&picture::Coordinates>,
    ) -> Result<String> {
        // A group has its own coordinate space. Do not assign the outer
        // anchor to the first child and silently drop all its siblings.
        if let Some(group) = n
            .descendants()
            .find(|v| matches!(tag(*v), "wgp" | "grpSp" | "group" | "txbxContent"))
            .filter(|v| tag(*v) != "txbxContent")
        {
            let axes = picture::Coordinates::new(n, group, parent);
            let mut out = String::new();
            for item in children(group).filter(|v| {
                matches!(
                    tag(*v),
                    "wsp" | "shape" | "rect" | "image" | "pic" | "grpSp" | "wgp" | "group"
                )
            }) {
                if !item
                    .descendants()
                    .any(|v| matches!(tag(v), "txbxContent" | "blip" | "imagedata"))
                {
                    continue;
                }
                let text = self.drawing_part(item, axes.as_ref())?;
                if !text.is_empty() {
                    if axes.is_none() && !out.is_empty() {
                        out.push_str("<br>");
                    }
                    out.push_str(&text);
                    check_len(out.len())?;
                }
            }
            if !out.is_empty() {
                if let Some(coords) = axes {
                    return Ok(coords.group.wrap(&out));
                }
                return Ok(out);
            }
        }
        if let Some(body) = descendant(n, "txbxContent") {
            if children(body).all(|c| tag(c) == "p")
                && !body.descendants().any(|c| {
                    matches!(
                        tag(c),
                        "drawing" | "pict" | "footnoteReference" | "endnoteReference"
                    )
                })
                && let Some(frame) = picture::textbox(n, body, parent)
            {
                let mut paragraphs = Vec::new();
                for p in children(body) {
                    paragraphs.push(self.inline(p)?.replace("  \n", "<br>").replace('\n', " "));
                }
                return Ok(frame.wrap(&paragraphs.join("<br>")));
            }
            return self.blocks(body);
        }
        if descendant(n, "rect").is_some_and(|r| matches!(attr(r, "hr"), Some("t" | "true" | "1")))
        {
            return Ok("---".into());
        }
        // Word adds a PNG preview to an SVG when saving. Prefer the
        // original vector only when it is internal and passes our static
        // image checks. Cache that choice by part, not relationship ID
        // (footnotes and the main document have different ID spaces).
        let svg = descendant(n, "svgBlip").and_then(|b| attr(b, "embed"));
        let preview = descendant(n, "blip")
            .and_then(|b| attr(b, "embed").or_else(|| attr(b, "link")))
            .or_else(|| {
                descendant(n, "imagedata").and_then(|n| attr(n, "id").or_else(|| attr(n, "relid")))
            });
        let id = if preview.is_some() {
            svg.filter(|id| {
                let Some(rel) = self
                    .rels
                    .get(*id)
                    .filter(|r| !r.external && r.kind == "image")
                else {
                    return false;
                };
                *self.svg_parts.entry(rel.target.clone()).or_insert_with(|| {
                    self.zip
                        .get(&rel.target)
                        .is_some_and(|data| matches!(crate::image_extension(data), Ok("svg")))
                })
            })
            .or(preview)
        } else {
            svg
        };
        let info = picture::read(n, parent);
        let alt = info.alt.as_str();
        let Some(id) = id else {
            let text = run_text(n, &self.styles);
            if text.is_empty() && alt.is_empty() {
                return Err(invalid("Unsupported Word drawing without text or picture"));
            }
            return Ok(md::escape(if text.is_empty() { alt } else { &text }));
        };
        let rel = self
            .rels
            .get(id)
            .ok_or_else(|| invalid("Missing Word picture relationship"))?;
        if rel.external {
            return Ok(md::link(
                &md::escape(if alt.is_empty() { "image" } else { alt }),
                &rel.target,
            ));
        }
        if rel.kind != "image" {
            return Err(invalid("Expected an embedded Word picture"));
        }
        md::picture(info, self.zip.require(&rel.target)?, &mut self.media)
    }

    fn run<'a, 'd: 'a>(
        &mut self,
        n: Node<'a, 'd>,
        parts: impl Iterator<Item = Node<'a, 'd>>,
    ) -> Result<String> {
        let format = character::Format::resolve(&self.styles, n);
        if format.hidden() {
            return Ok(String::new());
        }
        if format.math {
            let raw = run_text(n, &self.styles);
            if equations::is_literal(&raw) {
                return Ok(raw);
            }
        }
        let code = format.code;
        let mut out = String::new();
        for e in parts {
            match tag(e) {
                "t" | "delText" if tag(e) == "t" || self.review => {
                    let s = e.text().unwrap_or_default();
                    if code {
                        out.push_str(&md::code(s));
                    } else {
                        out.push_str(&md::escape(s));
                    }
                }
                "tab" => out.push('\t'),
                "br" if attr(e, "type") == Some("page") => {
                    write!(out, "\n\n{}\n\n", crate::model::PAGE_BREAK).unwrap()
                }
                "cr" | "br" => out.push_str("  \n"),
                "noBreakHyphen" => out.push('\u{2011}'),
                "drawing" | "pict" => out.push_str(&self.drawing(e)?),
                "footnoteReference" | "endnoteReference" => {
                    if let Some(id) = attr(e, "id").and_then(|s| s.parse::<u32>().ok()) {
                        let prefix = if tag(e) == "endnoteReference" {
                            "end"
                        } else {
                            ""
                        };
                        self.references.insert(format!("{prefix}{id}"));
                        write!(out, "[^{prefix}{id}]").unwrap();
                    }
                }
                "commentReference" if self.review => out.push_str(&self.comments.point(e)),
                "AlternateContent" => {
                    if let Some(part) = child(e, "Choice").or_else(|| child(e, "Fallback")) {
                        out.push_str(&self.inline(part)?)
                    }
                }
                _ => {}
            }
            check_len(out.len())?;
        }
        let text = format.format(out);
        if self.review
            && !text.is_empty()
            && let Some(rev) = format.tracked(&self.styles, n)
        {
            return Ok(rev.span(&text));
        }
        Ok(text)
    }

    fn inline(&mut self, n: Node<'_, '_>) -> Result<String> {
        let mut out = String::new();
        let mut fields = fields::Fields::default();
        let mut emphasis = character::Emphasis::default();
        let mut nodes = children(n).peekable();
        while let Some(e) = nodes.next() {
            let plain = tag(e) == "r" && character::plain(e, self.review);
            if !plain {
                if !self.review
                    && matches!(
                        tag(e),
                        "del" | "moveFrom" | "commentRangeStart" | "commentRangeEnd"
                    )
                {
                    continue;
                }
                emphasis.flush(&mut out);
            }
            match tag(e) {
                "r" if children(e)
                    .any(|p| matches!(tag(p), "fldChar" | "instrText" | "delInstrText")) =>
                {
                    for part in children(e) {
                        if matches!(tag(part), "fldChar" | "instrText" | "delInstrText") {
                            fields.control(part, &mut out, |code, label| {
                                fields::link(code, label, &self.anchors, &self.note_bookmarks)
                            })?;
                        } else if fields.visible() && tag(part) != "rPr" {
                            out.push_str(&self.run(e, std::iter::once(part))?);
                        }
                    }
                }
                _ if !fields.visible() => continue,
                // Word frequently splits text at proofing marks, bookmarks
                // and language boundaries. Wrapping each piece separately
                // would produce literal Markdown like **foo****bar**.
                "r" if plain => {
                    let format = character::Format::resolve(&self.styles, e);
                    if format.hidden() {
                        continue;
                    }
                    let mut text = String::new();
                    character::append(&mut text, e);
                    while let Some(next) = nodes.peek().copied() {
                        if matches!(
                            tag(next),
                            "bookmarkStart" | "bookmarkEnd" | "proofErr" | "permStart" | "permEnd"
                        ) {
                            nodes.next();
                            continue;
                        }
                        if tag(next) != "r"
                            || !character::plain(next, self.review)
                            || character::Format::resolve(&self.styles, next) != format
                        {
                            break;
                        }
                        character::append(&mut text, nodes.next().unwrap());
                        check_len(text.len())?;
                    }
                    if format.math && equations::is_literal(&text) {
                        emphasis.flush(&mut out);
                        out.push_str(&text);
                    } else if !text.is_empty() {
                        let body = if format.code {
                            md::code(&text)
                        } else {
                            md::escape(&text)
                        };
                        emphasis.push(&mut out, format, body);
                    }
                }
                "r" => out.push_str(&self.run(e, children(e))?),
                "fldSimple" => {
                    let label = self.inline(e)?;
                    out.push_str(&fields::link(
                        attr(e, "instr").unwrap_or_default(),
                        &label,
                        &self.anchors,
                        &self.note_bookmarks,
                    ));
                }
                "hyperlink" => {
                    let label = self.inline(e)?;
                    if label.is_empty() && !self.review {
                        // A hyperlink can surround the entire deleted range.
                        // Its target and tooltip are part of the deletion.
                        continue;
                    }
                    let title = attr(e, "tooltip");
                    if let Some(rel) = attr(e, "id").and_then(|id| self.rels.get(id)) {
                        out.push_str(&md::titled_link(&label, &rel.target, title));
                    } else if let Some(name) = attr(e, "anchor") {
                        let fragment = self.anchors.get(name).map_or(name, String::as_str);
                        out.push_str(&md::titled_link(&label, &format!("#{fragment}"), title));
                    } else {
                        out.push_str(&label)
                    }
                }
                "oMath" | "oMathPara" => out.push_str(&review::equation(e, self.review)),
                "commentRangeStart" if self.review => out.push_str(&self.comments.start(e)),
                "commentRangeEnd" if self.review => out.push_str(&self.comments.end(e)),
                "del" | "moveFrom" | "ins" | "moveTo" if self.review => {
                    let kind = if matches!(tag(e), "ins" | "moveTo") {
                        Change::Insert
                    } else {
                        Change::Delete
                    };
                    let body = self.inline(e)?;
                    if self.row_mirrors.remove(&e.id()) {
                        out.push_str(&body);
                    } else if !body.is_empty() {
                        out.push_str(&change(e, kind).span(&body));
                    }
                }
                "sdt" | "sdtContent" | "smartTag" | "ins" | "moveTo" | "customXml" | "dir"
                | "bdo" => out.push_str(&self.inline(e)?),
                "drawing" | "pict" => out.push_str(&self.drawing(e)?),
                _ => {}
            }
            check_len(out.len())?;
        }
        emphasis.flush(&mut out);
        check_len(out.len())?;
        Ok(out)
    }

    fn table(&mut self, table: Node<'_, '_>, mut caption: String) -> Result<String> {
        fn width(s: Option<&str>, default: usize) -> Result<usize> {
            let count = s
                .map(str::parse::<usize>)
                .transpose()
                .map_err(|_| invalid("Invalid Word cell width"))?
                .unwrap_or(default);
            if count > MAX_COLUMNS {
                return Err(invalid("Unsupported Word table width"));
            }
            Ok(count)
        }
        if caption.is_empty()
            && let Some(title) = child(table, "tblPr").and_then(|p| val(p, "tblCaption"))
        {
            caption = md::escape(title);
        }
        let mut rows: Vec<Vec<Cell<String>>> = Vec::new();
        // A continuation must begin at the same grid column as its origin
        // and cover exactly the same width, even after several rows.
        let mut previous: HashMap<usize, (usize, usize)> = HashMap::new();
        let mut visible = Vec::new();
        let mut total = 0usize;
        let parent_mirrors = std::mem::take(&mut self.row_mirrors);
        for row in children(table).filter(|n| tag(*n) == "tr") {
            let props = child(row, "trPr");
            let deleted = props.and_then(|p| child(p, "del"));
            // Resolve vertical merges on the complete grid before removing
            // rows. Do not even read their text, images or notes in final mode.
            let keep = self.review || deleted.is_none();
            visible.push(keep);
            let mut revision = if self.review {
                deleted
                    .or_else(|| props.and_then(|p| child(p, "ins")))
                    .map(|n| {
                        self.row_mirrors = review::row_mirrors(row, n);
                        change(
                            n,
                            if tag(n) == "del" {
                                Change::RowDelete
                            } else {
                                Change::RowInsert
                            },
                        )
                    })
            } else {
                None
            };
            let header = props.is_some_and(|p| enabled(p, "tblHeader"));
            let mut x = width(props.and_then(|p| val(p, "gridBefore")), 0)?;
            let mut cells = vec![
                Cell {
                    header,
                    ..Cell::new(String::new())
                };
                x
            ];
            let mut current = HashMap::new();
            for node in children(row).filter(|n| tag(*n) == "tc") {
                let props = child(node, "tcPr");
                if keep && !self.review && props.is_some_and(|p| child(p, "cellDel").is_some()) {
                    continue;
                }
                let span = width(props.and_then(|p| val(p, "gridSpan")), 1)?;
                if span == 0 || span + x > MAX_COLUMNS {
                    return Err(invalid("Invalid Word table width"));
                }
                let merge = props
                    .and_then(|p| child(p, "vMerge"))
                    .map(|m| attr(m, "val").unwrap_or("continue"));
                let mut value = if keep {
                    self.blocks(node)?
                } else {
                    String::new()
                };
                if merge != Some("continue")
                    && let Some(marker) = revision.take()
                {
                    value.insert_str(0, &marker.span(""));
                }
                if merge == Some("continue") {
                    let (y, i) = *previous
                        .get(&x)
                        .ok_or_else(|| invalid("Orphaned Word table continuation"))?;
                    let origin = &mut rows[y][i];
                    if origin.colspan != span {
                        return Err(invalid("Inconsistent Word table span"));
                    }
                    if !value.is_empty() {
                        if !origin.body.is_empty() {
                            origin.body.push('\n');
                        }
                        origin.body.push_str(&value);
                        check_len(origin.body.len())?;
                    }
                    origin.rowspan += 1;
                    current.insert(x, (y, i));
                } else {
                    if merge == Some("restart") {
                        current.insert(x, (rows.len(), cells.len()));
                    } else if merge.is_some() {
                        return Err(invalid("Unknown Word table merge"));
                    }
                    let a = child(node, "p")
                        .and_then(|p| child(p, "pPr"))
                        .and_then(|p| val(p, "jc"))
                        .unwrap_or_default();
                    cells.push(Cell {
                        align: Alignment::parse(a),
                        header,
                        colspan: span,
                        ..Cell::new(value)
                    });
                }
                x += span;
            }
            let after = width(props.and_then(|p| val(p, "gridAfter")), 0)?;
            if x + after > MAX_COLUMNS {
                return Err(invalid("Invalid Word table width"));
            }
            cells.resize(
                cells.len() + after,
                Cell {
                    header,
                    ..Cell::new(String::new())
                },
            );
            total += x + after;
            if total > MAX_CELLS || rows.len() >= MAX_CELLS {
                return Err(invalid("Too many Word table cells"));
            }
            rows.push(cells);
            previous = current;
        }
        self.row_mirrors = parent_mirrors;
        if !visible.iter().any(|&keep| keep) {
            return Ok(caption);
        }
        let mut grid = crate::model::Table::layout(rows, caption)?;
        grid.position = child(table, "tblPr")
            .and_then(table::position)
            .map(Box::new);
        if visible.contains(&false) {
            grid.retain_rows(&crate::model::RowMap::new(visible));
        }
        if let Some(cols) = child(table, "tblGrid") {
            let widths: Vec<_> = children(cols)
                .filter(|c| tag(*c) == "gridCol")
                .take(MAX_COLUMNS + 1)
                .map(|col| {
                    attr(col, "w")
                        .and_then(|s| s.parse::<u32>().ok())
                        .map_or(0., f64::from)
                })
                .collect();
            grid.set_widths(&widths);
            if let Some(p) = &mut grid.position
                && p.width.is_none()
                && widths.len() == grid.columns.len()
                && widths.iter().all(|&v| v > 0.)
            {
                let total = widths.iter().sum::<f64>() as usize;
                p.width = (total <= 31680).then_some(total);
            }
        }
        md::render_grid(grid)
    }

    fn paragraph_style<'a>(&'a self, p: Node<'a, '_>) -> &'a str {
        if tag(p) != "p" {
            return "";
        }
        let id = child(p, "pPr")
            .and_then(|pr| val(pr, "pStyle"))
            .unwrap_or_default();
        self.styles.get(id).map_or(id, |s| s.name.as_str())
    }

    fn paragraph(&mut self, p: Node<'_, '_>, mut text: String) -> Result<(String, bool)> {
        let ParagraphProps {
            layout,
            name,
            number,
            heading,
        } = paragraph_props(&self.styles, p);
        let quote = matches!(
            name.as_str(),
            "quote"
                | "intensequote"
                | "blocktext"
                | "quotations"
                | "quotation"
                | "引用"
                | "明显引用"
                | "文本块"
        );
        if self.review
            && !quote
            && number.is_none()
            && !text.trim().is_empty()
            && let Some(delta) = child(p, "pPr").and_then(|pr| child(pr, "pPrChange"))
            && let Some(previous) = child(delta, "pPr")
        {
            let old = paragraph_settings(&self.styles, Some(previous));
            if old.layout != layout && old.heading == heading && old.number == number {
                text.push_str(
                    &change(delta, Change::ParagraphFormat(Box::new(old.layout))).span(""),
                );
            }
        }
        let s = text.trim();
        if let Some(level) = heading {
            if let Some(value) =
                super::layout::formatted(p, layout, Some(level.clamp(1, 6) as u8), s)?
            {
                return Ok((value, false));
            }
            return Ok((format!("{} {s}", "#".repeat(level.clamp(1, 6))), false));
        }
        if let Some((id, depth)) = number.filter(|(id, _)| *id != 0) {
            let marker = self.numbering.marker(id, depth);
            self.numbering.widths[depth] = md::marker_width(&marker);
            let width: usize = self.numbering.widths[..depth]
                .iter()
                .map(|n| (*n).max(2))
                .sum();
            let prefix = " ".repeat(width);
            let body = if let Some(rest) = s.strip_prefix("☒ ").or_else(|| s.strip_prefix("☑ "))
            {
                format!("[x] {rest}")
            } else if let Some(rest) = s.strip_prefix("☐ ") {
                format!("[ ] {rest}")
            } else {
                s.to_owned()
            };
            let line = md::item(&marker, &body).replace('\n', &format!("\n{prefix}"));
            let item = format!("{prefix}{line}");
            return Ok((if quote { md::quote(&item) } else { item }, true));
        }
        if !quote && let Some(value) = super::layout::formatted(p, layout, None, s)? {
            return Ok((value, false));
        }
        let s = if s == "---" && descendant(p, "rect").is_some() {
            s.into()
        } else {
            md::escape_block(s)
        };
        if quote {
            return Ok((md::quote(&s), false));
        }
        if s.is_empty() && descendant(p, "pBdr").is_some() {
            return Ok(("---".into(), false));
        }
        Ok((s, false))
    }

    fn blocks(&mut self, node: Node<'_, '_>) -> Result<String> {
        self.section_blocks(node, &HashMap::new())
    }

    fn section_blocks(
        &mut self,
        node: Node<'_, '_>,
        breaks: &HashMap<roxmltree::NodeId, String>,
    ) -> Result<String> {
        let mut out = String::new();
        let mut numbered = false;
        let mut quoting = false;
        let mut blocks = children(node).peekable();
        while let Some(block) = blocks.next() {
            let mut last = block;
            let (mut s, mut is_list) = match tag(block) {
                "p" if md::definition_style(self.paragraph_style(block)).is_some() => {
                    let mut parts = vec![(
                        md::definition_style(self.paragraph_style(block)).unwrap(),
                        self.inline(block)?,
                    )];
                    while !breaks.contains_key(&last.id())
                        && let Some(term) = blocks
                            .peek()
                            .and_then(|n| md::definition_style(self.paragraph_style(*n)))
                    {
                        last = blocks.next().unwrap();
                        parts.push((term, self.inline(last)?));
                    }
                    (md::definitions(&parts)?, false)
                }
                "p" if (descendant(block, "drawing").is_some()
                    || descendant(block, "pict").is_some())
                    && !breaks.contains_key(&block.id())
                    && blocks
                        .peek()
                        .is_some_and(|n| md::figure_caption(self.paragraph_style(*n))) =>
                {
                    let figure = self.inline(block)?;
                    last = blocks.next().unwrap();
                    let caption = self.inline(last)?;
                    (md::figure(&figure, &caption)?, false)
                }
                "p" if md::table_caption(self.paragraph_style(block))
                    && !breaks.contains_key(&block.id())
                    && blocks.peek().is_some_and(|n| tag(*n) == "tbl") =>
                {
                    let caption = self.inline(block)?;
                    (self.table(blocks.next().unwrap(), caption)?, false)
                }
                "p" => {
                    let code = character::is_code(self.paragraph_style(block))
                        && !(self.review
                            && block.descendants().any(|e| {
                                matches!(
                                    tag(e),
                                    "ins"
                                        | "del"
                                        | "moveFrom"
                                        | "moveTo"
                                        | "rPrChange"
                                        | "pPrChange"
                                        | "commentRangeStart"
                                        | "commentReference"
                                        | "commentRangeEnd"
                                )
                            }));
                    let mut text = if code {
                        run_text(block, &self.styles)
                    } else {
                        self.inline(block)?
                    };
                    while !breaks.contains_key(&last.id())
                        && let Some((kind, revision)) = paragraph_change(last)
                    {
                        if self.review {
                            if blocks.peek().is_some_and(|p| tag(*p) == "p") {
                                text.push_str(&change(revision, kind).span(""));
                            }
                            break;
                        }
                        if kind != Change::ParagraphDelete
                            || !blocks.peek().is_some_and(|p| tag(*p) == "p")
                        {
                            break;
                        }
                        last = blocks.next().unwrap();
                        if code {
                            text.push_str(&run_text(last, &self.styles));
                        } else {
                            text.push_str(&self.inline(last)?);
                        }
                        check_len(text.len())?;
                    }
                    let (s, is_list) = if code {
                        (md::fence(&text, ""), false)
                    } else {
                        self.paragraph(block, text)?
                    };
                    if child(block, "pPr").is_some_and(|p| enabled(p, "pageBreakBefore")) {
                        (format!("{}\n\n{s}", crate::model::PAGE_BREAK), is_list)
                    } else {
                        (s, is_list)
                    }
                }
                "tbl" => (self.table(block, String::new())?, false),
                "sdt" | "sdtContent" | "customXml" | "ins" | "moveTo" => {
                    (self.blocks(block)?, false)
                }
                "oMath" | "oMathPara" => (review::equation(block, self.review), false),
                "altChunk" => return Err(invalid("Embedded Word subdocuments are not supported")),
                _ => continue,
            };
            if let Some(marker) = breaks.get(&last.id()) {
                if !s.is_empty() {
                    s.push_str("\n\n");
                }
                s.push_str(marker);
                is_list = false;
            }
            if s.is_empty() {
                continue;
            }
            let quote = s.starts_with("> ");
            if !out.is_empty() {
                out.push_str(if numbered && is_list && quote == quoting {
                    "\n"
                } else if quote && quoting {
                    "\n>\n"
                } else {
                    "\n\n"
                });
            }
            quoting = quote;
            out.push_str(&s);
            check_len(out.len())?;
            numbered = is_list;
        }
        Ok(out)
    }
}

pub(super) fn read(zip: &Archive, review: bool) -> Result<String> {
    let root_rels = relationships(zip, "")?;
    let path = part_of(&root_rels, "officeDocument", "word/document.xml");
    let doc = xml(zip.text(&path)?)?;
    let body =
        child(doc.root_element(), "body").ok_or_else(|| invalid("Missing Word document body"))?;
    let rels = relationships(zip, &path)?;
    let mut numbering = Numbering::default();
    numbering.load(zip, &part_of(&rels, "numbering", "word/numbering.xml"))?;
    let styles = styles(zip, &rels)?;
    let mut anchors = HashMap::new();
    let mut ids = crate::model::HeadingIds::default();
    let mut volume = 0usize;
    for p in children(body).filter(|n| tag(*n) == "p") {
        if paragraph_props(&styles, p).heading.is_none() {
            continue;
        }
        let heading = ids.next(&run_text(p, &styles));
        if heading.is_empty() || heading.len() >= 4096 {
            continue;
        }
        for b in children(p).filter(|n| tag(*n) == "bookmarkStart") {
            if let Some(id) = attr(b, "name") {
                volume += id.len() + heading.len();
                check_len(volume)?;
                anchors
                    .entry(id.to_owned())
                    .or_insert_with(|| heading.clone());
            }
        }
    }
    let notes = part_of(&rels, "footnotes", "word/footnotes.xml");
    let endnotes = part_of(&rels, "endnotes", "word/endnotes.xml");
    let comments = if review {
        Comments::read(
            zip,
            &part_of(&rels, "comments", "word/comments.xml"),
            &part_of(&rels, "commentsExtended", "word/commentsExtended.xml"),
            &styles,
        )?
    } else {
        Comments::default()
    };
    let mut reader = Reader {
        review,
        comments,
        references: HashSet::new(),
        note_bookmarks: fields::notes(body, review, &styles),
        row_mirrors: HashSet::new(),
        zip,
        rels,
        styles,
        numbering,
        media: 0,
        svg_parts: HashMap::new(),
        anchors,
    };
    let mut out = String::new();
    let core = part_of(&root_rels, "core-properties", "docProps/core.xml");
    let mut metadata = Vec::new();
    if zip.get(&core).is_some() {
        let meta = xml(zip.text(&core)?)?;
        let field = |name| {
            descendant(meta.root(), name)
                .and_then(|n| n.text())
                .unwrap_or_default()
        };
        metadata.extend([
            ("title", field("title").to_owned()),
            ("author", field("creator").to_owned()),
        ]);
    }
    let pages = page::read(zip, &reader.rels, &reader.styles, body)?;
    metadata.extend(pages.first.metadata());
    md::metadata(&mut out, metadata.iter().map(|(k, v)| (*k, v.as_str())));
    out.push_str(&reader.section_blocks(body, &pages.breaks)?);
    for (file, prefix) in [(notes, ""), (endnotes, "end")] {
        if zip.get(&file).is_none() {
            continue;
        }
        let part = xml(zip.text(&file)?)?;
        reader.rels = relationships(zip, &file)?;
        for note in children(part.root_element()) {
            if let Some(id) = attr(note, "id").and_then(|s| s.parse::<u32>().ok())
                && matches!(attr(note, "type"), None | Some("normal"))
                && reader.references.contains(&format!("{prefix}{id}"))
            {
                let content = reader.blocks(note)?;
                write!(
                    out,
                    "\n\n[^{prefix}{id}]: {}",
                    content.trim().replace('\n', "\n    ")
                )
                .unwrap();
                check_len(out.len())?;
            }
        }
    }
    Ok(out)
}
