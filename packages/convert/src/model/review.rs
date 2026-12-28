//! The inline span vocabulary matches the GFM emitted by Pandoc's
//! --track-changes=all. IDs pair comments across runs, including overlaps.
//! The writers allocate fresh Office IDs and never copy arbitrary attributes.
use super::{Layout, Mark, Typeface};
use crate::xml::escape;
use dom_query::NodeRef;
use std::collections::HashMap;
use std::fmt::Write;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Change {
    Insert,
    Delete,
    ParagraphInsert,
    ParagraphDelete,
    RowInsert,
    RowDelete,
    Comment,
    CommentEnd,
    Format(Box<[Mark]>, Box<Typeface>),
    ParagraphFormat(Box<Layout>),
}

const RUN_FORMATS: &[(&str, Mark)] = &[
    ("bold", Mark::Strong),
    ("italic", Mark::Emphasis),
    ("strike", Mark::Strike),
    ("underline", Mark::Underline),
    ("highlight", Mark::Highlight),
    ("superscript", Mark::Superscript),
    ("subscript", Mark::Subscript),
];

fn previous_marks(value: &str) -> Option<Box<[Mark]>> {
    let mut marks = Vec::new();
    for field in value.split_ascii_whitespace() {
        let &(_, mark) = RUN_FORMATS.iter().find(|(name, _)| *name == field)?;
        if marks.contains(&mark)
            || matches!(mark, Mark::Superscript | Mark::Subscript)
                && marks
                    .iter()
                    .any(|m| matches!(m, Mark::Superscript | Mark::Subscript))
        {
            return None;
        }
        marks.push(mark);
    }
    Some(marks.into_boxed_slice())
}

impl Change {
    fn class(&self) -> &'static str {
        match self {
            Self::Insert => "insertion",
            Self::Delete => "deletion",
            Self::ParagraphInsert => "paragraph-insertion",
            Self::ParagraphDelete => "paragraph-deletion",
            Self::RowInsert => "row-insertion",
            Self::RowDelete => "row-deletion",
            Self::Comment => "comment-start",
            Self::CommentEnd => "comment-end",
            Self::Format(..) => "format-change",
            Self::ParagraphFormat(_) => "paragraph-format-change",
        }
    }

    /// Visible text fallback for formats without a change tracking model.
    pub fn delimiters(&self) -> (&'static str, &'static str) {
        match self {
            Self::Insert => ("{++", "++}"),
            Self::Delete => ("{--", "--}"),
            Self::Comment => ("{>>", "<<}"),
            _ => ("", ""),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Review {
    pub kind: Change,
    pub author: String,
    pub date: String,
    pub id: String,
    pub reply_to: String,
    pub resolved: bool,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 256 && !id.chars().any(char::is_control)
}

/// Allocate new IDs for every occurrence. Only an already emitted parent
/// can own a reply. Missing parents and cycles leave standalone comments.
#[derive(Default)]
pub struct CommentIds(HashMap<String, usize>);

impl CommentIds {
    pub fn register(&mut self, rev: &Review, id: usize) -> Option<usize> {
        let parent = self.0.get(&rev.reply_to).copied();
        self.0.insert(rev.id.clone(), id);
        parent
    }
}

fn valid_date(value: &str) -> bool {
    // Word also accepts dates without a timezone. Do not attach an
    // artificial time zone or pass invalid date strings into Office.
    static DATE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"^([0-9]{4})-([0-9]{2})-([0-9]{2})T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.[0-9]{1,9})?(?:Z|[+-](?:(?:0[0-9]|1[0-3]):[0-5][0-9]|14:00))?$").unwrap()
    });
    let Some(parts) = DATE.captures(value) else {
        return false;
    };
    let year = parts[1].parse::<i32>().unwrap();
    let Ok(month) = time::Month::try_from(parts[2].parse::<u8>().unwrap()) else {
        return false;
    };
    year > 0 && time::Date::from_calendar_date(year, month, parts[3].parse().unwrap()).is_ok()
}

