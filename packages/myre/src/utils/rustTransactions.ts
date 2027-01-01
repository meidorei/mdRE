import type { TextOp } from 'ot-text-unicode';
import { copyUtf16, withTextModule } from './rustText';

// Each record in rust/src/transaction.rs is a tag and a 32-bit length.
// Only literal strings carry payloads. Counts are in Unicode code points.
const RETAIN = 0;
const INSERT = 1;
const DELETE = 2;
const DELETE_TEXT = 3;
const MAX_UNITS = 8 * 1024 * 1024;
// Includes the source, record headers and inserted text. Keep in sync
// with the limit for each leaf in transaction::text_batch.
export const SHORT_EDIT_UNITS = 128;

function requestLength(before: string, op: TextOp) {
    let length = before.length + 3 * op.length;
    if (!op.length || length > MAX_UNITS)
        return;
    for (const part of op) {
        const value = typeof part === 'object' ? part?.d : part;
        if (typeof value === 'string') {
            if (!value.length)
                return;
            length += value.length;
        }
        else if (!Number.isInteger(value) || value < 1 || value > before.length) {
            return;
        }
    }
    if (length <= MAX_UNITS)
        return length;
}

function writeOperation(units: Uint16Array, before: string, op: TextOp) {
    copyUtf16(before, units.subarray(0, before.length));
    let i = before.length;
    for (const part of op) {
        const deletion = typeof part === 'object';
        const value = deletion ? part.d : part;
        const literal = typeof value === 'string';
        const length = literal ? value.length : value;
        units[i++] = literal ? deletion ? DELETE_TEXT : INSERT : deletion ? DELETE : RETAIN;
        units[i++] = length & 0xFFFF;
        units[i++] = length >>> 16;
        if (literal) {
            copyUtf16(value, units.subarray(i, i + length));
            i += length;
        }
    }
}

function readString(units: Uint16Array) {
    // Preserve BOMs and embedded nulls. Avoid spreading a whole large block.
    const chunks: string[] = [];
    for (let i = 0; i < units.length; i += 8192)
        chunks.push(String.fromCharCode(...units.subarray(i, i + 8192)));
    return chunks.join('');
}

function textOperation<T>(
    name: 'preview_text' | 'invert_text',
    before: string,
    op: TextOp,
    read: (units: Uint16Array, header: Uint32Array) => T | undefined,
    maxUnits = MAX_UNITS,
) {
    return withTextModule((api) => {
        // Older modules still serve their original text and Markdown calls.
        const run = api[name];
        if (typeof run !== 'function')
            return;
        const length = requestLength(before, op);
        if (!length || length > maxUnits)
            return;
        const address = api.input(length, 0);
        if (!address)
            return;
        writeOperation(new Uint16Array(api.memory.buffer, address, length), before, op);
        const result = Number(run(before.length));
        if (!result)
            return;
        const header = new Uint32Array(api.memory.buffer, result, name === 'preview_text' ? 5 : 2);
        const [ptr, size] = header;
        if (!ptr || size > length)
            return;
        return read(new Uint16Array(api.memory.buffer, ptr, size), header);
    });
}

export function rustTextPreview(before: string, op: TextOp) {
    return textOperation('preview_text', before, op, (units, [, size, start, beforeEnd, afterEnd]) => {
        if (start > beforeEnd || beforeEnd > before.length || start > afterEnd
            || afterEnd > size || before.length - beforeEnd !== size - afterEnd) {
            return;
        }
        return { text: readString(units), start, beforeEnd, afterEnd };
    });
}

function readInverse(units: Uint16Array): TextOp | undefined {
    const result: TextOp = [];
    let i = 0;
    while (i < units.length) {
        if (i + 3 > units.length)
            return;
        const tag = units[i++];
        const length = units[i++] + units[i++] * 65536;
        if (!length)
            return;
        if (tag === RETAIN) {
            if (i === units.length)
                return;
            result.push(length);
            continue;
        }
        if ((tag !== INSERT && tag !== DELETE_TEXT) || i + length > units.length)
            return;
        const value = readString(units.subarray(i, i + length));
        result.push(tag === INSERT ? value : { d: value });
        i += length;
    }
    if (result.length)
        return result;
}

export function rustTextInverse(before: string, op: TextOp, maxUnits?: number) {
    return textOperation('invert_text', before, op, readInverse, maxUnits);
}

