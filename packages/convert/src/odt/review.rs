//! ODF separates inserted and deleted text. Place only the deleted text
//! in tracked-changes so readers without review support show the final body.
use super::{Change, CommentIds, Review, escape, literal};
use std::{collections::HashMap, fmt::Write};

#[derive(Default)]
pub(super) struct Changes {
    next: usize,
    open: HashMap<String, usize>,
    ids: CommentIds,
    pub(super) regions: String,
}

fn info(out: &mut String, rev: &Review) {
    write!(out, "<dc:creator>{}</dc:creator>", escape(&rev.author)).unwrap();
    if !rev.date.is_empty() {
        write!(out, "<dc:date>{}</dc:date>", escape(&rev.date)).unwrap();
    }
}

impl Changes {
    pub(super) fn comment(&mut self, out: &mut String, rev: &Review, text: &str) {
        if rev.kind == Change::CommentEnd {
            if let Some(id) = self.open.remove(&rev.id) {
                write!(out, r#"<office:annotation-end office:name="note{id}"/>"#).unwrap();
            }
            return;
        }
        self.next += 1;
        self.open.insert(rev.id.clone(), self.next);
        write!(out, r#"<office:annotation office:name="note{}""#, self.next).unwrap();
        let parent = self.ids.register(rev, self.next);
        if parent.is_some() || rev.resolved {
            out.push_str(r#" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0""#);
            if let Some(parent) = parent {
                write!(out, r#" loext:parent-name="note{parent}""#).unwrap();
            }
            if rev.resolved {
                out.push_str(r#" loext:resolved="true""#);
            }
        }
        out.push('>');
        info(out, rev);
        for p in text.split('\n') {
            out.push_str("<text:p>");
            literal(out, p);
            out.push_str("</text:p>");
        }
        out.push_str("</office:annotation>");
    }

    fn region(&mut self, rev: &Review, body: &str) -> String {
        self.next += 1;
        let prefix = match rev.kind {
            Change::RowInsert => "mdre-row-",
            Change::ParagraphInsert => "mdre-p-",
            _ => "ct",
        };
        let id = format!("{prefix}{}", self.next);
        let insert = matches!(
            rev.kind,
            Change::Insert | Change::RowInsert | Change::ParagraphInsert
        );
        let name = if insert { "insertion" } else { "deletion" };
        write!(
            self.regions,
            r#"<text:changed-region xml:id="{id}" text:id="{id}"><text:{name}><office:change-info>"#
        )
        .unwrap();
        info(&mut self.regions, rev);
        self.regions.push_str("</office:change-info>");
        if !insert {
            if matches!(rev.kind, Change::RowDelete | Change::ParagraphDelete) {
                self.regions.push_str(body);
            } else {
                write!(self.regions, "<text:p>{body}</text:p>").unwrap();
            }
        }
        write!(self.regions, "</text:{name}></text:changed-region>").unwrap();
        id
    }

    // ODF 1.3 §5.5.6 provides the range and provenance, but no property
    // snapshot. Link to an ordinary automatic text style via the region ID.
    pub(super) fn format(&mut self, out: &mut String, rev: &Review, face: usize) -> String {
        self.next += 1;
        let id = format!("mdre-format-Face{face}-{}", self.next);
        write!(self.regions,r#"<text:changed-region xml:id="{id}" text:id="{id}"><text:format-change><office:change-info>"#).unwrap();
        info(&mut self.regions, rev);
        self.regions
            .push_str("</office:change-info></text:format-change></text:changed-region>");
        write!(out, r#"<text:change-start text:change-id="{id}"/>"#).unwrap();
        id
    }

    pub(super) fn paragraph(&mut self, out: &mut String, rev: &Review) -> String {
        let id = self.region(rev, "");
        write!(out, r#"<text:change-start text:change-id="{id}"/>"#).unwrap();
        id
    }

    pub(super) fn change(&mut self, out: &mut String, rev: &Review, body: &str) {
        let id = self.region(rev, body);
        if matches!(rev.kind, Change::Insert | Change::RowInsert) {
            write!(out, r#"<text:change-start text:change-id="{id}"/>{body}<text:change-end text:change-id="{id}"/>"#).unwrap();
        } else {
            write!(out, r#"<text:change text:change-id="{id}"/>"#).unwrap();
        }
    }
}
