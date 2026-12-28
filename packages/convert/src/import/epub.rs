use super::{
    Archive, archive::resolve, attr, check_len, children, descendant, invalid, markdown, tag, xml,
};
use crate::{html, media};
use std::{
    collections::{HashMap, HashSet},
    fmt::Write,
    io::Result,
};

fn chapter(input: &str, title: &str) -> Result<dom_query::Document> {
    let doc = html::parse(input)?;
    // Omit only generated title-page headings and the synthetic chapter
    // marker. Retain a real heading even if the author named it after the book.
    for h in doc.select("h1.title,h1.unnumbered").nodes() {
        let text = h.text();
        if h.descendants_it()
            .any(|n| n.has_name("img") || n.has_name("a"))
        {
            continue;
        }
        let titlepage = h.has_class("title")
            && h.ancestors_it(None).any(|p| {
                p.has_class("titlepage") || p.attr("epub:type").as_deref() == Some("titlepage")
            });
        let synthetic = h.has_class("unnumbered") && h.attr("id").as_deref() == Some("start");
        if h.has_class("unnumbered") && text.trim().is_empty()
            || ((titlepage || synthetic) && text.trim() == title.trim())
        {
            h.remove_from_parent();
        }
    }
    Ok(doc)
}

// Endnotes are often in an auxiliary XHTML file (linear="no" or
// outside the spine). Index only referenced note elements, never the
// surrounding cover, navigation page, or other non-reading material.
fn note_part(input: &str, wanted: &HashSet<String>) -> Result<String> {
    let doc = html::parse(input)?;
    let mut fragment = String::new();
    let mut seen = HashSet::new();
    for n in html::note_nodes(&doc) {
        if let Some(id) = n.attr("id")
            && wanted.contains(&*id)
            && seen.insert(id.clone())
        {
            write!(
                fragment,
                r#"<aside id="{}" role="doc-footnote">{}</aside>"#,
                crate::xml::escape(&*id),
                n.inner_html()
            )
            .unwrap();
            check_len(fragment.len())?;
        }
    }
    Ok(fragment)
}

fn html_kind(kind: Option<&str>) -> bool {
    matches!(
        kind,
        None | Some("application/xhtml+xml" | "text/html" | "application/xml")
    )
}

