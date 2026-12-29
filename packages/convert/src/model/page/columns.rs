//! Page column geometry. Widths exclude the distance to the next column.
//! All three writers use twips so imported Word widths can round-trip exactly.
use super::{BTreeMap, distance, points};

pub const MAX_COLUMNS: usize = 12;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Column {
    pub width: i32,
    pub after: i32,
}

#[derive(Clone, Debug, PartialEq)]
enum Layout {
    Equal { count: u8, gap: i32 },
    Custom(Vec<Column>),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Columns {
    layout: Layout,
    pub rule: bool,
}

impl Columns {
    pub fn equal(count: u8, gap: i32, rule: bool) -> Self {
        Self {
            layout: Layout::Equal { count, gap },
            rule,
        }
    }

    pub fn custom(mut tracks: Vec<Column>, rule: bool) -> Self {
        if let Some(last) = tracks.last_mut() {
            last.after = 0;
        }
        Self {
            layout: Layout::Custom(tracks),
            rule,
        }
    }

    pub fn count(&self) -> usize {
        match &self.layout {
            Layout::Equal { count, .. } => *count as usize,
            Layout::Custom(v) => v.len(),
        }
    }

    pub fn gap(&self) -> i32 {
        match &self.layout {
            Layout::Equal { gap, .. } => *gap,
            Layout::Custom(v) => v.first().map_or(0, |col| col.after),
        }
    }

    pub fn custom_widths(&self) -> Option<&[Column]> {
        match &self.layout {
            Layout::Custom(t) => Some(t),
            Layout::Equal { .. } => None,
        }
    }

    pub(super) fn fit(mut self, width: i32) -> Option<Self> {
        let count = self.count();
        if !(2..=MAX_COLUMNS).contains(&count) {
            return None;
        }
        let Layout::Custom(items) = &mut self.layout else {
            let gap = self.gap();
            return ((0..=31680).contains(&gap)
                && (count as i32 - 1) * gap + count as i32 * 360 <= width)
                .then_some(self);
        };
        if items
            .iter()
            .any(|c| !(1..=31680).contains(&c.width) || !(0..=31680).contains(&c.after))
        {
            return None;
        }
        let available = width - items.iter().map(|c| c.after).sum::<i32>();
        if available < 360 * count as i32 {
            return None;
        }
        // Keep gaps fixed if the printable area was edited. Round cumulative
        // edges instead of individual widths so the final column still fits.
        let sum: i64 = items.iter().map(|c| i64::from(c.width)).sum();
        let (mut used, mut previous) = (0i64, 0i32);
        for item in items {
            used += i64::from(item.width);
            let edge = ((used * i64::from(available) + sum / 2) / sum) as i32;
            item.width = edge - previous;
            if item.width < 360 {
                return None;
            }
            previous = edge;
        }
        Some(self)
    }

    // An inline object can flow into any column as the user edits the text.
    pub(super) fn narrowest(&self, width: i32) -> i32 {
        match &self.layout {
            Layout::Equal { count, gap } => {
                (width - gap * (i32::from(*count) - 1)) / i32::from(*count)
            }
            Layout::Custom(v) => v.iter().map(|c| c.width).min().unwrap_or(width),
        }
    }

    pub(super) fn read(entries: &BTreeMap<String, String>) -> Option<Self> {
        let count = entries.get("page-columns")?.parse::<u8>().ok()?;
        let n = usize::from(count);
        if !(2..=MAX_COLUMNS).contains(&n) {
            return None;
        }
        let rule = entries.get("page-column-rule").is_some_and(|v| v == "true");
        let lengths = |s: &str| {
            s.split_whitespace()
                .take(MAX_COLUMNS + 1)
                .map(distance)
                .collect::<Option<Vec<_>>>()
        };
        let gaps = match entries.get("page-column-gap") {
            Some(s) => lengths(s)?,
            None => vec![720],
        };
        if gaps.len() != 1 && gaps.len() != n - 1 {
            return None;
        }
        let Some(widths) = entries.get("page-column-widths") else {
            return (gaps.len() == 1).then(|| Self::equal(count, gaps[0], rule));
        };
        let widths = lengths(widths)?;
        if widths.len() != n {
            return None;
        }
        let tracks = widths
            .into_iter()
            .enumerate()
            .map(|(i, width)| Column {
                width,
                after: gaps.get(i).copied().unwrap_or(gaps[0]),
            })
            .collect();
        Some(Self::custom(tracks, rule))
    }

    pub(super) fn metadata(&self, out: &mut Vec<(&'static str, String)>) {
        out.push(("page-columns", self.count().to_string()));
        let mut gap = points(self.gap());
        if let Some(cols) = self.custom_widths() {
            out.push((
                "page-column-widths",
                cols.iter()
                    .map(|c| points(c.width))
                    .collect::<Vec<_>>()
                    .join(" "),
            ));
            let gaps = &cols[..cols.len() - 1];
            if gaps.iter().any(|c| c.after != self.gap()) {
                gap = gaps
                    .iter()
                    .map(|c| points(c.after))
                    .collect::<Vec<_>>()
                    .join(" ");
            }
        }
        out.push(("page-column-gap", gap));
        if self.rule {
            out.push(("page-column-rule", "true".into()));
        }
    }
}
