//! Convert the complete CommonMark event stream to a format-independent model.
mod cjk;
mod extensions;
mod inline;
pub(crate) use extensions::protect_literals;

use crate::{invalid, model::*, xml};
use pulldown_cmark::{CodeBlockKind, Event, Options as Flags, Parser, Tag, TagEnd};
use std::{
    collections::{HashMap, VecDeque},
    io::{self, Result},
    ops::Range,
};

#[derive(Clone, Copy, Debug, Default)]
pub struct Options {
    pub github_alerts: bool,
    pub footnote: bool,
    pub super_sub_script: bool,
    pub fancy_lists: bool,
    pub cjk_emphasis: bool,
    pub highlight_syntax: bool,
    pub inline_diff: bool,
    pub multiline_blockquote: bool,
    pub tex_math_dollars: bool,
    pub tex_math_gfm: bool,
    pub tex_math_single_backslash: bool,
    pub tex_math_double_backslash: bool,
}

impl Options {
    /// Grammar emitted by our readers before an aligned paragraph or a
    /// complex cell is converted to inline HTML. Punctuation at the edge of
    /// marked CJK text represents real formatting in the source document.
    pub(crate) fn imported() -> Self {
        Self {
            cjk_emphasis: true,
            tex_math_dollars: true,
            footnote: true,
            ..Self::default()
        }
    }

    fn flags(&self) -> Flags {
        let mut f = Flags::ENABLE_TABLES | Flags::ENABLE_STRIKETHROUGH | Flags::ENABLE_TASKLISTS;
        f.set(Flags::ENABLE_GFM, self.github_alerts);
        f.set(Flags::ENABLE_FOOTNOTES, self.footnote);
        f.set(
            Flags::ENABLE_SUPERSCRIPT | Flags::ENABLE_SUBSCRIPT,
            self.super_sub_script,
        );
        f.set(
            Flags::ENABLE_MATH,
            self.tex_math_dollars || self.tex_math_gfm,
        );
        f
    }
}

const MAX_TEXT: usize = 8 * 1024 * 1024;
const MAX_EVENTS: usize = 262_144;

// Imported office documents and ebooks carry their media in the draft.
// Parse short, single-use destinations in place of large data URLs. The
// bytes are restored only when an image event consumes that exact token.
// Code, links, front matter and ordinary text cannot use the media budget.
#[derive(Default)]
struct Images<'i> {
    indices: HashMap<String, usize>,
    sources: HashMap<String, &'i str>,
}

impl<'i> Images<'i> {
    fn compact(&mut self, input: &'i str) -> Result<std::borrow::Cow<'i, str>> {
        if input.len() <= MAX_TEXT {
            return Ok(input.into());
        }
        if input.len() > crate::import::MAX_MARKDOWN {
            return Err(invalid("Document with embedded media is too large"));
        }
        static DATA: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
            regex::Regex::new(
                r"data:image/(?:png|jpeg|gif|webp|bmp|x-icon|svg\+xml);base64,[a-zA-Z0-9+/]+={0,2}",
            )
            .unwrap()
        });
        let mut body = String::new();
        let mut last = 0;
        for url in DATA.find_iter(input) {
            let before = &input[..url.start()];
            if url.len() < 8192
                || !["](", "](<", "src=\"", "src='"]
                    .iter()
                    .any(|s| before.ends_with(s))
            {
                continue;
            }
            if url.len() > crate::media::MAX_IMAGE * 4 / 3 + 64
                || body.len() + url.start() - last > MAX_TEXT
            {
                return Err(invalid("Image or Markdown exceeds the conversion limits"));
            }
            body.push_str(&input[last..url.start()]);
            let token = format!("mdre{}image", uuid::Uuid::new_v4().simple());
            body.push_str(&token);
            self.sources.insert(token, url.as_str());
            last = url.end();
        }
        if body.len() + input.len() - last > MAX_TEXT {
            return Err(invalid("Markdown exceeds the document conversion limits"));
        }
        body.push_str(&input[last..]);
        Ok(body.into())
    }
}

fn read_draft(
    input: &str,
    options: Options,
    doc: &mut Document,
    depth: usize,
) -> Result<Vec<Block>> {
    let mut images = Images::default();
    let compact = images.compact(input)?;
    let source = if depth == 0 {
        metadata(compact.trim_start_matches('\u{feff}'), doc)
    } else {
        &compact
    };
    let blocks = read(source, options, doc, &mut images, depth)?;
    if !images.sources.is_empty() {
        return Err(invalid(
            "Large inline data could not be resolved as an image",
        ));
    }
    Ok(blocks)
}

