//! HTML and XHTML go through the same offline, non-executing DOM reader.
pub(crate) mod structure;
use crate::{
    invalid,
    model::{Delimiter, Mark, Number},
};
use dom_query::{Document, NodeRef};
use std::{collections::HashMap, io::Result};

pub(super) fn diff(node: NodeRef<'_>) -> Option<Mark> {
    if !node.has_class("idiff") {
        return None;
    }
    match node.node_name().as_deref() {
        Some("ins") if node.has_class("addition") => Some(Mark::Addition),
        Some("del") if node.has_class("deletion") => Some(Mark::Removal),
        _ => None,
    }
}

pub fn safe_link(url: &str) -> bool {
    if url.len() > 65_536 || url.chars().any(char::is_control) {
        return false;
    }
    let url = url.trim_start();
    let head = url.split(['/', '#', '?']).next().unwrap_or("");
    let Some((scheme, _)) = head.split_once(':') else {
        return !url.starts_with("\\\\");
    };
    matches!(
        scheme.to_ascii_lowercase().as_str(),
        "http" | "https" | "mailto" | "ftp" | "tel"
    )
}

// Some HTML producers use styled text in place of MathML. Reconstruct
// simple exponents and indices without interpreting arbitrary HTML as TeX.
fn inline_math(node: dom_query::NodeRef<'_>) -> String {
    fn collect(node: dom_query::NodeRef<'_>, out: &mut String) {
        if node.is_text() {
            out.push_str(&node.text());
        } else if node.is_element() {
            let name = node.node_name();
            let script = match name.as_deref() {
                Some("sup") => "^{",
                Some("sub") => "_{",
                _ => "",
            };
            out.push_str(script);
            for child in node.children_it(false) {
                collect(child, out);
            }
            if !script.is_empty() {
                out.push('}');
            }
        }
    }
    let mut text = String::new();
    collect(node, &mut text);
    let display = node.has_class("display");
    let source = text.trim();
    let tex = source
        .strip_prefix(r"\(")
        .and_then(|s| s.strip_suffix(r"\)"))
        .or_else(|| {
            source
                .strip_prefix(r"\[")
                .and_then(|s| s.strip_suffix(r"\]"))
        })
        .unwrap_or(source);
    crate::math::literal(tex, display)
}

pub fn markdown(html: &str) -> Result<String> {
    let doc = parse(html)?;
    let anchors = anchors(&doc, &mut Ids::default());
    convert(
        doc,
        &anchors,
        |src| Ok(src.to_owned()),
        |href| target(&anchors, href.strip_prefix('#').filter(|s| !s.is_empty())?),
    )
}

/// Both HTML and wiki/textile imports can carry an ordered list style
/// in the type attribute or as a CSS property from an office converter.
pub(crate) fn list_style(list: dom_query::NodeRef<'_>) -> (Number, Delimiter) {
    let mut number = Number::from_html(list.attr("type").as_deref());
    if let Some(style) = list.attr("style") {
        for property in style.split(';') {
            if let Some((key, value)) = property.split_once(':')
                && key.trim().eq_ignore_ascii_case("list-style-type")
            {
                number = match value.trim().to_ascii_lowercase().as_str() {
                    "upper-alpha" | "upper-latin" => Number::AlphaUpper,
                    "lower-alpha" | "lower-latin" => Number::Alpha,
                    "upper-roman" => Number::RomanUpper,
                    "lower-roman" => Number::Roman,
                    "decimal" => Number::Decimal,
                    _ => number,
                };
            }
        }
    }
    let delimiter = if list.has_class("two-parens") {
        Delimiter::TwoParens
    } else if list.has_class("one-paren") {
        Delimiter::OneParen
    } else {
        Delimiter::Period
    };
    (number, delimiter)
}

