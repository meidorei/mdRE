//! WordprocessingML for documents whose complete structure we recognize.
mod anchor;
mod page;
mod review;
use super::{
    math,
    media::Asset,
    model::*,
    package::Package,
    xml::{DECLARATION, escape, timestamp},
};
use std::{fmt::Write, io};

const DRAWING_NS: &str = r#"xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture""#;
const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const RELS: &str = "http://schemas.openxmlformats.org/package/2006/relationships";

const HORIZONTAL_RULE: &str = r#"<w:p><w:r><w:pict><v:rect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" style="width:0;height:1.5pt" o:hr="t" o:hrstd="t" o:hralign="center"/></w:pict></w:r></w:p>"#;

pub(super) fn validate(doc: &Document) -> io::Result<()> {
    fn wide_table(blocks: &[Block]) -> bool {
        blocks.iter().any(|block| match block {
            Block::Table(table) => table.columns.len() > 63,
            Block::List(list) => list.items.iter().any(|item| wide_table(&item.blocks)),
            Block::Quote(children) => wide_table(children),
            _ => false,
        })
    }
    if wide_table(&doc.blocks) || doc.notes.iter().any(|(_, blocks)| wide_table(blocks)) {
        return Err(crate::invalid("Word tables support at most 63 columns"));
    }
    Ok(())
}

