//! Import the final document by default. Only the explicit review action
//! opens comments.xml. A single reference must not duplicate a range.
use super::{
    Archive, Change, HashMap, HashSet, Node, Result, Review, attr, check_len, child, children, md,
    run_text, tag, xml,
};
use crate::invalid;

/// Our writer repeats a row revision around its runs for clients that
/// only understand inline changes. Only remove the complete outer layer
/// when every cell is covered by the same edit. Never visit its children:
/// inner edits (including ones by the same author) remain independent.
pub(super) fn row_mirrors(row: Node<'_, '_>, marker: Node<'_, '_>) -> HashSet<roxmltree::NodeId> {
    fn scan(n: Node<'_, '_>, marker: Node<'_, '_>, ids: &mut HashSet<roxmltree::NodeId>) -> bool {
        children(n).all(|c| match tag(c) {
            "trPr" | "tcPr" | "pPr" | "commentRangeStart" | "commentRangeEnd" => true,
            "tc" | "p" | "hyperlink" => scan(c, marker, ids),
            "r" if child(c, "commentReference").is_some() => true,
            "ins" | "del"
                if tag(c) == tag(marker)
                    && attr(c, "author") == attr(marker, "author")
                    && attr(c, "date") == attr(marker, "date") =>
            {
                ids.insert(c.id())
            }
            _ => false,
        })
    }
    let mut ids = HashSet::new();
    if !scan(row, marker, &mut ids) {
        ids.clear();
    }
    ids
}

pub(super) fn change(n: Node<'_, '_>, kind: Change) -> Review {
    Review::new(
        kind,
        attr(n, "author").unwrap_or_default(),
        attr(n, "date").unwrap_or_default(),
        attr(n, "id").unwrap_or_default(),
    )
}

/// Markdown cannot place a review span inside a TeX expression. A change
/// to only one glyph therefore becomes a pair of complete, editable formulas.
pub(super) fn equation(n: Node<'_, '_>, review: bool) -> String {
    use super::equations::{View, word_formula};

    if !review {
        return word_formula(n, View::Current);
    }
    let (mut insertion, mut deletion) = (None, None);
    for edit in n.descendants() {
        let slot = match tag(edit) {
            "ins" | "moveTo" => &mut insertion,
            "del" | "moveFrom" => &mut deletion,
            _ => continue,
        };
        // A control property can mirror an enclosing run edit. The
        // paragraph reader already writes that span around our result.
        if edit.ancestors().any(|p| tag(p) == "ctrlPr")
            && n.ancestors().take_while(|p| tag(*p) != "p").any(|p| {
                tag(p) == tag(edit)
                    && attr(p, "author") == attr(edit, "author")
                    && attr(p, "date") == attr(edit, "date")
            })
        {
            continue;
        }
        slot.get_or_insert(edit);
    }
    let Some(first) = deletion.or(insertion) else {
        return word_formula(n, View::All);
    };
    let current = word_formula(n, View::Current);
    let original = word_formula(n, View::Original);
    if original == current {
        if current.is_empty()
            && let (Some(added), Some(removed)) = (insertion, deletion)
        {
            let both = word_formula(n, View::All);
            if !both.is_empty() {
                return change(added, Change::Insert)
                    .span(&change(removed, Change::Delete).span(&both));
            }
        }
        return current;
    }
    let mut out = String::new();
    if !original.is_empty() {
        out.push_str(&change(deletion.unwrap_or(first), Change::Delete).span(&original));
    }
    if !current.is_empty() {
        out.push_str(&change(insertion.unwrap_or(first), Change::Insert).span(&current));
    }
    out
}

pub(super) fn paragraph_change<'a, 'd>(p: Node<'a, 'd>) -> Option<(Change, Node<'a, 'd>)> {
    let props = child(child(p, "pPr")?, "rPr")?;
    child(props, "del")
        .or_else(|| child(props, "moveFrom"))
        .map(|n| (Change::ParagraphDelete, n))
        .or_else(|| {
            child(props, "ins")
                .or_else(|| child(props, "moveTo"))
                .map(|n| (Change::ParagraphInsert, n))
        })
}