export interface ITextEdit {
    index: number;
    before: string;
    op: TextOp;
}

function textBatch<T>(edits: ITextEdit[], inverse: boolean, read: (units: Uint16Array) => T | undefined) {
    return withTextModule((api) => {
        if (typeof api.text_batch !== 'function' || !edits.length || edits.length > 32_768)
            return;
        const sizes: number[] = [];
        let length = 0;
        for (const { before, op } of edits) {
            const size = requestLength(before, op);
            if (!size || size > SHORT_EDIT_UNITS)
                return;
            length += size + 2;
            sizes.push(size);
        }
        const address = api.input(length, 0);
        if (!address)
            return;
        const input = new Uint16Array(api.memory.buffer, address, length);
        let offset = 0;
        for (const [i, { before, op }] of edits.entries()) {
            input[offset++] = before.length;
            input[offset++] = sizes[i];
            writeOperation(input.subarray(offset, offset + sizes[i]), before, op);
            offset += sizes[i];
        }
        const result = Number(api.text_batch(Number(inverse)));
        if (!result)
            return;
        const [ptr, count] = new Uint32Array(api.memory.buffer, result, 2);
        if (!ptr || count > length)
            return;
        const units = new Uint16Array(api.memory.buffer, ptr, count);
        const values: T[] = [];
        offset = 0;
        for (const size of sizes) {
            const len = units[offset++];
            if (len === undefined || len > size || offset + len > count)
                return;
            const value = read(units.subarray(offset, offset + len));
            if (value === undefined)
                return;
            values.push(value);
            offset += len;
        }
        if (offset === count)
            return values;
    });
}

export function rustTextPreviews(edits: ITextEdit[]) {
    return textBatch(edits, false, readString);
}

export function rustTextInverses(edits: ITextEdit[]) {
    return textBatch(edits, true, readInverse);
}

export interface ISiblingEdit {
    index: number;
    remove: boolean;
    insert: boolean;
}

export interface ISiblingRange {
    beforeStart: number;
    beforeEnd: number;
    afterStart: number;
    afterEnd: number;
}

function readRange(units: Uint32Array, offset: number): ISiblingRange {
    return {
        beforeStart: units[offset],
        beforeEnd: units[offset + 1],
        afterStart: units[offset + 2],
        afterEnd: units[offset + 3],
    };
}

const NO_INDEX = 0xFFFFFFFF;

function readSiblingPlan(units: Uint32Array, before: number, size: number) {
    const ranges: ISiblingRange[] = [];
    for (let i = 0; i < size * 4; i += 4)
        ranges.push(readRange(units, i));
    if (units.length === size * 4)
        return { ranges, positions: [] };
    // The last row of an inverse plan holds lengths and projected endpoints.
    // Decode it before the next text operation can grow memory.
    const [original, after, anchor, focus] = units.subarray(size * 4);
    const end = ranges[size - 1];
    if (original !== before || end.afterEnd > before || end.beforeEnd > after
        || before - end.afterEnd !== after - end.beforeEnd
        || (anchor !== NO_INDEX && anchor >= after) || (focus !== NO_INDEX && focus >= after)) {
        return;
    }
    return { ranges, positions: [anchor, focus].map(index => index === NO_INDEX ? null : index) };
}

function siblingPlan(before: number, edits: ISiblingEdit[], points?: readonly (number | undefined)[]) {
    if (!edits.length || edits.length > 32_768 || !Number.isInteger(before) || before < 0 || before > NO_INDEX)
        return;
    if (points && (points.length > 2 || points.some(i => i !== undefined && (!Number.isInteger(i) || i < 0 || i >= before))))
        return;
    return withTextModule((api) => {
        const run = points ? api.invert_siblings : api.plan_siblings;
        if (typeof run !== 'function' || typeof api.sibling_ranges !== 'function')
            return;
        const address = api.input(edits.length * 3, 0);
        if (!address)
            return;
        const input = new Uint16Array(api.memory.buffer, address, edits.length * 3);
        let offset = 0;
        for (const { index, remove, insert } of edits) {
            if (!Number.isInteger(index) || index < 0 || index > 0xFFFFFFFF)
                return;
            input[offset++] = Number(remove) + 2 * Number(insert);
            input[offset++] = index & 0xFFFF;
            input[offset++] = index >>> 16;
        }
        const count = points ? Number(run(before, points[0] ?? NO_INDEX, points[1] ?? NO_INDEX)) : Number(run(before));
        const size = count - Number(!!points);
        // One JSON1 component can both remove and insert. An earlier
        // deletion may place those two changes on opposite sides of a gap.
        if (!Number.isInteger(size) || size <= 0 || size > 2 * edits.length)
            return;
        const ptr = Number(api.sibling_ranges());
        if (!ptr)
            return;
        return readSiblingPlan(new Uint32Array(api.memory.buffer, ptr, count * 4), before, size);
    });
}

