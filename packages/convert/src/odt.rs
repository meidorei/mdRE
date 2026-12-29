//! OpenDocument Text 1.3. Store the MIME marker first. Media names and
//! embedded MathML objects are chosen by the writer, never by a source URL.
mod character;
mod graphics;
mod review;
mod running;
use crate::{
    math,
    media::Asset,
    model::*,
    package::Package,
    xml::{DECLARATION, escape, timestamp},
};
use std::{
    collections::{BTreeMap, HashMap},
    fmt::Write,
    io,
};

const MIME: &str = "application/vnd.oasis.opendocument.text";
const NS: &str = r#"xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
  xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
  xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"
  xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
  xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
  xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"
  xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.3""#;

struct ListStyle {
    number: Option<Number>,
    delimiter: Delimiter,
    start: u32,
    levels: usize,
}

fn styles(lists: &BTreeMap<String, ListStyle>, doc: &Document) -> String {
    let mut out = format!(
        r#"{DECLARATION}<office:document-styles {NS}><office:styles>
    <style:style style:family="paragraph" style:name="Standard"/>
    <style:style style:family="paragraph" style:name="FigureWithCaption"><style:paragraph-properties fo:text-align="center" fo:keep-with-next="always"/></style:style>
    <style:style style:family="paragraph" style:name="FigureCaption"><style:paragraph-properties fo:text-align="center" fo:margin-bottom="6pt"/><style:text-properties fo:font-style="italic"/></style:style>
    <style:style style:family="paragraph" style:name="DefinitionTerm" style:display-name="Definition Term"><style:paragraph-properties fo:keep-with-next="always" fo:margin-top="6pt"/><style:text-properties fo:font-weight="bold" style:font-weight-asian="bold"/></style:style>
    <style:style style:family="paragraph" style:name="Definition" style:display-name="Definition Definition"><style:paragraph-properties fo:margin-left="24pt"/></style:style>
    <style:style style:family="paragraph" style:name="PageBreak"><style:paragraph-properties fo:break-before="page"/></style:style>
    <style:style style:family="paragraph" style:name="TableCaption" style:display-name="Table Caption"><style:paragraph-properties fo:keep-with-next="always" fo:margin-top="6pt" fo:margin-bottom="3pt"/><style:text-properties fo:font-style="italic"/></style:style>
    <style:style style:family="paragraph" style:name="Quotations"><style:paragraph-properties fo:margin-left="0.4in" fo:margin-right="0.4in"/></style:style>
    <style:style style:family="paragraph" style:name="Preformatted_20_Text" style:display-name="Preformatted Text"><style:text-properties fo:font-family="monospace"/></style:style>
    <style:style style:family="paragraph" style:name="Horizontal_20_Line" style:display-name="Horizontal Line"><style:paragraph-properties fo:border-bottom="0.75pt solid #888888"/></style:style>
    <style:style style:family="table-cell" style:name="Grid"><style:table-cell-properties fo:padding="3pt" fo:border="0.5pt solid #cccccc"/></style:style>"#
    );
    for (i, sz) in [20, 16, 14, 12, 11, 10].iter().enumerate() {
        let n = i + 1;
        write!(out,r#"<style:style style:family="paragraph" style:name="Heading_20_{n}" style:display-name="Heading {n}" style:default-outline-level="{n}"><style:paragraph-properties fo:keep-with-next="always" fo:margin-top="0.15in"/><style:text-properties fo:font-size="{sz}pt" fo:font-weight="bold"/></style:style>"#).unwrap();
    }
    for (name, props) in [
        (
            "Strong",
            r#"fo:font-weight="bold" style:font-weight-asian="bold""#,
        ),
        (
            "Emphasis",
            r#"fo:font-style="italic" style:font-style-asian="italic""#,
        ),
        ("MathSource", r#"fo:font-family="monospace""#),
        ("Strike", r#"style:text-line-through-style="solid""#),
        ("Underline", r#"style:text-underline-style="solid""#),
        ("Highlight", r##"fo:background-color="#ffff00""##),
        (
            "Addition",
            r##"fo:background-color="#d9f7df" style:text-underline-style="solid""##,
        ),
        (
            "Removal",
            r##"fo:background-color="#ffe1e4" style:text-line-through-style="solid""##,
        ),
        ("Superscript", r#"style:text-position="super 58%""#),
        ("Subscript", r#"style:text-position="sub 58%""#),
        ("Source_Text", r#"fo:font-family="monospace""#),
    ] {
        write!(out,r#"<style:style style:family="text" style:name="{name}"><style:text-properties {props}/></style:style>"#).unwrap();
    }
    for align in ["left", "center", "right"] {
        write!(out,r#"<style:style style:family="paragraph" style:name="{align}"><style:paragraph-properties fo:text-align="{align}"/></style:style>"#).unwrap();
    }
    for (name, style) in lists {
        let (prefix, suffix) = style.delimiter.parts();
        write!(out, r#"<text:list-style style:name="{name}">"#).unwrap();
        let (tag, props) = if let Some(number) = style.number {
            let format = number.html();
            let start = style.start;
            (
                "number",
                format!(
                    r#"style:num-format="{format}" style:num-prefix="{prefix}" style:num-suffix="{suffix}" text:start-value="{start}""#
                ),
            )
        } else {
            ("bullet", r#"text:bullet-char="•""#.to_owned())
        };
        for n in 1..=style.levels.min(10) {
            write!(out,r#"<text:list-level-style-{tag} text:level="{n}" {props}><style:list-level-properties text:space-before="{}pt" text:min-label-width="18pt"/></text:list-level-style-{tag}>"#,n*18).unwrap();
        }
        out.push_str("</text:list-style>");
    }
    out.push_str("</office:styles>");
    running::settings(&mut out, doc);
    out.push_str("</office:document-styles>");
    out
}

fn style_suffix(delimiter: Delimiter) -> &'static str {
    match delimiter {
        Delimiter::Period => "",
        Delimiter::OneParen => "Paren",
        Delimiter::TwoParens => "Pair",
    }
}

fn literal(out: &mut String, s: &str) {
    let mut last = 0;
    let mut spaces = 0;
    for (i, c) in s.char_indices() {
        if c == ' ' {
            spaces += 1;
        } else {
            spaces = 0;
        }
        let tag = match c {
            '\n' => "<text:line-break/>",
            '\t' => "<text:tab/>",
            ' ' if spaces > 1 || i == 0 => "<text:s/>",
            _ => continue,
        };
        out.push_str(&escape(&s[last..i]));
        out.push_str(tag);
        last = i + 1;
    }
    out.push_str(&escape(&s[last..]));
}

#[derive(Clone, Copy, Eq, PartialEq, Hash)]
struct PageStyle {
    index: usize,
    number: Option<u16>,
}

struct Writer<'a> {
    area: page::Area,
    changes: review::Changes,
    deleted: bool,
    doc: &'a Document,
    assets: &'a [Asset],
    anchors: Anchors,
    out: String,
    formulas: Vec<String>,
    tables: usize,
    automatic: String,
    layouts: HashMap<(Layout, String, Option<PageStyle>), usize>,
    wraps: HashMap<String, usize>,
    characters: character::Styles,
    page_start: Option<PageStyle>,
    section: usize,
    lists: BTreeMap<String, ListStyle>,
    list_depth: usize,
    in_note: bool,
    in_group: bool,
}

impl Writer<'_> {
    fn paragraph_style(&mut self, layout: Layout, parent: &str) -> String {
        let start = self.page_start.take();
        if layout.is_empty() && start.is_none() {
            return parent.to_owned();
        }
        let next = self.layouts.len() + 1;
        let key = (layout, parent.to_owned(), start);
        if let Some(n) = self.layouts.get(&key) {
            return format!("Layout{n}");
        }
        self.layouts.insert(key, next);
        let name = format!("Layout{next}");
        let out = &mut self.automatic;
        write!(
            out,
            r#"<style:style style:name="{name}" style:family="paragraph""#
        )
        .unwrap();
        if !parent.is_empty() {
            write!(out, r#" style:parent-style-name="{parent}""#).unwrap();
        }
        if let Some(page) = start {
            write!(
                out,
                r#" style:master-page-name="{}""#,
                running::names(page.index).0
            )
            .unwrap();
        }
        out.push_str("><style:paragraph-properties");
        if let Some(page) = start {
            out.push_str(r#" fo:break-before="page""#);
            if let Some(n) = page.number {
                write!(out, r#" style:page-number="{n}""#).unwrap();
            }
        }
        if let Some(align) = layout.align {
            write!(out, r#" fo:text-align="{align}""#).unwrap();
        }
        if layout.rtl {
            out.push_str(r#" style:writing-mode="rl-tb""#);
        }
        if layout.keep_next {
            out.push_str(r#" fo:keep-with-next="always""#);
        }
        for (key, val) in [
            ("margin-left", layout.left),
            ("margin-right", layout.right),
            ("text-indent", layout.first),
            ("margin-top", layout.before),
            ("margin-bottom", layout.after),
        ] {
            if val != 0 {
                write!(out, r#" fo:{key}="{}""#, points(val)).unwrap();
            }
        }
        if layout.line > 0 {
            let line = if layout.exact {
                points(layout.line)
            } else {
                format!("{:.3}%", f64::from(layout.line) * 100. / 240.)
            };
            write!(out, r#" fo:line-height="{line}""#).unwrap();
        }
        out.push_str("/></style:style>");
        name
    }

    fn inline(&mut self, runs: &[Run]) {
        self.styled(runs, &character::Format::default());
    }

    fn styled(&mut self, runs: &[Run], style: &character::Format) {
        for run in runs {
            match run {
                Run::Text(s) => self
                    .characters
                    .text(&mut self.out, &mut self.automatic, style, s),
                Run::Review(rev, body) => match &rev.kind {
                    Change::Format(marks, font) => {
                        let before = character::Format {
                            font: font.as_ref().clone(),
                            marks: marks.to_vec(),
                            code: false,
                        };
                        let face = self.characters.define(&mut self.automatic, &before);
                        let id = self.changes.format(&mut self.out, rev, face);
                        self.styled(body, style);
                        write!(self.out, r#"<text:change-end text:change-id="{id}"/>"#).unwrap();
                    }
                    Change::Insert | Change::Delete => {
                        let start = self.out.len();
                        let was_deleted = self.deleted;
                        self.deleted |= rev.kind == Change::Delete;
                        self.styled(body, style);
                        self.deleted = was_deleted;
                        let content = self.out.split_off(start);
                        self.changes.change(&mut self.out, rev, &content);
                    }
                    Change::Comment | Change::CommentEnd => {
                        self.changes.comment(&mut self.out, rev, &plain(body))
                    }
                    _ => (),
                },
                Run::Break => self.out.push_str("<text:line-break/>"),
                Run::Code(s) => {
                    self.characters.text(
                        &mut self.out,
                        &mut self.automatic,
                        &character::Format {
                            code: true,
                            ..style.clone()
                        },
                        s,
                    );
                }
                Run::TextBox(frame, body) if !self.in_note && !self.deleted => {
                    self.textbox(frame, body)
                }
                Run::Group(group, members) if !self.in_note && !self.deleted => {
                    self.group(group, members);
                }
                Run::Group(_, body) | Run::TextBox(_, body) => self.styled(body, style),
                Run::Styled(font, body) => {
                    let mut next = style.clone();
                    next.font = font.as_ref().clone();
                    next.font.inherit(&style.font);
                    self.styled(body, &next);
                }
                Run::Span(mark, inner) => {
                    let mut next = style.clone();
                    if !next.marks.contains(mark) {
                        next.marks.push(*mark);
                    }
                    self.styled(inner, &next);
                }
                Run::Link { href, label, title } => {
                    let href = self
                        .anchors
                        .resolve(href)
                        .map_or_else(|| escape(href).into_owned(), |i| format!("#h{i}"));
                    write!(
                        self.out,
                        r#"<text:a xlink:type="simple" xlink:href="{href}""#
                    )
                    .unwrap();
                    if !title.is_empty() {
                        write!(self.out, r#" office:name="{}""#, escape(title)).unwrap();
                    }
                    self.out.push('>');
                    self.styled(label, style);
                    self.out.push_str("</text:a>");
                }
                Run::Image { index, info } => self.image(*index, info),
                Run::Math { tex, display } => {
                    if let Some(xml) = math::mathml(tex, *display) {
                        let id = self.formulas.len();
                        self.formulas.push(xml);
                        write!(self.out,r#"<draw:frame text:anchor-type="as-char"><draw:object xlink:href="Formula-{id}/" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame>"#).unwrap();
                    } else {
                        self.out
                            .push_str(r#"<text:span text:style-name="MathSource">"#);
                        literal(&mut self.out, &math::literal(tex, *display));
                        self.out.push_str("</text:span>")
                    }
                }
                Run::Note { id: name, primary } => {
                    if let Some(id) = self.doc.note_number(name)
                        && !self.in_note
                    {
                        if *primary {
                            write!(self.out,r#"<text:note text:note-class="footnote" text:id="ftn{id}"><text:note-citation>{id}</text:note-citation><text:note-body>"#).unwrap();
                            self.in_note = true;
                            self.blocks(&self.doc.notes[id - 1].1, false, false);
                            self.in_note = false;
                            self.out.push_str("</text:note-body></text:note>");
                        } else {
                            write!(self.out,r#"<text:note-ref text:ref-name="ftn{id}" text:note-class="footnote" text:reference-format="text">{id}</text:note-ref>"#).unwrap();
                        }
                    } else {
                        literal(&mut self.out, &format!("[^{name}]"));
                    }
                }
            }
        }
    }

    fn row(&mut self, row: &[Cell<Line>], j: usize, positions: &RowMap, edges: &[usize]) {
        self.out.push_str("<table:table-row>");
        for (x, cell) in row.iter().enumerate() {
            // Deleted rows live in separate, valid one-row tables. Split
            // vertical merges at that boundary, leaving promoted cells empty.
            let (dy, height) = if positions.visible(j) {
                positions.span(j, cell)
            } else {
                (0, 1)
            };
            if cell.dx != 0 || dy != 0 {
                self.out.push_str("<table:covered-table-cell/>");
                continue;
            }
            self.out.push_str(
                r#"<table:table-cell table:style-name="Grid" office:value-type="string""#,
            );
            if cell.colspan > 1 {
                write!(
                    self.out,
                    r#" table:number-columns-spanned="{}""#,
                    cell.colspan
                )
                .unwrap();
            }
            if height > 1 {
                write!(self.out, r#" table:number-rows-spanned="{height}""#).unwrap();
            }
            if height != cell.rowspan || cell.dy != 0 {
                // XML IDs carry only the original height (zero for a blank
                // continuation). Readers without review support see a valid
                // final table without references to the removed text.
                let original = if cell.dy == 0 { cell.rowspan } else { 0 };
                write!(
                    self.out,
                    r#" xml:id="mdre-v-{}-{j}-{x}-{original}""#,
                    self.tables
                )
                .unwrap();
            }
            self.out.push_str("><text:p");
            if let Some(a) = cell.align.value() {
                write!(self.out, r#" text:style-name="{a}""#).unwrap();
            }
            self.out.push('>');
            let start = self.out.len();
            let section = self.area;
            self.area = section.cell(edges, x, cell.colspan, 120);
            self.inline(&cell.body);
            self.area = section;
            if !self.deleted
                && let Some(rev) = cell.body.iter().find_map(|run| match run {
                    Run::Review(rev, _) if rev.kind == Change::RowInsert => Some(rev),
                    _ => None,
                })
            {
                let body = self.out.split_off(start);
                self.changes.change(&mut self.out, rev, &body);
            }
            self.out.push_str("</text:p></table:table-cell>");
        }
        self.out.push_str("</table:table-row>");
    }

    fn blocks(&mut self, blocks: &[Block], root: bool, quote: bool) {
        let mut joining = false;
        let mut inserted_break = None;
        for (i, block) in blocks.iter().enumerate() {
            match block {
                Block::Section(s) if root => {
                    self.area = s.page.area(8640);
                    self.section += 1;
                    self.page_start = Some(PageStyle {
                        index: self.section,
                        number: s.page.start,
                    });
                    if !matches!(
                        blocks.get(i + 1),
                        Some(Block::Paragraph(_) | Block::Heading(..))
                    ) {
                        let name = self.paragraph_style(Layout::default(), "");
                        write!(self.out, r#"<text:p text:style-name="{name}"/>"#).unwrap();
                    }
                }
                Block::PageBreak | Block::Section(_) => self
                    .out
                    .push_str(r#"<text:p text:style-name="PageBreak"/>"#),
                Block::Figure { body, caption } => {
                    self.out
                        .push_str(r#"<text:p text:style-name="FigureWithCaption">"#);
                    self.inline(body);
                    self.out.push_str("</text:p>");
                    if !caption.is_empty() {
                        self.out
                            .push_str(r#"<text:p text:style-name="FigureCaption">"#);
                        self.inline(caption);
                        self.out.push_str("</text:p>");
                    }
                }
                Block::Definitions(parts) => {
                    for p in parts {
                        let style = if p.term {
                            "DefinitionTerm"
                        } else {
                            "Definition"
                        };
                        write!(self.out, r#"<text:p text:style-name="{style}">"#).unwrap();
                        self.inline(&p.body);
                        self.out.push_str("</text:p>");
                    }
                }
                Block::Heading(level, runs) => {
                    let style = self.paragraph_style(runs.layout, &format!("Heading_20_{level}"));
                    write!(
                        self.out,
                        r#"<text:h text:outline-level="{level}" text:style-name="{style}">"#
                    )
                    .unwrap();
                    if root {
                        write!(self.out, r#"<text:bookmark-start text:name="h{i}"/>"#).unwrap();
                    }
                    self.inline(runs);
                    if root {
                        write!(self.out, r#"<text:bookmark-end text:name="h{i}"/>"#).unwrap();
                    }
                    self.out.push_str("</text:h>");
                }
                Block::Paragraph(runs) => {
                    if !joining {
                        let name = self
                            .paragraph_style(runs.layout, if quote { "Quotations" } else { "" });
                        if name.is_empty() {
                            self.out.push_str("<text:p>");
                        } else {
                            write!(self.out, r#"<text:p text:style-name="{name}">"#).unwrap();
                        }
                    }
                    if let Some(id) = inserted_break.take() {
                        write!(self.out, r#"<text:change-end text:change-id="{id}"/>"#).unwrap();
                    }
                    self.inline(runs);
                    let mark = runs.iter().find_map(|run| match run {
                        Run::Review(rev, _)
                            if matches!(
                                rev.kind,
                                Change::ParagraphDelete | Change::ParagraphInsert
                            ) =>
                        {
                            Some(rev)
                        }
                        _ => None,
                    });
                    // ODF 1.3 §5.5.5: a deleted paragraph mark is represented
                    // by the boundary between two empty paragraphs.
                    joining = if let Some(rev) = mark
                        && !self.deleted
                        && matches!(blocks.get(i + 1), Some(Block::Paragraph(_)))
                    {
                        if rev.kind == Change::ParagraphInsert {
                            inserted_break = Some(self.changes.paragraph(&mut self.out, rev));
                            self.out.push_str("</text:p>");
                            false
                        } else {
                            self.changes
                                .change(&mut self.out, rev, "<text:p/><text:p/>");
                            true
                        }
                    } else {
                        self.out.push_str("</text:p>");
                        false
                    };
                }
                Block::Code { text, .. } => {
                    self.out
                        .push_str(r#"<text:p text:style-name="Preformatted_20_Text">"#);
                    literal(&mut self.out, text);
                    self.out.push_str("</text:p>");
                }
                Block::Rule => self
                    .out
                    .push_str(r#"<text:p text:style-name="Horizontal_20_Line"/>"#),
                Block::Quote(inner) => self.blocks(inner, false, true),
                Block::List(list) => {
                    // Word uses the first item's start-value, other readers
                    // use only the level style. Separate starts without
                    // creating case-only names which Word would conflate.
                    self.list_depth += 1;
                    let number = list.start.map(|_| list.number);
                    let start = list.start.unwrap_or(1);
                    let kind = number.map_or("bullet", Number::word);
                    let suffix = style_suffix(list.delimiter);
                    let name = format!("L{kind}{suffix}Start{start}");
                    let style = self.lists.entry(name.clone()).or_insert(ListStyle {
                        number,
                        delimiter: list.delimiter,
                        start,
                        levels: 1,
                    });
                    style.levels = style.levels.max(self.list_depth);
                    write!(self.out, r#"<text:list text:style-name="{name}">"#).unwrap();
                    for (j, item) in list.items.iter().enumerate() {
                        self.out.push_str("<text:list-item");
                        if let Some(start) = list.start
                            && j == 0
                        {
                            write!(self.out, r#" text:start-value="{start}""#).unwrap();
                        }
                        self.out.push('>');
                        if let (Some(checked), Some(Block::Paragraph(line))) =
                            (item.checked, item.blocks.first())
                        {
                            let style = if quote {
                                r#" text:style-name="Quotations""#
                            } else {
                                ""
                            };
                            let marker = if checked { '☒' } else { '☐' };
                            write!(self.out, "<text:p{style}>{marker} ").unwrap();
                            self.inline(line);
                            self.out.push_str("</text:p>");
                            self.blocks(&item.blocks[1..], false, quote);
                        } else {
                            self.blocks(&item.blocks, false, quote)
                        }
                        if item.blocks.is_empty() {
                            self.out.push_str("<text:p/>")
                        }
                        self.out.push_str("</text:list-item>");
                    }
                    self.out.push_str("</text:list>");
                    self.list_depth -= 1;
                }
                Block::Table(table) => {
                    self.tables += 1;
                    let number = self.tables;
                    let columns = table.columns.len();
                    let available = table.available(self.area.table);
                    let edges = table.edges(available);
                    let mut grid = String::new();
                    if table.widths.is_empty() && table.position.is_none() {
                        write!(
                            grid,
                            r#"<table:table-column table:number-columns-repeated="{columns}"/>"#
                        )
                        .unwrap();
                    } else {
                        for index in 0..columns {
                            let width = table.widths.get(index).copied().unwrap_or(1);
                            let name = format!("Table{number}Col{index}");
                            let inches = if table.position.is_some() {
                                (edges[index + 1] - edges[index]) as f64 / 1440.
                            } else {
                                f64::from(width) * (available as f64 / 1440.) / 10000.
                            };
                            write!(self.automatic,r#"<style:style style:name="{name}" style:family="table-column"><style:table-column-properties style:column-width="{inches}in" style:rel-column-width="{width}*"/></style:style>"#).unwrap();
                            write!(grid, r#"<table:table-column table:style-name="{name}"/>"#)
                                .unwrap();
                        }
                    }
                    fn deletion(row: &[Cell<Line>]) -> Option<&Review> {
                        row_change(row).filter(|r| r.kind == Change::RowDelete)
                    }
                    let positions = RowMap::new(table.rows.iter().map(|r| deletion(r).is_none()));
                    let empty = (0..table.rows.len()).all(|y| !positions.visible(y));
                    // ODF does not have a row deletion property. Store each
                    // removal as deleted table content before the caption.
                    for (j, row) in table.rows.iter().enumerate() {
                        let Some(rev) = deletion(row) else { continue };
                        let start = self.out.len();
                        let last = if empty && j + 1 == table.rows.len() {
                            "-last"
                        } else {
                            ""
                        };
                        write!(
                            self.out,
                            r#"<table:table table:name="Table{number}.deleted-row-{j}{last}">{grid}"#
                        ).unwrap();
                        if j < table.headers {
                            self.out.push_str("<table:table-header-rows>");
                        }
                        self.deleted = true;
                        self.row(row, j, &positions, &edges);
                        self.deleted = false;
                        if j < table.headers {
                            self.out.push_str("</table:table-header-rows>");
                        }
                        self.out.push_str("</table:table>");
                        let old = self.out.split_off(start);
                        self.changes.change(&mut self.out, rev, &old);
                    }
                    if !table.caption.is_empty() {
                        self.out
                            .push_str(r#"<text:p text:style-name="TableCaption">"#);
                        self.inline(&table.caption);
                        self.out.push_str("</text:p>");
                    }
                    if empty {
                        continue;
                    }
                    let style = table
                        .position
                        .as_ref()
                        .map(|p| graphics::table_style(&mut self.automatic, number, p))
                        .unwrap_or_default();
                    write!(
                        self.out,
                        r#"<table:table table:name="Table{number}"{style}>{grid}"#
                    )
                    .unwrap();
                    let mut header = false;
                    for (j, row) in table.rows.iter().enumerate() {
                        if !positions.visible(j) {
                            continue;
                        }
                        if j < table.headers && !header {
                            self.out.push_str("<table:table-header-rows>");
                            header = true;
                        } else if j >= table.headers && header {
                            self.out.push_str("</table:table-header-rows>");
                            header = false;
                        }
                        self.row(row, j, &positions, &edges);
                    }
                    if header {
                        self.out.push_str("</table:table-header-rows>");
                    }
                    self.out.push_str("</table:table>");
                }
            }
        }
    }
}

pub(super) fn write(
    doc: &Document,
    title: &str,
    lang: &str,
    assets: &[Asset],
) -> io::Result<Vec<u8>> {
    let mut w = Writer {
        area: page::Page::from_document(doc).area(8640),
        section: 0,
        page_start: if matches!(
            doc.blocks.first(),
            Some(Block::Paragraph(_) | Block::Heading(..))
        ) {
            let start = page::Page::from_document(doc).start;
            (start.is_some() || doc.blocks.iter().any(|b| matches!(b, Block::Section(_))))
                .then_some(PageStyle {
                    index: 0,
                    number: start,
                })
        } else {
            None
        },
        deleted: false,
        changes: review::Changes::default(),
        doc,
        assets,
        anchors: Anchors::new(doc),
        tables: 0,
        automatic: String::new(),
        layouts: HashMap::new(),
        wraps: HashMap::new(),
        characters: character::Styles::default(),
        lists: BTreeMap::new(),
        list_depth: 0,
        formulas: vec![],
        in_note: false,
        in_group: false,
        out: format!(
            r#"{DECLARATION}<office:document-content {NS} xmlns:dc="http://purl.org/dc/elements/1.1/">"#
        ),
    };
    let faces_start = w.out.len();
    w.out.push_str("<office:automatic-styles>");
    let style_start = w.out.len();
    w.out
        .push_str("</office:automatic-styles><office:body><office:text>");
    let start = w.out.len();
    w.blocks(&doc.blocks, true, false);
    if !w.changes.regions.is_empty() {
        w.out.insert_str(
            start,
            &format!(
                "<text:tracked-changes>{}</text:tracked-changes>",
                w.changes.regions
            ),
        );
    }
    w.out.insert_str(style_start, &w.automatic);
    let faces = w.characters.declarations();
    if !faces.is_empty() {
        w.out.insert_str(
            faces_start,
            &format!("<office:font-face-decls>{faces}</office:font-face-decls>"),
        );
    }
    w.out
        .push_str("</office:text></office:body></office:document-content>");
    let mut zip = Package::with_type(MIME)?;
    let mut manifest = format!(
        r#"{DECLARATION}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3">
        <manifest:file-entry manifest:full-path="/" manifest:media-type="{MIME}" manifest:version="1.3"/>"#
    );
    let meta = format!(
        r#"{DECLARATION}<office:document-meta {NS} xmlns:dc="http://purl.org/dc/elements/1.1/"><office:meta><dc:title>{}</dc:title><dc:language>{lang}</dc:language><dc:creator>{}</dc:creator><dc:date>{}</dc:date></office:meta></office:document-meta>"#,
        escape(title),
        escape(doc.metadata.get("author").map_or("", String::as_str)),
        timestamp()
    );
    for (file, data) in [
        ("content.xml", w.out),
        ("styles.xml", styles(&w.lists, doc)),
        ("meta.xml", meta),
    ] {
        zip.xml(file, &data)?;
        write!(
            manifest,
            r#"<manifest:file-entry manifest:full-path="{file}" manifest:media-type="text/xml"/>"#
        )
        .unwrap();
    }
    for asset in assets {
        let path = format!("Pictures/{}", asset.name);
        zip.image(&path, &asset.data)?;
        write!(
            manifest,
            r#"<manifest:file-entry manifest:full-path="{path}" manifest:media-type="{}"/>"#,
            asset.mime
        )
        .unwrap();
    }
    for (i, xml) in w.formulas.into_iter().enumerate() {
        let folder = format!("Formula-{i}/");
        zip.xml(&format!("{folder}content.xml"), &xml)?;
        write!(manifest,r#"<manifest:file-entry manifest:full-path="{folder}" manifest:media-type="application/vnd.oasis.opendocument.formula"/><manifest:file-entry manifest:full-path="{folder}content.xml" manifest:media-type="text/xml"/>"#).unwrap();
    }
    manifest.push_str("</manifest:manifest>");
    zip.xml("META-INF/manifest.xml", &manifest)?;
    zip.finish()
}
