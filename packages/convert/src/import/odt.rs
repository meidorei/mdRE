//! OpenDocument Text reader. Both named and automatic styles are consulted.
use super::{
    archive::{Archive, resolve},
    attr, check_len, child, children, descendant, equations, invalid, markdown as md, tag, text,
    xml,
};
use crate::model::{
    Alignment, Cell, Delimiter, Length, MAX_CELLS, MAX_COLUMNS, Number, Picture, Size,
};
use crate::model::{
    Mark, Typeface,
    typeface::{self, Rgb},
};
use roxmltree::Node;
use std::{collections::HashMap, fmt::Write, io::Result};
mod graphics;
mod page;
mod review;

#[derive(Default)]
struct Style {
    font: Typeface,
    layout: crate::model::Layout,
    parent: String,
    name: String,
    bold: bool,
    italic: bool,
    strike: bool,
    underline: bool,
    color: Option<Mark>,
    script: String,
    align: String,
    code: bool,
    break_before: bool,
    master_page: String,
    page_number: Option<u16>,
}
impl Style {
    fn extra_slots(&mut self, props: Node<'_, '_>) {
        let extra = |name| props.attribute(("urn:mdre:document:1.0", name));
        if let Some((ascii, ansi)) = extra("western-fonts")
            .filter(|s| s.len() <= 513)
            .and_then(|s| s.split_once('|'))
        {
            let first = typeface::font_name(ascii);
            let second = typeface::font_name(ansi);
            if (ascii.is_empty() || first.is_some())
                && (ansi.is_empty() || second.is_some())
                && first.as_ref().or(second.as_ref()) == self.font.fonts[0].as_ref()
            {
                self.font.fonts[0] = first;
                self.font.fonts[1] = second;
            }
        }
        if let Some(light) = extra("highlight").and_then(typeface::highlight)
            && self.color.is_none()
        {
            self.font.highlight = Some(light);
            if self.font.background() == self.font.fill {
                self.font.fill = extra("shading").and_then(Rgb::hex);
            } else {
                self.font.highlight = None;
            }
        }
    }

    fn inline(&self, mut s: String) -> String {
        if self.bold {
            s = md::wrap(&s, "**", "**");
        }
        if self.italic {
            s = md::wrap(&s, "*", "*");
        }
        if self.strike && self.color != Some(Mark::Removal) {
            s = md::wrap(&s, "~~", "~~");
        }
        if self.underline && self.color != Some(Mark::Addition) {
            s = md::wrap(&s, "<u>", "</u>");
        }
        if self.script.starts_with("super") {
            s = md::wrap(&s, "<sup>", "</sup>");
        }
        if self.script.starts_with("sub") {
            s = md::wrap(&s, "<sub>", "</sub>");
        }
        if let Some(color) = self.color {
            let (open, close) = color.html();
            s = format!("{open}{s}{close}");
        }
        if self.code && self.parent != "Source_Text" {
            s
        } else {
            self.font.wrap(s)
        }
    }
}