// dom_query serializes ordered lists as decimal GFM. Record other labels on
// each item and reserve their column width so nested content stays aligned.
fn ordered_markers(doc: &Document) -> HashMap<String, String> {
    let mut markers = HashMap::new();
    for list in doc.select("ol[type], ol.one-paren, ol.two-parens").nodes() {
        let (style, delimiter) = list_style(*list);
        if style == Number::Decimal && delimiter == Delimiter::Period {
            continue;
        }
        let mut number = list
            .attr("start")
            .and_then(|s| s.parse().ok())
            .unwrap_or(1u32);
        let items: Vec<_> = list
            .children_it(false)
            .filter(|node| node.has_name("li"))
            .collect();
        for li in items {
            number = li
                .attr("value")
                .and_then(|s| s.parse().ok())
                .unwrap_or(number);
            let label = delimiter.markdown(style, number);
            number = number.saturating_add(1);
            let first = li
                .children_it(false)
                .find(|n| !n.is_text() || !n.text().trim().is_empty());
            let Some(first) = first else { continue };
            let node = if first.has_name("p") { first } else { li };
            let key = format!("mdre{}list", uuid::Uuid::new_v4().simple());
            node.prepend_child(&doc.tree.new_text(key.clone()));
            let width = label.len().saturating_sub(2).min(8);
            li.set_attr("value", &format!("1{}", "0".repeat(width)));
            markers.insert(key, label);
        }
    }
    markers
}

pub fn parse(html: &str) -> Result<Document> {
    if html.len() > 32 * 1024 * 1024
        || html.bytes().filter(|&c| c == b'<').take(400_001).count() > 400_000
    {
        return Err(invalid("HTML input exceeds the conversion limits"));
    }
    let doc = Document::from(html);
    for n in doc.root().descendants_it() {
        if n.ancestors_it(Some(97)).count() > 96 {
            return Err(invalid("HTML is nested too deeply"));
        }
    }
    doc.select("script,style,iframe,object,embed,base,template,form,link,meta,noscript")
        .remove();
    Ok(doc)
}

// Footnote IDs belong to a single HTML file. EPUB writers commonly restart
// at fn1 for each chapter, so allocate Markdown labels across the whole spine.
#[derive(Default)]
pub struct Ids {
    headings: crate::model::HeadingIds,
    notes: crate::model::HeadingIds,
}

#[derive(Clone)]
pub enum Target {
    Heading(String),
    Note(String),
}
impl Target {
    pub fn len(&self) -> usize {
        match self {
            Self::Heading(s) | Self::Note(s) => s.len(),
        }
    }
}

pub(crate) fn note_nodes(doc: &Document) -> Vec<dom_query::NodeRef<'_>> {
    doc.select("aside[id], li[id], div[id]")
        .nodes()
        .iter()
        .copied()
        .filter(|node| {
            let kind = node
                .attr("epub:type")
                .or_else(|| node.attr("role"))
                .or_else(|| node.attr("type"));
            kind.is_some_and(|k| {
                k.split_whitespace()
                    .any(|s| matches!(s, "footnote" | "endnote" | "doc-footnote" | "doc-endnote"))
            }) || node.has_name("li")
                && node.ancestors_it(Some(2)).any(|p| {
                    p.has_class("footnotes") || p.attr("role").as_deref() == Some("doc-endnotes")
                })
        })
        .collect()
}

pub fn anchors(doc: &Document, ids: &mut Ids) -> HashMap<String, Target> {
    let mut anchors = HashMap::new();
    for node in note_nodes(doc) {
        let Some(id) = node.attr("id").filter(|s| !s.is_empty()) else {
            continue;
        };
        let base: String = id
            .strip_prefix("fn")
            .filter(|s| !s.is_empty())
            .unwrap_or(&id)
            .chars()
            .filter(|c| c.is_alphanumeric() || matches!(c, '-' | '_'))
            .take(128)
            .collect();
        let label = ids.notes.next(if base.is_empty() { "note" } else { &base });
        anchors.entry(id.to_string()).or_insert(Target::Note(label));
    }
    for h in doc.select("h1,h2,h3,h4,h5,h6").nodes() {
        let slug = ids.headings.next(&h.text());
        if slug.is_empty() || slug.len() >= 4096 {
            continue;
        }
        let target = Target::Heading(format!("#{slug}"));
        // A filename with no fragment points to the first heading in that
        // chapter. Pandoc often places the actual id on the wrapping section.
        anchors
            .entry(String::new())
            .or_insert_with(|| target.clone());
        for node in [Some(*h), h.parent().filter(|p| p.has_name("section"))]
            .into_iter()
            .flatten()
        {
            if let Some(id) = node.attr("id").filter(|s| !s.is_empty()) {
                anchors
                    .entry(id.to_string())
                    .or_insert_with(|| target.clone());
            }
        }
    }
    anchors
}
pub fn target(anchors: &HashMap<String, Target>, fragment: &str) -> Option<Target> {
    let decoded = percent_encoding::percent_decode_str(fragment)
        .decode_utf8()
        .ok()?;
    anchors.get(decoded.as_ref()).cloned()
}

