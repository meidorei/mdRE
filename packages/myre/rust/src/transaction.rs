//! Read-only transaction candidates. No committed state lives in this module.
//! See src/state/transactionPreview.ts for the supported JSON1 path shapes.

mod tree;
pub(super) use tree::plan_tree;

const RETAIN: u16 = 0;
const INSERT: u16 = 1;
const DELETE: u16 = 2;
const DELETE_TEXT: u16 = 3;

/// Affected half-open ranges in UTF-16, including retained text between edits.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) struct Change {
    pub start: usize,
    pub before_end: usize,
    pub after_end: usize,
}

fn valid_utf16(units: &[u16]) -> bool {
    char::decode_utf16(units.iter().copied()).all(|c| c.is_ok())
}

// ot-text-unicode skips and deletes code points, not UTF-16 units or
// grapheme clusters. The whole source is checked before walking it.
fn advance(text: &[u16], mut cursor: usize, count: usize) -> Option<usize> {
    if count > text.len() - cursor {
        return None;
    }
    for _ in 0..count {
        let first = *text.get(cursor)?;
        cursor += 1 + usize::from((0xd800..=0xdbff).contains(&first));
    }
    Some(cursor)
}

fn record(input: &mut &[u16]) -> Option<(u16, usize)> {
    let (&[tag, low, high], rest) = input.split_first_chunk::<3>()?;
    *input = rest;
    Some((tag, usize::from(low) | (usize::from(high) << 16)))
}

