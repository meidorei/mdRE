//! OpenDocument stores deleted content out of line. Consume it only once at
//! its matching change marker. Insertions stay in the visible document.
use super::{HashMap, Node, Result, attr, check_len, child, children, invalid, md, tag};
use crate::model::{Change, Mark, Review};
use roxmltree::NodeId;
use std::collections::{BTreeMap, HashSet};

fn details(node: Node<'_, '_>, kind: Change, id: &str) -> Review {
    let field = |name| child(node, name).and_then(|n| n.text()).unwrap_or_default();
    Review::new(kind, field("creator"), field("date"), id)
}

fn paragraphs(node: Node<'_, '_>) -> Result<String> {
    fn content(n: Node<'_, '_>, body: &mut String) -> Result<()> {
        if n.is_text() {
            body.push_str(&md::escape(n.text().unwrap_or_default()));
        } else if n.is_element() {
            match tag(n) {
                "line-break" => body.push_str("<br>"),
                "tab" => body.push('\t'),
                "s" => body.push_str(&" ".repeat(super::repeat(n, "c", 65536)?)),
                "annotation" | "change-info" => (),
                _ => {
                    for e in n.children() {
                        content(e, body)?;
                    }
                }
            }
        }
        check_len(body.len())
    }
    let mut body = String::new();
    for (i, p) in children(node)
        .filter(|p| matches!(tag(*p), "p" | "h"))
        .enumerate()
    {
        if i > 0 {
            body.push_str("<br>");
        }
        content(p, &mut body)?;
    }
    Ok(body)
}

#[derive(Default)]
pub(super) struct Changes {
    pending: HashMap<String, (Review, NodeId)>,
    pub(super) rows: HashMap<String, BTreeMap<usize, (Review, NodeId)>>,
    comments: HashSet<String>,
    ranges: HashSet<String>,
    pub(super) active: Vec<Review>,
    depth: usize,
    count: usize,
}

impl Changes {
    pub(super) fn read(root: Node<'_, '_>, styles: &super::Styles) -> Result<Self> {
        let mut changes = Self::default();
        for e in root.descendants().filter(|n| tag(*n) == "annotation-end") {
            if let Some(name) = attr(e, "name") {
                changes.ranges.insert(name.to_owned());
            }
        }
        let Some(edits) = child(root, "tracked-changes") else {
            return Ok(changes);
        };
        let mut bytes = 0;
        for region in children(edits).filter(|n| tag(*n) == "changed-region") {
            let Some(id) = attr(region, "id") else {
                continue;
            };
            if id.is_empty() || id.len() > 256 || id.chars().any(char::is_control) {
                return Err(invalid("Invalid OpenDocument change ID"));
            }
            let Some(part) = children(region)
                .find(|n| matches!(tag(*n), "insertion" | "deletion" | "format-change"))
            else {
                continue;
            };
            let kind = match tag(part) {
                "deletion" => Change::Delete,
                "format-change" => {
                    // A generic ODF range does not say how the text looked
                    // before the edit. Never invent a previous value.
                    let Some(style) = id
                        .strip_prefix("mdre-format-")
                        .and_then(|s| s.split_once('-'))
                        .and_then(|(name, _)| styles.formats.get(name))
                    else {
                        continue;
                    };
                    let marks = [
                        (style.bold, Mark::Strong),
                        (style.italic, Mark::Emphasis),
                        (style.strike, Mark::Strike),
                        (style.underline, Mark::Underline),
                        (style.color == Some(Mark::Highlight), Mark::Highlight),
                        (style.script.starts_with("super"), Mark::Superscript),
                        (style.script.starts_with("sub"), Mark::Subscript),
                    ]
                    .into_iter()
                    .filter_map(|(on, m)| on.then_some(m))
                    .collect();
                    Change::Format(marks, Box::new(style.font.clone()))
                }
                _ => Change::Insert,
            };
            let info = details(child(part, "change-info").unwrap_or(part), kind, id);
            bytes += info.author.len() + id.len();
            check_len(bytes)?;
            if changes
                .pending
                .insert(id.to_owned(), (info, part.id()))
                .is_some()
            {
                return Err(invalid("Duplicate OpenDocument change ID"));
            }
        }
        Ok(changes)
    }

