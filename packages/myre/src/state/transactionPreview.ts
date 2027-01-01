import type { JSONOp, JSONOpList, Path, ReadCursor } from 'ot-json1';
import type { TextOp } from 'ot-text-unicode';
import type { ISiblingEdit, ISiblingRange, ITreeBranch, ITreePlan } from '../utils/rustTransactions';
import type { TState } from './types';
import { type as json1 } from 'ot-json1';
import { withTextModule } from '../utils/rustText';
import { rustSiblingRanges, rustTextPreview, rustTextPreviews, rustTreePlan } from '../utils/rustTransactions';
import { BATCH_SIZE, copyBatchBlock, paragraphEdit, paragraphTextEdits } from './paragraphBatch';
import { isState } from './paths';
import { isAnyListState } from './types';

type TChange
    = { kind: 'text'; path: Path; start: number; beforeEnd: number; afterEnd: number }
        | { kind: 'loose'; path: Path; before: boolean; after: boolean }
        | { kind: 'siblings'; path: Path; ranges: ISiblingRange[] };

// Paths refer to the candidate. The two sides of a range refer to the old
// and new contents of that leaf or sibling array, respectively.
interface IPreview {
    state: readonly TState[];
    changes: TChange[];
}

interface IBranch extends ITreeBranch {
    moved?: TState;
    inserted?: TState;
    removeLoose: boolean;
    loose?: boolean;
    text?: TextOp;
}

// Inspect JSON1 descents, never inserted document data. A meta.loose
// correction belongs to its edit: it must not promote a small list paste
// to a full tree plan at commit time. Moves still need both index spaces.
function useTree(op: JSONOpList, depth = 0): boolean {
    if (depth > 32)
        return false;
    for (let i = 0; i < op.length; i++) {
        const entry = op[i];
        if (entry === 'children' && op.length - i > BATCH_SIZE && Array.isArray(op[i + 1]))
            return true;
        if (Array.isArray(entry)) {
            if (useTree(entry, depth + 1))
                return true;
        }
        else if (typeof entry === 'object' && entry && (entry.p !== undefined || entry.d !== undefined)) {
            return true;
        }
    }
    return false;
}

export function previewTransaction(before: readonly TState[], op: JSONOpList) {
    if (op[1] === 'text' || !withTextModule(api => typeof api.plan_siblings === 'function'))
        return;
    const edits = paragraphTextEdits(before, op);
    if (edits) {
        const text = rustTextPreviews(edits);
        if (!text)
            return;
        const next = before.slice();
        for (const [i, { index }] of edits.entries()) {
            const block = before[index];
            if (block.name !== 'paragraph')
                return;
            next[index] = { ...block, text: text[i] };
        }
        return next;
    }
    if (useTree(op))
        return previewRustOperation(before, op)?.state;
    return previewParagraphRun(before, op);
}

// Keep document values in the window. Only the shape and the two sides
// of each branch cross the WASM boundary. A pick always reads the original
// tree, even below a parent removed by the same operation.
function readBranch(cursor: ReadCursor, source: TState | undefined, parent: number, index: number): IBranch | undefined {
    const component = cursor.getComponent();
    if (component && Object.keys(component).some(k => k !== 'r' && k !== 'i' && k !== 'p' && k !== 'd'))
        return;
    const { p, d, i, r } = component ?? {};
    if ((!source && (p !== undefined || r !== undefined))
        || (r !== undefined && r !== true && !isState(r))
        || (i !== undefined && !isState(i))) {
        return;
    }
    return {
        parent,
        index,
        take: p !== undefined ? p + 2 : Number(r !== undefined),
        put: d !== undefined ? d + 2 : Number(i !== undefined),
        removeLoose: false,
        inserted: i,
        moved: p !== undefined ? source : undefined,
    };
}

function readLoose(cursor: ReadCursor, source: TState | undefined, branch: IBranch): boolean {
    if (cursor.getComponent())
        return false;
    for (const field of cursor) {
        const edit = cursor.getComponent();
        if (field !== 'loose' || !edit || cursor.descendFirst()
            || Object.keys(edit).some(k => k !== 'i' && k !== 'r')
            || (edit.r !== undefined && (typeof edit.r !== 'boolean' || !source || !isAnyListState(source)))
            || (edit.i !== undefined && typeof edit.i !== 'boolean')) {
            return false;
        }
        branch.removeLoose = edit.r !== undefined;
        branch.loose = edit.i;
    }
    return true;
}