/// Replace forced CSS page boundaries with explicit blocks. A heading or
/// section that carries a break must keep its own content and semantics.
fn page_boundaries(node: dom_query::NodeRef<'_>) {
    let Some(style) = node.attr("style") else {
        return;
    };
    if !matches!(
        node.node_name().as_deref(),
        Some(
            "div"
                | "p"
                | "hr"
                | "section"
                | "article"
                | "h1"
                | "h2"
                | "h3"
                | "h4"
                | "h5"
                | "h6"
                | "figure"
                | "table"
        )
    ) {
        return;
    }
    let (mut before, mut after) = (false, false);
    for prop in style.split(';') {
        let Some((key, value)) = prop.split_once(':') else {
            continue;
        };
        let value = value.split('!').next().unwrap_or_default().trim();
        let forced = value.eq_ignore_ascii_case("always") || value.eq_ignore_ascii_case("page");
        match key.trim().to_ascii_lowercase().as_str() {
            "break-before" | "page-break-before" => before = forced,
            "break-after" | "page-break-after" => after = forced,
            _ => {}
        }
    }
    if !(before || after)
        || node.ancestors_it(None).any(|p| {
            matches!(
                p.node_name().as_deref(),
                Some("figure" | "table" | "dl" | "pre")
            )
        })
    {
        return;
    }
    if node.has_name("hr")
        || (node.has_name("div") || node.has_name("p"))
            && node.text().trim().is_empty()
            && node.children_it(false).all(|n| n.has_name("br"))
    {
        node.set_attr("class", "page-break");
        return;
    }
    const BREAK: &str = r#"<div class="page-break"></div>"#;
    if before
        && !node
            .prev_element_sibling()
            .is_some_and(|n| n.has_class("page-break"))
    {
        node.before_html(BREAK);
    }
    if after
        && !node
            .next_element_sibling()
            .is_some_and(|n| n.has_class("page-break"))
    {
        node.after_html(BREAK);
    }
}