enum Edit<'a> {
    Retain(usize, &'a [u16]),
    Insert(&'a [u16]),
    Delete(&'a [u16]),
}

/// One input buffer contains the old text followed by records. Preview
/// and inversion must agree on the code point boundaries of each edit.
fn visit_text<'a>(
    input: &'a [u16],
    source_length: usize,
    mut visit: impl FnMut(Edit<'a>),
) -> Option<Change> {
    let (source, mut records) = input.split_at_checked(source_length)?;
    if !valid_utf16(source) {
        return None;
    }
    let (mut cursor, mut after_end) = (0, 0);
    let mut start = None;
    let mut retained = false;
    while !records.is_empty() {
        let (tag, count) = record(&mut records)?;
        if count == 0 {
            return None;
        }
        if tag == RETAIN {
            if retained || records.is_empty() {
                return None;
            }
            let end = advance(source, cursor, count)?;
            visit(Edit::Retain(count, &source[cursor..end]));
            after_end += end - cursor;
            cursor = end;
            retained = true;
            continue;
        }
        retained = false;
        start.get_or_insert(cursor);
        match tag {
            DELETE => {
                let end = advance(source, cursor, count)?;
                visit(Edit::Delete(&source[cursor..end]));
                cursor = end;
            }
            INSERT | DELETE_TEXT => {
                let (value, rest) = records.split_at_checked(count)?;
                records = rest;
                if !valid_utf16(value) {
                    return None;
                }
                if tag == INSERT {
                    visit(Edit::Insert(value));
                    after_end += count;
                } else {
                    // A stale invertible deletion must not consume different text.
                    if !source[cursor..].starts_with(value) {
                        return None;
                    }
                    visit(Edit::Delete(value));
                    cursor += count;
                }
            }
            _ => return None,
        }
    }
    Some(Change {
        start: start?,
        before_end: cursor,
        after_end,
    })
}

pub(super) fn preview_text(
    input: &[u16],
    source_length: usize,
    output: &mut Vec<u16>,
) -> Option<Change> {
    output.clear();
    output.try_reserve(input.len()).ok()?;
    let change = visit_text(input, source_length, |part| match part {
        Edit::Retain(_, value) | Edit::Insert(value) => output.extend_from_slice(value),
        Edit::Delete(_) => {}
    })?;
    output.extend_from_slice(&input[change.before_end..source_length]);
    Some(change)
}

/// Return normalized, invertible text records in the same wire format as
/// the input. Numeric deletes become exact UTF-16 slices of the old text.
/// No intermediate record is published if a later part fails validation.
pub(super) fn invert_text(
    input: &[u16],
    source_length: usize,
    output: &mut Vec<u16>,
) -> Option<()> {
    output.clear();
    // Each record keeps its header at most once. Deleted runs are disjoint.
    output.try_reserve(input.len()).ok()?;
    let mut last = None;
    visit_text(input, source_length, |part| {
        let (tag, value) = match part {
            Edit::Retain(count, _) => {
                output.extend([RETAIN, count as u16, (count >> 16) as u16]);
                last = None;
                return;
            }
            Edit::Insert(value) => (DELETE_TEXT, value),
            Edit::Delete(value) => (INSERT, value),
        };
        let header = match last {
            Some(pos) if output[pos] == tag => pos,
            _ => {
                let pos = output.len();
                output.extend([tag, 0, 0]);
                last = Some(pos);
                pos
            }
        };
        output.extend_from_slice(value);
        let len = output.len() - header - 3;
        output[header + 1] = len as u16;
        output[header + 2] = (len >> 16) as u16;
    })?;
    Some(())
}

/// Independent short leaves share one transfer for a replace-all. Each
/// request starts with [source units, total units] followed by the usual
/// text records. Only a complete response is exposed through the WASM API.
pub(super) fn text_batch(mut input: &[u16], inverse: bool, output: &mut Vec<u16>) -> Option<()> {
    output.clear();
    output.try_reserve(input.len()).ok()?;
    let mut leaf = Vec::new();
    let mut count = 0;
    while !input.is_empty() {
        let (&[source, size], rest) = input.split_first_chunk::<2>()?;
        if size > 128 || source >= size || count >= 32_768 {
            return None;
        }
        let (request, remaining) = rest.split_at_checked(usize::from(size))?;
        if inverse {
            invert_text(request, usize::from(source), &mut leaf)?;
        } else {
            preview_text(request, usize::from(source), &mut leaf)?;
        }
        // Each result fits within its request, including numeric deletes
        // whose inverse contains text taken from that same source.
        output.push(u16::try_from(leaf.len()).ok()?);
        output.extend_from_slice(&leaf);
        input = remaining;
        count += 1;
    }
    (count > 0).then_some(())
}

// JSON1 removes siblings by their old indices and inserts them by their
// final indices. A remove and insert at the same numeric index can therefore
// affect different logical locations. Do not shift one list by the other.
const REMOVE_BLOCK: u16 = 1;
const INSERT_BLOCK: u16 = 2;

/// Changed sibling intervals [old start, old end, new start, new end].
/// Work and transfer scale with the operation, even in a long document.
pub(super) fn plan_siblings(
    mut records: &[u16],
    before_len: usize,
    ranges: &mut Vec<[usize; 4]>,
) -> Option<()> {
    ranges.clear();
    if records.is_empty() || records.len() > 3 * 32_768 {
        return None;
    }
    let mut removed = Vec::new();
    let mut inserted = Vec::new();
    let mut previous = None;
    while !records.is_empty() {
        let (flags, index) = record(&mut records)?;
        if !(1..=3).contains(&flags) || previous.is_some_and(|last| index <= last) {
            return None;
        }
        previous = Some(index);
        if flags & REMOVE_BLOCK != 0 {
            if index >= before_len {
                return None;
            }
            removed.push(index);
        }
        if flags & INSERT_BLOCK != 0 {
            inserted.push(index);
        }
    }
    let after_len = (before_len - removed.len()).checked_add(inserted.len())?;
    if inserted.last().is_some_and(|&i| i >= after_len) {
        return None;
    }
    changed_ranges(removed, inserted, ranges);
    Some(())
}

/// Undo splices use the result of the edit as their input. The final row
/// carries both document lengths and the two original endpoints mapped
/// forward. A missing or removed endpoint is never attached to a replacement.
pub(super) fn invert_siblings(
    records: &[u16],
    before_len: usize,
    points: [usize; 2],
    plan: &mut Vec<[usize; 4]>,
) -> Option<()> {
    if points.iter().any(|&i| i != usize::MAX && i >= before_len) {
        plan.clear();
        return None;
    }
    plan_siblings(records, before_len, plan)?;
    let [_, old_end, _, new_end] = *plan.last()?;
    let after_len = new_end + (before_len - old_end);
    let [anchor, focus] = points.map(|index| {
        if index == usize::MAX {
            return index;
        }
        let count = plan.partition_point(|range| range[0] <= index);
        if count == 0 {
            return index;
        }
        let [_, removed_end, _, inserted_end] = plan[count - 1];
        if index < removed_end {
            usize::MAX
        } else {
            inserted_end + (index - removed_end)
        }
    });
    for range in plan.iter_mut() {
        range.rotate_left(2);
    }
    plan.push([before_len, after_len, anchor, focus]);
    Some(())
}

// Both the flat and tree planners use the same two coordinates. Only
// changed indices are needed; the unchanged suffix has no effect on them.
fn changed_ranges(removed: Vec<usize>, inserted: Vec<usize>, ranges: &mut Vec<[usize; 4]>) {
    let (mut old, mut new) = (0, 0);
    let mut removals = removed.into_iter().peekable();
    let mut additions = inserted.into_iter().peekable();
    while removals.peek().is_some() || additions.peek().is_some() {
        let keep = (removals.peek().copied().unwrap_or(usize::MAX) - old)
            .min(additions.peek().copied().unwrap_or(usize::MAX) - new);
        old += keep;
        new += keep;
        let starts = (old, new);
        while removals.next_if_eq(&old).is_some() {
            old += 1;
        }
        while additions.next_if_eq(&new).is_some() {
            new += 1;
        }
        ranges.push([starts.0, old, starts.1, new]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn preview(before: &str, records: &[u16]) -> Option<(String, [usize; 3])> {
        let mut input: Vec<_> = before.encode_utf16().collect();
        let len = input.len();
        input.extend_from_slice(records);
        let mut output = Vec::new();
        let change = preview_text(&input, len, &mut output)?;
        Some((
            String::from_utf16(&output).unwrap(),
            [change.start, change.before_end, change.after_end],
        ))
    }

    #[test]
    fn keeps_bom_combining_marks_and_surrogate_pairs_at_their_own_offsets() {
        let mut records = vec![RETAIN, 2, 0, DELETE_TEXT, 2, 0];
        records.extend("📝".encode_utf16());
        records.extend([INSERT, 1, 0, '文' as u16, RETAIN, 1, 0, DELETE, 1, 0]);
        assert_eq!(
            preview("\u{feff}猫📝e\u{301}尾", &records),
            Some(("\u{feff}猫文e尾".into(), [2, 6, 4]))
        );
        assert_eq!(
            preview("🐬猫", &[DELETE, 2, 0]),
            Some((String::new(), [0, 3, 0]))
        );
        assert_eq!(
            preview("", &[INSERT, 2, 0, 0xd83d, 0xdcdc]),
            Some(("📜".into(), [0, 0, 2]))
        );
    }

    #[test]
    fn inverse_joins_deletions_and_preserves_original_code_points() {
        let source = "a📝中e\u{301}👩‍💻尾";
        let mut input: Vec<u16> = source.encode_utf16().collect();
        let len = input.len();
        let records = [
            RETAIN,
            1,
            0,
            DELETE,
            1,
            0,
            DELETE_TEXT,
            1,
            0,
            '中' as u16,
            INSERT,
            1,
            0,
            'X' as u16,
            INSERT,
            1,
            0,
            'Y' as u16,
            RETAIN,
            2,
            0,
            DELETE,
            3,
            0,
        ];
        input.extend(records);
        let mut undo = Vec::new();
        assert_eq!(invert_text(&input, len, &mut undo), Some(()));
        let mut expected = vec![RETAIN, 1, 0, INSERT, 3, 0];
        expected.extend("📝中".encode_utf16());
        expected.extend([
            DELETE_TEXT,
            2,
            0,
            'X' as u16,
            'Y' as u16,
            RETAIN,
            2,
            0,
            INSERT,
            5,
            0,
        ]);
        expected.extend("👩‍💻".encode_utf16());
        assert_eq!(undo, expected);
        let (after, _) = preview(source, &records).unwrap();
        assert_eq!(preview(&after, &undo).unwrap().0, source);
    }

    #[test]
    fn text_batches_keep_each_source_and_inverse_separate() {
        // Remove a single emoji, then insert one letter in an empty leaf.
        let input = [2, 5, 0xd83d, 0xdcdd, DELETE, 1, 0, 0, 4, INSERT, 1, 0, 65];
        let mut output = vec![];
        text_batch(&input, false, &mut output).unwrap();
        assert_eq!(output, [0, 1, 65]);
        text_batch(&input, true, &mut output).unwrap();
        assert_eq!(
            output,
            [5, INSERT, 2, 0, 0xd83d, 0xdcdd, 4, DELETE_TEXT, 1, 0, 65]
        );
        for records in [&input[..0], &input[..12], &[129, 129], &[1, 1, 0xd800]] {
            assert!(text_batch(records, true, &mut output).is_none());
            assert!(text_batch(records, false, &mut output).is_none());
        }
    }

    #[test]
    fn inverse_handles_long_lengths_and_rejects_an_invalid_suffix() {
        let mut input = vec![0x61; 65537];
        input.extend([DELETE, 1, 1]);
        let mut undo = Vec::new();
        assert_eq!(invert_text(&input, 65537, &mut undo), Some(()));
        assert_eq!(undo[..3], [INSERT, 1, 1]);
        assert_eq!(undo.len(), 65540);
        input.extend([DELETE_TEXT, 1, 0, 0x61]);
        assert_eq!(invert_text(&input, 65537, &mut undo), None);
        assert_eq!(invert_text(&[INSERT, 1, 0, 0xd800], 0, &mut undo), None);
        assert_eq!(invert_text(&[RETAIN, 1, 0], 0, &mut undo), None);
    }

    #[test]
    fn keeps_offsets_larger_than_a_single_unit() {
        let source = "a".repeat(65536) + "📝";
        let (after, range) = preview(&source, &[RETAIN, 0, 1, DELETE, 1, 0]).unwrap();
        assert_eq!(after, "a".repeat(65536));
        assert_eq!(range, [65536, 65538, 65536]);
    }

    #[test]
    fn invalid_operations_never_publish_a_partial_candidate() {
        for records in [
            &[][..],
            &[RETAIN, 1, 0],
            &[DELETE, 0, 0],
            &[DELETE, 2, 0],
            &[DELETE_TEXT, 1, 0, 65],
            &[DELETE, 1, 0, INSERT, 1, 0],
            &[INSERT, 1, 0, 0xdc00],
            &[INSERT, 1, 0, 0xd800],
            &[INSERT, 65535, 65535],
            &[9, 1, 0],
            &[DELETE, 1],
        ] {
            assert!(preview("📝", records).is_none(), "{records:?}");
        }
        let mut output = vec![];
        assert!(preview_text(&[0xd800, DELETE, 1, 0], 1, &mut output).is_none());
        assert!(preview_text(&[], usize::MAX, &mut output).is_none());
    }

    #[test]
    fn a_replacement_can_share_an_index_with_an_unrelated_removal() {
        let mut ranges = vec![];
        let records = [REMOVE_BLOCK, 0, 0, 3, 2, 0, INSERT_BLOCK, 3, 0];
        plan_siblings(&records, 5, &mut ranges).unwrap();
        // [a,b,c,d,e] -> [b,d,x,y,e]
        assert_eq!(ranges, [[0, 1, 0, 0], [2, 3, 1, 1], [4, 4, 2, 4]]);
        plan_siblings(&[3, 5, 1], 100_000, &mut ranges).unwrap();
        assert_eq!(ranges, [[65541, 65542, 65541, 65542]]);
    }

    #[test]
    fn inverse_ranges_follow_the_original_endpoints_across_separate_gaps() {
        let mut plan = vec![];
        let records = [REMOVE_BLOCK, 0, 0, 3, 2, 0, INSERT_BLOCK, 3, 0];
        // [a,b,c,d,e] -> [b,d,x,y,e]. Backward d..b becomes 1..0.
        invert_siblings(&records, 5, [3, 1], &mut plan).unwrap();
        assert_eq!(
            plan,
            [[0, 0, 0, 1], [1, 1, 2, 3], [2, 4, 4, 4], [5, 5, 1, 0]]
        );
        invert_siblings(&records, 5, [2, 4], &mut plan).unwrap();
        assert_eq!(plan.last(), Some(&[5, 5, usize::MAX, 4]));
        invert_siblings(&[INSERT_BLOCK, 0, 1], 70_000, [65_536, 0], &mut plan).unwrap();
        assert_eq!(
            plan,
            [
                [65_536, 65_537, 65_536, 65_536],
                [70_000, 70_001, 65_537, 0]
            ]
        );
        invert_siblings(&[REMOVE_BLOCK, 0, 0], 1, [0, usize::MAX], &mut plan).unwrap();
        assert_eq!(plan.last(), Some(&[1, 0, usize::MAX, usize::MAX]));
        assert!(invert_siblings(&records, 5, [5, 0], &mut plan).is_none());
        assert!(plan.is_empty());
        assert!(invert_siblings(&[1, 0, 0, 2, 2, 0], 2, [1, 0], &mut plan).is_none());
        assert!(plan.is_empty());
    }

    #[test]
    fn sibling_indices_are_ordered_and_bounded_in_their_own_snapshots() {
        let mut ranges = vec![];
        for records in [
            &[1, 0][..],
            &[4, 0, 0],
            &[1, 2, 0],
            &[1, 0, 0, 2, 2, 0],
            &[1, 1, 0, 1, 0, 0],
            &[2, 0, 0, 2, 0, 0],
        ] {
            assert!(plan_siblings(records, 2, &mut ranges).is_none());
        }
        plan_siblings(&[1, 0, 0, 1, 1, 0], 2, &mut ranges).unwrap();
        assert_eq!(ranges, [[0, 2, 0, 0]]);
        plan_siblings(&[2, 0, 0, 2, 1, 0], 0, &mut ranges).unwrap();
        assert_eq!(ranges, [[0, 0, 0, 2]]);
    }

    #[test]
    fn picks_belong_to_the_moved_parent_and_drops_to_the_final_parent() {
        // Move A after B. Delete A's first child and insert one into B.
        let input = [[0, 0, 0, 2, 0, 0], [1, 0, 0, 1, 1, 0], [0, 1, 0, 0, 2, 0]];
        let mut plan = vec![];
        plan_tree(input.as_flattened(), &mut plan).unwrap();
        assert_eq!(
            plan,
            [
                [2, 2, 0, 0],
                [0, 1, 0, 0],
                [2, 2, 1, 2],
                [0, 0, 1, 5],
                [1, 1, 3, 8],
                [1, 1, 0, 0],
                [0, 0, 0, 1],
                [0, 0, 2, 0],
                [1, 0, 0, 0],
                [0, 1, 0, 0],
            ]
        );
    }

    #[test]
    fn tree_plans_reject_invalid_branches_slots_and_excess_depth() {
        let mut plan = vec![];
        for invalid in [
            &[][..],
            &[0, 0, 0, 0, 1],
            &[1, 0, 0, 0, 1, 0],
            &[0, 0, 0, 0, 0, 0],
            &[0, 0, 0, 0, 0, 4],
            &[0, 0, 0, 2, 0, 0],
            &[0, 0, 0, 0, 2, 0],
            &[0, 0, 0, 3, 3, 0],
            &[0, 0, 0, 2, 2, 0, 0, 1, 0, 2, 2, 0],
            &[0, 1, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0],
        ] {
            assert!(plan_tree(invalid, &mut plan).is_none(), "{invalid:?}");
        }
        let deep = (0..33).flat_map(|i| [i, 0, 0, 0, 0, 2]).collect::<Vec<_>>();
        assert!(plan_tree(&deep, &mut plan).is_none());
        plan_tree(&[0, 1, 1, 2, 2, 0], &mut plan).unwrap();
        assert_eq!(
            plan,
            [[1, 1, 0, 0], [65537, 65538, 65537, 65538], [65537, 1, 1, 0]]
        );
    }
}
