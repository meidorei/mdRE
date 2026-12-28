//! A rectangular grid shared by the importers and the output formats.
//! Only the origin of a span owns its content. Word needs vertical
//! continuations, ODF needs every covered slot, HTML only needs origins.
use super::{
    Alignment, Line,
    anchor::{self, Anchor, Axis, Flow, Position},
};
use crate::invalid;
use dom_query::NodeRef;
use std::fmt::Write;
use std::io::Result;

pub const MAX_COLUMNS: usize = 256;
pub const MAX_CELLS: usize = 250_000;

pub fn row_change(row: &[Cell<Line>]) -> Option<&super::Review> {
    use super::{Change, Run};
    row.iter()
        .find(|c| c.origin())?
        .body
        .iter()
        .find_map(|run| match run {
            Run::Review(rev, _) if matches!(rev.kind, Change::RowInsert | Change::RowDelete) => {
                Some(rev)
            }
            _ => None,
        })
}

/// Map physical row boundaries to the corresponding boundaries after
/// accepting revisions. Two adjacent equal offsets denote a removed row.
/// This also handles a merge whose top cell belongs to a removed row.
pub struct RowMap(Vec<usize>);

impl RowMap {
    pub fn new(keep: impl IntoIterator<Item = bool>) -> Self {
        let mut edges = vec![0];
        for visible in keep {
            edges.push(edges.last().unwrap() + usize::from(visible));
        }
        Self(edges)
    }

    pub fn visible(&self, y: usize) -> bool {
        self.0[y + 1] > self.0[y]
    }

    pub fn span<T>(&self, y: usize, cell: &Cell<T>) -> (usize, usize) {
        let start = y - cell.dy;
        (
            self.0[y] - self.0[start],
            self.0[start + cell.rowspan] - self.0[start],
        )
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Cell<T> {
    pub body: T,
    pub colspan: usize,
    pub rowspan: usize,
    pub header: bool,
    pub align: Alignment,
    pub dx: usize,
    pub dy: usize,
}

impl<T> Cell<T> {
    pub fn new(body: T) -> Self {
        Self {
            body,
            colspan: 1,
            rowspan: 1,
            header: false,
            align: Alignment::Default,
            dx: 0,
            dy: 0,
        }
    }
    pub fn origin(&self) -> bool {
        self.dx == 0 && self.dy == 0
    }
    fn covered(&self, dx: usize, dy: usize) -> Self
    where
        T: Default,
    {
        Self {
            body: T::default(),
            dx,
            dy,
            ..*self
        }
    }
}

/// Floating tables have fewer positioning modes than pictures. Keep a
/// physical width (twips) independent of the relative widths of columns.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TablePosition {
    pub x: Axis,
    pub y: Axis,
    pub margins: [i32; 4],
    pub overlap: bool,
    pub width: Option<usize>,
}

impl TablePosition {
    pub fn new(
        x: Axis,
        y: Axis,
        margins: [i32; 4],
        overlap: bool,
        width: Option<usize>,
    ) -> Option<Self> {
        if !matches!(x.from, "page" | "margin" | "column")
            || !matches!(y.from, "page" | "margin" | "paragraph")
        {
            return None;
        }
        Some(Self {
            x,
            y,
            margins,
            overlap,
            width: width.filter(|v| (1..=31680).contains(v)),
        })
    }

    pub fn from_html(n: NodeRef<'_>) -> Option<Self> {
        let a = Anchor::from_html(n)?;
        if a.flow != Flow::Square {
            return None;
        }
        let width = n
            .attr("data-table-width")
            .and_then(|v| anchor::distance(&v))
            .map(|v| Self::twips(v) as usize);
        Self::new(a.x, a.y, a.margins, a.overlap, width)
    }

    pub fn twips(emu: i32) -> i32 {
        (f64::from(emu) / 635.).round() as i32
    }
}

#[derive(Debug, PartialEq)]
pub struct Table<T = Line> {
    pub position: Option<Box<TablePosition>>,
    pub columns: Vec<Alignment>,
    /// Explicit, unequal column widths in hundredths of a percent. An empty
    /// vector leaves sizing to the reader and allows an editable pipe table.
    pub widths: Vec<u16>,
    pub rows: Vec<Vec<Cell<T>>>,
    pub headers: usize,
    pub caption: T,
}

impl<T: Default> Table<T> {
    pub fn retain_rows(&mut self, positions: &RowMap) {
        let mut y = 0;
        self.headers = positions.0[self.headers];
        self.rows.retain_mut(|row| {
            let visible = positions.visible(y);
            if visible {
                for cell in row {
                    (cell.dy, cell.rowspan) = positions.span(y, cell);
                }
            }
            y += 1;
            visible
        });
    }

