//! EPUB 3 with an XHTML reading order and a separate navigation document.
use super::{
    math,
    media::Asset,
    model::*,
    package::Package,
    xml::{DECLARATION, escape, timestamp},
};
use std::{fmt::Write, io};
use uuid::Uuid;

const CONTAINER: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="EPUB/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>"#;

fn metadata(
    title: &str,
    language: &str,
    doc: &Document,
    assets: &[Asset],
    has_math: bool,
) -> String {
    let mut images = String::new();
    for (i, asset) in assets.iter().enumerate() {
        writeln!(
            images,
            r#"<item id="img{i}" href="media/{}" media-type="{}"/>"#,
            asset.name, asset.mime
        )
        .unwrap();
    }
    let props = if has_math {
        r#" properties="mathml""#
    } else {
        ""
    };
    let author = doc.metadata.get("author").map_or_else(String::new, |s| {
        format!("<dc:creator>{}</dc:creator>", escape(s))
    });

    let title = escape(title);
    let identifier = Uuid::new_v4();
    let modified = timestamp();
    format!(
        r#"{DECLARATION}
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="{language}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">urn:uuid:{identifier}</dc:identifier>
    <dc:title>{title}</dc:title>{author}
    <dc:language>{language}</dc:language>
    <dc:date>{modified}</dc:date>
    <meta property="dcterms:modified">{modified}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="title" href="title_page.xhtml" media-type="application/xhtml+xml"/>
    <item id="text" href="text.xhtml" media-type="application/xhtml+xml"{props}/>
    {images}
  </manifest>
  <spine><itemref idref="title"/><itemref idref="text"/></spine>
</package>"#
    )
}

