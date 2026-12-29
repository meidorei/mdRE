//! Convert an imported document into a new, unsaved Markdown buffer. This
//! layer accepts bytes, never a filesystem path, process or network client.
mod archive;
mod docx;
mod epub;
mod equations;
mod layout;
mod markdown;
pub(crate) use markdown::{escape as escape_prose, pipe_table};
mod markup;
pub(crate) use markup::FormulaMacros;
mod odt;
mod opml;

use crate::{html, invalid};
use archive::Archive;
use regex::Regex;
use roxmltree::{Document, Node, ParsingOptions};
use std::{borrow::Cow, io::Result, sync::LazyLock};

pub const MAX_INPUT: usize = 128 * 1024 * 1024;
pub(super) const MAX_MARKDOWN: usize = 64 * 1024 * 1024;
const MAX_TEXT: usize = 32 * 1024 * 1024;

fn check_len(n: usize) -> Result<()> {
    if n > MAX_MARKDOWN {
        Err(invalid("Imported Markdown exceeds the document limit"))
    } else {
        Ok(())
    }
}

fn decode(data: &[u8], html: bool) -> Result<Cow<'_, str>> {
    use encoding_rs::{Encoding, UTF_8};
    if data.len() > MAX_TEXT {
        return Err(invalid("Text document exceeds the import limit"));
    }
    static META: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"(?i)<meta\s+[^>]*charset\s*=\s*["']?\s*([a-z0-9_.:-]+)"#).unwrap()
    });
    let (encoding, skip) = Encoding::for_bom(data).unwrap_or_else(|| {
        let encoding = if html {
            let head = String::from_utf8_lossy(&data[..data.len().min(2048)]);
            META.captures(&head)
                .and_then(|m| Encoding::for_label(m[1].as_bytes()))
        } else {
            None
        };
        (encoding.unwrap_or(UTF_8), 0)
    });
    let decoded = encoding
        .decode_without_bom_handling_and_without_replacement(&data[skip..])
        .ok_or_else(|| invalid("Invalid text encoding in document"))?;
    if decoded.contains('\0') {
        return Err(invalid("Unexpected binary data in text document"));
    }
    if decoded.contains('\r') {
        Ok(Cow::Owned(
            decoded.replace("\r\n", "\n").replace('\r', "\n"),
        ))
    } else {
        Ok(decoded)
    }
}

pub fn import(extension: &str, data: &[u8]) -> Result<String> {
    read(extension, data, false)
}

/// Recover edits and annotations only after an explicit request. Normal
/// imports and file drops must never resurrect deleted or private text.
pub fn import_with_review(extension: &str, data: &[u8]) -> Result<String> {
    read(extension, data, true)
}

fn read(extension: &str, data: &[u8], review: bool) -> Result<String> {
    if data.is_empty() || data.len() > MAX_INPUT {
        return Err(invalid("Empty or oversized input document"));
    }
    let ext = extension.trim_start_matches('.').to_ascii_lowercase();
    let mut result = match ext.as_str() {
        "docx" => docx::read(&Archive::open(data)?, review)?,
        "odt" => odt::read(&Archive::open(data)?, review)?,
        _ if review => return Err(invalid("Review import requires a DOCX or ODT document")),
        "epub" => epub::read(&Archive::open(data)?)?,
        "html" | "htm" => html::markdown(&decode(data, true)?)?,
        "opml" => opml::read(&decode(data, false)?)?,
        "latex" | "ltx" | "tex" | "rst" | "rest" | "org" | "wiki" | "dokuwiki" | "textile" => {
            markup::read(&ext, &decode(data, false)?)?
        }
        _ => return Err(invalid("Unsupported import format")),
    };
    check_len(result.len())?;
    if matches!(
        ext.as_str(),
        "html" | "htm" | "epub" | "wiki" | "dokuwiki" | "textile" | "org" | "rst" | "rest"
    ) {
        result = crate::markdown::protect_literals(result);
        check_len(result.len())?;
    }
    let len = result.trim_end().len();
    if len == 0 {
        return Err(invalid("No readable text or images in document"));
    }
    result.truncate(len);
    result.push('\n');
    Ok(result)
}

fn xml(text: &str) -> Result<Document<'_>> {
    if text.len() > MAX_TEXT {
        return Err(invalid("Document XML exceeds the size limit"));
    }
    let tree = Document::parse_with_options(
        text,
        ParsingOptions {
            nodes_limit: 500_000,
            allow_dtd: false,
            ..Default::default()
        },
    )
    .map_err(|e| invalid(format!("Invalid document XML: {e}")))?;
    if tree.descendants().any(|n| n.ancestors().nth(80).is_some()) {
        return Err(invalid("Document XML is too deeply nested"));
    }
    Ok(tree)
}

fn tag<'a>(n: Node<'a, '_>) -> &'a str {
    n.tag_name().name()
}
fn attr<'a>(n: Node<'a, '_>, key: &str) -> Option<&'a str> {
    n.attributes().find(|a| a.name() == key).map(|a| a.value())
}
fn children<'a, 'd>(n: Node<'a, 'd>) -> impl Iterator<Item = Node<'a, 'd>> {
    n.children().filter(|n| n.is_element())
}
fn child<'a, 'd>(n: Node<'a, 'd>, key: &str) -> Option<Node<'a, 'd>> {
    children(n).find(|n| tag(*n) == key)
}
fn descendant<'a, 'd>(n: Node<'a, 'd>, key: &str) -> Option<Node<'a, 'd>> {
    n.descendants().find(|n| tag(*n) == key)
}
fn text(n: Node<'_, '_>) -> String {
    n.descendants()
        .filter(|n| n.is_text())
        .filter_map(|n| n.text())
        .collect()
}

pub(crate) fn math_markup(raw: &str) -> Result<String> {
    let doc = xml(raw)?;
    Ok(equations::formula(doc.root_element()))
}
