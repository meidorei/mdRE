import type { JSONOp, Path } from 'ot-json1';
import type { TextOp } from 'ot-text-unicode';
import type { IBlockQuoteState, IParagraphState, TState } from '../../src/state/types';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import * as json1 from 'ot-json1';
import { it } from 'vitest';
import { inverseBatchOperation, inverseTextOperation } from '../../src/history/inverse';
import { selectionAfterBatch } from '../../src/selection/batch';
import { SelectionType } from '../../src/selection/types';
import { asDoc, asState } from '../../src/state';
import { isState, stateAtPath } from '../../src/state/paths';
import { previewParagraphRun, previewRustOperation, previewTransaction } from '../../src/state/transactionPreview';
import { isParagraphState } from '../../src/state/types';

const pieces = ['a', ' ', '中文', '\n', 'e\u0301', '📝', '👩‍💻', '💡', '𐐀', '1', '\0', '\uFEFF'];

it('matches batch inverses and both selection endpoints before and after replay at three depths', () => {
    let seed = 731;
    const random = (n: number) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed % n;
    };
    const paragraph = (i: number): IParagraphState => ({ name: 'paragraph', text: `📝甲${i}` });
    for (let depth = 0; depth < 3; depth++) {
        const path = Array.from({ length: depth }, () => [1, 'children']).flat();
        const wrap = (children: TState[]): TState[] => [paragraph(0), { name: 'block-quote', children }];
        let doc: TState[] = Array.from({ length: 128 }, (_, i) => paragraph(i));
        for (let i = 0; i < depth; i++)
            doc = wrap(doc);
        for (let trial = 0; trial < 512; trial++) {
            const writer = json1.type.writeCursor();
            for (let i = 0; i < 48; i++) {
                const key = [...path, i + Math.floor(i / 3)];
                const flags = 1 + random(3);
                if (flags & 1)
                    writer.writeAtPath(key, 'r', true);
                if (flags & 2)
                    writer.writeAtPath(key, 'i', asDoc(paragraph(1000 + i)));
            }
            let op = writer.get()!;
            let before = doc;
            for (let pass = 0; pass < 2; pass++) {
                const anchor = { path: [...path, random(78), 'text'], offset: 3 };
                const focus = { path: [...(depth && trial % 4 === 0 ? [0] : [...path, random(78)]), 'text'], offset: 2 };
                const state = { kind: SelectionType.TEXT, anchor, focus } as const;
                const a = json1.type.transformPosition(anchor.path, op);
                const f = json1.type.transformPosition(focus.path, op);
                const expected = a && f ? { ...state, anchor: { ...anchor, path: a }, focus: { ...focus, path: f } } : null;
                assert.deepEqual(selectionAfterBatch(state, before, op), expected);
                const inverse = inverseBatchOperation(op, before);
                assert(inverse);
                assert.deepEqual(inverse, json1.type.invertWithDoc(op, asDoc(before)));
                before = asState(json1.type.apply(asDoc(before), op));
                op = inverse;
            }
            assert.deepEqual(before, doc);
        }
    }
});

function generator() {
    let seed = 3178254;
    const random = (length: number) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed % length;
    };
    const piece = () => pieces[random(pieces.length)];
    const paragraph = (): IParagraphState => ({ name: 'paragraph', text: piece() + piece() + piece() });

    function edit(doc: IParagraphState[]) {
        const index = random(doc.length || 1);
        switch (doc.length ? random(7) : 0) {
            case 0: return json1.insertOp([random(doc.length + 1)], asDoc(paragraph()));
            case 1: return json1.removeOp([index]);
            case 2: return json1.replaceOp([index], asDoc(doc[index]), asDoc(paragraph()));
        }
        const points = [...doc[index].text];
        const start = random(points.length + 1);
        const end = start + random(points.length - start + 1);
        const diff: TextOp = start ? [start] : [];
        if (end > start)
            diff.push({ d: random(3) === 2 ? end - start : points.slice(start, end).join('') });
        if (end === start || random(4))
            diff.push(piece());
        return json1.editOp([index, 'text'], 'text-unicode', diff);
    }

    return { initial: () => Array.from({ length: 1 + random(10) }, paragraph), edit };
}