fn page(title: &str, language: &str) -> String {
    let title = escape(title);
    format!(
        r#"{DECLARATION}<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="{language}" xml:lang="{language}">
<head><title>{title}</title><style>pre {{ white-space: pre-wrap }} h1 {{ break-before: page }} img {{ max-width:100% }} img:not([height]) {{ height:auto }} mark {{ background:#fff29d; color:#201c0a }} ins.idiff {{ background:#d9f7df; color:#104524 }} del.idiff {{ background:#ffe1e4; color:#791c27 }}</style></head><body>"#
    )
}

struct Page<'a> {
    doc: &'a Document,
    assets: &'a [Asset],
    anchors: Anchors,
    out: String,
    math: bool,
}

impl Page<'_> {
    fn inline(&mut self, runs: &[Run]) {
        for run in runs {
            match run {
                Run::Text(s) => self.out.push_str(&escape(s)),
                Run::Code(s) => write!(self.out, "<code>{}</code>", escape(s)).unwrap(),
                Run::Break => self.out.push_str("<br/>"),
                Run::Review(change, body) => {
                    let (open, close) = match change.kind {
                        Change::Insert => ("<ins>", "</ins>"),
                        Change::Delete => ("<del>", "</del>"),
                        Change::Comment => ("<em>[", "]</em>"),
                        _ => ("", ""),
                    };
                    self.out.push_str(open);
                    self.inline(body);
                    self.out.push_str(close);
                }
                Run::Group(group, body) => {
                    self.out.push_str(&group.open());
                    self.inline(body);
                    self.out.push_str("</span>");
                }
                Run::TextBox(frame, body) => {
                    self.out.push_str(&frame.open());
                    self.inline(body);
                    self.out.push_str("</span>");
                }
                Run::Styled(font, body) => {
                    write!(self.out, "<span{}>", font.attrs(false)).unwrap();
                    self.inline(body);
                    self.out.push_str("</span>");
                }
                Run::Span(mark, label) => {
                    let (open, close) = mark.html();
                    self.out.push_str(open);
                    self.inline(label);
                    self.out.push_str(close);
                }
                Run::Link { href, label, title } => {
                    if let Some(i) = self.anchors.resolve(href) {
                        write!(self.out, r##"<a href="#h{i}""##).unwrap();
                    } else {
                        write!(self.out, r#"<a href="{}""#, escape(href)).unwrap();
                    }
                    if !title.is_empty() {
                        write!(self.out, r#" title="{}""#, escape(title)).unwrap();
                    }
                    self.out.push('>');
                    self.inline(label);
                    self.out.push_str("</a>");
                }
                Run::Image { index, info } => {
                    let name = &self.assets[*index].name;
                    write!(
                        self.out,
                        r#"<img src="media/{name}" alt="{}"{}"#,
                        escape(&info.alt),
                        info.attrs()
                    )
                    .unwrap();
                    if !info.title.is_empty() {
                        write!(self.out, r#" title="{}""#, escape(&info.title)).unwrap();
                    }
                    self.out.push_str("/>");
                }
                Run::Note { id: name, .. } => {
                    if let Some(i) = self.doc.note_number(name) {
                        write!(
                            self.out,
                            r##"<a epub:type="noteref" href="#fn{i}"><sup>{i}</sup></a>"##
                        )
                        .unwrap();
                    } else {
                        write!(self.out, "[^{}]", escape(name)).unwrap()
                    }
                }
                Run::Math { tex, display } => {
                    if let Some(xml) = math::mathml(tex, *display) {
                        self.math = true;
                        self.out.push_str(&xml);
                    } else {
                        let (kind, left, right) = if *display {
                            ("display", r"\[", r"\]")
                        } else {
                            ("inline", r"\(", r"\)")
                        };
                        write!(
                            self.out,
                            r#"<span class="math {kind}">{left}{}{right}</span>"#,
                            escape(tex)
                        )
                        .unwrap()
                    }
                }
            }
        }
    }
    fn table(&mut self, table: &Table) {
        table.open_html(&mut self.out);
        if !table.caption.is_empty() {
            self.out.push_str("<caption>");
            self.inline(&table.caption);
            self.out.push_str("</caption>");
        }
        table.colgroup(&mut self.out);
        for (i, row) in table.rows.iter().enumerate() {
            if i == 0 && table.headers > 0 {
                self.out.push_str("<thead>");
            }
            if i == table.headers {
                self.out.push_str("<tbody>");
            }
            self.out.push_str("<tr>");
            for cell in row.iter().filter(|c| c.origin()) {
                let tag = if cell.header { "th" } else { "td" };
                write!(self.out, "<{tag}").unwrap();
                if cell.colspan > 1 {
                    write!(self.out, r#" colspan="{}""#, cell.colspan).unwrap();
                }
                if cell.rowspan > 1 {
                    write!(self.out, r#" rowspan="{}""#, cell.rowspan).unwrap();
                }
                if let Some(a) = cell.align.value() {
                    write!(self.out, r#" style="text-align: {a};""#).unwrap();
                }
                self.out.push('>');
                self.inline(&cell.body);
                write!(self.out, "</{tag}>").unwrap();
            }
            self.out.push_str("</tr>");
            if i + 1 == table.headers {
                self.out.push_str("</thead>");
            }
        }
        if table.headers < table.rows.len() {
            self.out.push_str("</tbody>");
        }
        self.out.push_str("</table>\n");
    }

    fn block(&mut self, b: &Block, id: Option<usize>) {
        match b {
            Block::Rule => self.out.push_str("<hr/>\n"),
            Block::PageBreak => self.out.push_str(PAGE_BREAK),
            Block::Section(s) => self.out.push_str(&s.html()),
            Block::Figure { body, caption } => {
                self.out.push_str("<figure>");
                self.inline(body);
                if !caption.is_empty() {
                    self.out.push_str("<figcaption>");
                    self.inline(caption);
                    self.out.push_str("</figcaption>");
                }
                self.out.push_str("</figure>\n");
            }
            Block::Definitions(parts) => {
                self.out.push_str("<dl>");
                for p in parts {
                    let tag = if p.term { "dt" } else { "dd" };
                    write!(self.out, "<{tag}>").unwrap();
                    self.inline(&p.body);
                    write!(self.out, "</{tag}>").unwrap();
                }
                self.out.push_str("</dl>\n");
            }
            Block::Table(table) => self.table(table),
            Block::Heading(level, runs) => {
                write!(self.out, "<h{level}").unwrap();
                self.out.push_str(&runs.layout.attributes());
                if let Some(id) = id {
                    write!(self.out, r#" id="h{id}""#).unwrap();
                }
                self.out.push('>');
                self.inline(runs);
                writeln!(self.out, "</h{level}>").unwrap();
            }
            Block::Paragraph(runs) => {
                write!(self.out, "<p{}>", runs.layout.attributes()).unwrap();
                self.inline(runs);
                self.out.push_str("</p>\n");
            }
            Block::Quote(blocks) => {
                self.out.push_str("<blockquote>");
                for block in blocks {
                    self.block(block, None);
                }
                self.out.push_str("</blockquote>\n");
            }
            Block::Code { language, text } => {
                self.out.push_str("<pre><code");
                if !language.is_empty() {
                    write!(self.out, r#" class="language-{}""#, escape(language)).unwrap();
                }
                writeln!(self.out, ">{}</code></pre>", escape(text)).unwrap();
            }
            Block::List(list) => {
                if let Some(n) = list.start {
                    write!(self.out, r#"<ol start="{n}""#).unwrap();
                    if list.number != Number::Decimal {
                        write!(self.out, r#" type="{}""#, list.number.html()).unwrap();
                    }
                    self.out.push_str(list.delimiter.html_class());
                    self.out.push('>');
                } else if list.items.first().is_some_and(|x| x.checked.is_some()) {
                    self.out.push_str(r#"<ul class="task-list">"#);
                } else {
                    self.out.push_str("<ul>")
                }
                for item in &list.items {
                    self.out.push_str("<li>");
                    for (i, block) in item.blocks.iter().enumerate() {
                        if let Block::Paragraph(runs) = block {
                            if list.loose {
                                self.out.push_str("<p>")
                            }
                            if let Some(checked) = item.checked
                                && i == 0
                            {
                                self.out.push_str(
                                    r#"<label><input type="checkbox" disabled="disabled""#,
                                );
                                if checked {
                                    self.out.push_str(r#" checked="checked""#)
                                }
                                self.out.push_str("/>");
                                self.inline(runs);
                                self.out.push_str("</label>");
                            } else {
                                self.inline(runs)
                            }
                            if list.loose {
                                self.out.push_str("</p>")
                            }
                        } else {
                            self.block(block, None)
                        }
                    }
                    self.out.push_str("</li>");
                }
                self.out.push_str(if list.start.is_some() {
                    "</ol>\n"
                } else {
                    "</ul>\n"
                });
            }
        }
    }
}

pub(super) fn write(
    doc: &Document,
    title: &str,
    language: &str,
    assets: &[Asset],
) -> io::Result<Vec<u8>> {
    let blocks = &doc.blocks;
    let mut cover = page(title, language);
    write!(cover, r#"<section epub:type="titlepage" class="titlepage"><h1 class="title">{}</h1></section></body></html>"#, escape(title)).unwrap();
    let mut text = page(title, language);
    let mut nav = page(title, language);
    write!(
        nav,
        r#"<nav epub:type="toc"><h1>{}</h1><ol>"#,
        escape(title)
    )
    .unwrap();
    let mut levels = Vec::new();
    // Provide a first chapter named after the book when content
    // precedes the first h1 (including a book containing only lower levels).
    if !matches!(blocks.first(), Some(Block::Heading(1, _))) {
        write!(
            text,
            r#"<h1 id="start" class="unnumbered">{}</h1>"#,
            escape(title)
        )
        .unwrap();
        write!(
            nav,
            r#"<li><a href="text.xhtml#start">{}</a>"#,
            escape(title)
        )
        .unwrap();
        levels.push(1);
    }

    let mut content = Page {
        doc,
        anchors: Anchors::new(doc),
        assets,
        out: text,
        math: false,
    };
    for (index, block) in blocks.iter().enumerate() {
        content.block(block, Some(index));
        if let Block::Heading(level, runs) = block {
            // Use only actual headings. A jump from h1 to h4 must not
            // create two blank entries in the table of contents.
            while levels.len() > 1 && levels[levels.len() - 2] >= *level {
                nav.push_str("</li></ol>");
                levels.pop();
            }
            if levels.last().is_some_and(|last| last >= level) {
                nav.push_str("</li>");
                levels.pop();
            } else if !levels.is_empty() {
                nav.push_str("<ol>");
            }
            levels.push(*level);
            write!(nav, r#"<li><a href="text.xhtml#h{index}">"#).unwrap();

            write!(nav, "{}</a>", escape(plain(runs))).unwrap();
        }
    }
    for _ in levels {
        nav.push_str("</li></ol>");
    }
    nav.push_str("</nav></body></html>");
    for (i, (_, blocks)) in doc.notes.iter().enumerate() {
        write!(
            content.out,
            r#"<aside epub:type="footnote" id="fn{}">"#,
            i + 1
        )
        .unwrap();
        for block in blocks {
            content.block(block, None);
        }
        content.out.push_str("</aside>");
    }
    content.out.push_str("</body></html>");
    let mut zip = Package::epub()?;
    zip.xml("META-INF/container.xml", CONTAINER)?;
    zip.xml(
        "EPUB/content.opf",
        &metadata(title, language, doc, assets, content.math),
    )?;
    zip.xml("EPUB/nav.xhtml", &nav)?;
    zip.xml("EPUB/title_page.xhtml", &cover)?;
    zip.xml("EPUB/text.xhtml", &content.out)?;
    for asset in assets {
        zip.image(&format!("EPUB/media/{}", asset.name), &asset.data)?;
    }
    zip.finish()
}