fn styles(language: &str) -> String {
    let mut headings = String::new();
    for (depth, size) in [40, 32, 28, 24, 22, 20].into_iter().enumerate() {
        let n = depth + 1;
        let before = if depth == 0 { 360 } else { 160 };
        write!(headings, r#"<w:style w:type="paragraph" w:styleId="Heading{n}">
            <w:name w:val="heading {n}"/><w:basedOn w:val="Normal"/><w:next w:val="BodyText"/><w:qFormat/>
            <w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="{before}" w:after="80"/><w:outlineLvl w:val="{depth}"/></w:pPr>
            <w:rPr><w:color w:val="0F4761"/><w:sz w:val="{size}"/><w:szCs w:val="{size}"/></w:rPr>
        </w:style>"#).unwrap();
    }
    format!(
        include_str!("docx/styles.xml"),
        headings = headings,
        language = language
    )
}

fn core(doc: &Document, language: &str) -> String {
    let now = timestamp();
    let title = escape(doc.metadata.get("title").map_or("", String::as_str));
    let author = escape(doc.metadata.get("author").map_or("", String::as_str));
    format!(
        r#"{DECLARATION}
        <cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
            xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/"
            xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
            <dc:title>{title}</dc:title><dc:creator>{author}</dc:creator><dc:language>{language}</dc:language>
            <dcterms:created xsi:type="dcterms:W3CDTF">{now}</dcterms:created>
            <dcterms:modified xsi:type="dcterms:W3CDTF">{now}</dcterms:modified>
        </cp:coreProperties>"#
    )
}

#[derive(Clone, Default)]
struct Style {
    font: Typeface,
    deleted: bool,
    bold: bool,
    italic: bool,
    strike: bool,
    underline: bool,
    highlight: bool,
    diff: Option<Mark>,
    link: bool,
    math_source: bool,
    script: Option<&'static str>,
}

impl Style {
    fn marked(mut self, mark: Mark) -> Self {
        match mark {
            Mark::Strong => self.bold = true,
            Mark::Emphasis => self.italic = true,
            Mark::Strike => self.strike = true,
            Mark::Underline => self.underline = true,
            Mark::Highlight => self.highlight = true,
            Mark::Addition | Mark::Removal => self.diff = Some(mark),
            Mark::Superscript => self.script = Some("superscript"),
            Mark::Subscript => self.script = Some("subscript"),
        }
        self
    }

    fn properties(&self, out: &mut String, code: bool) {
        if code {
            out.push_str(r#"<w:rStyle w:val="VerbatimChar"/>"#);
        } else if self.math_source {
            out.push_str(r#"<w:rStyle w:val="MathSource"/>"#);
        } else if let Some(diff) = self.diff {
            write!(out, r#"<w:rStyle w:val="Mdre{diff:?}"/>"#).unwrap();
        } else if self.link {
            out.push_str(r#"<w:rStyle w:val="Hyperlink"/>"#);
        }
        if self.font.family().is_some() {
            out.push_str("<w:rFonts");
            for (name, value) in ["ascii", "hAnsi", "eastAsia", "cs"]
                .iter()
                .zip(&self.font.fonts)
            {
                if let Some(face) = value {
                    write!(out, r#" w:{name}="{}""#, escape(face)).unwrap();
                }
            }
            out.push_str("/>");
        }
        if self.bold {
            out.push_str("<w:b/><w:bCs/>")
        }
        if self.italic {
            out.push_str("<w:i/><w:iCs/>")
        }
        if self.strike || self.diff == Some(Mark::Removal) {
            out.push_str("<w:strike/>")
        }
        if let Some(c) = self.font.color {
            write!(out, r#"<w:color w:val="{c}"/>"#).unwrap();
        } else if self.font.auto {
            out.push_str(r#"<w:color w:val="auto"/>"#);
        }
        if let Some(s) = self.font.size {
            write!(out, r#"<w:sz w:val="{s}"/>"#).unwrap();
        }
        if let Some(s) = self.font.complex_size {
            write!(out, r#"<w:szCs w:val="{s}"/>"#).unwrap();
        }
        if let Some(h) = self.highlight.then_some("yellow").or(self.font.highlight) {
            write!(out, r#"<w:highlight w:val="{h}"/>"#).unwrap();
        }
        if self.underline || self.diff == Some(Mark::Addition) {
            out.push_str(r#"<w:u w:val="single"/>"#)
        }
        if let Some(mark) = self.diff {
            let fill = if mark == Mark::Addition {
                "D9F7DF"
            } else {
                "FFE1E4"
            };
            write!(out, r#"<w:shd w:val="clear" w:fill="{fill}"/>"#).unwrap();
        } else if let Some(fill) = self.font.fill {
            write!(out, r#"<w:shd w:val="clear" w:fill="{fill}"/>"#).unwrap();
        }
        if let Some(v) = self.script {
            write!(out, r#"<w:vertAlign w:val="{v}"/>"#).unwrap()
        }
    }

    fn text(&self, out: &mut String, value: &str, code: bool) {
        self.revised_text(out, value, code, None);
    }

    fn revised_text(
        &self,
        out: &mut String,
        value: &str,
        code: bool,
        prior: Option<(&mut review::Changes, &Review)>,
    ) {
        out.push_str("<w:r><w:rPr>");
        self.properties(out, code);
        if let Some((changes, rev)) = prior
            && let Change::Format(marks, font) = &rev.kind
        {
            let old = Style {
                font: font.as_ref().clone(),
                link: self.link,
                ..Style::default()
            };
            write!(out, "<w:rPrChange {}><w:rPr>", changes.attributes(rev)).unwrap();
            marks
                .iter()
                .copied()
                .fold(old, Style::marked)
                .properties(out, code);
            out.push_str("</w:rPr></w:rPrChange>");
        }
        out.push_str("</w:rPr>");
        for (i, line) in value.split('\n').enumerate() {
            if i > 0 {
                out.push_str("<w:br/>");
            }
            for (j, part) in line.split('\t').enumerate() {
                if j > 0 {
                    out.push_str("<w:tab/>");
                }
                let tag = if self.deleted { "delText" } else { "t" };
                write!(
                    out,
                    r#"<w:{tag} xml:space="preserve">{}</w:{tag}>"#,
                    escape(part)
                )
                .unwrap();
            }
        }
        out.push_str("</w:r>");
    }
}

struct Word<'a> {
    area: crate::model::page::Area,
    sections: std::vec::IntoIter<String>,
    changes: review::Changes,
    doc: &'a Document,
    anchors: Anchors,
    assets: &'a [Asset],
    body: String,
    rels: String,
    links: usize,
    drawings: usize,
    numbering: String,
    instances: String,
    lists: usize,
    in_note: bool,
}

fn relationships(assets: &[Asset]) -> String {
    let mut out = format!(r#"{DECLARATION}<Relationships xmlns="{RELS}">"#);
    for (i, asset) in assets.iter().enumerate() {
        write!(
            out,
            r#"<Relationship Id="img{i}" Type="{R}/image" Target="media/{}"/>"#,
            asset.name
        )
        .unwrap();
    }
    out
}

impl Word<'_> {
    fn list(&mut self, list: &List, checked: Option<bool>, depth: usize) -> usize {
        self.lists += 1;
        let id = self.lists;
        let level = depth.min(8);
        let (kind, label) = match (list.start, checked) {
            (Some(_), _) => (
                list.number.word(),
                list.delimiter.wrap(&format!("%{}", level + 1)),
            ),
            (_, Some(true)) => ("bullet", "☒".into()),
            (_, Some(false)) => ("bullet", "☐".into()),
            _ => ("bullet", "•".into()),
        };
        let value = list.start.unwrap_or(1);
        let left = (depth + 1) * 720;
        write!(self.numbering,r#"<w:abstractNum w:abstractNumId="{id}">
            <w:multiLevelType w:val="multilevel"/>
            <w:lvl w:ilvl="{level}"><w:start w:val="{value}"/><w:numFmt w:val="{kind}"/>
            <w:lvlText w:val="{label}"/><w:lvlJc w:val="left"/>
            <w:pPr><w:tabs><w:tab w:val="num" w:pos="{left}"/></w:tabs><w:ind w:left="{left}" w:hanging="360"/></w:pPr>
            </w:lvl></w:abstractNum>"#).unwrap();
        write!(
            self.instances,
            r#"<w:num w:numId="{id}"><w:abstractNumId w:val="{id}"/></w:num>"#
        )
        .unwrap();
        id
    }

    fn image(&mut self, index: usize, info: &Picture, parent: Option<&Group>) {
        self.drawings += 1;
        let id = self.drawings;
        let asset = &self.assets[index];
        let name = &asset.name;
        let ([x, y], [cx, cy], tr) = if let Some(group) = parent {
            // Group::supported checked each member before constructing this run.
            let size = group::measure(info.size).unwrap();
            let (off, tr) = group.local(info.anchor.as_deref().unwrap(), size, info.transform);
            (off, size.map(|v| v as u32), tr)
        } else {
            let (w, h) = info.dimensions(asset.width, asset.height, self.area);
            (
                [0; 2],
                [w, h].map(|v| (v * 12700.).round() as u32),
                info.transform,
            )
        };
        let alt = escape(&info.alt);
        let title = if info.title.is_empty() {
            String::new()
        } else {
            format!(r#" title="{}""#, escape(&info.title))
        };
        let blip = if asset.mime == "image/svg+xml" {
            format!(
                r#"<a:blip><a:extLst><a:ext uri="{{96DAC541-7B7A-43D3-8B79-37D633B846F1}}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="img{index}"/></a:ext></a:extLst></a:blip>"#
            )
        } else {
            format!(r#"<a:blip r:embed="img{index}"/>"#)
        };
        let (crop, transform) = anchor::transform(tr);
        let mut anchored = false;
        let mut lock = 1;
        if parent.is_none() {
            self.body.push_str("<w:r><w:drawing>");
            let fallback = info.wrapping(self.area, self.in_note).map(|wrap| {
                let mut a = crate::model::anchor::Anchor::simple(wrap);
                a.layer = id as u32;
                a
            });
            if let Some(a) = info
                .anchor
                .as_deref()
                .filter(|_| !self.in_note)
                .or(fallback.as_ref())
            {
                anchor::start(&mut self.body, a, cx, cy);
                anchored = true;
                lock = u8::from(!a.relative.unlocked);
            } else {
                write!(self.body, r#"<wp:inline><wp:extent cx="{cx}" cy="{cy}"/>"#).unwrap();
            }
            write!(
                self.body,
                r#"<wp:docPr id="{id}" name="{name}" descr="{alt}"{title}/>
        <wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="{lock}"/></wp:cNvGraphicFramePr>
        <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">"#
            )
            .unwrap();
        }
        write!(self.body,r#"
        <pic:pic><pic:nvPicPr><pic:cNvPr id="{id}" name="{name}" descr="{alt}"{title}/><pic:cNvPicPr/></pic:nvPicPr>
        <pic:blipFill>{blip}{crop}<a:stretch><a:fillRect/></a:stretch></pic:blipFill>
        <pic:spPr><a:xfrm{transform}><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
        </pic:pic>"#).unwrap();
        if parent.is_none() {
            if anchored {
                anchor::end(&mut self.body, info.anchor.as_deref());
            } else {
                self.body
                    .push_str("</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>");
            }
        }
    }

    fn group(&mut self, group: &Group, members: &[Run], parent: Option<&Group>) {
        self.drawings += 1;
        anchor::group_start(&mut self.body, self.drawings, group, parent);
        for item in members {
            match item {
                Run::TextBox(frame, body) => self.textbox(frame, body, Some(group)),
                Run::Image { index, info } => self.image(*index, info, Some(group)),
                Run::Group(nested, body) => self.group(nested, body, Some(group)),
                _ => debug_assert!(matches!(item,Run::Text(s) if s.trim().is_empty())),
            }
        }
        anchor::group_end(&mut self.body, group, parent.is_some());
    }

    fn textbox(&mut self, frame: &TextBox, body: &[Run], parent: Option<&Group>) {
        self.drawings += 1;
        anchor::textbox_start(&mut self.body, self.drawings, frame, parent);
        for line in body.split(|r| matches!(r, Run::Break)) {
            self.body
                .push_str(r#"<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr>"#);
            self.inline(line, Style::default());
            self.body.push_str("</w:p>");
        }
        anchor::textbox_end(&mut self.body, frame, parent.is_some());
    }

    fn inline(&mut self, runs: &[Run], style: Style) {
        self.reviewed(runs, &style, &mut review::Edits::default(), None);
    }

    fn reviewed<'s>(
        &mut self,
        runs: &'s [Run],
        style: &Style,
        edits: &mut review::Edits<'s>,
        format: Option<&Review>,
    ) {
        for run in runs {
            match run {
                Run::Link { .. } => edits.close(&mut self.body),
                Run::Span(..) | Run::Styled(..) | Run::Review(..) => (),
                _ => edits.open(&mut self.body, &mut self.changes),
            }
            match run {
                Run::Text(s) | Run::Code(s) => style.revised_text(
                    &mut self.body,
                    s,
                    matches!(run, Run::Code(_)),
                    format.map(|rev| (&mut self.changes, rev)),
                ),
                Run::Span(mark, inner) => {
                    self.reviewed(inner, &style.clone().marked(*mark), edits, format)
                }
                Run::Styled(font, inner) => {
                    let mut styled = style.clone();
                    styled.font = font.as_ref().clone();
                    styled.font.inherit(&style.font);
                    self.reviewed(inner, &styled, edits, format);
                }
                Run::TextBox(frame, body) if !self.in_note && !style.deleted => {
                    self.textbox(frame, body, None);
                }
                Run::Group(group, body) if !self.in_note && !style.deleted => {
                    self.group(group, body, None);
                }
                Run::Group(_, body) | Run::TextBox(_, body) => {
                    self.reviewed(body, style, edits, format)
                }
                Run::Review(rev, body) => match rev.kind {
                    Change::Format(..) => self.reviewed(body, style, edits, Some(rev)),
                    Change::Insert | Change::Delete => {
                        edits.push(rev);
                        // Even an insertion inside a deletion must contain
                        // delText, otherwise Word refuses to open the file.
                        let nested = Style {
                            deleted: style.deleted || rev.kind == Change::Delete,
                            ..style.clone()
                        };
                        self.reviewed(body, &nested, edits, format);
                        edits.pop(&mut self.body);
                    }
                    Change::Comment | Change::CommentEnd if !self.in_note => {
                        self.changes.comment(&mut self.body, rev, body)
                    }
                    Change::Comment => {
                        style.text(&mut self.body, &format!("[{}]", plain(body)), false)
                    }
                    _ => (),
                },
                Run::Break => self.body.push_str("<w:r><w:br/></w:r>"),
                Run::Link { href, label, title } => {
                    if let Some(i) = self.anchors.resolve(href) {
                        write!(self.body, r#"<w:hyperlink w:anchor="heading{i}""#).unwrap();
                    } else {
                        self.links += 1;
                        let id = self.links;
                        write!(self.rels,r#"<Relationship Id="link{id}" Type="{R}/hyperlink" Target="{}" TargetMode="External"/>"#,escape(href)).unwrap();
                        write!(self.body, r#"<w:hyperlink r:id="link{id}""#).unwrap();
                    }
                    if !title.is_empty() {
                        write!(self.body, r#" w:tooltip="{}""#, escape(title)).unwrap();
                    }
                    self.body.push('>');
                    self.reviewed(
                        label,
                        &Style {
                            link: true,
                            ..style.clone()
                        },
                        edits,
                        format,
                    );
                    edits.close(&mut self.body);
                    self.body.push_str("</w:hyperlink>");
                }
                Run::Note { id: name, primary } => {
                    if let Some(id) = self.doc.note_number(name)
                        && !self.in_note
                    {
                        // Word rejects a second physical reference to the
                        // same note even if the package passes schema checks.
                        if *primary {
                            let mark = self.doc.blocks.len() + id;
                            write!(self.body,r#"<w:bookmarkStart w:id="{mark}" w:name="mdreFn{id}"/><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="{id}"/></w:r><w:bookmarkEnd w:id="{mark}"/>"#).unwrap();
                        } else if edits.active() {
                            // CT_RunTrackChange accepts runs, not fldSimple.
                            // Use a complex field so accepting/rejecting the
                            // edit also removes/restores the entire NOTEREF.
                            let (instr, text) = if style.deleted {
                                ("delInstrText", "delText")
                            } else {
                                ("instrText", "t")
                            };
                            write!(self.body,r#"<w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r><w:r><w:{instr} xml:space="preserve"> NOTEREF mdreFn{id} \f \h </w:{instr}></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:{text}>{id}</w:{text}></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>"#).unwrap();
                        } else {
                            write!(self.body,r#"<w:fldSimple w:instr=" NOTEREF mdreFn{id} \f \h " w:dirty="true"><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>{id}</w:t></w:r></w:fldSimple>"#).unwrap();
                        }
                    } else {
                        style.text(&mut self.body, &format!("[^{name}]"), false)
                    }
                }
                Run::Image { index, info } => self.image(*index, info, None),
                Run::Math { tex, display } => {
                    let control = edits.equation_control(&mut self.changes);
                    if let Some(xml) = math::word_with_control(tex, *display, control.as_deref()) {
                        self.body.push_str(&xml);
                        // Word closes its active change at the end of a math
                        // control. Reopen lazily before any following runs.
                        edits.close(&mut self.body);
                    } else {
                        Style {
                            math_source: true,
                            ..style.clone()
                        }
                        .text(
                            &mut self.body,
                            &math::literal(tex, *display),
                            false,
                        )
                    }
                }
            }
        }
    }
    fn table(&mut self, table: &Table) {
        if !table.caption.is_empty() {
            self.begin("TableCaption", 0, None);
            self.inline(&table.caption, Style::default());
            self.body.push_str("</w:p>");
        }
        let available = table.available(self.area.table);
        let edges = table.edges(available);
        let (look, first) = if table.headers > 0 {
            ("0020", 1)
        } else {
            ("0000", 0)
        };
        let fixed =
            !table.widths.is_empty() || table.position.as_ref().is_some_and(|p| p.width.is_some());
        let sizing = if !fixed {
            r#"<w:tblW w:w="0" w:type="auto"/>"#.to_owned()
        } else {
            format!(r#"<w:tblW w:w="{available}" w:type="dxa"/><w:tblLayout w:type="fixed"/>"#)
        };
        self.body
            .push_str(r#"<w:tbl><w:tblPr><w:tblStyle w:val="Table"/>"#);
        if let Some(position) = &table.position {
            anchor::table(&mut self.body, position);
        }
        write!(
            self.body,
            r#"{sizing}<w:tblLook w:val="{look}" w:firstRow="{first}"/></w:tblPr><w:tblGrid>"#
        )
        .unwrap();
        for pair in edges.windows(2) {
            let width = pair[1] - pair[0];
            write!(self.body, r#"<w:gridCol w:w="{width}"/>"#).unwrap();
        }
        self.body.push_str("</w:tblGrid>");
        for (index, row) in table.rows.iter().enumerate() {
            self.body.push_str("<w:tr>");
            let revision = row_change(row);
            if index < table.headers || revision.is_some() {
                self.body.push_str("<w:trPr>");
                if index < table.headers {
                    self.body.push_str("<w:tblHeader/>");
                }
                if let Some(rev) = revision {
                    self.body.push_str(&self.changes.tag(rev, true));
                }
                self.body.push_str("</w:trPr>");
            }
            for (j, cell) in row.iter().enumerate().filter(|(_, c)| c.dx == 0) {
                self.body.push_str("<w:tc><w:tcPr>");
                if fixed {
                    let width = edges[j + cell.colspan] - edges[j];
                    write!(self.body, r#"<w:tcW w:w="{width}" w:type="dxa"/>"#).unwrap();
                }
                if cell.colspan > 1 {
                    write!(self.body, r#"<w:gridSpan w:val="{}"/>"#, cell.colspan).unwrap();
                }
                if cell.rowspan > 1 {
                    let merge = if cell.dy == 0 { "restart" } else { "continue" };
                    write!(self.body, r#"<w:vMerge w:val="{merge}"/>"#).unwrap();
                }
                self.body
                    .push_str(r#"</w:tcPr><w:p><w:pPr><w:pStyle w:val="Compact"/>"#);
                // Empty continuation cells should not affect inferred alignment.
                if !cell.body.is_empty()
                    && let Some(a) = cell.align.value()
                {
                    write!(self.body, r#"<w:jc w:val="{a}"/>"#).unwrap();
                }
                self.changes.paragraph(&mut self.body, &cell.body);
                self.body.push_str("</w:pPr>");
                // Some readers apply inline insertions/deletions but ignore
                // trPr changes. Keep both so deleted text does not reappear
                // in their accepted document.
                let section = self.area;
                self.area = section.cell(&edges, j, cell.colspan, 216);
                let mut edits = review::Edits::default();
                if let Some(rev) = revision {
                    edits.push(rev);
                }
                self.reviewed(
                    &cell.body,
                    &Style {
                        deleted: revision.is_some_and(|r| r.kind == Change::RowDelete),
                        ..Style::default()
                    },
                    &mut edits,
                    None,
                );
                edits.close(&mut self.body);
                self.area = section;
                self.body.push_str("</w:p></w:tc>");
            }
            self.body.push_str("</w:tr>");
        }
        self.body.push_str("</w:tbl>");
    }

    fn begin(&mut self, style: &str, depth: usize, numbering: Option<usize>) {
        self.begin_with(style, depth, numbering, None);
    }

    fn begin_with(
        &mut self,
        style: &str,
        depth: usize,
        numbering: Option<usize>,
        para: Option<&Paragraph>,
    ) {
        let layout = para.map(|p| p.layout).unwrap_or_default();
        self.body.push_str("<w:p><w:pPr>");
        self.paragraph_properties(style, depth, numbering, layout);
        if let Some(p) = para {
            self.changes.paragraph(&mut self.body, p);
            if let Some((rev, old)) = p.iter().find_map(|r| {
                if let Run::Review(rev, _) = r
                    && let Change::ParagraphFormat(old) = &rev.kind
                {
                    Some((rev, **old))
                } else {
                    None
                }
            }) {
                write!(
                    self.body,
                    "<w:pPrChange {}><w:pPr>",
                    self.changes.attributes(rev)
                )
                .unwrap();
                self.paragraph_properties(style, depth, numbering, old);
                self.body.push_str("</w:pPr></w:pPrChange>");
            }
        }
        self.body.push_str("</w:pPr>");
    }

    fn paragraph_properties(
        &mut self,
        style: &str,
        depth: usize,
        numbering: Option<usize>,
        layout: Layout,
    ) {
        write!(self.body, r#"<w:pStyle w:val="{style}"/>"#).unwrap();
        if layout.keep_next {
            self.body.push_str("<w:keepNext/>");
        }
        if let Some(id) = numbering {
            let level = depth.saturating_sub(1).min(8);
            write!(
                self.body,
                r#"<w:numPr><w:ilvl w:val="{level}"/><w:numId w:val="{id}"/></w:numPr>"#
            )
            .unwrap();
        }
        if layout.rtl {
            self.body.push_str("<w:bidi/>");
        }
        if layout.before != 0 || layout.after != 0 || layout.line != 0 {
            self.body.push_str("<w:spacing");
            for (key, val) in [
                ("before", layout.before),
                ("after", layout.after),
                ("line", layout.line),
            ] {
                if val > 0 {
                    write!(self.body, r#" w:{key}="{val}""#).unwrap();
                }
            }
            if layout.line > 0 {
                let rule = if layout.exact { "exact" } else { "auto" };
                write!(self.body, r#" w:lineRule="{rule}""#).unwrap();
            }
            self.body.push_str("/>");
        }
        let left = layout.left
            + if numbering.is_none() {
                depth as i32 * 720
            } else {
                0
            };
        if left != 0 || layout.right != 0 || layout.first != 0 {
            self.body.push_str("<w:ind");
            for (key, val) in [
                ("left", left),
                ("right", layout.right),
                ("firstLine", layout.first),
                ("hanging", -layout.first),
            ] {
                if val > 0 {
                    write!(self.body, r#" w:{key}="{val}""#).unwrap();
                }
            }
            self.body.push_str("/>");
        }
        if let Some(value) = layout.align {
            let a = if value == "justify" { "both" } else { value };
            write!(self.body, r#"<w:jc w:val="{a}"/>"#).unwrap();
        }
    }

    fn blocks(&mut self, blocks: &[Block], ctx: Context) {
        let mut first = true;
        let mut number = ctx.number;
        if number.is_some()
            && !matches!(
                blocks.first(),
                Some(Block::Paragraph(_) | Block::Code { .. } | Block::Heading(..))
            )
        {
            self.begin("Compact", ctx.depth, number.take());
            self.body.push_str("</w:p>");
        }
        for (i, block) in blocks.iter().enumerate() {
            match block {
                Block::Figure { body, caption } => {
                    self.begin("CaptionedFigure", ctx.depth, number.take());
                    self.inline(body, Style::default());
                    self.body.push_str("</w:p>");
                    if !caption.is_empty() {
                        self.begin("ImageCaption", ctx.depth, None);
                        self.inline(caption, Style::default());
                        self.body.push_str("</w:p>");
                    }
                }
                Block::Definitions(parts) => {
                    for part in parts {
                        self.begin(
                            if part.term {
                                "DefinitionTerm"
                            } else {
                                "Definition"
                            },
                            ctx.depth,
                            number.take(),
                        );
                        self.inline(&part.body, Style::default());
                        self.body.push_str("</w:p>");
                    }
                }
                Block::Section(s) if ctx.root && !self.in_note => {
                    page::finish(&mut self.body, &self.sections.next().expect("root section"));
                    self.area = s.page.area(7920);
                }
                Block::PageBreak | Block::Section(_) => self
                    .body
                    .push_str(r#"<w:p><w:r><w:br w:type="page"/></w:r></w:p>"#),
                Block::Table(table) => self.table(table),
                Block::Rule => self.body.push_str(HORIZONTAL_RULE),
                Block::Heading(level, runs) => {
                    self.begin_with(
                        &format!("Heading{level}"),
                        ctx.depth,
                        number.take(),
                        Some(runs),
                    );
                    let anchor = ctx.root && !self.in_note;
                    if anchor {
                        write!(
                            self.body,
                            r#"<w:bookmarkStart w:id="{i}" w:name="heading{i}"/>"#
                        )
                        .unwrap();
                    }
                    self.inline(runs, Style::default());
                    if anchor {
                        write!(self.body, r#"<w:bookmarkEnd w:id="{i}"/>"#).unwrap();
                    }
                    self.body.push_str("</w:p>");
                }
                Block::Paragraph(runs) => {
                    let style = if ctx.quote {
                        "BlockText"
                    } else if ctx.compact {
                        "Compact"
                    } else if first && ctx.depth == 0 {
                        "FirstParagraph"
                    } else {
                        "BodyText"
                    };
                    self.begin_with(style, ctx.depth, number.take(), Some(runs));
                    if ctx.note_start && i == 0 {
                        self.body.push_str(r#"<w:r><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>"#)
                    }
                    if let Some(checked) = ctx.ordered_task
                        && i == 0
                    {
                        Style::default().text(
                            &mut self.body,
                            if checked { "☒ " } else { "☐ " },
                            false,
                        )
                    }
                    self.inline(runs, Style::default());
                    self.body.push_str("</w:p>");
                }
                Block::Quote(inner) => self.blocks(
                    inner,
                    Context {
                        quote: true,
                        depth: ctx.depth,
                        ..Context::default()
                    },
                ),
                Block::Code { text, .. } => {
                    self.begin("SourceCode", ctx.depth, number.take());
                    Style::default().text(&mut self.body, text, true);
                    self.body.push_str("</w:p>");
                }
                Block::List(list) => {
                    let mut id = 0;
                    for (j, item) in list.items.iter().enumerate() {
                        if j == 0
                            || (list.start.is_none() && item.checked != list.items[j - 1].checked)
                        {
                            id = self.list(list, item.checked, ctx.depth);
                        }
                        self.blocks(
                            &item.blocks,
                            Context {
                                depth: ctx.depth + 1,
                                number: Some(id),
                                compact: !list.loose,
                                quote: ctx.quote,
                                ordered_task: list.start.and(item.checked),
                                ..Context::default()
                            },
                        );
                    }
                }
            }
            first = !matches!(block, Block::Paragraph(_));
        }
    }
}

#[derive(Default, Clone, Copy)]
struct Context {
    root: bool,
    quote: bool,
    compact: bool,
    number: Option<usize>,
    depth: usize,
    ordered_task: Option<bool>,
    note_start: bool,
}

pub(super) fn write(doc: &Document, language: &str, assets: &[Asset]) -> io::Result<Vec<u8>> {
    let mut word = Word {
        area: crate::model::page::Page::from_document(doc).area(7920),
        sections: Vec::new().into_iter(),
        changes: review::Changes::default(),
        doc,
        anchors: Anchors::new(doc),
        assets,
        body: format!(
            r#"{DECLARATION}<w:document xmlns:w="{W}" xmlns:r="{R}" {DRAWING_NS}><w:body>"#
        ),
        rels: relationships(assets),
        links: 0,
        drawings: 0,
        lists: 0,
        in_note: false,
        numbering: format!(r#"{DECLARATION}<w:numbering xmlns:w="{W}">"#),
        instances: String::new(),
    };
    write!(
        word.rels,
        r#"<Relationship Id="styles" Type="{R}/styles" Target="styles.xml"/>
        <Relationship Id="numbering" Type="{R}/numbering" Target="numbering.xml"/>"#
    )
    .unwrap();
    let mut zip = Package::default();
    let mut types = include_str!("docx/content-types.xml").to_owned();
    word.sections = page::prepare(&mut word, &mut zip, &mut types)?;
    word.blocks(
        &doc.blocks,
        Context {
            root: true,
            ..Context::default()
        },
    );
    word.body
        .push_str(&word.sections.next().expect("final section"));
    word.body.push_str("</w:body></w:document>");
    if !word.changes.comments.is_empty() {
        let comments = word.changes.finish(&mut word.body);
        zip.xml("word/comments.xml", &comments)?;
        types = types.replace("</Types>", r#"<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>"#);
        write!(
            word.rels,
            r#"<Relationship Id="comments" Type="{R}/comments" Target="comments.xml"/>"#
        )
        .unwrap();
        if let Some(extended) = word.changes.extended() {
            zip.xml("word/commentsExtended.xml", &extended)?;
            types = types.replace("</Types>", r#"<Override PartName="/word/commentsExtended.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml"/></Types>"#);
            word.rels.push_str(r#"<Relationship Id="commentsExtended" Type="http://schemas.microsoft.com/office/2011/relationships/commentsExtended" Target="commentsExtended.xml"/>"#);
        }
    }
    if !doc.notes.is_empty() {
        types=types.replace("</Types>",r#"<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/></Types>"#);
        write!(
            word.rels,
            r#"<Relationship Id="notes" Type="{R}/footnotes" Target="footnotes.xml"/>"#
        )
        .unwrap();
    }
    word.rels.push_str("</Relationships>");
    zip.xml("[Content_Types].xml", &types)?;
    zip.xml("_rels/.rels", include_str!("docx/root.rels"))?;
    zip.xml("docProps/core.xml", &core(doc, language))?;
    zip.xml("word/document.xml", &word.body)?;
    zip.xml("word/_rels/document.xml.rels", &word.rels)?;
    if !doc.notes.is_empty() {
        word.in_note = true;
        word.body = format!(
            r#"{DECLARATION}<w:footnotes xmlns:w="{W}" xmlns:r="{R}" {DRAWING_NS}>
            <w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>
            <w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>"#
        );
        word.rels = relationships(assets);
        for (i, (_, blocks)) in doc.notes.iter().enumerate() {
            write!(word.body, r#"<w:footnote w:id="{}">"#, i + 1).unwrap();
            if !matches!(blocks.first(), Some(Block::Paragraph(_))) {
                word.body.push_str("<w:p><w:r><w:footnoteRef/></w:r></w:p>");
            }
            word.blocks(
                blocks,
                Context {
                    note_start: true,
                    ..Context::default()
                },
            );
            word.body.push_str("</w:footnote>");
        }
        word.body.push_str("</w:footnotes>");
        word.rels.push_str("</Relationships>");
        zip.xml("word/footnotes.xml", &word.body)?;
        zip.xml("word/_rels/footnotes.xml.rels", &word.rels)?;
    }
    word.numbering.push_str(&word.instances);
    word.numbering.push_str("</w:numbering>");
    zip.xml("word/numbering.xml", &word.numbering)?;
    zip.xml("word/styles.xml", &styles(language))?;
    for asset in assets {
        zip.image(&format!("word/media/{}", asset.name), &asset.data)?;
    }
    zip.finish()
}
