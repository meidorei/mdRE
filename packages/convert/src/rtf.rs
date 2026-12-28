//! RTF 1.9.1. Write signed UTF-16 escape units, including both halves of a
//! supplementary character. The RTF parser only ever sees ASCII syntax.
mod anchor;
mod equations;
mod lists;
mod typeface;
use crate::{media::Asset, model::*};
use std::{collections::HashSet, fmt::Write, io};

fn paragraph_layout(out: &mut String, layout: Layout) {
    if layout.is_empty() {
        return;
    }
    if layout.rtl {
        out.push_str(r"\rtlpar");
    }
    if layout.keep_next {
        out.push_str(r"\keepn");
    }
    // Word interprets the horizontal controls relative to the paragraph
    // direction. The shared layout uses physical left/right alignment.
    out.push_str(match (layout.align, layout.rtl) {
        (Some("center"), _) => r"\qc",
        (Some("right"), false) | (Some("left"), true) => r"\qr",
        (Some("justify"), _) => r"\qj",
        (Some("left"), false) | (Some("right"), true) => r"\ql",
        _ => "",
    });
    for (k, v) in [
        ("li", layout.left),
        ("ri", layout.right),
        ("fi", layout.first),
        ("sb", layout.before),
        ("sa", layout.after),
    ] {
        if v != 0 {
            write!(out, "\\{k}{v}").unwrap();
        }
    }
    if layout.line > 0 {
        let spacing = if layout.exact {
            -layout.line
        } else {
            layout.line
        };
        write!(out, r"\sl{spacing}\slmult{}", u8::from(!layout.exact)).unwrap();
    }
    out.push(' ');
}

fn literal(out: &mut String, s: &str) {
    for unit in s.encode_utf16() {
        match unit {
            92 | 123 | 125 => {
                out.push('\\');
                out.push(unit as u8 as char);
            }
            10 => out.push_str("\\line "),
            9 => out.push_str("\\tab "),
            32..=126 => out.push(unit as u8 as char),
            // Delimit the signed control value before its one-character
            // fallback. Otherwise some readers consume the *following*
            // content space together with the fallback after CJK text.
            _ => write!(out, "\\u{} ?", unit as i16).unwrap(),
        }
    }
}

struct Writer<'a> {
    area: page::Area,
    facing: bool,
    doc: &'a Document,
    assets: &'a [Asset],
    out: String,
    anchors: Anchors,
    lists: lists::Lists,
    tables: typeface::Tables,
    layers: anchor::Layers,
    notes: HashSet<usize>,
    in_note: bool,
    image_total: usize,
}