#[derive(Clone, Copy)]
enum ListStyle {
    Numbered(Number, u32, Delimiter),
    Bullet(&'static str),
}

// Keep the counters scoped to a block container (body, cell or footnote).
// A named continuation refers to the end of that exact list, even after
// another fragment with the same style has advanced its own counter.
#[derive(Default)]
struct Lists<'a> {
    next: HashMap<(&'a str, usize), u32>,
    named: HashMap<&'a str, u32>,
    widths: Vec<usize>,
}

fn continuing(n: Node<'_, '_>) -> bool {
    attr(n, "continue-list").is_some()
        || matches!(attr(n, "continue-numbering"), Some("true" | "1"))
}

fn is_wrapper(n: Node<'_, '_>) -> bool {
    child(n, "list").is_some() && children(n).all(|c| tag(c) == "list")
}

fn indent_children(text: &str, width: usize) -> String {
    let padding = " ".repeat(width);
    let mut out = String::new();
    for line in text.lines() {
        if !out.is_empty() {
            out.push('\n')
        }
        if !line.is_empty() {
            out.push_str(&padding);
            out.push_str(line)
        }
    }
    out
}

#[derive(Default)]
struct Styles {
    formats: HashMap<String, Style>,
    fonts: HashMap<String, String>,
    graphics: HashMap<String, graphics::Style>,
    tables: HashMap<String, crate::model::TablePosition>,
    columns: HashMap<String, (f64, f64)>,
    lists: HashMap<String, HashMap<usize, ListStyle>>,
}
impl Styles {
    fn load(&mut self, root: Node<'_, '_>) {
        for n in root.descendants().filter(|n| n.is_element()) {
            let Some(id) = attr(n, "name") else { continue };
            if tag(n) == "font-face" {
                if let Some(name) = attr(n, "font-family").and_then(typeface::font_name) {
                    self.fonts.insert(id.to_owned(), name);
                }
            } else if tag(n) == "style" {
                if let Some(g) = child(n, "graphic-properties") {
                    self.graphics
                        .insert(id.to_owned(), graphics::Style::read(g));
                    continue;
                }
                if let Some(place) = child(n, "table-properties").and_then(graphics::table_position)
                {
                    self.tables.insert(id.to_owned(), place);
                    continue;
                }
                if let Some(c) = child(n, "table-column-properties") {
                    let rel = attr(c, "rel-column-width")
                        .and_then(|s| s.strip_suffix('*'))
                        .and_then(|s| s.parse::<f64>().ok())
                        .unwrap_or_default();
                    let pts = attr(c, "column-width")
                        .and_then(crate::model::Length::parse)
                        .map_or(0., |l| l.points(432.));
                    self.columns.insert(id.to_owned(), (rel, pts));
                    continue;
                }
                let name = attr(n, "display-name")
                    .unwrap_or(id)
                    .replace("_20_", " ")
                    .to_lowercase();
                let props = child(n, "text-properties");
                let get = |key| props.and_then(|p| attr(p, key)).unwrap_or("");
                let color = Mark::shading(
                    get("background-color"),
                    !matches!(get("text-underline-style"), "" | "none"),
                    !matches!(get("text-line-through-style"), "" | "none"),
                );
                let family = |name, reference| {
                    typeface::font_name(get(name))
                        .or_else(|| self.fonts.get(get(reference)).cloned())
                };
                let western = family("font-family", "font-name");
                let mut style = Style {
                    color,
                    font: Typeface {
                        fonts: [
                            western.clone(),
                            western,
                            family("font-family-asian", "font-name-asian"),
                            family("font-family-complex", "font-name-complex"),
                        ],
                        color: Rgb::hex(get("color")),
                        size: typeface::css_size(get("font-size"))
                            .or_else(|| typeface::css_size(get("font-size-asian"))),
                        complex_size: typeface::css_size(get("font-size-complex")),
                        auto: get("use-window-font-color") == "true",
                        fill: Rgb::hex(get("background-color")).filter(|_| color.is_none()),
                        ..Typeface::default()
                    },
                    layout: child(n, "paragraph-properties")
                        .filter(|_| n.ancestors().any(|a| tag(a) == "automatic-styles"))
                        .map(super::layout::odt)
                        .unwrap_or_default(),
                    master_page: attr(n, "master-page-name").unwrap_or_default().into(),
                    page_number: child(n, "paragraph-properties")
                        .and_then(|p| attr(p, "page-number")?.parse().ok()),
                    break_before: child(n, "paragraph-properties")
                        .is_some_and(|p| attr(p, "break-before") == Some("page")),
                    parent: attr(n, "parent-style-name").unwrap_or("").into(),
                    code: attr(n, "parent-style-name") == Some("Source_Text")
                        || matches!(
                            name.as_str(),
                            "code"
                                | "source text"
                                | "source_text"
                                | "verbatim char"
                                | "source code"
                        ),
                    bold: get("font-weight") == "bold" || name == "strong emphasis",
                    italic: get("font-style") == "italic" || name == "emphasis",
                    strike: !matches!(get("text-line-through-style"), "" | "none"),
                    underline: !matches!(get("text-underline-style"), "" | "none"),
                    script: get("text-position").to_owned(),
                    align: child(n, "paragraph-properties")
                        .and_then(|p| attr(p, "text-align"))
                        .unwrap_or("")
                        .into(),
                    name,
                };
                if let Some(p) = props {
                    style.extra_slots(p);
                }
                self.formats.insert(id.to_owned(), style);
            } else if tag(n) == "list-style" {
                let mut formats = HashMap::new();
                for l in children(n) {
                    let depth = attr(l, "level").and_then(|s| s.parse().ok()).unwrap_or(1);
                    if tag(l) == "list-level-style-bullet" {
                        let marker = match attr(l, "bullet-char") {
                            Some("☒" | "☑") => "- [x]",
                            Some("☐") => "- [ ]",
                            _ => "-",
                        };
                        formats.insert(depth, ListStyle::Bullet(marker));
                        continue;
                    }
                    if tag(l) != "list-level-style-number" {
                        continue;
                    }
                    let start = attr(l, "start-value")
                        .and_then(|s| s.parse().ok())
                        .unwrap_or(1);
                    let fmt = Number::from_html(attr(l, "num-format"));
                    let delimiter = Delimiter::from_parts(
                        attr(l, "num-prefix").unwrap_or(""),
                        attr(l, "num-suffix").unwrap_or("."),
                    );
                    formats.insert(depth, ListStyle::Numbered(fmt, start, delimiter));
                }
                self.lists.insert(id.to_owned(), formats);
            }
        }
    }
    fn break_before(&self, n: Node<'_, '_>, first: bool) -> bool {
        let mut key = attr(n, "style-name").unwrap_or_default();
        for _ in 0..12 {
            let Some(style) = self.formats.get(key) else {
                break;
            };
            if style.break_before {
                // Word assigns the initial page layout with a master page
                // change on the first paragraph, even in a one-page document.
                return !first || style.master_page.is_empty();
            }
            key = &style.parent;
        }
        false
    }
    fn paragraph<'a>(&'a self, n: Node<'a, '_>) -> (&'a str, &'a str) {
        let original = attr(n, "style-name").unwrap_or("");
        let mut key = original;
        let (mut name, mut align) = ("", "");
        for _ in 0..12 {
            let Some(style) = self.formats.get(key) else {
                break;
            };
            if align.is_empty() {
                align = style.align.as_str();
            }
            if name.is_empty()
                || matches!(
                    style.name.as_str(),
                    "quotations"
                        | "preformatted text"
                        | "source code"
                        | "horizontal line"
                        | "quotation"
                        | "block text"
                        | "文本块"
                        | "figurecaption"
                        | "figure caption"
                        | "image caption"
                        | "table caption"
                        | "definition term"
                        | "definition"
                        | "definition definition"
                        | "definition term tight"
                        | "definition definition tight"
                )
            {
                name = &style.name;
            }
            key = &style.parent;
        }
        (if name.is_empty() { original } else { name }, align)
    }
}