export function rustSiblingRanges(before: number, edits: ISiblingEdit[]) {
    return siblingPlan(before, edits)?.ranges;
}

export function rustSiblingInverse(before: number, edits: ISiblingEdit[], points: readonly (number | undefined)[] = []) {
    return siblingPlan(before, edits, points);
}

// One-based IDs refer to the input branches, never to document offsets.
// Tags match transaction/tree.rs: 0 retains, 1 removes/inserts, n+2 moves.
export interface ITreeBranch {
    parent: number;
    index: number;
    take: number;
    put: number;
    visitSource?: boolean;
    visitDestination?: boolean;
}

interface ITreeRow {
    index: number;
    source: number;
    destination: number;
    children?: ITreePlan;
}

export interface ITreePlan {
    ranges: ISiblingRange[];
    rows: ITreeRow[];
}

// Consume every group once in depth-first order. Decode before running a
// text edit: the latter can grow memory and invalidate the borrowed view.
function readTree(units: Uint32Array, size: number) {
    let offset = 0;
    function group(depth: number): ITreePlan | undefined {
        if (depth > 32 || offset + 4 > units.length)
            return;
        const rangeCount = units[offset];
        const rowCount = units[offset + 1];
        offset += 4;
        const firstRow = offset + rangeCount * 4;
        const end = firstRow + rowCount * 4;
        if (end > units.length || (!rangeCount && !rowCount))
            return;
        const ranges: ISiblingRange[] = [];
        for (; offset < firstRow; offset += 4)
            ranges.push(readRange(units, offset));
        offset = end;
        const rows: ITreeRow[] = [];
        for (let i = firstRow; i < end; i += 4) {
            const index = units[i];
            const source = units[i + 1];
            const destination = units[i + 2];
            const child = units[i + 3];
            if ((!source && !destination) || source > size || destination > size
                || (rows.length && index <= rows[rows.length - 1].index)) {
                return;
            }
            const row: ITreeRow = { index, source, destination };
            if (child) {
                if (child * 4 !== offset)
                    return;
                row.children = group(depth + 1);
                if (!row.children)
                    return;
            }
            rows.push(row);
        }
        return { ranges, rows };
    }
    const plan = group(1);
    return offset === units.length ? plan : undefined;
}

function validIndex(index: number, max: number) {
    return Number.isInteger(index) && index >= 0 && index <= max;
}

export function rustTreePlan(branches: ITreeBranch[]) {
    return withTextModule((api) => {
        if (typeof api.plan_tree !== 'function' || typeof api.sibling_ranges !== 'function'
            || !branches.length || branches.length > 32_768) {
            return;
        }
        const length = branches.length * 6;
        const address = api.input(length, 0);
        if (!address)
            return;
        const input = new Uint16Array(api.memory.buffer, address, length);
        let offset = 0;
        for (const { parent, index, take, put, visitSource, visitDestination } of branches) {
            if (!validIndex(index, 0x7FFFFFFF) || !validIndex(parent, branches.length - 1)
                || !validIndex(take, branches.length + 1) || !validIndex(put, branches.length + 1)) {
                return;
            }
            input[offset++] = parent;
            input[offset++] = index & 0xFFFF;
            input[offset++] = index >>> 16;
            input[offset++] = take;
            input[offset++] = put;
            input[offset++] = Number(!!visitSource) + 2 * Number(!!visitDestination);
        }
        const count = Number(api.plan_tree());
        // Per branch: at most two ranges, two rows and two child groups.
        if (!count || count > 6 * branches.length + 1)
            return;
        const ptr = Number(api.sibling_ranges());
        if (ptr)
            return readTree(new Uint32Array(api.memory.buffer, ptr, count * 4), branches.length);
    });
}