function readText(cursor: ReadCursor): TextOp | undefined {
    const edit = cursor.getComponent();
    if (edit?.es && Object.keys(edit).length === 1 && !cursor.descendFirst())
        return edit.es;
}

function collectBranches(
    before: readonly TState[] | undefined,
    cursor: ReadCursor,
    branches: IBranch[],
    parent = 0,
    depth = 1,
): boolean {
    if (depth > 32 || cursor.getComponent())
        return false;
    for (const index of cursor) {
        if (typeof index !== 'number' || branches.length >= 32_768)
            return false;
        const source = before?.[index];
        const branch = readBranch(cursor, source, parent, index);
        if (!branch)
            return false;
        const id = branches.push(branch);
        for (const key of cursor) {
            if (key === 'children') {
                const children = source && 'children' in source ? source.children : undefined;
                if (!collectBranches(children, cursor, branches, id, depth + 1))
                    return false;
            }
            else if (key === 'text') {
                branch.text = readText(cursor);
                if (!branch.text)
                    return false;
            }
            else if (key !== 'meta' || !readLoose(cursor, source, branch)) {
                return false;
            }
        }
        branch.visitSource = branch.removeLoose;
        branch.visitDestination = branch.loose !== undefined || !!branch.text;
    }
    return true;
}

function applyRanges(before: readonly TState[], ranges: ISiblingRange[], inserted: Map<number, TState>) {
    const last = ranges.at(-1);
    if (!last || last.beforeEnd > before.length || last.afterEnd > before.length + inserted.size)
        return;
    const next: TState[] = [];
    next.length = last.afterEnd + before.length - last.beforeEnd;
    let index = 0;
    let write = 0;
    for (const { beforeStart, beforeEnd, afterStart, afterEnd } of ranges) {
        if (beforeStart < index || beforeEnd < beforeStart || beforeEnd > before.length
            || afterStart !== write + beforeStart - index || afterEnd < afterStart || afterEnd > next.length) {
            return;
        }
        while (index < beforeStart)
            next[write++] = before[index++];
        index = beforeEnd;
        while (write < afterEnd) {
            const block = inserted.get(write);
            if (!block)
                return;
            inserted.delete(write);
            next[write++] = block;
        }
    }
    if (inserted.size)
        return;
    while (index < before.length)
        next[write++] = before[index++];
    return next;
}

function applySiblings(before: readonly TState[], plan: ITreePlan, branches: IBranch[]) {
    if (!plan.ranges.length)
        return before.slice();
    const inserted = new Map<number, TState>();
    for (const { index, source, destination } of plan.rows) {
        const drop = branches[destination - 1];
        if (!drop?.put)
            continue;
        if (drop.inserted) {
            inserted.set(index, copyBatchBlock(drop.inserted));
        }
        else {
            const pick = branches[source - 1];
            if (!pick?.moved || pick.take !== drop.put)
                return;
            inserted.set(index, pick.moved);
        }
    }
    return applyRanges(before, plan.ranges, inserted);
}

function applyFields(
    block: TState,
    pick: IBranch | undefined,
    drop: IBranch | undefined,
    path: Path,
    changes: TChange[],
): TState | undefined {
    if (drop?.text) {
        if (!('text' in block))
            return;
        const result = rustTextPreview(block.text, drop.text);
        if (!result)
            return;
        const { text, ...range } = result;
        changes.push({ kind: 'text', path: [...path, 'text'], ...range });
        block = { ...block, text };
    }
    if (pick?.removeLoose || drop?.loose !== undefined) {
        // Match both halves of a replacement on the same logical list,
        // even when the operation refers to it at different numeric paths.
        if (!pick?.removeLoose || drop?.loose === undefined || !isAnyListState(block))
            return;
        changes.push({ kind: 'loose', path: [...path, 'meta', 'loose'], before: block.meta.loose, after: drop.loose });
        block = { ...block };
        block.meta = { ...block.meta, loose: drop.loose };
    }
    return block;
}

