import type { JSONOpList } from 'ot-json1';
import type { TBlockPath } from '../block/types';
import type { TState } from '../state/types';
import type { TSelectionState } from './types';
import { type as json1 } from 'ot-json1';
import { BATCH_SIZE, paragraphBatch } from '../state/paragraphBatch';
import { rustSiblingInverse } from '../utils/rustTransactions';
import { selectionPaths, withSelectionPaths } from './state';

// Only project surviving blocks. Offsets inside an edited anchor, explicit
// paste destinations and IME ranges belong to the editor. A deleted block
// returns null even when its replacement has the same text and index.
export function selectionAfterBatch(selection: TSelectionState, before: readonly TState[], op: JSONOpList) {
    const batch = paragraphBatch(before, op, 2);
    if (!batch)
        return;
    const { path, parent, anchor, edits } = batch;
    const paths = selectionPaths(selection);
    const indices = paths.map((point) => {
        const index = point[path.length];
        return typeof index === 'number' && path.every((key, i) => point[i] === key) ? index : undefined;
    });
    if (anchor && indices.includes(Number(anchor[0])))
        return;
    if (indices.every(index => index === undefined || index < edits[0].index))
        return selection;
    const plan = edits.length + Number(!!anchor) >= BATCH_SIZE
        ? rustSiblingInverse(parent.length, edits, indices)
        : undefined;
    const projected: TBlockPath[] = [];
    for (const [i, point] of paths.entries()) {
        const next = [...point];
        if (indices[i] !== undefined) {
            const index = plan ? plan.positions[i] : json1.transformPosition(next, op)?.[path.length];
            if (typeof index !== 'number')
                return null;
            next[path.length] = index;
        }
        projected.push(next);
    }
    return withSelectionPaths(selection, projected);
}
