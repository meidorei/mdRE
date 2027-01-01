import type { JSONOpList, Path } from 'ot-json1';
import type { ISiblingEdit, ITextEdit } from '../utils/rustTransactions';
import type { IParagraphState, TState } from './types';
import { deepClone } from '../utils';
import { isState } from './paths';
import { isAnyListState } from './types';

export const BATCH_SIZE = 32;

interface IParagraphEdit extends ISiblingEdit {
    inserted?: IParagraphState;
}

interface IListCorrection {
    depth: number;
    before: boolean;
    after: boolean;
}

function paragraph(value: unknown): value is IParagraphState {
    return isState(value) && value.name === 'paragraph' && typeof value.text === 'string';
}

// A plain paragraph owns only two strings. Avoid allocating a clone map
// and traversal stack for each one. Preserve extensions and other blocks.
export function copyBatchBlock(block: TState): TState {
    if (paragraph(block) && Object.keys(block).every(key => key === 'name' || key === 'text'))
        return { name: 'paragraph', text: block.text };
    return deepClone(block);
}

// Independent top-level edits never shift another edited paragraph.
// Check both ends first so a paste with one text anchor skips this walk.
export function paragraphTextEdits(doc: readonly TState[], op: JSONOpList) {
    const last = op.at(-1);
    if (op.length < BATCH_SIZE || op.length > 32_768 || !Array.isArray(last) || last[1] !== 'text')
        return;
    const edits: ITextEdit[] = [];
    let previous = -1;
    for (const row of op) {
        if (!Array.isArray(row) || row.length !== 3 || row[1] !== 'text')
            return;
        const [index, , edit] = row;
        if (typeof index !== 'number' || !Number.isInteger(index) || index <= previous)
            return;
        const block = doc[index];
        if (!paragraph(block) || !edit || typeof edit !== 'object' || Array.isArray(edit)
            || !Array.isArray(edit.es) || Object.keys(edit).length !== 1) {
            return;
        }
        edits.push({ index, before: block.text, op: edit.es });
        previous = index;
    }
    return edits;
}

export function paragraphEdit(before: readonly TState[], row: JSONOpList[number]): IParagraphEdit | undefined {
    if (!Array.isArray(row) || row.length !== 2)
        return;
    const [index, component] = row;
    if (typeof index !== 'number' || !component || typeof component !== 'object' || Array.isArray(component)
        || Object.keys(component).some(key => key !== 'i' && key !== 'r')) {
        return;
    }
    const remove = component.r !== undefined;
    const insert = component.i !== undefined;
    if ((!remove && !insert) || (insert && !paragraph(component.i))
        || (remove && (!paragraph(before[index]) || (component.r !== true && !isState(component.r))))) {
        return;
    }
    return { index, remove, insert, inserted: component.i };
}

function listCorrection(block: TState, meta: JSONOpList[number], depth: number): IListCorrection | undefined {
    if (!isAnyListState(block) || typeof block.meta?.loose !== 'boolean'
        || !Array.isArray(meta) || meta.length !== 3 || meta[0] !== 'meta' || meta[1] !== 'loose') {
        return;
    }
    const edit = meta[2];
    if (!edit || typeof edit !== 'object' || Array.isArray(edit) || Object.keys(edit).length !== 2
        || typeof edit.i !== 'boolean' || typeof edit.r !== 'boolean') {
        return;
    }
    return { depth, before: block.meta.loose, after: edit.i };
}

// A list rule may have added one meta.loose sibling along the descent.
// Reject other fields and parents as a unit.
function batchParent(doc: readonly TState[], op: JSONOpList) {
    let parent = doc;
    let rows = op;
    let offset = 0;
    const path: Path = [];
    let correction: IListCorrection | undefined;
    while (offset < rows.length) {
        const index = rows[offset];
        if (typeof index !== 'number')
            break;
        if (!Number.isInteger(index) || index < 0 || path.length >= 64)
            return;
        offset++;
        const block = parent[index];
        if (!block || !('children' in block) || !Array.isArray(block.children))
            return;
        parent = block.children;
        path.push(index, 'children');
        const children = rows[offset++];
        if (children === 'children')
            continue;
        if (correction || offset + 1 !== rows.length || !Array.isArray(children) || children[0] !== 'children')
            return;
        correction = listCorrection(block, rows[offset], path.length - 1);
        if (!correction)
            return;
        rows = children;
        offset = 1;
    }
    return { path, parent, rows, start: offset, correction };
}

// The optional text anchor must precede all removals and insertions. Its
// source path stays valid in both snapshots, including on undo.
export function paragraphBatch(doc: readonly TState[], op: JSONOpList, minimum = BATCH_SIZE) {
    const location = batchParent(doc, op);
    if (!location)
        return;
    const { path, parent, rows, start, correction } = location;
    let offset = start;
    if (rows.length - offset < minimum || rows.length - offset > 32_769)
        return;
    const first = rows[offset];
    const anchor = Array.isArray(first) && first[1] === 'text' ? first : undefined;
    let previous = -1;
    if (anchor) {
        const index = anchor[0];
        if (typeof index !== 'number' || !paragraph(parent[index]) || anchor.length !== 3)
            return;
        previous = index;
        offset++;
    }
    const edits: IParagraphEdit[] = [];
    for (; offset < rows.length; offset++) {
        const edit = paragraphEdit(parent, rows[offset]);
        if (!edit || edit.index <= previous)
            return;
        edits.push(edit);
        previous = edit.index;
    }
    if (edits.length)
        return { path, parent, anchor, edits, correction };
}