function applyTree(
    before: readonly TState[],
    plan: ITreePlan,
    branches: IBranch[],
    path: Path,
    changes: TChange[],
): TState[] | undefined {
    const next = applySiblings(before, plan, branches);
    if (!next)
        return;
    if (plan.ranges.length)
        changes.push({ kind: 'siblings', path, ranges: plan.ranges });
    for (const { index, source, destination, children } of plan.rows) {
        let block = next[index];
        const pick = branches[source - 1];
        const drop = branches[destination - 1];
        if (!block || (drop && drop.index !== index))
            return;
        if (children) {
            if (!('children' in block))
                return;
            const states = applyTree(block.children, children, branches, [...path, index, 'children'], changes);
            if (!states)
                return;
            block = { ...block };
            block.children = states;
        }
        if (drop?.text || pick?.removeLoose || drop?.loose !== undefined) {
            const updated = applyFields(block, pick, drop, [...path, index], changes);
            if (!updated)
                return;
            block = updated;
        }
        next[index] = block;
    }
    return next;
}

function valid(op: JSONOpList) {
    try {
        json1.checkValidOp(op);
        return true;
    }
    catch {
        return false;
    }
}

/**
 * Read-only candidate for JSONState.preview. Neither applies rules nor
 * publishes events. A missing result always rejects the whole candidate.
 * @internal
 */
export function previewRustOperation(before: readonly TState[], op: JSONOp): IPreview | undefined {
    if (op === null)
        return { state: before, changes: [] };
    if (!valid(op))
        return;
    const branches: IBranch[] = [];
    if (!collectBranches(before, json1.readCursor(op), branches))
        return;
    const plan = rustTreePlan(branches);
    const changes: TChange[] = [];
    const state = plan && applyTree(before, plan, branches, [], changes);
    if (state && changes.length)
        return { state, changes };
}

function collectRun(before: readonly TState[], op: JSONOpList, start: number, anchor: boolean) {
    let beforeEnd = start;
    let afterEnd = start;
    const edits: ISiblingEdit[] = [];
    const inserted = new Map<number, TState>();
    for (let i = Number(anchor); i < op.length; i++) {
        const edit = paragraphEdit(before, op[i]);
        if (!edit)
            return;
        if (edit.remove) {
            if (edit.index !== beforeEnd)
                return;
            beforeEnd++;
        }
        if (edit.inserted) {
            if (edit.index !== afterEnd)
                return;
            inserted.set(edit.index, copyBatchBlock(edit.inserted));
            afterEnd++;
        }
        edits.push(edit);
    }
    return { beforeEnd, afterEnd, edits, inserted };
}

function editAnchor(before: readonly TState[], index: number, first: JSONOpList) {
    const block = before[index];
    const edit = first[2];
    if (first.length !== 3 || block?.name !== 'paragraph' || typeof edit !== 'object' || Array.isArray(edit)
        || !edit?.es || Object.keys(edit).length !== 1) {
        return;
    }
    const result = rustTextPreview(block.text, edit.es);
    return result && { ...block, text: result.text };
}

// Avoid building the tree plan for the common case of one flat run.
export function previewParagraphRun(before: readonly TState[], op: JSONOpList) {
    if (op.length < BATCH_SIZE || !Array.isArray(op[0]))
        return;
    const first = op[0];
    if (typeof first[0] !== 'number' || !valid(op))
        return;
    const anchor = first[1] === 'text';
    const start = first[0] + Number(anchor);
    const run = collectRun(before, op, start, anchor);
    if (!run)
        return;
    const { beforeEnd, afterEnd, edits, inserted } = run;
    const ranges = rustSiblingRanges(before.length, edits);
    if (ranges?.length !== 1)
        return;
    const [range] = ranges;
    if (range.beforeStart !== start || range.afterStart !== start || range.beforeEnd !== beforeEnd || range.afterEnd !== afterEnd)
        return;
    const next = applyRanges(before, ranges, inserted);
    if (next && anchor) {
        const block = editAnchor(before, first[0], first);
        if (!block)
            return;
        next[first[0]] = block;
    }
    return next;
}