// Include numeric and invertible deletes, edits to a subsequently removed
// paragraph and insertions that shift the target of a later text edit.
it('agrees with sequential and composed JSON1 on 40,000 eight-step transactions', () => {
    const { initial, edit } = generator();
    for (let i = 0; i < 40_000; i++) {
        const before = initial();
        let after = before;
        let op: JSONOp = null;
        for (let step = 0; step < 8; step++) {
            const change = edit(after);
            const updated = asState(json1.type.apply(asDoc(after), change));
            assert(updated.every(isParagraphState));
            after = updated;
            op = json1.type.compose(op, change);
        }
        const result = previewRustOperation(before, op);
        const expected = json1.type.apply(asDoc(before), op);
        if (!isDeepStrictEqual(result?.state, expected) || !isDeepStrictEqual(after, expected)) {
            const context = JSON.stringify({ i, before, op });
            assert.deepEqual(result?.state, expected, context);
            assert.deepEqual(after, expected, context);
        }
    }
}, 120_000);

it('matches JSON1 history in both directions on 10,000 single-leaf edits', () => {
    const { initial, edit } = generator();
    let accepted = 0;
    for (let step = 0; step < 30_000 && accepted < 10_000; step++) {
        const seed = initial();
        const change = edit(seed);
        if (!change || change[1] !== 'text')
            continue;
        const nested = (accepted++ % 2) === 0;
        const before: TState[] = nested ? [{ name: 'block-quote', children: seed }] : seed;
        const op = nested ? [0, 'children', ...change] : change;
        const inverse = inverseTextOperation(op, before);
        assert(inverse);
        assert.deepEqual(inverse, json1.type.invertWithDoc(op, asDoc(before)));
        const after = asState(json1.type.apply(asDoc(before), op));
        assert.deepEqual(json1.type.apply(asDoc(after), inverse), before);
        const redo = inverseTextOperation(inverse, after);
        assert(redo);
        assert.deepEqual(redo, json1.type.invertWithDoc(inverse, asDoc(after)));
        assert.deepEqual(json1.type.apply(asDoc(before), redo), after);
    }
    assert.equal(accepted, 10_000);
});

it('keeps 10,240 independent Unicode edits separate across batch previews and history', () => {
    const { initial, edit } = generator();
    for (let trial = 0; trial < 256; trial++) {
        const before: IParagraphState[] = [];
        const writer = json1.type.writeCursor();
        let count = 0;
        while (count < 40) {
            const seed = initial();
            const change = edit(seed);
            if (!change || change[1] !== 'text' || typeof change[0] !== 'number') {
                before.push(seed[0]);
                continue;
            }
            const index = before.push(seed[change[0]]) - 1;
            writer.writeAtPath([index, 'text'], 'es', (change[2] as { es: TextOp }).es);
            count++;
        }
        const op = writer.get()!;
        const after = asState(json1.type.apply(asDoc(before), op));
        const undo = inverseBatchOperation(op, before);
        assert(undo);
        assert.deepEqual(previewTransaction(before, op), after);
        assert.deepEqual(undo, json1.type.invertWithDoc(op, asDoc(before)));
        assert.deepEqual(previewTransaction(after, undo), before);
        assert.deepEqual(inverseBatchOperation(undo, after), json1.type.invertWithDoc(undo, asDoc(after)));
    }
});

function quote(label: string, depth: number): IBlockQuoteState {
    return {
        name: 'block-quote',
        children: [0, 1, 2].map((i): TState => depth === 1
            ? { name: 'paragraph', text: `${label}📝中${i}` }
            : quote(`${label}-${i}`, depth - 1)),
    };
}

