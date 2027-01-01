import type { JSONOpComponent, JSONOpList, Path } from 'ot-json1';
import type { TState } from '../state/types';
import { type as json1 } from 'ot-json1';
import { asDoc } from '../state';
import { copyBatchBlock, paragraphBatch, paragraphTextEdits } from '../state/paragraphBatch';
import { stateAtPath } from '../state/paths';
import { withTextModule } from '../utils/rustText';
import { rustSiblingInverse, rustTextInverse, rustTextInverses, SHORT_EDIT_UNITS } from '../utils/rustTransactions';

// One leaf has the same path in both documents. In a structural edit
// that is not guaranteed, even if its last component is a text edit.
export function inverseTextOperation(op: JSONOpList, doc: readonly TState[], maxUnits?: number): JSONOpList | undefined {
    if (op.at(-2) !== 'text' || op.length < 3 || op.length % 2 !== 1)
        return;
    const edit = op.at(-1);
    if (!edit || typeof edit !== 'object' || Array.isArray(edit) || !Array.isArray(edit.es) || Object.keys(edit).length !== 1)
        return;
    const path: Path = [];
    for (let i = 0; i < op.length - 1; i += 2) {
        const index = op[i];
        const field = op[i + 1];
        if (typeof index !== 'number' || field !== (i === op.length - 3 ? 'text' : 'children'))
            return;
        path.push(index, field);
    }
    const text = stateAtPath(doc, path);
    if (typeof text !== 'string')
        return;
    const es = rustTextInverse(text, edit.es, maxUnits);
    if (es)
        return [...path, { es }];
}

/** Reattach paragraph values to Rust's undo splices, in JSON1 key order. */
export function inverseBatchOperation(op: JSONOpList, doc: readonly TState[]): JSONOpList | undefined {
    const leaves = paragraphTextEdits(doc, op);
    if (leaves) {
        const inverses = rustTextInverses(leaves);
        return inverses?.map((es, i) => [leaves[i].index, 'text', { es }]);
    }
    const batch = paragraphBatch(doc, op);
    if (!batch)
        return;
    const { path, parent, anchor, edits, correction } = batch;
    const plan = rustSiblingInverse(parent.length, edits);
    if (!plan)
        return;
    const rows: JSONOpList = [];
    if (anchor) {
        const inverse = inverseTextOperation(anchor, parent, SHORT_EDIT_UNITS);
        if (!inverse)
            return;
        rows.push(inverse);
    }

    // Removal and insertion at one numeric key can belong to different
    // splices. Walk both lanes independently, without scanning the document.
    const { ranges } = plan;
    let take = 0;
    let put = 0;
    for (const { index, inserted, remove } of edits) {
        while (take < ranges.length && ranges[take].beforeEnd <= index)
            take++;
        while (put < ranges.length && ranges[put].afterEnd <= index)
            put++;
        const drop = take < ranges.length && ranges[take].beforeStart <= index;
        const restore = put < ranges.length && ranges[put].afterStart <= index;
        if (drop !== !!inserted || restore !== remove)
            return;
        const edit: JSONOpComponent = {};
        if (restore)
            edit.i = copyBatchBlock(parent[index]);
        if (drop && inserted)
            edit.r = copyBatchBlock(inserted);
        rows.push([index, edit]);
    }
    if (!correction)
        return [...path, ...rows];
    const { depth, before, after } = correction;
    return [...path.slice(0, depth), [...path.slice(depth), ...rows], ['meta', 'loose', { i: before, r: after }]];
}

export function historyInverse(op: JSONOpList, doc: readonly TState[]) {
    if (op.at(-2) === 'text' && withTextModule(api => typeof api.invert_text === 'function')) {
        const inverse = inverseTextOperation(op, doc, SHORT_EDIT_UNITS);
        if (inverse)
            return inverse;
    }
    else if (Array.isArray(op.at(-1)) && withTextModule(api => typeof api.invert_siblings === 'function')) {
        const inverse = inverseBatchOperation(op, doc);
        if (inverse)
            return inverse;
    }
    return json1.invertWithDoc(op, asDoc(doc));
}