struct Reader<'a, 'd, 'i> {
    events: VecDeque<(Event<'a>, Range<usize>)>,
    doc: &'d mut Document,
    images: &'d mut Images<'i>,
    options: Options,
    numbers: extensions::Lists,
    atoms: extensions::Atoms,
    formulas: crate::import::FormulaMacros,
    html_depth: usize,
    source: &'a str,
}

fn malformed() -> io::Error {
    invalid("Inconsistent Markdown structure")
}

// Decode just the quoting used by the metadata writer. In particular,
// do not interpret a literal Windows path's \t or \n as whitespace.
fn scalar(value: &str) -> String {
    let value = value.trim();
    if let Some(raw) = value.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')) {
        return raw.replace("''", "'");
    }
    let Some(raw) = value.strip_prefix('"').and_then(|s| s.strip_suffix('"')) else {
        return value.to_owned();
    };
    let mut s = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\\' && matches!(chars.peek(), Some('"' | '\\')) {
            s.push(chars.next().unwrap());
        } else {
            s.push(c);
        }
    }
    s
}

/// Accept a simple front matter mapping only when its closing delimiter is
/// present. Leave other constructs in the body so no author text disappears.
fn metadata<'a>(input: &'a str, doc: &mut Document) -> &'a str {
    let Some(rest) = input
        .strip_prefix("---\n")
        .or_else(|| input.strip_prefix("---\r\n"))
    else {
        return input;
    };
    let mut entries = std::collections::BTreeMap::new();
    let mut consumed = 0;
    for line in rest.split_inclusive('\n') {
        consumed += line.len();
        let line = line.trim_end();
        if line == "---" || line == "..." {
            if entries.is_empty() {
                return input;
            }
            doc.metadata = entries;
            return &rest[consumed..];
        }
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((key, value)) = line.split_once(':') else {
            return input;
        };
        if key.is_empty()
            || !key
                .chars()
                .all(|c| c.is_alphanumeric() || c == '-' || c == '_')
        {
            return input;
        }
        entries.insert(key.to_owned(), scalar(value));
    }
    input
}

pub(super) fn parse(markdown: &str, options: Options) -> Result<Document> {
    if markdown.len() > crate::import::MAX_MARKDOWN
        || markdown.lines().take(65_537).count() > 65_536
    {
        return Err(invalid("Markdown exceeds the document conversion limits"));
    }
    if !xml::valid(markdown) {
        return Err(invalid("Invalid control character in Markdown"));
    }
    let mut doc = Document::default();
    doc.blocks = read_draft(markdown, options, &mut doc, 0)?;
    if doc
        .blocks
        .iter()
        .filter(|b| matches!(b, Block::Section(_)))
        .count()
        >= crate::model::page::MAX_SECTIONS
    {
        return Err(invalid("Too many page sections"));
    }
    doc.order_notes();
    if doc.blocks.is_empty() && doc.metadata.is_empty() && doc.notes.is_empty() {
        return Err(invalid("The document has no exportable content"));
    }
    Ok(doc)
}

/// Office readers already escape user text and emit inline Markdown. Parse
/// that same grammar when a cell must go into a sanitized HTML block. A
/// leading sentinel forces paragraph context for strings such as "1. ...".
pub(crate) fn inline_html(text: &str) -> Result<String> {
    if text.is_empty() {
        return Ok(String::new());
    }
    if !text.contains(['&', '\\', '<', '>', '*', '_', '~', '`', '[', '$', '\n']) {
        return Ok(xml::escape(text).into_owned());
    }
    let mut doc = Document::default();
    let input = format!("x {}", text.trim().replace('\n', "<br>"));
    let mut blocks = read_draft(&input, Options::imported(), &mut doc, 1)?;
    let Some(Block::Paragraph(runs)) = blocks.first_mut() else {
        return Err(invalid("Invalid table paragraph"));
    };
    let Some(Run::Text(start)) = runs.runs.first_mut() else {
        return Err(malformed());
    };
    if !start.starts_with("x ") {
        return Err(malformed());
    }
    start.drain(..2);
    Ok(crate::html::structure::inline(runs, &doc.images))
}

