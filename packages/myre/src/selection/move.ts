import type { TBlockPath } from '../block/types';
import type { TSelectionState } from './types';
import { type as json1, moveOp } from 'ot-json1';
import { rustTreePlan } from '../utils/rustTransactions';
import { selectionPaths, withSelectionPaths } from './state';

// Track only the top-level blocks containing endpoints. The same pick/drop
// plan follows the dragged block and shifts any intervening siblings.
function project(paths: readonly Readonly<TBlockPath>[], from: number, to: number) {
    const indices = paths.map(path => path[0]);
    const keys = [...new Set([from, to, ...indices])];
    if (!keys.every(key => typeof key === 'number'))
        return;
    const ordered = keys.sort((a, b) => a - b);
    const plan = rustTreePlan(ordered.map(index => ({
        parent: 0,
        index,
        take: index === from ? 2 : 0,
        put: index === to ? 2 : 0,
        visitSource: indices.includes(index),
    })));
    if (!plan)
        return;
    const result: TBlockPath[] = [];
    for (const path of paths) {
        const row = plan.rows.find(({ source }) => ordered[source - 1] === path[0]);
        if (!row)
            return;
        result.push([row.index, ...path.slice(1)]);
    }
    return result;
}

/** Move a top-level block without changing UTF-16 offsets, direction or cell coordinates. */
export function selectionAfterMove(selection: TSelectionState, from: number, to: number): TSelectionState {
    if (from === to)
        return selection;
    const paths = selectionPaths(selection);
    const moved = project(paths, from, to)
        ?? paths.map(path => json1.transformPosition([...path], moveOp([from], [to]))!);
    return withSelectionPaths(selection, moved);
}