function* outerChanges(before: IBlockQuoteState[], depth: number) {
    for (const i of before.keys()) {
        yield { op: json1.insertOp([i], asDoc(quote('inserted', depth))) };
        yield { op: json1.removeOp([i]) };
        yield { op: json1.replaceOp([i], asDoc(before[i]), asDoc(quote('replaced', depth))) };
        yield { op: json1.moveOp([i], [(i + 1) % before.length]) };
    }
}

function* innerChanges(middle: TState[], depth: number) {
    const nested = Array.from({ length: depth - 1 }, () => [1, 'children']).flat();
    for (const index of middle.keys()) {
        for (const innerIndex of [0, 1, 2]) {
            const path = [index, 'children', ...nested, innerIndex];
            const old = stateAtPath(middle, path);
            assert(isState(old) && isParagraphState(old));
            yield { op: json1.editOp([...path, 'text'], 'text-unicode', [1, '☀️']) };
            yield { op: json1.insertOp(path, asDoc({ name: 'paragraph', text: 'new' })) };
            yield { op: json1.removeOp(path) };
            yield { op: json1.replaceOp(path, asDoc(old), asDoc({ name: 'paragraph', text: 'replacement' })) };
        }
    }
}

// JSON1 picks under the original parent and drops under the resulting
// parent. Equal numeric paths can refer to different quotes after a shift.
it('checks edits under shifted parents and their inverses against sequential and composed JSON1', () => {
    let checked = 0;
    const verify = (doc: TState[], op: JSONOp, expected: TState[]) => {
        assert.deepEqual(json1.type.apply(asDoc(doc), op), expected);
        const candidate = previewRustOperation(doc, op);
        assert.deepEqual(candidate?.state, expected, JSON.stringify(op));
        checked++;
    };
    for (const depth of [1, 2, 3]) {
        const before = [0, 1, 2].map(i => quote(`P${i}`, depth));
        for (const outer of outerChanges(before, depth)) {
            const middle = asState(json1.type.apply(asDoc(before), outer.op));
            for (const inner of innerChanges(middle, depth)) {
                const after = asState(json1.type.apply(asDoc(middle), inner.op));
                const op = json1.type.compose(outer.op, inner.op);
                verify(before, op, after);
                verify(after, json1.type.invertWithDoc(op, asDoc(before)), before);
            }
        }
    }
    assert.equal(checked, 2592);
});

it('splits a nested replacement across the original and resulting parent at the same index', () => {
    const before = [quote('A', 1), quote('B', 1), quote('C', 1)];
    const inserted: IParagraphState = { name: 'paragraph', text: 'inserted' };
    const op: JSONOp = [[0, { r: true }], [1, 'children', 1, { r: true, i: asDoc(inserted) }]];
    const result = previewRustOperation(before, op);
    assert(result);
    const [, b, c] = before;
    assert.deepEqual(result.state, [
        { ...b, children: [b.children[0], b.children[2]] },
        { ...c, children: [c.children[0], inserted, ...c.children.slice(1)] },
    ]);
    assert.deepEqual(result.state, json1.type.apply(asDoc(before), op));
    assert.deepEqual(result.changes, [
        { kind: 'siblings', path: [], ranges: [{ beforeStart: 0, beforeEnd: 1, afterStart: 0, afterEnd: 0 }] },
        { kind: 'siblings', path: [0, 'children'], ranges: [{ beforeStart: 1, beforeEnd: 2, afterStart: 1, afterEnd: 1 }] },
        { kind: 'siblings', path: [1, 'children'], ranges: [{ beforeStart: 1, beforeEnd: 1, afterStart: 1, afterEnd: 2 }] },
    ]);
    const reverse = json1.type.invertWithDoc(op, asDoc(before));
    assert.deepEqual(previewRustOperation(result.state, reverse)?.state, before);
    assert.equal(stateAtPath(result.state, [0, 'children', 1]), b.children[2]);
    assert.equal(stateAtPath(result.state, [1, 'children', 2]), c.children[1]);
    assert.notEqual(stateAtPath(result.state, [1, 'children', 1]), inserted);
    assert.equal(previewParagraphRun(before, op), undefined);
});