fn read(
    input: &str,
    options: Options,
    doc: &mut Document,
    images: &mut Images<'_>,
    html_depth: usize,
) -> Result<Vec<Block>> {
    let quoted = extensions::quotes(input, &options);
    let extensions::Normalized {
        source,
        lists: numbers,
        atoms,
    } = extensions::normalize(&quoted, &options)?;
    let mut depth = 0usize;
    let mut expanded = 0usize;
    let mut events = VecDeque::new();
    for (event, range) in Parser::new_ext(&source, options.flags()).into_offset_iter() {
        match &event {
            Event::Start(t) => {
                depth += 1;
                if let Tag::Image {
                    dest_url, title, ..
                }
                | Tag::Link {
                    dest_url, title, ..
                } = t
                {
                    expanded += dest_url.len() + title.len();
                }
            }
            Event::End(_) => depth = depth.checked_sub(1).ok_or_else(malformed)?,
            _ => {}
        }
        if depth > 40 || events.len() >= MAX_EVENTS || expanded > 32 * 1024 * 1024 {
            return Err(invalid(
                "Markdown is too deeply nested or too large to expand",
            ));
        }
        events.push_back((event, range));
    }
    let mut reader = Reader {
        events,
        doc,
        images,
        options,
        numbers,
        atoms,
        formulas: Default::default(),
        html_depth,
        source: &source,
    };
    let blocks = reader.blocks(None, &mut None)?;
    if !reader.atoms.is_empty() {
        return Err(invalid(
            "A Markdown extension could not be placed in its original context",
        ));
    }
    Ok(blocks)
}