impl Review {
    pub fn new(kind: Change, author: &str, date: &str, id: &str) -> Self {
        Self {
            kind,
            author: author
                .chars()
                .filter(|c| !c.is_control())
                .take(255)
                .collect(),
            date: if valid_date(date) {
                date.to_owned()
            } else {
                String::new()
            },
            id: id.chars().filter(|c| !c.is_control()).take(256).collect(),
            reply_to: String::new(),
            resolved: false,
        }
    }

    pub fn thread(&mut self, parent: Option<&str>, resolved: bool) {
        if let Some(id) = parent.filter(|&id| valid_id(id) && id != self.id) {
            self.reply_to = id.to_owned();
        }
        self.resolved = resolved;
    }

    pub fn from_span(n: NodeRef<'_>) -> Option<Self> {
        let kind = match n.attr("class")?.as_ref() {
            "insertion" => Change::Insert,
            "deletion" => Change::Delete,
            "paragraph-insertion" => Change::ParagraphInsert,
            "paragraph-deletion" => Change::ParagraphDelete,
            "row-insertion" => Change::RowInsert,
            "row-deletion" => Change::RowDelete,
            "comment-start" => Change::Comment,
            "comment-end" => Change::CommentEnd,
            "format-change" => Change::Format(
                previous_marks(&n.attr("data-before")?)?,
                Box::new(Typeface::read(n, true)),
            ),
            "paragraph-format-change" => {
                let mut old = Layout::default();
                old.apply_css(&n.attr("data-before")?);
                Change::ParagraphFormat(Box::new(old))
            }
            _ => return None,
        };
        let id = n.attr("id").unwrap_or_default();
        if matches!(kind, Change::Comment | Change::CommentEnd) {
            if !valid_id(&id) {
                return None;
            }
        } else if n.attr("author").is_none() && n.attr("date").is_none() {
            return None;
        }
        let mut rev = Self::new(
            kind,
            &n.attr("author").unwrap_or_default(),
            &n.attr("date").unwrap_or_default(),
            &id,
        );
        if rev.kind == Change::Comment {
            rev.thread(
                n.attr("data-reply-to").as_deref(),
                matches!(n.attr("data-resolved").as_deref(), Some("true" | "1")),
            );
        }
        Some(rev)
    }

    pub fn marker(&self) -> bool {
        !matches!(
            self.kind,
            Change::Insert | Change::Delete | Change::Comment | Change::Format(..)
        )
    }

    pub fn open(&self) -> String {
        let mut out = format!(r#"<span class="{}""#, self.kind.class());
        if matches!(self.kind, Change::Comment | Change::CommentEnd) {
            write!(out, r#" id="{}""#, escape(&self.id)).unwrap();
        }
        if self.kind != Change::CommentEnd {
            write!(out, r#" author="{}""#, escape(&self.author)).unwrap();
        }
        if !self.date.is_empty() {
            write!(out, r#" date="{}""#, escape(&self.date)).unwrap();
        }
        if !self.reply_to.is_empty() {
            write!(out, r#" data-reply-to="{}""#, escape(&self.reply_to)).unwrap();
        }
        if self.resolved {
            out.push_str(r#" data-resolved="true""#);
        }
        match &self.kind {
            Change::Format(marks, font) => {
                let before = RUN_FORMATS
                    .iter()
                    .filter_map(|(name, m)| marks.contains(m).then_some(*name))
                    .collect::<Vec<_>>()
                    .join(" ");
                write!(out, r#" data-before="{before}""#).unwrap();
                out.push_str(&font.attrs(true));
            }
            Change::ParagraphFormat(old) => {
                let mut css = old.css();
                if old.rtl {
                    css.push_str("direction: rtl;");
                }
                write!(out, r#" data-before="{css}""#).unwrap();
            }
            _ => (),
        }
        out.push('>');
        out
    }

    /// The caller supplies escaped inline Markdown or sanitized HTML.
    pub fn span(&self, body: &str) -> String {
        format!("{}{body}</span>", self.open())
    }
}
