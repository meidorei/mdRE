//! Lossless block markup for structures which a GFM pipe table cannot express.
//! Parse into typed content first. Never copy source HTML, inline CSS or event
//! attributes into a Markdown draft.
use crate::model::{Block, Definition, PAGE_BREAK, Picture};
use crate::{
    invalid,
    model::{Alignment, Cell, Line, MAX_CELLS, MAX_COLUMNS, Mark, Run, Table},
    xml::escape,
};
use dom_query::{Document, NodeRef};
use std::{fmt::Write, io::Result};

pub(super) fn alignment(node: NodeRef<'_>) -> Alignment {
    if let Some(css) = node.attr("style") {
        for prop in css.split(';').rev() {
            if let Some((name, value)) = prop.split_once(':')
                && name.trim().eq_ignore_ascii_case("text-align")
            {
                return Alignment::parse(value);
            }
        }
    }
    Alignment::parse(node.attr("align").as_deref().unwrap_or_default())
}

fn span(n: NodeRef<'_>, name: &str, limit: usize) -> Result<usize> {
    let Some(value) = n.attr(name) else {
        return Ok(1);
    };
    let value = value
        .trim()
        .parse::<usize>()
        .map_err(|_| invalid("Invalid HTML table span"))?;
    if value == 0 && name == "rowspan" {
        return Ok(limit);
    }
    if value == 0 || value > limit {
        return Err(invalid("Invalid HTML table span"));
    }
    Ok(value)
}

pub fn table<'a, T: Default>(
    n: NodeRef<'a>,
    mut read: impl FnMut(NodeRef<'a>) -> Result<T>,
) -> Result<Table<T>> {
    let mut body = Vec::new();
    let mut caption = None;
    let mut total = 0;
    let mut widths = Vec::new();
    for group in n.children_it(false).filter(|c| c.is_element()) {
        if group.has_name("colgroup") {
            for col in group.children_it(false).filter(|c| c.has_name("col")) {
                let count = span(col, "span", MAX_COLUMNS)?;
                if widths.len() + count > MAX_COLUMNS {
                    return Err(invalid("Too many table columns"));
                }
                let width = crate::model::Size::from_html(col)
                    .width
                    .map_or(0., |v| v.points(432.));
                widths.resize(widths.len() + count, width);
            }
            continue;
        }
        if group.has_name("caption") {
            if caption.is_some() {
                return Err(invalid("Multiple table captions"));
            }
            caption = Some(read(group)?);
            continue;
        }
        if !matches!(
            group.node_name().as_deref(),
            Some("thead" | "tbody" | "tfoot")
        ) {
            continue;
        }
        let rows: Vec<_> = group
            .children_it(false)
            .filter(|r| r.has_name("tr"))
            .collect();
        if rows.len() + body.len() > MAX_CELLS {
            return Err(invalid("Too many HTML table rows"));
        }
        for (index, row) in rows.iter().enumerate() {
            let mut cells = Vec::new();
            for node in row
                .children_it(false)
                .filter(|c| c.has_name("th") || c.has_name("td"))
            {
                total += 1;
                if cells.len() >= MAX_COLUMNS || total > MAX_CELLS {
                    return Err(invalid("Too many HTML table cells"));
                }
                let mut cell = Cell::new(read(node)?);
                cell.header = group.has_name("thead") || node.has_name("th");
                cell.colspan = span(node, "colspan", MAX_COLUMNS)?;
                cell.rowspan = span(node, "rowspan", rows.len() - index)?;
                cell.align = alignment(node);
                if cell.align == Alignment::Default {
                    cell.align = alignment(*row);
                }
                cells.push(cell);
            }
            body.push(cells);
        }
    }
    let mut t = Table::layout(body, caption.unwrap_or_default())?;
    t.position = crate::model::TablePosition::from_html(n).map(Box::new);
    t.set_widths(&widths);
    Ok(t)
}