    /// Accept rows of *physical* cells, without placeholders for spans.
    /// Charge for all virtual slots before allocating them, including the
    /// implicit padding of ragged input.
    pub fn layout(input: Vec<Vec<Cell<T>>>, caption: T) -> Result<Self> {
        let count = input.len();
        if count == 0 || count > MAX_CELLS {
            return Err(invalid("Invalid table height"));
        }
        let mut width = 0;
        let mut rows: Vec<Vec<Option<Cell<T>>>> = (0..count).map(|_| Vec::new()).collect();
        for (y, source) in input.into_iter().enumerate() {
            let mut x = 0;
            for cell in source {
                while rows[y].get(x).is_some_and(Option::is_some) {
                    x += 1;
                }
                if cell.colspan == 0
                    || cell.rowspan == 0
                    || cell.colspan > MAX_COLUMNS - x
                    || cell.rowspan > count - y
                {
                    return Err(invalid("Invalid or oversized table span"));
                }
                let end = x + cell.colspan;
                width = width.max(end);
                if width * count > MAX_CELLS {
                    return Err(invalid("Table exceeds the cell limit"));
                }
                for (dy, row) in rows[y..y + cell.rowspan].iter_mut().enumerate() {
                    if row.len() < end {
                        row.resize_with(end, || None);
                    }
                    for (dx, slot) in row[x..end].iter_mut().enumerate() {
                        if slot.is_some() {
                            return Err(invalid("Overlapping table cells"));
                        }
                        if dx != 0 || dy != 0 {
                            *slot = Some(cell.covered(dx, dy));
                        }
                    }
                }
                rows[y][x] = Some(cell);
                x = end;
            }
        }
        if width == 0 {
            return Err(invalid("Table has no cells"));
        }
        let mut columns = vec![Alignment::Default; width];
        let mut grid = Vec::with_capacity(count);
        for mut row in rows {
            row.resize_with(width, || None);
            let mut result = Vec::with_capacity(width);
            for (align, slot) in columns.iter_mut().zip(row) {
                let cell = slot.unwrap_or_else(|| Cell::new(T::default()));
                if *align == Alignment::Default && cell.colspan == 1 {
                    *align = cell.align;
                }
                result.push(cell);
            }
            grid.push(result);
        }
        let mut headers = grid
            .iter()
            .take_while(|r| r.iter().all(|c| c.header))
            .count();
        // A row span must not cross the boundary between two HTML row groups.
        if grid[..headers]
            .iter()
            .enumerate()
            .any(|(i, r)| r.iter().any(|c| c.origin() && c.rowspan > headers - i))
        {
            headers = 0;
        }
        Ok(Self {
            position: None,
            columns,
            widths: Vec::new(),
            rows: grid,
            headers,
            caption,
        })
    }

    /// Pipes support a single header row and one alignment per column.
    /// Default cells can follow a column, explicitly different cells cannot.
    pub fn needs_html(&self) -> bool {
        self.position.is_some()
            || !self.widths.is_empty()
            || self.headers > 1
            || self.rows.iter().enumerate().any(|(i, row)| {
                row.iter().zip(&self.columns).any(|(c, &align)| {
                    !c.origin()
                        || i >= self.headers && c.header
                        || c.align != Alignment::Default && c.align != align
                })
            })
    }

    pub fn merged(&self) -> bool {
        self.rows.iter().flatten().any(|c| !c.origin())
    }
}

impl Table {
    pub fn pipes(columns: Vec<Alignment>, header: Vec<Line>, body: Vec<Vec<Line>>) -> Self {
        let rows = std::iter::once(header)
            .chain(body)
            .enumerate()
            .map(|(i, row)| {
                row.into_iter()
                    .zip(&columns)
                    .map(|(line, &align)| Cell {
                        header: i == 0,
                        align,
                        ..Cell::new(line)
                    })
                    .collect()
            })
            .collect();
        Self {
            position: None,
            columns,
            widths: Vec::new(),
            rows,
            headers: 1,
            caption: Line::new(),
        }
    }
}

impl<T> Table<T> {
    pub fn available(&self, area: usize) -> usize {
        self.position
            .as_ref()
            .and_then(|p| p.width)
            .unwrap_or(area)
            .max(self.columns.len())
    }

    pub fn open_html(&self, out: &mut String) {
        out.push_str("<table");
        if let Some(p) = &self.position {
            let mut a = Anchor::new(p.x, p.y, Flow::Square);
            a.margins = p.margins;
            a.overlap = p.overlap;
            a.attrs(out);
            let mut css = String::new();
            if let Some(w) = p.width {
                let width = anchor::points(w as i32 * 635);
                write!(out, r#" data-table-width="{width}""#).unwrap();
                write!(css, "width: {width};max-width: 100%;").unwrap();
            }
            if let Position::Align(side @ ("left" | "right")) = p.x.position {
                write!(
                    css,
                    "float: {side};margin: {};",
                    p.margins.map(anchor::points).join(" ")
                )
                .unwrap();
            }
            if !css.is_empty() {
                write!(out, r#" style="{css}""#).unwrap();
            }
        }
        out.push('>');
    }

    pub fn set_widths(&mut self, widths: &[f64]) {
        if widths.len() != self.columns.len()
            || widths.len() < 2
            || widths.iter().any(|&w| !w.is_finite() || w <= 0.)
        {
            return;
        }
        let total: f64 = widths.iter().sum();
        let average = total / widths.len() as f64;
        // Word rounds an equal grid to integer twips. Ignore rounding noise.
        if !total.is_finite()
            || widths
                .iter()
                .all(|&v| (v - average).abs() <= average * 0.005)
        {
            return;
        }
        let mut used = 0.;
        let mut edge = 0;
        let mut out = Vec::with_capacity(widths.len());
        for &w in widths {
            used += w;
            let right = (used / total * 10000.).round() as u16;
            if right <= edge {
                return;
            }
            out.push(right - edge);
            edge = right;
        }
        self.widths = out;
    }

    pub fn edges(&self, width: usize) -> Vec<usize> {
        let n = self.columns.len();
        let mut edges = vec![0];
        let mut used = 0;
        for i in 0..n {
            let right = if self.widths.is_empty() {
                (i + 1) * width / n
            } else {
                used += usize::from(self.widths[i]);
                (used * width + 5000) / 10000
            };
            edges.push(right.clamp(edges[i] + 1, width - (n - i - 1)));
        }
        edges
    }

    pub fn colgroup(&self, out: &mut String) {
        if self.widths.is_empty() {
            return;
        }
        out.push_str("<colgroup>");
        for &w in &self.widths {
            write!(out, r#"<col style="width: {}%;" />"#, f64::from(w) / 100.).unwrap();
        }
        out.push_str("</colgroup>");
    }
}