pub(super) fn read(zip: &Archive) -> Result<String> {
    let container = xml(zip.text("META-INF/container.xml")?)?;
    let package = descendant(container.root(), "rootfile")
        .and_then(|n| attr(n, "full-path"))
        .ok_or_else(|| invalid("Missing EPUB root file"))?;
    let path = resolve("", package)?;
    let opf = xml(zip.text(&path)?)?;
    let root = opf.root_element();
    let manifest = descendant(root, "manifest").ok_or_else(|| invalid("Missing EPUB manifest"))?;
    let spine = descendant(root, "spine").ok_or_else(|| invalid("Missing EPUB reading order"))?;
    let mut items = HashMap::new();
    for n in children(manifest).filter(|n| tag(*n) == "item") {
        if let (Some(id), Some(href)) = (attr(n, "id"), attr(n, "href"))
            && items.insert(id, (href, attr(n, "media-type"))).is_some()
        {
            return Err(invalid("Duplicate EPUB manifest ID"));
        }
    }
    let mut out = String::new();
    if let Some(meta) = descendant(root, "metadata") {
        let get = |name| descendant(meta, name).and_then(|n| n.text()).unwrap_or("");
        markdown::metadata(
            &mut out,
            [
                ("title", get("title")),
                ("author", get("creator")),
                ("lang", get("language")),
            ],
        );
    }
    let start = out.len();
    let mut total = 0usize;
    let title = descendant(root, "metadata")
        .and_then(|m| descendant(m, "title"))
        .and_then(|v| v.text())
        .unwrap_or("");
    let mut ids = html::Ids::default();
    let mut index = HashMap::new();
    let mut volume = 0usize;
    let mut targets: HashMap<String, HashSet<String>> = HashMap::new();
    let mut parts = Vec::new();
    let mut chapters = 0usize;
    for entry in children(spine).filter(|n| tag(*n) == "itemref") {
        if attr(entry, "linear") == Some("no") {
            continue;
        }
        let (href, kind) = attr(entry, "idref")
            .and_then(|id| items.get(id))
            .ok_or_else(|| invalid("Unresolved EPUB chapter"))?;
        if !html_kind(*kind) {
            return Err(invalid("Unsupported EPUB spine media type"));
        }
        chapters += 1;
        if chapters > 8192 {
            return Err(invalid("Too many EPUB chapters"));
        }
        let part = resolve(&path, href)?;
        let input = zip.text(&part)?;
        total = total.saturating_add(input.len());
        check_len(total)?;
        // Index the spine before conversion to handle forward links. Only
        // retain ids between passes, not all the expanded DOMs of the book.
        let doc = chapter(input, title)?;
        let links = html::anchors(&doc, &mut ids);
        for (k, v) in &links {
            volume += k.len() + v.len();
            check_len(volume)?;
        }
        for a in doc.select("a[href]").nodes() {
            let Some(href) = a.attr("href") else { continue };
            if let Some((file, id)) = href.split_once('#')
                && !file.is_empty()
                && !file.contains('?')
                && !id.is_empty()
                && let Ok(file) = resolve(&part, file)
                && let Ok(id) = percent_encoding::percent_decode_str(id).decode_utf8()
            {
                volume += file.len() + id.len();
                check_len(volume)?;
                targets.entry(file).or_default().insert(id.into_owned());
            }
        }
        index.entry(part.clone()).or_insert(links);
        parts.push((part, None));
    }
    if !targets.is_empty() {
        for entry in children(manifest).filter(|n| tag(*n) == "item") {
            if !html_kind(attr(entry, "media-type")) {
                continue;
            }
            let Some(file) = attr(entry, "href").and_then(|s| resolve(&path, s).ok()) else {
                continue;
            };
            if index.contains_key(&file) || zip.get(&file).is_none() {
                continue;
            }
            let Some(wanted) = targets.remove(&file) else {
                continue;
            };
            let input = zip.text(&file)?;
            total += input.len();
            check_len(total)?;
            let fragment = note_part(input, &wanted)?;
            if !fragment.is_empty() {
                volume += fragment.len();
                check_len(volume)?;
                let links = html::anchors(&html::parse(&fragment)?, &mut ids);
                index.insert(file.clone(), links);
                parts.push((file, Some(fragment)));
            }
        }
    }
    for (part, fragment) in parts {
        let doc = match fragment {
            Some(body) => html::parse(&body)?,
            None => chapter(zip.text(&part)?, title)?,
        };
        let body = html::convert(
            doc,
            &index[&part],
            |src| {
                if src.starts_with("data:")
                    || src.starts_with("http://")
                    || src.starts_with("https://")
                    || src.starts_with("//")
                {
                    return Ok(src.to_owned());
                }
                let file = resolve(&part, src)?;
                let data = zip.require(&file)?;
                total = total.saturating_add(data.len().saturating_mul(4) / 3 + 32);
                check_len(total)?;
                media::data_url(data)
            },
            |href| {
                if href.is_empty() || href.contains('?') {
                    return None;
                }
                let (file, id) = href.split_once('#').unwrap_or((href, ""));
                let file = if file.is_empty() {
                    part.clone()
                } else {
                    resolve(&part, file).ok()?
                };
                html::target(index.get(&file)?, id)
            },
        )?;
        if !body.trim().is_empty() {
            out.push_str(&body);
            out.push_str("\n\n");
        }
        check_len(out.len())?;
    }
    if out.len() == start {
        return Err(invalid("EPUB has no readable chapters"));
    }
    Ok(out)
}
