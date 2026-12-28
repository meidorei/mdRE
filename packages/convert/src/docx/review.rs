//! Word's revision IDs and comment IDs are package-local. Keep the author's
//! text as data. In particular a date and a comment must not become XML.
use super::{Change, CommentIds, Review, Run, Style, W, escape, plain};
use std::{collections::HashMap, fmt::Write};

/// Open only when we reach content. A hyperlink is a boundary for run
/// revisions in Word. Close the active wrappers and reopen inside it.
#[derive(Default)]
pub(super) struct Edits<'a> {
    path: Vec<&'a Review>,
    opened: usize,
}
impl<'a> Edits<'a> {
    pub(super) fn push(&mut self, rev: &'a Review) {
        self.path.push(rev);
    }
    pub(super) fn active(&self) -> bool {
        !self.path.is_empty()
    }
    pub(super) fn open(&mut self, out: &mut String, changes: &mut Changes) {
        for rev in &self.path[self.opened..] {
            out.push_str(&changes.tag(rev, false));
        }
        self.opened = self.path.len();
    }
    /// A single transparent Office Math box marks the whole expression.
    /// Otherwise removing a structured edit can leave empty fractions and
    /// untracked operators behind even though the paragraph revision is gone.
    pub(super) fn equation_control(&self, changes: &mut Changes) -> Option<String> {
        if !self.active() {
            return None;
        }
        // CT_CtrlPr allows one deletion inside one insertion, never the
        // reverse. The enclosing run edits keep the full path and authors.
        let deleted = |r: &&Review| matches!(r.kind, Change::Delete | Change::RowDelete);
        let insertion = self.path.iter().copied().rfind(|r| !deleted(r));
        let deletion = self.path.iter().copied().rfind(deleted);
        let mut control = String::new();
        for rev in [insertion, deletion].into_iter().flatten() {
            control.push_str(&changes.tag(rev, false));
        }
        control.push_str("<w:rPr/>");
        if deletion.is_some() {
            control.push_str("</w:del>");
        }
        if insertion.is_some() {
            control.push_str("</w:ins>");
        }
        Some(control)
    }

    fn close_to(&mut self, out: &mut String, depth: usize) {
        while self.opened > depth {
            self.opened -= 1;
            let deleted = matches!(
                self.path[self.opened].kind,
                Change::Delete | Change::RowDelete
            );
            out.push_str(if deleted { "</w:del>" } else { "</w:ins>" });
        }
    }
    pub(super) fn pop(&mut self, out: &mut String) {
        // Word tracks one current insertion and one current deletion.
        // After a repeated kind ends, trailing text needs freshly opened
        // scopes. Otherwise it becomes untracked, or a following delText
        // makes Word reject an otherwise schema-valid document.
        let deleted = |r: &&Review| matches!(r.kind, Change::Delete | Change::RowDelete);
        let repeat = self.path.len() > 2
            || (self.path.len() == 2 && deleted(&self.path[0]) == deleted(&self.path[1]));
        if repeat {
            self.close(out);
        } else {
            self.close_to(out, self.path.len() - 1);
        }
        self.path.pop();
    }
    pub(super) fn close(&mut self, out: &mut String) {
        self.close_to(out, 0);
    }
}

#[derive(Default)]
pub(super) struct Changes {
    next: usize,
    open: HashMap<String, (usize, usize)>,
    ids: CommentIds,
    extended: String,
    threaded: bool,
    pub(super) comments: String,
    unpaired: Vec<(usize, usize)>,
}

impl Changes {
    fn id(&mut self) -> usize {
        self.next += 1;
        self.next
    }

    pub(super) fn attributes(&mut self, rev: &Review) -> String {
        attributes(self.id(), rev)
    }

    pub(super) fn tag(&mut self, rev: &Review, empty: bool) -> String {
        let kind = if matches!(
            rev.kind,
            Change::Delete | Change::ParagraphDelete | Change::RowDelete
        ) {
            "del"
        } else {
            "ins"
        };
        let close = if empty { "/" } else { "" };
        format!("<w:{kind} {}{close}>", self.attributes(rev))
    }

    pub(super) fn paragraph(&mut self, out: &mut String, runs: &[Run]) {
        if let Some(rev) = runs.iter().find_map(|r| match r {
            Run::Review(rev, _)
                if matches!(rev.kind, Change::ParagraphDelete | Change::ParagraphInsert) =>
            {
                Some(rev)
            }
            _ => None,
        }) {
            write!(out, "<w:rPr>{}</w:rPr>", self.tag(rev, true)).unwrap();
        }
    }

    pub(super) fn comment(&mut self, out: &mut String, rev: &Review, body: &[Run]) {
        if rev.kind == Change::CommentEnd {
            if let Some((id, _)) = self.open.remove(&rev.id) {
                end(out, id);
            }
            return;
        }
        let id = self.id();
        let parent = self.ids.register(rev, id);
        self.threaded |= parent.is_some() || rev.resolved;
        write!(self.extended, r#"<w15:commentEx w15:paraId="{id:08X}""#).unwrap();
        if let Some(parent) = parent {
            write!(self.extended, r#" w15:paraIdParent="{parent:08X}""#).unwrap();
        }
        write!(self.extended, r#" w15:done="{}"/>"#, u8::from(rev.resolved)).unwrap();
        write!(out, r#"<w:commentRangeStart w:id="{id}"/>"#).unwrap();
        if let Some(old) = self.open.insert(rev.id.clone(), (id, out.len())) {
            self.unpaired.push(old);
        }
        write!(self.comments, "<w:comment {}>", attributes(id, rev)).unwrap();
        let text = plain(body);
        let mut paragraphs = text.split('\n').peekable();
        while let Some(paragraph) = paragraphs.next() {
            if paragraphs.peek().is_none() {
                write!(self.comments, r#"<w:p w14:paraId="{id:08X}">"#).unwrap();
            } else {
                self.comments.push_str("<w:p>");
            }
            Style::default().text(&mut self.comments, paragraph, false);
            self.comments.push_str("</w:p>");
        }
        self.comments.push_str("</w:comment>");
    }

    pub(super) fn extended(&self) -> Option<String> {
        self.threaded.then(|| format!(
            r#"{}<w15:commentsEx xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml">{}</w15:commentsEx>"#,
            super::DECLARATION, self.extended
        ))
    }

    pub(super) fn finish(&mut self, out: &mut String) -> String {
        // If editing removed a range end, keep a point annotation at the
        // original start. Never extend it over the rest of the document.
        self.unpaired
            .extend(self.open.drain().map(|(_, value)| value));
        if !self.unpaired.is_empty() {
            self.unpaired.sort_unstable_by_key(|&(_, pos)| pos);
            let original = std::mem::take(out);
            let mut last = 0;
            for (id, pos) in self.unpaired.drain(..) {
                out.push_str(&original[last..pos]);
                end(out, id);
                last = pos;
            }
            out.push_str(&original[last..]);
        }
        format!(
            r#"{}<w:comments xmlns:w="{W}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" mc:Ignorable="w14">{}</w:comments>"#,
            super::DECLARATION,
            self.comments
        )
    }
}

fn attributes(id: usize, rev: &Review) -> String {
    let mut s = format!(r#"w:id="{id}" w:author="{}""#, escape(&rev.author));
    if !rev.date.is_empty() {
        write!(s, r#" w:date="{}""#, escape(&rev.date)).unwrap();
    }
    s
}

fn end(out: &mut String, id: usize) {
    write!(out, r#"<w:commentRangeEnd w:id="{id}"/><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:commentReference w:id="{id}"/></w:r>"#).unwrap();
}