    fn emit(&mut self, e: Node<'_, '_>, out: &mut String) -> Result<Option<(Review, NodeId)>> {
        let name = attr(e, "name").unwrap_or_default();
        let id = attr(e, "change-id").unwrap_or_default();
        match tag(e) {
            "annotation" => {
                self.count += 1;
                let key = if name.is_empty() {
                    format!("point-{}", self.count)
                } else {
                    name.to_owned()
                };
                if key.len() > 256 || key.chars().any(char::is_control) {
                    return Err(invalid("Invalid OpenDocument comment ID"));
                }
                let mut review = details(e, Change::Comment, &key);
                review.thread(
                    attr(e, "parent-name"),
                    matches!(attr(e, "resolved"), Some("true" | "1")),
                );
                out.push_str(&review.span(&paragraphs(e)?));
                if self.ranges.contains(&key) {
                    self.comments.insert(key);
                } else {
                    out.push_str(&Review::new(Change::CommentEnd, "", "", &key).span(""));
                }
            }
            "annotation-end" if self.comments.remove(name) => {
                out.push_str(&Review::new(Change::CommentEnd, "", "", name).span(""));
            }
            "change" | "change-start" => {
                if let Some((mut rev, node)) = self.pending.remove(id) {
                    if rev.kind == Change::Delete {
                        return Ok(Some((rev, node)));
                    } else if tag(e) == "change-start" {
                        if id.starts_with("mdre-row-")
                            && e.ancestors().any(|n| tag(n) == "table-cell")
                        {
                            rev.kind = Change::RowInsert;
                            out.push_str(&rev.span(""));
                            return Ok(None);
                        }
                        if id.starts_with("mdre-p-")
                            && e.parent_element().is_some_and(|n| tag(n) == "p")
                        {
                            rev.kind = Change::ParagraphInsert;
                            out.push_str(&rev.span(""));
                            return Ok(None);
                        }
                        if self.active.len() >= 32 {
                            return Err(invalid("Too many nested OpenDocument changes"));
                        }
                        if e.ancestors().any(|n| matches!(tag(n), "p" | "h")) {
                            out.push_str(&rev.open());
                        }
                        self.active.push(rev);
                    }
                }
            }
            "change-end" => {
                if let Some(i) = self.active.iter().rposition(|c| c.id == id) {
                    // Split any crossing ranges into balanced Markdown spans.
                    self.active.remove(i);
                    if e.ancestors().any(|n| matches!(tag(n), "p" | "h")) {
                        out.push_str("</span>");
                        for _ in &self.active[i..] {
                            out.push_str("</span>");
                        }
                        for rev in &self.active[i..] {
                            out.push_str(&rev.open());
                        }
                    }
                }
            }
            _ => (),
        }
        check_len(out.len())?;
        Ok(None)
    }
}

// Only consider a span marker at its exact original coordinates, and
// only during review of a table with matching ODF change records.
pub(super) fn height(
    cell: Node<'_, '_>,
    name: Option<&str>,
    row: usize,
    col: usize,
) -> Option<usize> {
    let id = attr(cell, "id")?.strip_prefix("mdre-v-")?;
    let table = name?.strip_prefix("Table")?.parse::<usize>().ok()?;
    id.strip_prefix(&format!("{table}-{row}-{col}-"))?
        .parse()
        .ok()
}

impl super::Reader<'_> {
    // Footnotes, text frames and deleted content have their own paragraphs.
    // A change around a reference must not be reopened inside its definition,
    // and a dangling range in a note must not alter the following body text.
    pub(super) fn independent<T>(
        &mut self,
        read: impl FnOnce(&mut Self) -> Result<T>,
    ) -> Result<T> {
        let saved = self.review.as_mut().map(|r| std::mem::take(&mut r.active));
        let result = read(self);
        if let (Some(review), Some(active)) = (&mut self.review, saved) {
            review.active = active;
        }
        result
    }

    pub(super) fn revision(&mut self, marker: Node<'_, '_>, out: &mut String) -> Result<()> {
        let Some(review) = self.review.as_mut() else {
            return Ok(());
        };
        let Some((rev, id)) = review.emit(marker, out)? else {
            return Ok(());
        };
        let deleted = marker
            .document()
            .get_node(id)
            .ok_or_else(|| invalid("Missing deletion"))?;
        // References to removed rows can form a chain even in shallow
        // XML. Bound nested content independently of the XML tree depth.
        // Consume each ID once and keep parent ranges outside this story.
        if review.depth >= 12 {
            return Err(invalid("Too many nested OpenDocument deletions"));
        }
        review.depth += 1;
        let result = self.independent(|reader| reader.deleted_content(deleted, rev, out));
        if let Some(review) = &mut self.review {
            review.depth -= 1;
        }
        result
    }

    fn deleted_content(
        &mut self,
        deleted: Node<'_, '_>,
        rev: Review,
        out: &mut String,
    ) -> Result<()> {
        if let Some(table) = child(deleted, "table")
            && let Some((name, position)) =
                attr(table, "name").and_then(|n| n.rsplit_once(".deleted-row-"))
            && let Ok(index) = position.trim_end_matches("-last").parse::<usize>()
            && index < super::MAX_CELLS
            && let Some(row) = child(table, "table-row")
                .or_else(|| child(child(table, "table-header-rows")?, "table-row"))
        {
            let mut edit = rev;
            edit.kind = Change::RowDelete;
            let rows = self
                .review
                .as_mut()
                .unwrap()
                .rows
                .entry(name.to_owned())
                .or_default();
            if rows.insert(index, (edit, row.id())).is_some() {
                return Err(invalid("Duplicate deleted row position"));
            }
            if position.ends_with("-last") {
                out.push_str(&self.table_content(table, String::new(), Some(name), None)?);
                check_len(out.len())?;
            }
            return Ok(());
        }
        let mut first = true;
        for p in children(deleted).filter(|p| tag(*p) != "change-info") {
            if tag(p) == "table" {
                let mut row = rev.clone();
                row.kind = Change::RowDelete;
                if !out.is_empty() {
                    out.push_str("\n\n");
                }
                out.push_str(&self.table_content(p, String::new(), None, Some(&row))?);
                check_len(out.len())?;
                continue;
            }
            if !first {
                let mut boundary = rev.clone();
                boundary.kind = Change::ParagraphDelete;
                out.push_str(&boundary.span(""));
                out.push_str("\n\n");
            }
            first = false;
            let text = if matches!(tag(p), "p" | "h") {
                self.inline(p, false)?
            } else {
                self.block(p, false)?
            };
            if !text.is_empty() {
                out.push_str(&rev.span(&text));
            }
            check_len(out.len())?;
        }
        Ok(())
    }
}