pub fn convert(
    doc: Document,
    anchors: &HashMap<String, Target>,
    mut resolve: impl FnMut(&str) -> Result<String>,
    mut link: impl FnMut(&str) -> Option<Target>,
) -> Result<String> {
    let mut expanded = 0usize;
    for n in doc.select("*").nodes() {
        if matches!(n.node_name().as_deref(), Some("th" | "td" | "tr"))
            && let Some(a) = structure::alignment(*n).value()
        {
            n.set_attr("align", a);
        }
        page_boundaries(*n);
        if n.has_name("ol") && n.attr("style").is_some() {
            let (number, _) = list_style(*n);
            n.set_attr("type", number.html());
        }
        let font = n
            .has_name("span")
            .then(|| crate::model::Typeface::read(*n, false));
        let layout = structure::paragraph_tag(*n).map(|_| crate::model::Layout::from_html(*n));
        let wrap = if n.has_name("img") {
            let side = crate::model::Wrap::from_html(*n);
            n.remove_attr("align");
            side
        } else {
            None
        };
        if n.has_name("img") || n.has_name("col") {
            let size = crate::model::Size::from_html(*n);
            for (key, v) in [("width", size.width), ("height", size.height)] {
                if let Some(v) = v {
                    n.set_attr(key, &v.to_string());
                } else {
                    n.remove_attr(key);
                }
            }
        }
        for attr in n.attrs() {
            let name: &str = attr.name.local.as_ref();
            if name.starts_with("on")
                || matches!(
                    name,
                    "style" | "srcset" | "srcdoc" | "formaction" | "data-mdre-note"
                )
            {
                n.remove_attr(name);
            }
        }
        // Rebuild a small, typed subset after stripping all source styles.
        if let Some(font) = font.filter(|f| !f.is_empty()) {
            n.set_attr("style", &font.css());
        }
        if let Some(wrap) = wrap {
            n.set_attr("style", &wrap.css());
        }
        if let Some(layout) = layout {
            if layout.rtl {
                n.set_attr("dir", "rtl");
            }
            let css = layout.css();
            if !css.is_empty() {
                n.set_attr("style", &css);
            }
        }
        if let Some(href) = n.attr("href") {
            if !safe_link(&href) {
                n.remove_attr("href");
            } else if let Some(link) = link(&href) {
                expanded += link.len();
                if expanded > 32 * 1024 * 1024 {
                    return Err(invalid("HTML link expansion limit exceeded"));
                }
                match link {
                    Target::Heading(fragment) => n.set_attr("href", &fragment),
                    Target::Note(label) => n.set_attr("data-mdre-note", &label),
                }
            }
        }
    }
    for image in doc.select("img").nodes() {
        if let Some(src) = image.attr("src") {
            if src.starts_with("data:image/") {
                let bytes = crate::media::decode_url(&src)?;
                image.set_attr("src", &crate::media::data_url(&bytes)?);
            } else if !safe_link(&src) {
                image.remove_attr("src");
            } else {
                let src = resolve(&src)?;
                image.set_attr("src", &src);
            }
        }
    }
    // Leave checkbox inputs in place for the GFM list serializer. Math
    // and note labels need literal Markdown after HTML escaping has run.
    let mut markers = Vec::new();
    let mut reserve = |value: String| {
        let marker = format!("mdre{}end", uuid::Uuid::new_v4().simple());
        markers.push((marker.clone(), value));
        marker
    };
    doc.select("a.footnote-back, a[role=doc-backlink]").remove();
    // Match both EPUB asides and ordinary HTML endnote lists. Move the
    // definitions out of the list so they are not emitted as numbered items.
    let mut definitions = Vec::new();
    for node in note_nodes(&doc) {
        if let Some(id) = node.attr("id")
            && let Some(Target::Note(label)) = anchors.get(&*id)
        {
            definitions.push((node, format!("[^{label}]")));
        }
    }
    structure::preserve(&doc, &mut reserve)?;
    // Capture literal bodies before reserving images or math. A replacement
    // must never contain the private token of another replacement.
    for node in doc.select("ins.idiff,del.idiff").nodes() {
        if let Some(mark) = diff(*node)
            && !node.children_it(true).any(|c| c.is_element())
            && !node
                .ancestors_it(None)
                .any(|p| matches!(p.node_name().as_deref(), Some("code" | "pre" | "math")))
        {
            let (open, close) = mark.html();
            let text = crate::import::escape_prose(&node.text());
            node.replace_with_html(reserve(format!("{open}{text}{close}")));
        }
    }
    for node in doc.select("img[src]").nodes() {
        let info = crate::model::Picture::from_html(*node);
        if info.has_presentation() {
            let img = info.markup(&node.attr("src").unwrap());
            node.replace_with_html(reserve(img));
        }
    }
    for node in doc.select("a[data-mdre-note]").nodes() {
        if let Some(label) = node.attr("data-mdre-note") {
            node.replace_with_html(reserve(format!("[^{label}]")));
        }
    }
    for span in doc
        .select("span.math.inline, span.math.display, div.math.display")
        .nodes()
    {
        if !span
            .descendants_it()
            .any(|c| c.node_name().as_deref() == Some("math"))
        {
            span.replace_with_html(reserve(inline_math(*span)));
        }
    }
    for math in doc.select("math").nodes() {
        if let Ok(value) = crate::import::math_markup(&math.html()) {
            math.replace_with_html(reserve(value));
        }
    }
    // Keep only character properties reconstructed from typed values.
    // Leaving children in the tree preserves links, emphasis and equations.
    for node in doc
        .select("span[style],span[data-size-cs],span.text-box,span.drawing-group")
        .nodes()
    {
        if node
            .ancestors_it(None)
            .any(|p| matches!(p.node_name().as_deref(), Some("code" | "pre" | "math")))
        {
            continue;
        }
        if let Some(group) = crate::model::Group::read(*node) {
            node.prepend_html(reserve(group.open()));
            node.append_html(reserve("</span>".to_owned()));
            continue;
        }
        if let Some(frame) = crate::model::TextBox::read(*node) {
            node.prepend_html(reserve(frame.open()));
            node.append_html(reserve("</span>".to_owned()));
            continue;
        }
        let font = crate::model::Typeface::read(*node, false);
        if !font.is_empty() {
            node.prepend_html(reserve(format!("<span{}>", font.attrs(false))));
            node.append_html(reserve("</span>".to_owned()));
        }
    }
    // Reserve just the two safe tags. Descendants still go through the
    // normal serializer so links, code, nested emphasis and math survive.
    for node in doc.select("mark,sub,sup,ins.idiff,del.idiff").nodes() {
        if node
            .ancestors_it(None)
            .any(|p| matches!(p.node_name().as_deref(), Some("code" | "pre" | "math")))
        {
            continue;
        }
        let mark = if node.has_name("mark") {
            Mark::Highlight
        } else if node.has_name("sub") {
            Mark::Subscript
        } else if node.has_name("sup") {
            Mark::Superscript
        } else if let Some(mark) = diff(*node) {
            mark
        } else {
            continue;
        };
        let (open, close) = mark.html();
        node.rename("span");
        node.prepend_html(reserve(open.to_owned()));
        node.append_html(reserve(close.to_owned()));
    }
    for code in doc.select("pre > code.sourceCode").nodes() {
        if let Some(classes) = code.attr("class")
            && let Some(language) = classes.split_whitespace().find(|c| {
                !matches!(*c, "sourceCode" | "numberSource")
                    && c.chars()
                        .all(|ch| ch.is_alphanumeric() || matches!(ch, '_' | '-' | '+' | '#'))
            })
        {
            code.set_attr("class", &format!("language-{language}"));
        }
    }
    let lists = ordered_markers(&doc);
    let mut endnotes = String::new();
    if !definitions.is_empty() {
        doc.select("section.footnotes > hr, section[role=doc-endnotes] > hr")
            .remove();
    }
    for (node, label) in definitions {
        let body = Document::from(node.inner_html().as_ref()).md(None);
        let body = body.trim();
        let body = body.strip_prefix(". ").unwrap_or(body);
        endnotes.push_str(&format!("\n\n{label}: {}", body.replace('\n', "\n    ")));
        node.remove_from_parent();
        if endnotes.len() > 64 * 1024 * 1024 {
            return Err(invalid("Too many HTML notes"));
        }
    }
    let mut result = doc.md(None).trim().to_owned();
    result.push_str(&endnotes);
    if !lists.is_empty() {
        static LABEL: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
            regex::Regex::new(r"([0-9]{1,9}[.)] )?(mdre[a-f0-9]{32}list)").unwrap()
        });
        result = LABEL
            .replace_all(&result, |c: &regex::Captures<'_>| {
                match (lists.get(&c[2]), c.get(1)) {
                    (Some(label), Some(_)) => format!("{label} "),
                    (Some(_), None) => String::new(),
                    _ => c[0].to_owned(),
                }
            })
            .into_owned();
    }
    if !markers.is_empty() {
        let replacements: std::collections::HashMap<_, _> = markers.into_iter().collect();
        static MARKER: std::sync::LazyLock<regex::Regex> =
            std::sync::LazyLock::new(|| regex::Regex::new(r"mdre[a-f0-9]{32}end").unwrap());
        result = MARKER
            .replace_all(&result, |c: &regex::Captures<'_>| {
                replacements
                    .get(&c[0])
                    .cloned()
                    .unwrap_or_else(|| c[0].to_owned())
            })
            .into_owned();
    }
    if result.len() > 64 * 1024 * 1024 {
        return Err(invalid("HTML expansion limit exceeded"));
    }
    Ok(result.trim().to_owned())
}