pub fn markup<T>(t: &Table<T>, mut render: impl FnMut(&T) -> Result<String>) -> Result<String> {
    let mut out = String::new();
    t.open_html(&mut out);
    let caption = render(&t.caption)?;
    if !caption.is_empty() {
        write!(out, "<caption>{caption}</caption>").unwrap();
    }
    t.colgroup(&mut out);
    for (i, row) in t.rows.iter().enumerate() {
        if i == 0 && t.headers > 0 {
            out.push_str("<thead>");
        }
        if i == t.headers {
            out.push_str("<tbody>");
        }
        out.push_str("<tr>");
        for c in row.iter().filter(|c| c.origin()) {
            let tag = if c.header { "th" } else { "td" };
            write!(out, "<{tag}").unwrap();
            if c.colspan > 1 {
                write!(out, r#" colspan="{}""#, c.colspan).unwrap();
            }
            if c.rowspan > 1 {
                write!(out, r#" rowspan="{}""#, c.rowspan).unwrap();
            }
            if let Some(a) = c.align.value() {
                write!(out, r#" align="{a}""#).unwrap();
            }
            write!(out, ">{}</{tag}>", render(&c.body)?).unwrap();
        }
        out.push_str("</tr>");
        if i + 1 == t.headers {
            out.push_str("</thead>");
        }
        if out.len() > 64 * 1024 * 1024 {
            return Err(invalid("Oversized table"));
        }
    }
    if t.headers < t.rows.len() {
        out.push_str("</tbody>");
    }
    out.push_str("</table>");
    Ok(out)
}

fn text_node(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut space = false;
    for c in text.chars() {
        if c.is_ascii_whitespace() {
            if !space {
                out.push(' ');
            }
            space = true;
        } else {
            space = false;
            out.push(c);
        }
    }
    out
}

// A complex table, figure or definition is represented by one HTML block
// in the draft. CommonMark will not tokenize its inner Markdown. Recover
// only footnote references, leaving code and arbitrary inline text alone.
fn push_text(out: &mut Line, text: String) {
    if !text.contains("[^") {
        out.push(Run::Text(text));
        return;
    }
    static NOTE: std::sync::LazyLock<regex::Regex> =
        std::sync::LazyLock::new(|| regex::Regex::new(r"\[\^([\p{L}\p{N}_-]{1,128})\]").unwrap());
    let mut pos = 0;
    for cap in NOTE.captures_iter(&text) {
        let m = cap.get(0).unwrap();
        if pos < m.start() {
            out.push(Run::Text(text[pos..m.start()].to_owned()));
        }
        out.push(Run::Note {
            id: cap[1].to_owned(),
            primary: false,
        });
        pos = m.end();
    }
    if pos < text.len() {
        out.push(Run::Text(text[pos..].to_owned()));
    }
}

fn contents(
    node: NodeRef<'_>,
    image: &mut impl FnMut(&str, Picture) -> Result<Run>,
    depth: usize,
) -> Result<Line> {
    if depth > 40 {
        return Err(invalid("HTML inline content is nested too deeply"));
    }
    let mut out = Line::new();
    let mut after_block = false;
    for n in node.children_it(false) {
        if n.is_text() {
            let s = text_node(&n.text());
            if s.is_empty() || s == " " && (after_block || out.is_empty() && depth == 0) {
                continue;
            }
            if after_block {
                out.push(Run::Break);
                after_block = false;
            }
            push_text(&mut out, s);
            continue;
        }
        if !n.is_element() {
            continue;
        }
        let name = n.node_name().unwrap_or_default();
        let tag = name.as_ref();
        if tag == "figcaption" && node.has_name("figure") {
            continue;
        }
        if matches!(
            tag,
            "script" | "style" | "template" | "iframe" | "object" | "embed" | "noscript"
        ) {
            continue;
        }
        let block = matches!(tag, "p" | "div" | "li" | "pre" | "blockquote");
        if (after_block || block) && !out.is_empty() && !matches!(out.last(), Some(Run::Break)) {
            out.push(Run::Break);
        }
        after_block = block;
        let run = match tag {
            "br" => Run::Break,
            "a" if n.attr("data-mdre-note").is_some() => Run::Note {
                id: n.attr("data-mdre-note").unwrap().to_string(),
                primary: false,
            },
            "table" => {
                return Err(invalid(
                    "Nested tables cannot be represented in a Markdown cell",
                ));
            }
            "code" | "kbd" | "pre" => Run::Code(n.text().to_string()),
            "img" => {
                let info = Picture::from_html(n);
                if let Some(src) = n.attr("src")
                    && !src.is_empty()
                    && (super::safe_link(&src) || src.starts_with("data:image/"))
                {
                    image(&src, info)?
                } else {
                    Run::Text(info.alt)
                }
            }
            "math" => {
                let text =
                    crate::import::math_markup(&n.html()).unwrap_or_else(|_| n.text().to_string());
                literal_math(text)
            }
            "span" | "div"
                if n.has_class("math")
                    && (n.has_class("inline") || n.has_class("display"))
                    && !n.descendants_it().any(|c| c.has_name("math")) =>
            {
                literal_math(super::inline_math(n))
            }
            _ => {
                let mut body = contents(n, image, depth + 1)?;
                if tag == "span" && !body.is_empty() {
                    if let Some(group) = crate::model::Group::read(n)
                        && crate::model::Group::supported(&body)
                    {
                        out.push(Run::Group(Box::new(group), body));
                        continue;
                    }
                    if let Some(frame) = crate::model::TextBox::read(n)
                        && crate::model::TextBox::supports(&body)
                    {
                        out.push(Run::TextBox(Box::new(frame), body));
                        continue;
                    }
                    let font = crate::model::Typeface::read(n, false);
                    if !font.is_empty() {
                        body = vec![Run::Styled(Box::new(font), body)];
                    }
                }
                if tag == "span"
                    && let Some(change) = crate::model::Review::from_span(n)
                    && (!change.marker() || body.is_empty())
                {
                    out.push(Run::Review(change, body));
                    continue;
                }
                let mark = match tag {
                    "em" | "i" => Mark::Emphasis,
                    "strong" | "b" => Mark::Strong,
                    "mark" => Mark::Highlight,
                    "ins" | "del" if let Some(mark) = super::diff(n) => mark,
                    "u" | "ins" => Mark::Underline,
                    "del" | "strike" | "s" => Mark::Strike,
                    "sub" => Mark::Subscript,
                    "sup" => Mark::Superscript,
                    "a" if n
                        .attr("href")
                        .is_some_and(|s| !s.is_empty() && super::safe_link(&s)) =>
                    {
                        out.push(Run::Link {
                            label: body,
                            href: n.attr("href").unwrap().to_string(),
                            title: n.attr("title").unwrap_or_default().to_string(),
                        });
                        continue;
                    }
                    _ => {
                        out.extend(body);
                        continue;
                    }
                };
                Run::Span(mark, body)
            }
        };
        out.push(run);
    }
    Ok(out)
}
fn literal_math(text: String) -> Run {
    let text = text.trim();
    for sep in ["$$", "$"] {
        if let Some(s) = text.strip_prefix(sep).and_then(|s| s.strip_suffix(sep)) {
            return Run::Math {
                tex: s.trim().to_owned(),
                display: sep == "$$",
            };
        }
    }
    Run::Text(text.to_owned())
}
pub fn line(
    node: NodeRef<'_>,
    image: &mut impl FnMut(&str, Picture) -> Result<Run>,
) -> Result<Line> {
    let mut runs = contents(node, image, 0)?;
    if let Some(Run::Text(s)) = runs.first_mut() {
        *s = s.trim_start_matches(' ').to_owned();
    }
    if let Some(Run::Text(s)) = runs.last_mut() {
        s.truncate(s.trim_end_matches(' ').len());
    }
    runs.retain(|r| !matches!(r,Run::Text(s) if s.is_empty()));
    Ok(runs)
}

fn escaped(s: &str) -> String {
    escape(s).replace('\r', "&#13;").replace('\n', "&#10;")
}
pub fn inline(runs: &Line, images: &[String]) -> String {
    let mut out = String::new();
    for r in runs {
        match r {
            Run::Text(s) => out.push_str(&escaped(s)),
            Run::Code(s) => write!(out, "<code>{}</code>", escaped(s)).unwrap(),
            Run::Review(change, body) => out.push_str(&change.span(&inline(body, images))),
            Run::Styled(font, body) => out.push_str(&font.wrap(inline(body, images))),
            Run::Group(group, body) => out.push_str(&group.wrap(&inline(body, images))),
            Run::TextBox(frame, body) => out.push_str(&frame.wrap(&inline(body, images))),
            Run::Span(mark, label) => {
                let (open, close) = mark.html();
                write!(out, "{open}{}{close}", inline(label, images)).unwrap();
            }
            Run::Image { info, index } => out.push_str(&info.markup(&images[*index])),
            Run::Link { label, href, title } => {
                let content = inline(label, images);
                if super::safe_link(href) {
                    write!(out, r#"<a href="{}""#, escaped(href)).unwrap();
                    if !title.is_empty() {
                        write!(out, r#" title="{}""#, escaped(title)).unwrap();
                    }
                    write!(out, ">{content}</a>").unwrap();
                } else {
                    out.push_str(&content);
                }
            }
            Run::Break => out.push_str("<br>"),
            Run::Note { id, .. } => write!(out, "[^{}]", escaped(id)).unwrap(),
            Run::Math { tex, display } => {
                let (kind, left, right) = if *display {
                    ("display", r"\[", r"\]")
                } else {
                    ("inline", r"\(", r"\)")
                };
                write!(
                    out,
                    r#"<span class="math {kind}">{left}{}{right}</span>"#,
                    escaped(tex)
                )
                .unwrap();
            }
        }
    }
    out
}

pub(super) fn paragraph_tag(n: NodeRef<'_>) -> Option<u8> {
    Some(match n.node_name().as_deref()? {
        "p" => 0,
        "h1" => 1,
        "h2" => 2,
        "h3" => 3,
        "h4" => 4,
        "h5" => 5,
        "h6" => 6,
        _ => return None,
    })
}

pub fn rich(
    node: NodeRef<'_>,
    mut image: impl FnMut(&str, Picture) -> Result<Run>,
) -> Result<Option<Block>> {
    if node.has_name("figure") && !node.descendants_it().any(|v| v.has_name("table")) {
        let mut caption = Vec::new();
        for c in node.children_it(false).filter(|c| c.has_name("figcaption")) {
            if !caption.is_empty() {
                caption.push(Run::Break);
            }
            caption.extend(line(c, &mut image)?);
        }
        return Ok(Some(Block::Figure {
            body: line(node, &mut image)?,
            caption,
        }));
    }
    if node.has_name("dl") {
        let mut parts = Vec::new();
        for n in node
            .descendants_it()
            .filter(|v| v.has_name("dt") || v.has_name("dd"))
        {
            if n.ancestors_it(None)
                .find(|a| a.has_name("dl"))
                .map(|v| v.id)
                != Some(node.id)
            {
                continue;
            }
            parts.push(Definition {
                term: n.has_name("dt"),
                body: line(n, &mut image)?,
            });
        }
        if !parts.is_empty() {
            return Ok(Some(Block::Definitions(parts)));
        }
    }
    if (node.has_class("page-break") || node.has_class("section-break"))
        && node.text().trim().is_empty()
        && !node.descendants_it().any(|v| v.has_name("img"))
    {
        use crate::model::page::{Break, Page, Section};
        if let Some(start) = node
            .attr("data-page-section")
            .as_deref()
            .and_then(Break::parse)
        {
            let entries = node
                .attrs()
                .into_iter()
                .filter_map(|attr| {
                    let key = attr.name.local.strip_prefix("data-")?;
                    key.starts_with("page-")
                        .then(|| (key.to_owned(), attr.value.to_string()))
                })
                .collect();
            return Ok(Some(Block::Section(Box::new(Section {
                start,
                page: Page::from_metadata(&entries),
            }))));
        }
        if node.has_class("page-break") {
            return Ok(Some(Block::PageBreak));
        }
    }
    if let Some(level) = paragraph_tag(node) {
        let layout = crate::model::Layout::from_html(node);
        if !layout.is_empty() {
            let paragraph = crate::model::Paragraph {
                runs: line(node, &mut image)?,
                layout,
            };
            return Ok(Some(if level == 0 {
                Block::Paragraph(paragraph)
            } else {
                Block::Heading(level, paragraph)
            }));
        }
    }
    Ok(None)
}

pub fn figure(body: &str, caption: &str) -> String {
    if caption.is_empty() {
        format!("<figure>{body}</figure>")
    } else {
        format!("<figure>{body}<figcaption>{caption}</figcaption></figure>")
    }
}
pub fn definitions(parts: &[Definition], images: &[String]) -> String {
    let mut out = String::from("<dl>");
    for part in parts {
        let tag = if part.term { "dt" } else { "dd" };
        write!(out, "<{tag}>{}</{tag}>", inline(&part.body, images)).unwrap();
    }
    out.push_str("</dl>");
    out
}

fn collect_image<'a>(images: &'a mut Vec<String>) -> impl FnMut(&str, Picture) -> Result<Run> + 'a {
    |src, info| {
        let index = images.len();
        images.push(src.to_owned());
        Ok(Run::Image { info, index })
    }
}

pub(super) fn preserve(doc: &Document, mut reserve: impl FnMut(String) -> String) -> Result<()> {
    for n in doc
        .select("figure,dl,div.page-break,div.section-break,hr.page-break,p,h1,h2,h3,h4,h5,h6")
        .nodes()
    {
        if paragraph_tag(*n).is_some()
            && n.ancestors_it(None).any(|a| {
                matches!(
                    a.node_name().as_deref(),
                    Some("figure" | "dl" | "table" | "pre")
                )
            })
        {
            continue;
        }
        let mut images = Vec::new();
        let Some(block) = rich(*n, collect_image(&mut images))? else {
            continue;
        };
        let draft = match block {
            Block::Figure { body, caption } => {
                figure(&inline(&body, &images), &inline(&caption, &images))
            }
            Block::Definitions(parts) => definitions(&parts, &images),
            Block::PageBreak => PAGE_BREAK.to_owned(),
            Block::Section(s) => s.html(),
            Block::Paragraph(p) => p.layout.html(None, &inline(&p, &images)),
            Block::Heading(level, p) => p.layout.html(Some(level), &inline(&p, &images)),
            _ => unreachable!(),
        };
        n.replace_with_html(format!("<p>{}</p>", reserve(draft)));
    }
    for node in doc.select("table").nodes() {
        if !node.descendants_it().any(|n| n.has_name("tr")) {
            continue;
        }
        let mut images = Vec::new();
        let grid = table(*node, |cell| line(cell, &mut collect_image(&mut images)))?;
        let draft = if grid.needs_html() || !grid.caption.is_empty() {
            markup(&grid, |runs| Ok(inline(runs, &images)))?
        } else {
            crate::import::pipe_table(&grid, &images)?
        };
        node.replace_with_html(format!("<p>{}</p>", reserve(draft)));
    }
    Ok(())
}