it('projects descendant picks and a move through two ancestor removals in the same batch', () => {
    const before = [quote('A', 2), quote('B', 2), quote('C', 2)];
    const remove = json1.type.compose(json1.removeOp([0]), json1.removeOp([0, 'children', 0]));
    const parent = [0, 'children', 0, 'children'];
    const op = json1.type.compose(remove, json1.removeOp([...parent, 1]));
    const result = previewRustOperation(before, op);
    assert(result);
    assert.deepEqual(result.state, json1.type.apply(asDoc(before), op));
    assert.deepEqual(result.changes.map(change => change.path), [[], [0, 'children'], parent]);
    assert.equal(stateAtPath(result.state, [...parent, 1]), stateAtPath(before, [1, 'children', 1, 'children', 2]));
    assert.deepEqual(previewRustOperation(result.state, json1.type.invertWithDoc(op, asDoc(before)))?.state, before);
    const move = json1.moveOp([...parent, 1], [...parent, 0]);
    const combined = json1.type.compose(remove, move);
    const moved = previewRustOperation(before, combined);
    assert(moved);
    assert.deepEqual(moved.state, json1.type.apply(asDoc(before), combined));
    assert.equal(stateAtPath(moved.state, [...parent, 0]), stateAtPath(before, [1, 'children', 1, 'children', 1]));
    assert.deepEqual(previewRustOperation(moved.state, json1.type.invertWithDoc(combined, asDoc(before)))?.state, before);
});

it('moves a child out of a removed ancestor and swaps sibling subtrees without copying their data', () => {
    const before = [quote('A', 1), quote('B', 1), quote('C', 1)];
    const [a, b, c] = before;
    // The early drop reads from a later pick. Two slots also share a path
    // (B's original index becomes C's destination).
    const op: JSONOp = [
        [0, { r: true, d: 1 }, 'children', 1, { p: 0, d: 0 }],
        [1, { p: 1, d: 2 }],
        [2, { p: 2 }],
    ];
    const result = previewRustOperation(before, op);
    assert(result);
    assert.deepEqual(result.state, json1.type.apply(asDoc(before), op));
    assert.equal(result.state[1], c);
    assert.equal(stateAtPath(result.state, [0, 'children', 1]), a.children[1]);
    assert.equal(stateAtPath(result.state, [0, 'children', 2]), b.children[1]);
    assert.deepEqual(previewRustOperation(result.state, json1.type.invertWithDoc(op, asDoc(before)))?.state, before);
});

it('maps simultaneous parent and child moves before editing a dropped leaf', () => {
    const before = [quote('A', 1), quote('B', 1), quote('C', 1)];
    const op: JSONOp = [
        [0, { p: 1 }, 'children', 0, { p: 0 }],
        [1, { d: 1 }, 'children', 2, { p: 2, d: 2 }],
        [2, 'children', 1, { d: 0 }, 'text', { es: [1, '新📝'] }],
    ];
    const result = previewRustOperation(before, op);
    assert(result);
    assert.deepEqual(result.state, json1.type.apply(asDoc(before), op));
    assert.equal(stateAtPath(result.state, [1, 'children', 2]), before[1].children[2]);
    assert.equal(stateAtPath(result.state, [2, 'children', 1, 'text']), 'A新📝📝中0');
    assert.deepEqual(result.changes.map(change => change.path), [
        [],
        [0, 'children'],
        [1, 'children'],
        [2, 'children'],
        [2, 'children', 1, 'text'],
    ]);
    assert.deepEqual(previewRustOperation(result.state, json1.type.invertWithDoc(op, asDoc(before)))?.state, before);
});

function locations(doc: TState[]) {
    const parents: { path: Path; length: number }[] = [];
    const blocks: Path[] = [];
    const visit = (children: TState[], path: Path) => {
        parents.push({ path, length: children.length });
        children.forEach((child, index) => {
            const location = [...path, index];
            blocks.push(location);
            if ('children' in child)
                visit(child.children, [...location, 'children']);
        });
    };
    visit(doc, []);
    return { parents, blocks };
}