impl Writer<'_> {
    fn inline(&mut self, runs: &[Run]) -> io::Result<()> {
        self.members(runs, None)
    }

    fn members(&mut self, runs: &[Run], parent: Option<&crate::model::Group>) -> io::Result<()> {
        for run in runs {
            match run {
                Run::Text(s) => literal(&mut self.out, s),
                Run::Break => self.out.push_str("\\line "),
                Run::Review(change, body) => {
                    let (open, close) = match change.kind {
                        Change::Insert => ("{\\ul ", "}"),
                        Change::Delete => ("{\\strike ", "}"),
                        Change::Comment => ("{\\i [", "]}"),
                        _ => ("", ""),
                    };
                    self.out.push_str(open);
                    self.inline(body)?;
                    self.out.push_str(close);
                }
                Run::Code(s) => {
                    self.out.push_str("{\\cs9\\f1 ");
                    literal(&mut self.out, s);
                    self.out.push('}');
                }
                Run::Group(group, members) if !self.in_note => {
                    anchor::start(
                        &mut self.out,
                        &mut self.layers,
                        &group.anchor,
                        anchor::Shape::Group(group),
                        parent,
                    );
                    self.members(members, Some(group))?;
                    self.out.push_str("}}");
                }
                Run::TextBox(frame, body) if !self.in_note => {
                    anchor::start(
                        &mut self.out,
                        &mut self.layers,
                        &frame.anchor,
                        anchor::Shape::Text(frame),
                        parent,
                    );
                    for line in body.split(|r| matches!(r, Run::Break)) {
                        self.inline(line)?;
                        self.out.push_str(r"\par ");
                    }
                    self.out.push_str("}}}");
                }
                Run::Group(_, body) | Run::TextBox(_, body) => self.inline(body)?,
                Run::Styled(font, body) => {
                    self.out.push('{');
                    self.tables.controls(&mut self.out, font);
                    self.inline(body)?;
                    self.out.push('}');
                }
                Run::Span(mark, runs) => {
                    let control = match mark {
                        Mark::Strong => "b",
                        Mark::Emphasis => "i",
                        Mark::Strike => "strike",
                        Mark::Underline => "ul",
                        Mark::Superscript => "super",
                        Mark::Subscript => "sub",
                        Mark::Highlight => "highlight2",
                        Mark::Addition => r"chshdng0\chcbpat3\ul",
                        Mark::Removal => r"chshdng0\chcbpat4\strike",
                    };
                    write!(self.out, "{{\\{control} ").unwrap();
                    self.inline(runs)?;
                    self.out.push('}');
                }
                Run::Link { href, label, .. } => {
                    self.out.push_str(r#"{\field{\*\fldinst{HYPERLINK "#);
                    if let Some(id) = self.anchors.resolve(href) {
                        write!(self.out, r#"\\l "heading{id}""#).unwrap();
                    } else {
                        self.out.push('"');
                        literal(
                            &mut self.out,
                            &href.replace('"', "%22").replace('\\', "%5C"),
                        );
                        self.out.push('"');
                    }
                    self.out.push_str(r#"}}{\fldrslt{\cs11\ul\cf1 "#);
                    self.inline(label)?;
                    self.out.push_str("}}}");
                }
                Run::Note { id, .. } => {
                    if let Some(n) = self.doc.note_number(id)
                        && !self.in_note
                    {
                        if !self.notes.insert(n) {
                            write!(self.out,r"{{\field{{\*\fldinst NOTEREF mdreFn{n} \\f \\h}}{{\fldrslt{{\super {n}}}}}}}").unwrap();
                            continue;
                        }
                        self.in_note = true;
                        write!(self.out,r"{{\*\bkmkstart mdreFn{n}}}{{\super\chftn}}{{\footnote\chftn\~\plain\pard\fs18 ").unwrap();
                        self.blocks(&self.doc.notes[n - 1].1, 0, false, 0, false)?;
                        write!(self.out, r"}}{{\*\bkmkend mdreFn{n}}}").unwrap();
                        self.in_note = false;
                    } else {
                        self.out.push_str("{\\super ");
                        literal(&mut self.out, id);
                        self.out.push('}');
                    }
                }
                Run::Image { index, info } => {
                    let asset = &self.assets[*index];
                    self.image_total += asset.data.len();
                    if self.image_total > crate::MAX_ASSETS {
                        return Err(crate::invalid(
                            "Repeated pictures exceed the RTF size limit",
                        ));
                    }
                    let kind = if asset.mime == "image/jpeg" {
                        "jpegblip"
                    } else {
                        "pngblip"
                    };
                    let (w, h) = if let Some([w, h]) =
                        parent.and_then(|_| crate::model::group::measure(info.size))
                    {
                        (f64::from(w) / 12700., f64::from(h) / 12700.)
                    } else {
                        info.dimensions(asset.width, asset.height, self.area)
                    };
                    let fallback = info
                        .wrapping(self.area, self.in_note)
                        .map(crate::model::anchor::Anchor::simple);
                    let wrap = info
                        .anchor
                        .as_deref()
                        .filter(|_| !self.in_note)
                        .or(fallback.as_ref());
                    if let Some(a) = wrap {
                        anchor::start(
                            &mut self.out,
                            &mut self.layers,
                            a,
                            anchor::Shape::Image(&info.alt, info.transform, (w, h)),
                            parent,
                        );
                    }
                    write!(
                        self.out,
                        "{{\\pict\\{kind}\\picw{}\\pich{}\\picwgoal{:.0}\\pichgoal{:.0} ",
                        asset.width,
                        asset.height,
                        w * 20.,
                        h * 20.
                    )
                    .unwrap();
                    for chunk in asset.data.chunks(64) {
                        for b in chunk {
                            write!(self.out, "{b:02x}").unwrap();
                        }
                        self.out.push('\n');
                    }
                    self.out.push('}');
                    if wrap.is_some() {
                        self.out.push_str("}}}}");
                    }
                }
                Run::Math { tex, display } => equations::write(&mut self.out, tex, *display),
            }
        }
        Ok(())
    }

    fn table(&mut self, t: &Table) -> io::Result<()> {
        let edges = t.edges(t.available(self.area.table));
        if !t.caption.is_empty() {
            self.out.push_str(r"{\pard\s13\keepn\i ");
            self.inline(&t.caption)?;
            self.out.push_str("\\par}\n");
        }
        for (i, row) in t.rows.iter().enumerate() {
            self.out.push_str("{\\trowd\\trgaph90");
            if i < t.headers {
                self.out.push_str("\\trhdr")
            }
            if let Some(p) = &t.position {
                anchor::table(&mut self.out, p);
            }
            // Use one right boundary per horizontal span. Emitting additional
            // empty cells with clmrg creates phantom cells in Word's table model.
            for (j, c) in row.iter().enumerate().filter(|(_, c)| c.dx == 0) {
                if c.rowspan > 1 {
                    self.out
                        .push_str(if c.dy == 0 { r"\clvmgf" } else { r"\clvmrg" });
                }
                self.out.push_str(r"\clbrdrb\brdrs\brdrw10");
                write!(self.out, "\\cellx{}", edges[j + c.colspan]).unwrap();
            }
            for (j, cell) in row.iter().enumerate().filter(|(_, c)| c.dx == 0) {
                let align = match cell.align {
                    Alignment::Center => "qc",
                    Alignment::Right => "qr",
                    _ => "ql",
                };
                write!(self.out, "{{\\pard\\intbl\\{align} ").unwrap();
                if cell.header {
                    self.out.push_str("\\b ")
                }
                let section = self.area;
                self.area = section.cell(&edges, j, cell.colspan, 180);
                self.inline(&cell.body)?;
                self.area = section;
                self.out.push_str("\\cell}");
            }
            self.out.push_str("\\row}\n");
        }
        Ok(())
    }

    fn blocks(
        &mut self,
        blocks: &[Block],
        indent: usize,
        root: bool,
        depth: usize,
        quote: bool,
    ) -> io::Result<()> {
        for (i, block) in blocks.iter().enumerate() {
            match block {
                Block::Section(s) if root => {
                    self.area = s.page.area(8640);
                    self.out.push_str(r"\sect\sectd");
                    self.out.push_str(match s.start {
                        page::Break::Next => r"\sbkpage",
                        page::Break::Odd => r"\sbkodd",
                        page::Break::Even => r"\sbkeven",
                        page::Break::Column => r"\sbkcol",
                        page::Break::Continuous => r"\sbknone",
                    });
                    page_settings(&mut self.out, &s.page, Position::Following, self.facing);
                    self.out.push('\n');
                }
                Block::PageBreak | Block::Section(_) => self.out.push_str("\\page\n"),
                Block::Figure { body, caption } => {
                    self.out.push_str(r"{\pard\s16\qc\keepn ");
                    self.inline(body)?;
                    self.out.push_str("\\par}\n");
                    if !caption.is_empty() {
                        self.out.push_str(r"{\pard\s12\qc\i ");
                        self.inline(caption)?;
                        self.out.push_str("\\par}\n");
                    }
                }
                Block::Definitions(parts) => {
                    for p in parts {
                        let props = if p.term {
                            r"\s14\b\keepn"
                        } else {
                            r"\s15\li480"
                        };
                        write!(self.out, r"{{\pard{props} ").unwrap();
                        self.inline(&p.body)?;
                        self.out.push_str("\\par}\n");
                    }
                }
                Block::Heading(level, line) => {
                    let size = [40, 32, 28, 24, 22, 20][usize::from(*level) - 1];
                    write!(self.out,"{{\\pard\\s{level}\\b\\keepn\\outlinelevel{}\\fs{size}\\li{indent}\\sb200\\sa100 ",level-1).unwrap();
                    paragraph_layout(&mut self.out, line.layout);
                    if root {
                        write!(self.out, "{{\\*\\bkmkstart heading{i}}}").unwrap();
                    }
                    self.inline(line)?;
                    if root {
                        write!(self.out, "{{\\*\\bkmkend heading{i}}}").unwrap();
                    }
                    self.out.push_str("\\par}\n");
                }
                Block::Paragraph(line) => {
                    let style = if quote { r"\s7\ri540" } else { "" };
                    write!(self.out, "{{\\pard{style}\\li{indent}\\sa120 ").unwrap();
                    paragraph_layout(&mut self.out, line.layout);
                    self.inline(line)?;
                    self.out.push_str("\\par}\n");
                }
                Block::Code { text, .. } => {
                    write!(self.out, "{{\\pard\\s8\\f1\\fs19\\li{indent} ").unwrap();
                    literal(&mut self.out, text);
                    self.out.push_str("\\par}\n");
                }
                Block::Rule => self.out.push_str("{\\pard\\brdrb\\brdrs\\brdrw15\\par}\n"),
                Block::Table(table) => {
                    if table.caption.is_empty() && i > 0 && matches!(blocks[i - 1], Block::List(_))
                    {
                        // A one-point gap terminates list layout. Readers
                        // that defer numbering until a text paragraph would
                        // otherwise put the pending list inside cell one.
                        self.out
                            .push_str(r"{\pard\plain\sl-20\slmult0\sb0\sa0\fs2\tab\par}");
                    }
                    self.table(table)?;
                }
                Block::Quote(inner) => {
                    self.blocks(inner, indent + 540, false, depth, true)?;
                }
                Block::List(list) => {
                    let margin = indent + 720;
                    let mut id = None;
                    let mut previous_task = false;
                    for (n, item) in list.items.iter().enumerate() {
                        let task = list.start.is_none() && item.checked.is_some();
                        if n == 0 || previous_task != task {
                            id = self.lists.define(list, task, depth, margin);
                            previous_task = task;
                        }
                        let marker = match list.start {
                            Some(start) => list
                                .delimiter
                                .wrap(&list.number.format(start.saturating_add(n as u32))),
                            None if task => String::new(),
                            None => "•".into(),
                        };
                        let style = if quote { r"\s7\ri540" } else { "" };
                        write!(self.out, r"{{\pard{style}\li{margin}\fi-360\tx{margin}").unwrap();
                        lists::marker(&mut self.out, id, depth, &marker);
                        if let Some(checked) = item.checked {
                            literal(&mut self.out, if checked { "☒ " } else { "☐ " });
                        }
                        let mut other = &item.blocks[..];
                        if let Some((Block::Paragraph(line), rest)) = other.split_first() {
                            self.inline(line)?;
                            other = rest;
                        }
                        self.out.push_str("\\par}\n");
                        self.blocks(other, margin, false, depth + 1, quote)?;
                    }
                }
            }
        }
        Ok(())
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Position {
    Only,
    First,
    Following,
}

fn page_settings(out: &mut String, page: &page::Page, position: Position, facing: bool) {
    use page::Part;
    let first = position != Position::Following;
    if first && facing {
        out.push_str(r"\facingp");
    }
    if let Some([w, h]) = page.size {
        if first {
            write!(out, r"\paperw{w}\paperh{h}").unwrap();
        } else {
            write!(out, r"\pgwsxn{w}\pghsxn{h}").unwrap();
        }
        // A document-wide landscape default survives \sectd in Word.
        // Use the section flag even for section one in a mixed document.
        if w > h && position == Position::Only {
            out.push_str(r"\landscape");
        } else if w > h {
            out.push_str(r"\lndscpsxn");
        }
    }
    if let Some([t, r, b, l]) = page.margins {
        if first {
            write!(out, r"\margt{t}\margr{r}\margb{b}\margl{l}").unwrap();
        } else {
            write!(out, r"\margtsxn{t}\margrsxn{r}\margbsxn{b}\marglsxn{l}").unwrap();
        }
    }
    if let Some([head, foot]) = page.distances {
        write!(out, r"\headery{head}\footery{foot}").unwrap();
    }
    if let Some(start) = page.start {
        if first {
            write!(out, r"\pgnstart{start}").unwrap();
        }
        write!(out, r"\pgnrestart\pgnstarts{start}").unwrap();
    }
    if let Some(numbering) = page.numbering {
        out.push_str(match numbering {
            Number::Decimal => r"\pgndec",
            Number::Roman => r"\pgnlcrm",
            Number::RomanUpper => r"\pgnucrm",
            Number::Alpha => r"\pgnlcltr",
            Number::AlphaUpper => r"\pgnucltr",
        });
    }
    if let Some(c) = &page.columns {
        write!(out, r"\cols{}", c.count()).unwrap();
        if c.custom_widths().is_none() {
            write!(out, r"\colsx{}", c.gap()).unwrap();
        }
        if c.rule {
            out.push_str(r"\linebetcol");
        }
        if let Some(items) = c.custom_widths() {
            for (i, col) in items.iter().enumerate() {
                write!(out, r"\colno{}\colw{}", i + 1, col.width).unwrap();
                if i + 1 < items.len() {
                    write!(out, r"\colsr{}", col.after).unwrap();
                }
            }
        }
    }
    let even = facing.then_some(page.even.as_ref().unwrap_or(&page.main));
    if page.first.is_some() {
        out.push_str(r"\titlepg");
    }
    for (kind, band) in [
        (
            if facing { "headerr" } else { "header" },
            Some(&page.main.header),
        ),
        (
            if facing { "footerr" } else { "footer" },
            Some(&page.main.footer),
        ),
        ("headerl", even.map(|v| &v.header)),
        ("footerl", even.map(|v| &v.footer)),
        ("headerf", page.first.as_ref().map(|v| &v.header)),
        ("footerf", page.first.as_ref().map(|v| &v.footer)),
    ] {
        let Some(band) = band else { continue };
        if first && band.text.is_empty() {
            continue;
        }
        let align = match band.align {
            Alignment::Center => "qc",
            Alignment::Right => "qr",
            _ => "ql",
        };
        write!(out, r"{{\{kind}\pard\plain\{align} ").unwrap();
        for part in band.parts() {
            match part {
                Part::Text(text) => literal(out, &text),
                Part::Number => out.push_str(r"{\field{\*\fldinst PAGE}{\fldrslt 1}}"),
                Part::Count => out.push_str(r"{\field{\*\fldinst NUMPAGES}{\fldrslt 1}}"),
            }
        }
        out.push_str(r"\par}");
    }
}

pub(super) fn write(doc: &Document, assets: &[Asset]) -> io::Result<Vec<u8>> {
    let mut out = String::from(r"{\stylesheet{\s0 Normal;}");
    for i in 1..=6 {
        let size = [40, 32, 28, 24, 22, 20][i - 1];
        write!(
            out,
            "{{\\s{i}\\b\\fs{size}\\keepn\\sbasedon0\\snext0 heading {i};}}"
        )
        .unwrap();
    }
    out.push_str(
        r"{\s7\li540\ri540\sbasedon0\snext0 Block Text;}
{\s8\f1\fs19\sbasedon0\snext0 Source Code;}
{\*\cs9\additive\f1 Verbatim Char;}
{\*\cs10\additive MathSource;}
{\*\cs11\additive\cf1 Hyperlink;}
{\s12\qc\i\sbasedon0\snext0 Figure Caption;}
{\s13\keepn\i\sbasedon0\snext0 Table Caption;}
{\s14\b\keepn\sbasedon0\snext0 Definition Term;}
{\s15\li480\sbasedon0\snext0 Definition Definition;}
{\s16\qc\keepn\sbasedon0\snext0 Figure With Caption;}}
",
    );
    let page = page::Page::from_document(doc);
    let mut w = Writer {
        area: page.area(8640),
        facing: page.even.is_some()
            || doc
                .blocks
                .iter()
                .any(|b| matches!(b,Block::Section(s) if s.page.even.is_some())),
        doc,
        assets,
        out: String::from("\\viewkind4\\ftnbj\\ftnstart1\\ftnnar\\fs22\n"),
        lists: lists::Lists::default(),
        tables: typeface::Tables::default(),
        layers: anchor::Layers::default(),
        anchors: Anchors::new(doc),
        notes: HashSet::new(),
        in_note: false,
        image_total: 0,
    };
    w.blocks(&doc.blocks, 0, true, 0, false)?;
    out.insert_str(0, &w.tables.header());
    w.lists.header(&mut out);
    let position = if doc.blocks.iter().any(|b| matches!(b, Block::Section(_))) {
        Position::First
    } else {
        Position::Only
    };
    page_settings(&mut out, &page, position, w.facing);
    if w.layers.relative_size {
        // Match the layout mode of Word's own RTF writer. Percentages of
        // the four outer margins depend on its compatibility settings.
        out.push_str(r"\nouicompat");
    }
    w.layers.finish(&mut w.out);
    w.out.push('}');
    w.out.insert_str(0, &out);
    Ok(w.out.into_bytes())
}