struct Reader<'a> {
    zip: &'a Archive,
    styles: Styles,
    notes: Vec<(String, String)>,
    media: usize,
    formula_total: usize,
    anchors: HashMap<String, String>,
    review: Option<review::Changes>,
    section_starts: HashMap<roxmltree::NodeId, String>,
}

fn note_id(id: &str) -> String {
    id.strip_prefix("ftn")
        .unwrap_or(id)
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, '-' | '_'))
        .take(64)
        .collect()
}

impl Reader<'_> {
    fn frame(
        &mut self,
        n: Node<'_, '_>,
        parent: Option<&crate::model::anchor::Anchor>,
    ) -> Result<String> {
        if let Some(object) = child(n, "object") {
            if let Some(math) = descendant(object, "math") {
                return Ok(equations::formula(math));
            }
            if let Some(href) = attr(object, "href") {
                let reference = resolve("content.xml", href)?;
                let part = format!("{reference}/content.xml");
                if self.zip.get(&part).is_some() {
                    let raw = self.zip.text(&part)?;
                    self.formula_total = self.formula_total.saturating_add(raw.len());
                    check_len(self.formula_total)?;
                    let doc = xml(raw)?;
                    if let Some(math) = descendant(doc.root(), "math") {
                        // Word sets display="block" on the standalone object
                        // even for a formula embedded within a sentence.
                        let inline = attr(n, "anchor-type") == Some("as-char")
                            && n.parent_element().is_some_and(|p| {
                                p.children().any(|c| {
                                    c != n
                                        && (c.is_text()
                                            && c.text().is_some_and(|t| !t.trim().is_empty())
                                            || matches!(tag(c), "span" | "frame" | "a" | "note"))
                                })
                            });
                        return Ok(equations::formula_with_layout(math, inline));
                    }
                }
            }
        }
        if let Some(img) = child(n, "image") {
            let name = child(n, "title").and_then(|n| n.text()).unwrap_or("");
            let desc = child(n, "desc")
                .and_then(|n| n.text())
                .filter(|s| !s.trim().is_empty());
            let alt = desc.unwrap_or(name);
            let title = if desc.is_some() && name != alt {
                name
            } else {
                ""
            };
            let mut info = Picture {
                alt: alt.into(),
                title: title.into(),
                size: Size {
                    width: attr(n, "width").and_then(Length::parse),
                    height: attr(n, "height").and_then(Length::parse),
                },
                ..Picture::default()
            };
            let graphic = attr(n, "style-name").and_then(|id| self.styles.graphics.get(id));
            if let Some(style) = graphic {
                style.apply(n, &mut info, parent);
            } else if parent.is_some() {
                graphics::Style::default().apply(n, &mut info, parent);
            }
            let clip = graphic.and_then(|style| style.clip);
            if let Some(href) = attr(img, "href") {
                if href.starts_with("http://") || href.starts_with("https://") {
                    return Ok(md::link(&md::escape(alt), href));
                }
                let path = resolve("content.xml", href)?;
                return md::picture_with_clip(
                    info,
                    self.zip.require(&path)?,
                    &mut self.media,
                    clip,
                );
            }
            if let Some(raw) = child(img, "binary-data") {
                use base64::{Engine, engine::general_purpose::STANDARD};
                let b64 = text(raw).split_whitespace().collect::<String>();
                let bytes = STANDARD
                    .decode(b64)
                    .map_err(|_| invalid("Invalid inline OpenDocument picture"))?;
                return md::picture_with_clip(info, &bytes, &mut self.media, clip);
            }
        }
        if let Some(body) = child(n, "text-box") {
            if children(body).all(|p| tag(p) == "p")
                && !body
                    .descendants()
                    .any(|e| matches!(tag(e), "frame" | "note"))
                && let Some(frame) = attr(n, "style-name")
                    .and_then(|id| self.styles.graphics.get(id))
                    .and_then(|g| g.textbox(n, parent))
                    .or_else(|| parent.and_then(|a| graphics::Style::default().textbox(n, Some(a))))
            {
                let mut paragraphs = Vec::new();
                for p in children(body) {
                    let mut text = self.inline(p, false)?;
                    if let Some(style) =
                        attr(p, "style-name").and_then(|s| self.styles.formats.get(s))
                        && !style.parent.is_empty()
                    {
                        text = style.inline(text);
                    }
                    paragraphs.push(text.replace("  \n", "<br>").replace('\n', " "));
                }
                return Ok(frame.wrap(&paragraphs.join("<br>")));
            }
            return self.blocks(body);
        }
        Err(invalid("Unsupported OpenDocument frame"))
    }
    fn inline(&mut self, n: Node<'_, '_>, literal: bool) -> Result<String> {
        let mut out = String::new();
        let paragraph = !literal && matches!(tag(n), "p" | "h");
        if paragraph && let Some(review) = &self.review {
            for change in &review.active {
                out.push_str(&change.open());
            }
        }
        for e in n.children() {
            if e.is_text() {
                let s = e.text().unwrap_or_default();
                if literal {
                    out.push_str(s)
                } else {
                    out.push_str(&md::escape(s))
                }
                continue;
            }
            if !e.is_element() {
                continue;
            }
            match tag(e) {
                "s" => {
                    let count = attr(e, "c")
                        .map_or(Ok(1), str::parse::<usize>)
                        .map_err(|_| invalid("Invalid space count"))?;
                    if count > 65536 {
                        return Err(invalid("Oversized whitespace in OpenDocument"));
                    }
                    out.push_str(&" ".repeat(count));
                }
                "tab" => out.push('\t'),
                "line-break" => out.push_str(if literal { "\n" } else { "  \n" }),
                "span" => {
                    let key = attr(e, "style-name").unwrap_or_default();
                    if key == "MathSource" {
                        let raw = self.inline(e, true)?;
                        if equations::is_literal(&raw) {
                            out.push_str(&raw)
                        } else {
                            out.push_str(&md::escape(&raw));
                        }
                        check_len(out.len())?;
                        continue;
                    }
                    let code = self.styles.formats.get(key).is_some_and(|s| s.code);
                    let mut s = self.inline(e, literal || code)?;
                    if !literal {
                        if code {
                            s = md::code(&s);
                        }
                        if let Some(st) = self.styles.formats.get(key) {
                            // Footnotes and links already carry this formatting
                            // in Markdown. Keep unrelated styled text intact.
                            let note = (child(e, "note").is_some()
                                || child(e, "note-ref").is_some())
                                && e.children().all(|c| {
                                    matches!(tag(c), "note" | "note-ref")
                                        || c.is_text()
                                            && c.text().is_none_or(|t| t.trim().is_empty())
                                });
                            let link = tag(n) == "a"
                                && matches!(
                                    st.name.as_str(),
                                    "hyperlink" | "internet link" | "超链接"
                                );
                            if !note && !link {
                                s = st.inline(s)
                            }
                        }
                    }
                    out.push_str(&s);
                }
                "a" => {
                    let content = self.inline(e, literal)?;
                    if content.is_empty() && self.review.is_none() {
                        continue;
                    }
                    let href = attr(e, "href").unwrap_or_default();
                    let target = self.anchors.get(href).map_or(href, String::as_str);
                    out.push_str(&md::titled_link(
                        &content,
                        target,
                        attr(e, "title").or_else(|| attr(e, "name")),
                    ));
                }
                "bookmark-ref" | "reference-ref" => {
                    let label = self.inline(e, literal)?;
                    if label.is_empty() && self.review.is_none() {
                        continue;
                    }
                    if let Some(href) =
                        attr(e, "ref-name").and_then(|name| self.anchors.get(&format!("#{name}")))
                    {
                        out.push_str(&md::link(&label, href));
                    } else {
                        out.push_str(&label);
                    }
                }
                "frame" => out.push_str(&self.independent(|reader| reader.frame(e, None))?),
                "g" => out.push_str(&self.drawing_group(e, None)?),
                "math" => out.push_str(&equations::formula(e)),
                "note" => {
                    let mut id = note_id(attr(e, "id").unwrap_or_default());
                    if id.is_empty() {
                        id = (self.notes.len() + 1).to_string()
                    }
                    if let Some(body) = child(e, "note-body") {
                        let note = self.independent(|reader| reader.blocks(body))?;
                        write!(out, "[^{id}]").unwrap();
                        self.notes.push((id, note));
                    }
                }
                "note-ref" => {
                    write!(out, "[^{}]", note_id(attr(e, "ref-name").unwrap_or(""))).unwrap()
                }
                "annotation" | "annotation-end" | "change" | "change-start" | "change-end" => {
                    if !literal {
                        self.revision(e, &mut out)?;
                    }
                }
                "bookmark" | "bookmark-start" | "bookmark-end" | "soft-page-break"
                | "tracked-changes" => (),
                _ => out.push_str(&self.inline(e, literal)?),
            }
            check_len(out.len())?;
        }
        if paragraph && let Some(review) = &self.review {
            for _ in &review.active {
                out.push_str("</span>");
            }
        }
        Ok(out)
    }

    fn table(&mut self, n: Node<'_, '_>, caption: String) -> Result<String> {
        self.table_content(n, caption, None, None)
    }

    fn table_content(
        &mut self,
        n: Node<'_, '_>,
        caption: String,
        only_removed: Option<&str>,
        whole: Option<&crate::model::Review>,
    ) -> Result<String> {
        let mut rows = Vec::new();
        let mut total = 0usize;
        let mut cell_count = 0usize;
        let mut coverage = Vec::new();
        let name = only_removed.or_else(|| attr(n, "name"));
        let mut visible = n.descendants().filter(|e| {
            only_removed.is_none()
                && tag(*e) == "table-row"
                && e.ancestors().find(|a| tag(*a) == "table") == Some(n)
        });
        let mut removed = self
            .review
            .as_mut()
            .and_then(|v| v.rows.remove(name?))
            .unwrap_or_default();
        let restoring = !removed.is_empty();
        loop {
            let (r, revision) = if let Some((rev, id)) = removed.remove(&rows.len()) {
                let row = n
                    .document()
                    .get_node(id)
                    .ok_or_else(|| invalid("Missing deleted row"))?;
                (row, Some(rev))
            } else if let Some(row) = visible.next() {
                (row, whole.cloned())
            } else {
                if !removed.is_empty() {
                    return Err(invalid("Invalid deleted row position"));
                }
                break;
            };
            let header = r
                .ancestors()
                .take_while(|a| *a != n)
                .any(|a| tag(a) == "table-header-rows");
            let repeated = repeat(r, "number-rows-repeated", 65536)?;
            if rows.len() + repeated > MAX_CELLS {
                return Err(invalid("Too many OpenDocument rows"));
            }
            if restoring && repeated != 1 {
                return Err(invalid("Repeated OpenDocument rows inside a row revision"));
            }
            let mut row = Vec::new();
            let mut mask = Vec::new();
            for cell in
                children(r).filter(|e| matches!(tag(*e), "table-cell" | "covered-table-cell"))
            {
                let count = repeat(cell, "number-columns-repeated", MAX_COLUMNS)?;
                if count + mask.len() > MAX_COLUMNS {
                    return Err(invalid("Table is too wide"));
                }
                cell_count += count * repeated;
                if cell_count > MAX_CELLS {
                    return Err(invalid("Too many OpenDocument table cells"));
                }
                let mut value = self.blocks(cell)?;
                let mut height = repeat(cell, "number-rows-spanned", MAX_CELLS)?;
                if restoring
                    && let Some(original) = review::height(cell, name, rows.len(), mask.len())
                {
                    if count != 1 || original > MAX_CELLS {
                        return Err(invalid("Invalid merged row revision"));
                    }
                    height = original;
                }
                let covered = tag(cell) == "covered-table-cell" || height == 0;
                mask.resize(mask.len() + count, covered);
                if covered {
                    if !value.is_empty() {
                        return Err(invalid("OpenDocument covered cell contains hidden content"));
                    }
                    continue;
                }
                if let Some(edit) = revision.as_ref() {
                    let mut deletion = edit.clone();
                    deletion.kind = crate::model::Change::Delete;
                    value = deletion.span(&value);
                    if row.is_empty() {
                        value.insert_str(0, &edit.span(""));
                    }
                }
                total = total.saturating_add((value.len() + 5).saturating_mul(count * repeated));
                check_len(total)?;
                let a = child(cell, "p")
                    .map(|p| self.styles.paragraph(p).1)
                    .unwrap_or_default();
                let c = Cell {
                    colspan: repeat(cell, "number-columns-spanned", MAX_COLUMNS)?,
                    rowspan: height,
                    align: Alignment::parse(a),
                    header,
                    ..Cell::new(value)
                };
                row.resize(row.len() + count, c);
            }
            if !mask.is_empty() {
                rows.resize(rows.len() + repeated, row);
                coverage.resize(coverage.len() + repeated, mask);
            }
        }
        if rows.is_empty() {
            return Ok(caption);
        }
        let mut table = crate::model::Table::layout(rows, caption)?;
        table.position = attr(n, "style-name")
            .and_then(|v| self.styles.tables.get(v))
            .copied()
            .map(Box::new);
        let mut relative = Vec::new();
        let mut absolute = Vec::new();
        for col in n.descendants().filter(|c| {
            tag(*c) == "table-column" && c.ancestors().find(|a| tag(*a) == "table") == Some(n)
        }) {
            let count = repeat(col, "number-columns-repeated", MAX_COLUMNS)?;
            if relative.len() + count > MAX_COLUMNS {
                return Err(invalid("Too many OpenDocument columns"));
            }
            let (r, a) = attr(col, "style-name")
                .and_then(|s| self.styles.columns.get(s))
                .copied()
                .unwrap_or_default();
            relative.resize(relative.len() + count, r);
            absolute.resize(absolute.len() + count, a);
        }
        table.set_widths(if relative.iter().all(|v| *v > 0.) {
            &relative
        } else {
            &absolute
        });
        // Some producers (including Pandoc) omit covered-table-cell
        // completely. In that convention every node is an origin.
        if coverage.iter().flatten().any(|&v| v) {
            for (row, mask) in table.rows.iter().zip(coverage) {
                if row
                    .iter()
                    .zip(mask)
                    .any(|(c, covered)| c.origin() == covered)
                {
                    return Err(invalid("Inconsistent OpenDocument covered cells"));
                }
            }
        }
        md::render_grid(table)
    }
    fn list<'a>(
        &mut self,
        n: Node<'a, '_>,
        depth: usize,
        inherited: &'a str,
        resume: bool,
        state: &mut Lists<'a>,
        in_quote: bool,
    ) -> Result<String> {
        let name = attr(n, "style-name").unwrap_or(inherited);
        let format = self
            .styles
            .lists
            .get(name)
            .and_then(|v| v.get(&depth).or_else(|| v.get(&1)))
            .copied()
            .unwrap_or(ListStyle::Bullet("-"));
        let mut number = match format {
            ListStyle::Numbered(_, start, _) => start,
            ListStyle::Bullet(_) => 1,
        };
        let key = (name, depth);
        let resume = continuing(n) || (resume && attr(n, "continue-numbering").is_none());
        if let Some(id) = attr(n, "continue-list") {
            number = state.named.get(id).copied().unwrap_or(number);
        } else if resume {
            number = state.next.get(&key).copied().unwrap_or(number);
        }
        let mut out = String::new();
        let mut numbered = false;
        for item in children(n).filter(|e| matches!(tag(*e), "list-item" | "list-header")) {
            let header = tag(item) == "list-header";
            // Word splits nested lists into siblings, padding each fragment
            // with a placeholder list-item per ancestor. Only real items
            // advance the sequence or replace the parent's indentation.
            let wrapper = is_wrapper(item);
            if let Some(start) = attr(item, "start-value").and_then(|s| s.parse::<u32>().ok()) {
                number = start;
            }
            let mut marker = match format {
                ListStyle::Numbered(f, _, d) => d.markdown(f, number),
                ListStyle::Bullet(b) => b.to_owned(),
            };
            let mut body = String::new();
            for block in children(item) {
                if !body.is_empty() {
                    body.push_str(if tag(block) == "list" { "\n" } else { "\n\n" });
                }
                if tag(block) == "list" {
                    body.push_str(&self.list(
                        block,
                        depth + 1,
                        name,
                        resume && wrapper,
                        state,
                        in_quote,
                    )?);
                } else {
                    body.push_str(&self.block(block, in_quote)?);
                }
                check_len(body.len())?;
            }
            if !out.is_empty() {
                out.push('\n');
            }
            if header {
                out.push_str(&body);
            } else if wrapper {
                let width = state.widths.get(depth - 1).copied().unwrap_or(2);
                out.push_str(&indent_children(&body, width));
            } else {
                if let Some(rest) = body.strip_prefix("☐ ") {
                    body = rest.to_owned();
                    marker = "- [ ]".into();
                } else if let Some(rest) =
                    body.strip_prefix("☒ ").or_else(|| body.strip_prefix("☑ "))
                {
                    body = rest.to_owned();
                    marker = "- [x]".into();
                }
                if state.widths.len() < depth {
                    state.widths.resize(depth, 2)
                }
                state.widths[depth - 1] = md::marker_width(&marker);
                out.push_str(&md::item(&marker, &body));
                number = number.saturating_add(1);
                numbered = true;
            }
            check_len(out.len())?;
        }
        if numbered {
            state.next.insert(key, number);
            if let Some(id) = attr(n, "id") {
                state.named.insert(id, number);
            }
        }
        Ok(out)
    }
    fn block(&mut self, node: Node<'_, '_>, in_quote: bool) -> Result<String> {
        let layout = attr(node, "style-name")
            .and_then(|s| self.styles.formats.get(s))
            .map(|s| s.layout)
            .unwrap_or_default();
        Ok(match tag(node) {
            "h" => {
                let level = attr(node, "outline-level")
                    .and_then(|s| s.parse().ok())
                    .unwrap_or(1usize)
                    .clamp(1, 6);
                let line = self.inline(node, false)?;
                super::layout::formatted(node, layout, Some(level as u8), line.trim())?
                    .unwrap_or_else(|| format!("{} {}", "#".repeat(level), line.trim()))
            }
            "p" => {
                let (name, _) = self.styles.paragraph(node);
                let code = matches!(name, "preformatted text" | "source code");
                let quote = !in_quote && quotation(name);
                // Word's ODT writer turns a paragraph rule into an anchored
                // drawing named "Horizontal Line 1". Ignore unrelated shapes.
                let rule = name == "horizontal line"
                    || children(node).any(|n| {
                        tag(n) == "custom-shape"
                            && attr(n, "anchor-type") == Some("as-char")
                            && attr(n, "name").is_some_and(|v| {
                                let label =
                                    v.trim_end_matches(|c: char| c.is_ascii_digit()).trim_end();
                                label.eq_ignore_ascii_case("horizontal line")
                            })
                    });
                let line = self.inline(node, code)?;
                if rule && line.trim().is_empty() && !code {
                    "---".into()
                } else if code {
                    md::fence(&line, "")
                } else if quote {
                    md::quote(&line)
                } else if let Some(value) = super::layout::formatted(node, layout, None, &line)? {
                    value
                } else {
                    md::escape_block(&line)
                }
            }
            "table" => self.table(node, String::new())?,
            "frame" => self.independent(|reader| reader.frame(node, None))?,
            "g" => self.drawing_group(node, None)?,
            "section" if attr(node, "display") == Some("none") => String::new(),
            "section" | "index-body" | "text-box" => self.blocks(node)?,
            _ => String::new(),
        })
    }
    fn blocks(&mut self, node: Node<'_, '_>) -> Result<String> {
        let mut out = String::new();
        let mut lists = Lists::default();
        let mut previous_list = false;
        let mut quoting = false;
        let mut blocks = children(node).peekable();
        while let Some(e) = blocks.next() {
            let list = tag(e) == "list";
            let name = if tag(e) == "p" {
                self.styles.paragraph(e).0
            } else {
                ""
            };
            let block = if let Some(term) = md::definition_style(name) {
                let mut parts = vec![(term, self.inline(e, false)?)];
                while let Some(term) = blocks
                    .peek()
                    .filter(|n| tag(**n) == "p")
                    .and_then(|n| md::definition_style(self.styles.paragraph(*n).0))
                {
                    parts.push((term, self.inline(blocks.next().unwrap(), false)?));
                }
                md::definitions(&parts)?
            } else if tag(e) == "p"
                && descendant(e, "image").is_some()
                && blocks.peek().is_some_and(|n| {
                    tag(*n) == "p" && md::figure_caption(self.styles.paragraph(*n).0)
                })
            {
                let picture = self.inline(e, false)?;
                let caption = self.inline(blocks.next().unwrap(), false)?;
                md::figure(&picture, &caption)?
            } else if md::table_caption(name) && blocks.peek().is_some_and(|n| tag(*n) == "table") {
                let caption = self.inline(e, false)?;
                self.table(blocks.next().unwrap(), caption)?
            } else if matches!(tag(e), "change" | "change-start" | "change-end") {
                let mut text = String::new();
                self.revision(e, &mut text)?;
                text
            } else if list {
                // A quoted list is written as quotation-style paragraphs
                // inside the list. Wrap the list once, outside its markers.
                let mut items = children(e)
                    .filter(|n| matches!(tag(*n), "list-item" | "list-header"))
                    .filter_map(|n| children(n).next())
                    .filter(|p| tag(*p) == "p")
                    .peekable();
                let quoted =
                    items.peek().is_some() && items.all(|p| quotation(self.styles.paragraph(p).0));
                let text = self.list(e, 1, "", false, &mut lists, quoted)?;
                if quoted { md::quote(&text) } else { text }
            } else {
                self.block(e, false)?
            };
            let block = if let Some(marker) = self.section_starts.get(&e.id()) {
                format!("{marker}\n\n{block}").trim_end().to_owned()
            } else if matches!(tag(e), "p" | "h")
                && self
                    .styles
                    .break_before(e, tag(node) == "text" && out.is_empty())
            {
                format!("{}\n\n{block}", crate::model::PAGE_BREAK)
                    .trim_end()
                    .to_owned()
            } else {
                block
            };
            if block.is_empty() {
                continue;
            }
            let quote = block.starts_with("> ");
            if !out.is_empty() {
                out.push_str(if quote && quoting {
                    "\n>\n"
                } else if list && previous_list && continuing(e) {
                    "\n"
                } else {
                    "\n\n"
                })
            }
            if !list {
                lists.widths.clear()
            }
            quoting = quote;
            previous_list = list;
            out.push_str(&block);
            check_len(out.len())?;
        }
        Ok(out)
    }
}