#[derive(Default)]
pub(super) struct Comments {
    pending: HashMap<String, String>,
    open: HashSet<String>,
}

fn paragraph_id(n: Node<'_, '_>, name: &str) -> Option<u32> {
    let hex = attr(n, name).filter(|id| id.len() == 8 && id.is_ascii())?;
    u32::from_str_radix(hex, 16).ok().filter(|id| *id != 0)
}

/// Word associates thread information with the *last* paragraph of
/// each comment, not its document range or its numeric comment id.
fn threads<'a>(
    zip: &Archive,
    part: &str,
    root: Node<'a, '_>,
) -> Result<HashMap<&'a str, (Option<&'a str>, bool)>> {
    let mut threads = HashMap::new();
    if zip.get(part).is_none() {
        return Ok(threads);
    }
    let tree = xml(zip.text(part)?)?;
    let mut paragraphs = HashMap::new();
    for c in children(root).filter(|n| tag(*n) == "comment") {
        let last = c.descendants().filter(|p| tag(*p) == "p").last();
        if let Some(id) = last.and_then(|p| paragraph_id(p, "paraId")) {
            // A duplicated paraId is ambiguous. Preserve those comments
            // independently instead of attaching them to another author.
            paragraphs
                .entry(id)
                .and_modify(|v| *v = None)
                .or_insert(attr(c, "id"));
        }
    }
    for e in children(tree.root_element()).filter(|n| tag(*n) == "commentEx") {
        let lookup = |name| paragraphs.get(&paragraph_id(e, name)?).copied().flatten();
        if let Some(id) = lookup("paraId") {
            let done = matches!(attr(e, "done"), Some("1" | "true" | "on"));
            threads.insert(id, (lookup("paraIdParent"), done));
        }
    }
    Ok(threads)
}

impl Comments {
    pub(super) fn read(
        zip: &Archive,
        part: &str,
        extended: &str,
        styles: &super::Styles,
    ) -> Result<Self> {
        let mut comments = Comments::default();
        if zip.get(part).is_none() {
            return Ok(comments);
        }
        let tree = xml(zip.text(part)?)?;
        let threads = threads(zip, extended, tree.root_element())?;
        let mut bytes = 0;
        for comment in children(tree.root_element()).filter(|n| tag(*n) == "comment") {
            let Some(id) = attr(comment, "id").filter(|v| !v.is_empty() && v.len() <= 256) else {
                continue;
            };
            let body = children(comment)
                .filter(|n| matches!(tag(*n), "p" | "tbl"))
                .map(|p| md::escape(&run_text(p, styles)).replace('\n', "<br>"))
                .collect::<Vec<_>>()
                .join("<br>");
            let mut review = change(comment, Change::Comment);
            if let Some(&(parent, done)) = threads.get(id) {
                review.thread(parent, done);
            }
            let span = review.span(&body);
            bytes += span.len();
            check_len(bytes)?;
            if comments.pending.insert(id.to_owned(), span).is_some() {
                return Err(invalid("Duplicate Word comment ID"));
            }
        }
        Ok(comments)
    }

    pub(super) fn start(&mut self, n: Node<'_, '_>) -> String {
        let id = attr(n, "id").unwrap_or_default();
        if let Some(span) = self.pending.remove(id) {
            self.open.insert(id.to_owned());
            span
        } else {
            String::new()
        }
    }

    pub(super) fn end(&mut self, n: Node<'_, '_>) -> String {
        let id = attr(n, "id").unwrap_or_default();
        if self.open.remove(id) {
            Review::new(Change::CommentEnd, "", "", id).span("")
        } else {
            String::new()
        }
    }

    pub(super) fn point(&mut self, n: Node<'_, '_>) -> String {
        let mut span = self.start(n);
        span.push_str(&self.end(n));
        span
    }
}
