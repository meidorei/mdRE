//! Join the two sides of a sparse JSON1 edit. A path in the operation
//! describes both a source and a destination, not necessarily the same
//! block. Descendant picks follow the source even across parent changes.
use super::changed_ranges;

const LIMIT: usize = 32_768;
const DEPTH: usize = 32;
const OLD: u16 = 1;
const NEW: u16 = 2;

#[derive(Default)]
struct Branch {
    index: usize,
    // 0 = retain, 1 = ordinary remove/insert, n + 2 = move slot n.
    take: usize,
    put: usize,
    sides: u16,
    children: Vec<usize>,
}

struct Tree {
    nodes: Vec<Branch>,
    sources: Vec<usize>,
}

impl Tree {
    // One-based branch IDs. Node zero is the root. A parent precedes
    // its children, which must be in strictly increasing index order.
    fn read(input: &[u16]) -> Option<Self> {
        if input.is_empty() || !input.len().is_multiple_of(6) || input.len() > LIMIT * 6 {
            return None;
        }
        let count = input.len() / 6;
        let mut nodes = Vec::with_capacity(count + 1);
        nodes.push(Branch::default());
        let mut sources = vec![0; count];
        let mut destinations = vec![false; count];
        for &[parent, low, high, take, put, flags] in input.as_chunks::<6>().0 {
            let id = nodes.len();
            let parent = usize::from(parent);
            let index = usize::from(low) + (usize::from(high) << 16);
            if flags > (OLD | NEW)
                || index > i32::MAX as usize
                || nodes
                    .get(parent)?
                    .children
                    .last()
                    .is_some_and(|&i| nodes[i].index >= index)
            {
                return None;
            }
            let (take, put) = (usize::from(take), usize::from(put));
            if take >= 2 && std::mem::replace(sources.get_mut(take - 2)?, id) != 0 {
                return None;
            }
            if put >= 2 && std::mem::replace(destinations.get_mut(put - 2)?, true) {
                return None;
            }
            nodes[parent].children.push(id);
            nodes.push(Branch {
                index,
                take,
                put,
                sides: flags | u16::from(take != 0) * OLD | u16::from(put != 0) * NEW,
                children: Vec::new(),
            });
        }
        if sources
            .iter()
            .zip(destinations)
            .any(|(&id, used)| (id != 0) != used)
        {
            return None;
        }
        // Propagate affected sides without recursing into the input.
        for id in (0..nodes.len()).rev() {
            let node = &nodes[id];
            let sides = node
                .children
                .iter()
                .fold(node.sides, |bits, &i| bits | nodes[i].sides);
            if sides == 0 {
                return None;
            }
            nodes[id].sides = sides;
        }
        Some(Self { nodes, sources })
    }

    fn children(&self, id: usize, side: u16) -> &[usize] {
        if id != 0
            && self.nodes[id]
                .children
                .iter()
                .any(|&i| self.nodes[i].sides & side != 0)
        {
            &self.nodes[id].children
        } else {
            &[]
        }
    }

    // Each group starts with its range count and row count. Ranges are
    // followed by [result index, source ID, destination ID, child group].
    // The two IDs can come from entirely different paths in the input.
    fn group(
        &self,
        old: &[usize],
        new: &[usize],
        depth: usize,
        plan: &mut Vec<[usize; 4]>,
    ) -> Option<usize> {
        if depth > DEPTH || plan.len() > 6 * self.nodes.len() {
            return None;
        }
        let start = plan.len();
        plan.push([0; 4]);
        let removals = old
            .iter()
            .map(|&id| &self.nodes[id])
            .filter(|n| n.take != 0);
        let additions = new.iter().map(|&id| &self.nodes[id]).filter(|n| n.put != 0);
        changed_ranges(
            removals.map(|n| n.index).collect(),
            additions.map(|n| n.index).collect(),
            plan,
        );
        let rows = plan.len();
        let mut range = start + 1;
        let mut ends = (0, 0);
        // Follow surviving ancestors through the kept gaps. A move's
        // source is handled at its drop, even if its own parent vanished.
        for &id in old {
            let branch = &self.nodes[id];
            if branch.take != 0 || branch.sides & OLD == 0 {
                continue;
            }
            while range < rows && plan[range][1] <= branch.index {
                ends = (plan[range][1], plan[range][3]);
                range += 1;
            }
            plan.push([branch.index - ends.0 + ends.1, id, 0, 0]);
        }
        // Merge retained source rows with destination edits. Insertions
        // have no source, drops use their slot regardless of visit order.
        let kept_end = plan.len();
        let mut kept = rows;
        for &id in new {
            let branch = &self.nodes[id];
            if branch.sides & NEW == 0 {
                continue;
            }
            while kept < kept_end && plan[kept][0] < branch.index {
                kept += 1;
            }
            if kept < kept_end && plan[kept][0] == branch.index {
                if branch.put != 0 {
                    return None;
                }
                plan[kept][2] = id;
            } else {
                let source = if branch.put >= 2 {
                    self.sources[branch.put - 2]
                } else {
                    0
                };
                plan.push([branch.index, source, id, 0]);
            }
        }
        let end = plan.len();
        if kept_end > rows && kept_end < end {
            plan[rows..end].sort_unstable_by_key(|row| row[0]);
        }
        plan[start] = [rows - start - 1, end - rows, 0, 0];
        for pos in rows..end {
            let [_, source, destination, _] = plan[pos];
            let picks = self.children(source, OLD);
            let drops = self.children(destination, NEW);
            if !picks.is_empty() || !drops.is_empty() {
                plan[pos][3] = self.group(picks, drops, depth + 1, plan)?;
            }
        }
        Some(start)
    }
}

pub(in super::super) fn plan_tree(input: &[u16], plan: &mut Vec<[usize; 4]>) -> Option<()> {
    plan.clear();
    let tree = Tree::read(input)?;
    let root = &tree.nodes[0].children;
    tree.group(root, root, 1, plan)?;
    Some(())
}