// Choose the destination in the document *after* picking the source.
// This includes descendants moving out before an ancestor is deleted,
// parents moving after a child is edited, and unrelated parents swapping.
it('matches mixed moves, edits and their inverses across parent boundaries', () => {
    let seed = 0x31D41;
    const random = (limit: number) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return Math.floor(seed / 0x100000000 * limit);
    };
    const pick = <T>(values: T[]) => values[random(values.length)];
    const at = ({ path, length }: { path: Path; length: number }) => [...path, random(length + 1)];
    const edit = (doc: TState[], step: number): JSONOp => {
        const { parents, blocks } = locations(doc);
        const from = pick(blocks);
        if (!from || (step > 0 && !random(4)))
            return json1.insertOp(at(pick(parents)), asDoc(quote(`new${step}`, 1)));
        const old = stateAtPath(doc, from);
        assert(isState(old));
        if (step > 0) {
            switch (random(5)) {
                case 0: return json1.removeOp(from);
                case 1: return json1.replaceOp(from, asDoc(old), asDoc({ name: 'paragraph', text: `第${step}段` }));
                case 2: {
                    if (isParagraphState(old))
                        return json1.editOp([...from, 'text'], 'text-unicode', [1, '乙👩‍💻']);
                }
            }
        }
        const remainder = asState(json1.type.apply(asDoc(doc), json1.removeOp(from)));
        return json1.moveOp(from, at(pick(locations(remainder).parents)));
    };
    for (let i = 0; i < 5000; i++) {
        const before = [quote('A', 2), quote('B', 1), quote('C', 1)];
        const snapshot = structuredClone(before);
        let after: TState[] = before;
        let op: JSONOp = null;
        for (let step = 0; step < 8; step++) {
            const change = edit(after, step);
            after = asState(json1.type.apply(asDoc(after), change));
            op = json1.type.compose(op, change);
        }
        const undo = json1.type.invertWithDoc(op, asDoc(before));
        const context = JSON.stringify({ i, op, undo });
        assert.deepEqual(json1.type.apply(asDoc(before), op), after, context);
        assert.deepEqual(previewRustOperation(before, op)?.state, after, context);
        assert.deepEqual(json1.type.apply(asDoc(after), undo), snapshot, context);
        assert.deepEqual(previewRustOperation(after, undo)?.state, snapshot, context);
        assert.deepEqual(before, snapshot);
    }
}, 120_000);

it('uses the enabled batch path at the beginning, middle and end of a document', () => {
    const before: IParagraphState[] = Array.from({ length: 1024 }, (_, i) => ({ name: 'paragraph', text: `原📝段${i}` }));
    for (const [removed, inserted] of [[0, 32], [32, 0], [512, 0], [0, 512], [128, 128], [32, 128], [512, 3]]) {
        for (const anchor of [false, true]) {
            for (const start of [Number(anchor), 257, before.length - removed]) {
                const writer = json1.type.writeCursor();
                if (anchor)
                    writer.writeAtPath([start - 1, 'text'], 'es', [1, { d: '📝' }, '👩‍💻']);
                for (let i = 0; i < Math.max(removed, inserted); i++) {
                    const index = start + i;
                    if (i < removed)
                        writer.writeAtPath([index], 'r', i % 2 ? true : asDoc(before[index]));
                    if (i < inserted)
                        writer.writeAtPath([index], 'i', asDoc({ name: 'paragraph', text: `新段${i}` }));
                }
                const op = writer.get()!;
                const next = previewParagraphRun(before, op);
                const expected = asState(json1.type.apply(asDoc(before), op));
                assert.deepEqual(next, expected, JSON.stringify({ removed, inserted, anchor, start }));
                if (start > 1)
                    assert.equal(next?.[0], before[0]);
                if (start + removed < before.length)
                    assert.equal(next?.at(-1), before.at(-1));
            }
        }
    }
});