impl<'a> Reader<'a, '_, '_> {
    fn next(&mut self) -> Result<Event<'a>> {
        self.events
            .pop_front()
            .map(|(e, _)| e)
            .ok_or_else(malformed)
    }

    fn peek(&self) -> Option<&Event<'a>> {
        self.events.front().map(|v| &v.0)
    }

    fn end(&mut self, tag: TagEnd) -> bool {
        if self.peek() == Some(&Event::End(tag)) {
            self.events.pop_front();
            true
        } else {
            false
        }
    }

    fn image(&mut self, src: &str, info: Picture) -> Result<Run> {
        let src = self.images.sources.remove(src).unwrap_or(src);
        if src.is_empty() || src.chars().any(char::is_control) {
            return Err(invalid("Invalid image source"));
        }
        let index = if let Some(&index) = self.images.indices.get(src) {
            index
        } else {
            if self.doc.images.len() >= 1024 {
                return Err(invalid("Too many embedded images"));
            }
            let index = self.doc.images.len();
            self.images.indices.insert(src.to_owned(), index);
            self.doc.images.push(src.to_owned());
            index
        };
        Ok(Run::Image { info, index })
    }

    fn list_marker(&self, pos: usize) -> Option<extensions::Marker> {
        let (&offset, marker) = self.numbers.range(pos..=pos + 3).next()?;
        self.source
            .get(pos..offset)?
            .trim()
            .is_empty()
            .then_some(*marker)
    }

    fn blocks(&mut self, stop: Option<TagEnd>, checked: &mut Option<bool>) -> Result<Vec<Block>> {
        let mut blocks = Vec::new();
        while let Some((event, range)) = self.events.pop_front() {
            let block = match event {
                Event::End(end) if Some(end) == stop => return Ok(blocks),
                Event::Start(Tag::Heading { level, .. }) => Block::Heading(
                    level as u8,
                    self.line(Some(TagEnd::Heading(level)), checked, true)?
                        .into(),
                ),
                Event::Start(Tag::Paragraph) => {
                    Block::Paragraph(self.line(Some(TagEnd::Paragraph), checked, true)?.into())
                }
                Event::Start(Tag::BlockQuote(kind)) => {
                    let mut body = self.blocks(Some(TagEnd::BlockQuote(kind)), &mut None)?;
                    if let Some(k) = kind {
                        body.insert(
                            0,
                            Block::Paragraph(
                                vec![Run::Span(Mark::Strong, vec![Run::Text(format!("{k:?}"))])]
                                    .into(),
                            ),
                        );
                    }
                    Block::Quote(body)
                }
                Event::Start(Tag::CodeBlock(kind)) => {
                    let language = match kind {
                        CodeBlockKind::Fenced(s) => {
                            s.split_ascii_whitespace().next().unwrap_or("").to_owned()
                        }
                        CodeBlockKind::Indented => String::new(),
                    };
                    let mut text = String::new();
                    while !self.end(TagEnd::CodeBlock) {
                        let Event::Text(line) = self.next()? else {
                            return Err(malformed());
                        };
                        text.push_str(&line);
                    }
                    if text.ends_with('\n') {
                        text.pop();
                    }
                    if self.options.tex_math_gfm && language == "math" {
                        Block::Paragraph(
                            vec![Run::Math {
                                tex: self.formulas.equation(&text)?,
                                display: true,
                            }]
                            .into(),
                        )
                    } else {
                        Block::Code { language, text }
                    }
                }
                Event::Start(Tag::HtmlBlock) => {
                    let mut html = String::new();
                    while !self.end(TagEnd::HtmlBlock) {
                        let (Event::Html(line) | Event::Text(line) | Event::InlineHtml(line)) =
                            self.next()?
                        else {
                            return Err(malformed());
                        };
                        html.push_str(&line);
                    }
                    if matches!(
                        html.trim(),
                        "<!-- pagebreak -->" | "<!-- page-break -->" | "<!--pagebreak-->"
                    ) {
                        blocks.push(Block::PageBreak);
                        continue;
                    }
                    if self.html_depth > 0 {
                        use crate::html::structure;
                        let dom = dom_query::Document::from(html.as_str());
                        for n in dom
                            .select("body")
                            .nodes()
                            .iter()
                            .flat_map(|v| v.children_it(false))
                        {
                            if let Some(block) =
                                structure::rich(n, |src, info| self.image(src, info))?
                            {
                                blocks.push(block);
                            } else if n.has_name("img")
                                && let Some(src) = n.attr("src")
                            {
                                blocks.push(Block::Paragraph(
                                    vec![self.image(&src, Picture::from_html(n))?].into(),
                                ));
                            } else if n.has_name("table") {
                                let table = structure::table(n, |cell| {
                                    structure::line(cell, &mut |src, info| self.image(src, info))
                                })?;
                                blocks.push(Block::Table(table));
                            } else {
                                let text = n.formatted_text();
                                if !text.trim().is_empty() {
                                    blocks.push(Block::Paragraph(
                                        vec![Run::Text(text.to_string())].into(),
                                    ));
                                }
                            }
                        }
                        continue;
                    } else {
                        let body = crate::html::markdown(&html)?;
                        blocks.extend(read(
                            &body,
                            self.options,
                            self.doc,
                            self.images,
                            self.html_depth + 1,
                        )?);
                        continue;
                    }
                }
                Event::Start(Tag::FootnoteDefinition(label)) => {
                    if self.doc.notes.len() >= 2048 {
                        return Err(invalid("Too many footnotes"));
                    }
                    let body = self.blocks(Some(TagEnd::FootnoteDefinition), &mut None)?;
                    self.doc.notes.push((label.to_string(), body));
                    continue;
                }
                Event::Start(Tag::List(start)) => {
                    let fancy = start.and_then(|_| self.list_marker(range.start));
                    let start = start
                        .map(|n| u32::try_from(n).map_err(|_| invalid("List number too large")))
                        .transpose()?;
                    let mut list = List {
                        start: fancy.map(|n| n.start).or(start),
                        delimiter: fancy.map_or(Delimiter::Period, |n| n.delimiter),
                        number: fancy.map_or(Number::Decimal, |n| n.style),
                        loose: false,
                        items: Vec::new(),
                    };
                    while !self.end(TagEnd::List(start.is_some())) {
                        // Different numbering styles can share the same
                        // normalized token. Split them at the original marker.
                        if !list.items.is_empty()
                            && start.is_some()
                            && let Some((_, r)) = self.events.front()
                            && let Some(marker) = self.list_marker(r.start)
                            && !marker.continues(list.number, list.delimiter)
                        {
                            let next = List {
                                start: Some(marker.start),
                                number: marker.style,
                                delimiter: marker.delimiter,
                                loose: false,
                                items: Vec::new(),
                            };
                            blocks.push(Block::List(std::mem::replace(&mut list, next)));
                        }
                        if self.next()? != Event::Start(Tag::Item) {
                            return Err(malformed());
                        }
                        // pulldown-cmark emits a checkbox before the first
                        // paragraph in a loose task item.
                        let first = self
                            .events
                            .iter()
                            .map(|(e, _)| e)
                            .find(|event| !matches!(event, Event::TaskListMarker(_)));
                        list.loose |= matches!(first, Some(Event::Start(Tag::Paragraph)));
                        let mut checked = None;
                        let body = self.blocks(Some(TagEnd::Item), &mut checked)?;
                        if let Some(task) = checked
                            && start.is_some()
                        {
                            let mut body = body;
                            if let Some(Block::Paragraph(line)) = body.first_mut() {
                                line.runs.insert(
                                    0,
                                    Run::Text(if task { "[x] " } else { "[ ] " }.into()),
                                );
                            }
                            list.items.push(Item {
                                checked: None,
                                blocks: body,
                            });
                        } else {
                            list.items.push(Item {
                                checked,
                                blocks: body,
                            });
                        }
                    }
                    // The GFM task reader consumes one blank line as
                    // a block separator. Additional ones make the list loose.
                    if list.items.last().is_some_and(|item| item.checked.is_some()) {
                        let next = self
                            .events
                            .front()
                            .map_or(self.source.len(), |(_, r)| r.start);
                        let needed = if self.events.is_empty() { 1 } else { 2 };
                        if let Some(content) = self.source.get(range.start..next) {
                            list.loose |= content
                                .lines()
                                .rev()
                                .take(needed)
                                .take_while(|s| s.trim().is_empty())
                                .count()
                                == needed;
                        }
                    }
                    if start.is_none() {
                        // GFM collects adjacent tasks separately from ordinary bullets.
                        let mut group = Vec::new();
                        for item in list.items {
                            if group.last().is_some_and(|prev: &Item| {
                                prev.checked.is_some() != item.checked.is_some()
                            }) {
                                blocks.push(Block::List(List {
                                    start: None,
                                    delimiter: Delimiter::Period,
                                    number: Number::Decimal,
                                    loose: list.loose,
                                    items: std::mem::take(&mut group),
                                }));
                            }
                            group.push(item);
                        }
                        list.items = group;
                    }
                    Block::List(list)
                }
                Event::Start(Tag::Table(align)) => {
                    if align.is_empty() || align.len() > MAX_COLUMNS {
                        return Err(invalid("Invalid table width"));
                    }
                    let columns: Vec<_> = align
                        .into_iter()
                        .map(|a| match a {
                            pulldown_cmark::Alignment::Left => Alignment::Left,
                            pulldown_cmark::Alignment::Right => Alignment::Right,
                            pulldown_cmark::Alignment::Center => Alignment::Center,
                            pulldown_cmark::Alignment::None => Alignment::Default,
                        })
                        .collect();
                    if self.next()? != Event::Start(Tag::TableHead) {
                        return Err(malformed());
                    }
                    let header = self.row(columns.len(), TagEnd::TableHead)?;
                    let mut rows = Vec::new();
                    while !self.end(TagEnd::Table) {
                        if self.next()? != Event::Start(Tag::TableRow) {
                            return Err(malformed());
                        }
                        if (rows.len() + 2) * columns.len() > MAX_CELLS {
                            return Err(invalid("Table exceeds the cell limit"));
                        }
                        rows.push(self.row(columns.len(), TagEnd::TableRow)?);
                    }
                    Block::Table(Table::pipes(columns, header, rows))
                }
                Event::Rule => Block::Rule,
                Event::TaskListMarker(value) => {
                    *checked = Some(value);
                    continue;
                }
                _ => {
                    // Tight list items have no Paragraph start/end events.
                    if !inline::is_inline(&event) {
                        return Err(malformed());
                    }
                    self.events.push_front((event, range));
                    Block::Paragraph(self.line(None, checked, true)?.into())
                }
            };
            blocks.push(block);
        }
        if stop.is_some() {
            return Err(malformed());
        }
        Ok(blocks)
    }

    fn row(&mut self, width: usize, stop: TagEnd) -> Result<Vec<Line>> {
        let mut cells = Vec::with_capacity(width);
        while !self.end(stop) {
            if self.next()? != Event::Start(Tag::TableCell) {
                return Err(malformed());
            }
            cells.push(self.line(Some(TagEnd::TableCell), &mut None, true)?)
        }
        if cells.len() != width {
            return Err(malformed());
        }
        Ok(cells)
    }
}
