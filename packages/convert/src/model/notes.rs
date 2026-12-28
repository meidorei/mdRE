//! Place the physical note at a reference that survives accepting or
//! rejecting revisions whenever possible. Earlier uses become forward
//! references. Do not duplicate note bodies or reuse a physical Word ID.
use super::{Block, Change, Document, Run};
use std::collections::BTreeMap;

#[derive(Clone, Copy, Default, Eq, PartialEq, Ord, PartialOrd)]
enum Context {
    #[default]
    Unchanged,
    Inserted,
    Deleted,
}

impl Context {
    fn within(self, change: &Change) -> Self {
        match change {
            Change::Delete | Change::RowDelete => Self::Deleted,
            Change::Insert | Change::RowInsert => self.max(Self::Inserted),
            _ => self,
        }
    }
}

struct Candidate<'a> {
    context: Context,
    position: usize,
    primary: &'a mut bool,
}

#[derive(Default)]
struct Plan<'a> {
    position: usize,
    chosen: BTreeMap<&'a str, Candidate<'a>>,
}

impl<'a> Plan<'a> {
    fn line(&mut self, runs: &'a mut [Run], context: Context) {
        for run in runs {
            match run {
                Run::Note { id, primary } => {
                    *primary = false;
                    self.position += 1;
                    if self
                        .chosen
                        .get(id.as_str())
                        .is_none_or(|prev| context < prev.context)
                    {
                        self.chosen.insert(
                            id.as_str(),
                            Candidate {
                                context,
                                position: self.position,
                                primary,
                            },
                        );
                    }
                }
                Run::Link { label, .. }
                | Run::Span(_, label)
                | Run::Styled(_, label)
                | Run::Group(_, label)
                | Run::TextBox(_, label) => self.line(label, context),
                Run::Review(edit, label)
                    if matches!(
                        edit.kind,
                        Change::Delete | Change::Insert | Change::Format(..)
                    ) =>
                {
                    self.line(label, context.within(&edit.kind));
                }
                _ => (),
            }
        }
    }

    fn visit(&mut self, blocks: &'a mut [Block]) {
        for block in blocks {
            let ordinary = Context::Unchanged;
            match block {
                Block::Heading(_, p) | Block::Paragraph(p) => self.line(&mut p.runs, ordinary),
                Block::List(list) => {
                    for item in &mut list.items {
                        self.visit(&mut item.blocks);
                    }
                }
                Block::Quote(blocks) => self.visit(blocks),
                Block::Definitions(defs) => {
                    for d in defs {
                        self.line(&mut d.body, ordinary);
                    }
                }
                Block::Figure { body, caption } => {
                    self.line(body, ordinary);
                    self.line(caption, ordinary);
                }
                Block::Table(table) => {
                    self.line(&mut table.caption, ordinary);
                    for row in &mut table.rows {
                        let context = super::table::row_change(row)
                            .map_or(ordinary, |edit| ordinary.within(&edit.kind));
                        for cell in row {
                            self.line(&mut cell.body, context);
                        }
                    }
                }
                _ => (),
            }
        }
    }
}

impl Document {
    pub fn order_notes(&mut self) {
        if self.notes.is_empty() {
            return;
        }
        let mut plan = Plan::default();
        plan.visit(&mut self.blocks);
        for value in plan.chosen.values_mut() {
            *value.primary = true;
        }
        self.notes.sort_by_key(|(key, _)| {
            plan.chosen
                .get(key.as_str())
                .map_or(usize::MAX, |v| v.position)
        });
        for (i, (key, _)) in self.notes.iter().enumerate() {
            self.note_ids.entry(key.clone()).or_insert(i + 1);
        }
    }

    pub fn note_number(&self, name: &str) -> Option<usize> {
        self.note_ids.get(name).copied()
    }
}