fn quotation(name: &str) -> bool {
    matches!(
        name,
        "quotation" | "quotations" | "block text" | "文本块" | "引用" | "明显引用"
    )
}

fn repeat(n: Node<'_, '_>, key: &str, max: usize) -> Result<usize> {
    attr(n, key)
        .unwrap_or("1")
        .parse()
        .ok()
        .filter(|n| (1..=max).contains(n))
        .ok_or_else(|| invalid("Invalid table repetition count"))
}

pub(super) fn read(zip: &Archive, review: bool) -> Result<String> {
    let content = xml(zip.text("content.xml")?)?;
    let body = child(content.root_element(), "body")
        .and_then(|body| child(body, "text"))
        .ok_or_else(|| invalid("Missing OpenDocument text body"))?;
    let mut styles = Styles::default();
    let style_doc = if zip.get("styles.xml").is_some() {
        let doc = xml(zip.text("styles.xml")?)?;
        styles.load(doc.root());
        Some(doc)
    } else {
        None
    };
    styles.load(content.root());
    let pages = page::read(style_doc.as_ref().map(|d| d.root()), &styles, body)?;
    let mut anchors = HashMap::new();
    let mut ids = crate::model::HeadingIds::default();
    let mut volume = 0usize;
    for heading in children(body).filter(|n| tag(*n) == "h") {
        let slug = ids.next(&text(heading));
        if slug.is_empty() || slug.len() >= 4096 {
            continue;
        }
        for b in children(heading).filter(|n| {
            matches!(
                tag(*n),
                "bookmark-start" | "bookmark" | "reference-mark-start" | "reference-mark"
            )
        }) {
            if let Some(name) = attr(b, "name") {
                volume += name.len() + slug.len();
                check_len(volume)?;
                anchors
                    .entry(format!("#{name}"))
                    .or_insert_with(|| format!("#{slug}"));
            }
        }
    }
    let mut reader = Reader {
        section_starts: pages.breaks,
        review: review
            .then(|| review::Changes::read(body, &styles))
            .transpose()?,
        anchors,
        zip,
        styles,
        notes: vec![],
        media: 0,
        formula_total: 0,
    };
    let mut out = String::new();
    let mut metadata = Vec::new();
    if zip.get("meta.xml").is_some() {
        let meta = xml(zip.text("meta.xml")?)?;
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
    metadata.extend(pages.first.metadata());
    md::metadata(&mut out, metadata.iter().map(|(k, v)| (*k, v.as_str())));
    out.push_str(&reader.blocks(body)?);
    for (name, note) in reader.notes {
        write!(
            out,
            "\n\n[^{name}]: {}",
            note.trim().replace('\n', "\n    ")
        )
        .unwrap();
        check_len(out.len())?;
    }
    Ok(out)
}
