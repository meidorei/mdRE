import type { JSONOp } from 'ot-json1';
import type { IParagraphState, TState } from '../../src/state/types';
import * as json1 from 'ot-json1';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pastePlainText } from '../../src/clipboard/paste';
import { listLoosenessOperations } from '../../src/editor/transactions/listLooseness';
import { historyInverse, inverseTextOperation } from '../../src/history/inverse';
import { MyRE } from '../../src/myre';
import { selectionAfterMove } from '../../src/selection/move';
import { SelectionType } from '../../src/selection/types';
import { asDoc, asState } from '../../src/state';
import { previewParagraphRun, previewRustOperation } from '../../src/state/transactionPreview';
import { ChangeSource } from '../../src/types';
import * as utils from '../../src/utils';
import { rustSiblingRanges, rustTextInverse, rustTextPreview } from '../../src/utils/rustTransactions';
import { original } from './reference';

const paragraph = (text: string): IParagraphState => ({ name: 'paragraph', text });
const editors: MyRE[] = [];

afterEach(() => {
    vi.restoreAllMocks();
    for (const editor of editors.splice(0)) {
        editor.destroy();
        editor.domNode.remove();
    }
    document.getSelection()?.removeAllRanges();
});

function boot(markdown: string) {
    const host = document.body.appendChild(document.createElement('div'));
    const editor = new MyRE(host, { markdown, preferLooseListItem: false });
    editors.push(editor);
    editor.init({ focus: false });
    return editor;
}

function liveState(editor: MyRE) {
    return editor.editor.scrollPage!.children.map(block => block.isParent() && block.getState());
}

// Compare both the experimental coverage and the selected production path
// to an independent JSON1 preview. Only the selected path reaches commit.
function observe(editor: MyRE) {
    const state = editor.editor.jsonState;
    const preview = state.preview.bind(state);
    const candidates: ReturnType<typeof previewRustOperation>[] = [];
    const changes = vi.fn();
    editor.on('json-change', changes);
    vi.spyOn(state, 'preview').mockImplementation((op: JSONOp) => {
        const before = state.rawState;
        const revision = state.revision;
        const candidate = previewRustOperation(before, op);
        candidates.push(candidate);
        const expected = original(() => preview(op));
        const actual = preview(op);
        expect(actual).toEqual(expected);
        if (candidate)
            expect(candidate.state).toEqual(expected);
        expect(state.rawState).toBe(before);
        expect(state.revision).toBe(revision);
        return actual;
    });
    return { candidates, changes, apply: vi.spyOn(state, 'apply') };
}

describe('transaction candidates from Rust', () => {
    it('maps Unicode counts to half-open UTF-16 ranges including retained text between edits', () => {
        const prefix = '\uFEFF📝'.repeat(35_000);
        const result = rustTextPreview(`${prefix}e\u0301甲👩‍💻尾`, [70_001, { d: 1 }, '乙', 1, { d: '👩‍💻' }, '📝']);
        expect(result).toEqual({
            text: `${prefix}e乙甲📝尾`,
            start: prefix.length + 1,
            beforeEnd: prefix.length + 8,
            afterEnd: prefix.length + 5,
        });
        expect(rustTextPreview('📝', [{ d: 1 }])).toEqual({ text: '', start: 0, beforeEnd: 2, afterEnd: 0 });
        expect(rustTextPreview('', ['\0\uFEFF'])).toEqual({ text: '\0\uFEFF', start: 0, beforeEnd: 0, afterEnd: 2 });
        expect(result?.text.endsWith('e乙甲📝尾')).toBe(true);
    });

    it('keeps both index spaces when the same component removes and inserts across a gap', () => {
        const before = [...'abcde'].map(paragraph);
        const inserted = paragraph('x');
        const op: JSONOp = [[0, { r: true }], [2, { r: true, i: inserted }]];
        const result = previewRustOperation(before, op);
        inserted.text = 'mutated';
        expect(result?.state).toEqual([...'bdxe'].map(paragraph));
        expect(result?.changes).toEqual([{
            kind: 'siblings',
            path: [],
            ranges: [
                { beforeStart: 0, beforeEnd: 1, afterStart: 0, afterEnd: 0 },
                { beforeStart: 2, beforeEnd: 3, afterStart: 1, afterEnd: 1 },
                { beforeStart: 4, beforeEnd: 4, afterStart: 2, afterEnd: 3 },
            ],
        }]);
        expect(result?.state[0]).toBe(before[1]);
        expect(result?.state[3]).toBe(before[4]);
    });

    it('copies only changed paths and retains source-only table cells', () => {
        const editor = boot('> 甲📝乙\n\n| a | b |\n| --- | --- |\n| c | d | hidden |\n\n尾\n');
        const state = editor.editor.jsonState;
        const before = state.rawState;
        const op = json1.type.compose(
            json1.editOp([0, 'children', 0, 'text'], 'text-unicode', [1, { d: '📝' }, '文']),
            json1.editOp([1, 'children', 1, 'children', 0, 'text'], 'text-unicode', ['新']),
        );
        const result = previewRustOperation(before, op);
        expect(result?.state).toEqual(state.preview(op));
        expect(result?.state[2]).toBe(before[2]);
        expect(result?.state[0]).not.toBe(before[0]);
        expect(result?.changes).toEqual([
            { kind: 'text', path: [0, 'children', 0, 'text'], start: 1, beforeEnd: 3, afterEnd: 2 },
            { kind: 'text', path: [1, 'children', 1, 'children', 0, 'text'], start: 0, beforeEnd: 0, afterEnd: 1 },
        ]);
        expect(result?.state[1]).toMatchObject({ children: [{}, { syntax: { trailingCells: ' hidden |' } }] });
        expect(editor.getMarkdown()).toContain('甲📝乙');
        expect(previewRustOperation(before, null)?.state).toBe(before);
    });

    it('rejects a whole operation on an unsupported path, invalid text, stale deletion or missing module', () => {
        const before: TState[] = [paragraph('one'), paragraph('two')];
        const prefix = json1.editOp([0, 'text'], 'text-unicode', ['📝']);
        for (const op of [
            json1.moveOp([0], [2]),
            json1.moveOp([2], [0]),
            json1.moveOp([0], [1, 'children', 0]),
            json1.insertOp([4], asDoc(paragraph('oops'))),
            json1.removeOp([2]),
            json1.type.compose(prefix, json1.editOp([1, 'text'], 'text-unicode', [{ d: 'old' }])),
            json1.type.compose(prefix, json1.editOp([1, 'text'], 'text-unicode', [4, 'x'])),
            json1.type.compose(prefix, json1.replaceOp([1, 'name'], 'paragraph', 'html-block')),
        ]) {
            expect(previewRustOperation(before, op)).toBeUndefined();
        }
        expect(original(() => previewRustOperation(before, prefix))).toBeUndefined();
        expect(rustTextPreview('\uD800', ['first'])).toBeUndefined();
        expect(rustTextPreview('ok', ['\uDC00'])).toBeUndefined();
        expect(rustTextPreview('a', [0x100000001, 'x'])).toBeUndefined();
        expect(rustTextPreview('a'.repeat(8 * 1024 * 1024), ['x'])).toBeUndefined();
        expect(rustSiblingRanges(1, [{ index: 0x100000000, insert: true, remove: false }])).toBeUndefined();
        expect(before).toEqual([paragraph('one'), paragraph('two')]);
    });
});

describe('history and selection from Rust', () => {
    it('copies simple paragraphs without a general clone per row and isolates extra fields', () => {
        const doc = [paragraph('尾')];
        const extended = { ...paragraph('带附加值'), detail: { label: '原文' } };
        const writer = json1.type.writeCursor();
        for (let i = 0; i < 64; i++)
            writer.writeAtPath([i], 'i', asDoc(i === 7 ? extended : paragraph(`插入${i}`)));
        const op = writer.get()!;
        const clone = vi.spyOn(utils, 'deepClone');
        const next = previewParagraphRun(doc, op)!;
        const undo = historyInverse(op, doc)!;
        const redo = historyInverse(undo, next)!;
        extended.detail.label = '后来';
        expect(next[7]).toMatchObject({ detail: { label: '原文' } });
        expect(undo[7]).toEqual([7, { r: next[7] }]);
        expect(redo[7]).toEqual([7, { i: next[7] }]);
        expect(clone.mock.calls.length).toBeLessThanOrEqual(3);
        expect(next[64]).toBe(doc[0]);
    });

    it('inverts sparse paragraph replacements in both coordinate spaces without retaining input objects', () => {
        const before = Array.from({ length: 80 }, (_, i) => paragraph(`段落📝${i}`));
        const writer = json1.type.writeCursor();
        for (let i = 0; i < 64; i++) {
            if (i % 3 !== 2)
                writer.writeAtPath([i], 'r', true);
            if (i % 3 !== 0)
                writer.writeAtPath([i], 'i', asDoc(paragraph(`新${i}`)));
        }
        const op = writer.get()!;
        const after = asState(json1.type.apply(asDoc(before), op));
        const inverse = json1.type.invertWithDoc(op, asDoc(before))!;
        const redo = json1.type.invertWithDoc(inverse, asDoc(after));
        const fallback = vi.spyOn(json1.type, 'invertWithDoc');
        const result = historyInverse(op, before)!;
        expect(result).toEqual(inverse);
        expect(historyInverse(result, after)).toEqual(redo);
        expect(json1.type.apply(asDoc(after), result)).toEqual(before);
        expect(fallback).not.toHaveBeenCalled();
        before[0].text = 'changed';
        expect(result[0]).toEqual([0, { i: paragraph('段落📝0') }]);
    });

    it('inverts grouped text with literal and numeric deletes and rejects stale or mixed operations', () => {
        const prefix = '📝'.repeat(65_537);
        const text = `${prefix}e\u0301中文👩‍💻`;
        const op = json1.editOp([0, 'text'], 'text-unicode', [65_537, { d: 2 }, '新', 2, { d: '👩‍💻' }, '💡'])!;
        const before = [paragraph(text)];
        expect(inverseTextOperation(op, before)).toEqual(json1.type.invertWithDoc(op, asDoc(before)));
        expect(rustTextInverse('甲乙', [{ d: 1 }, { d: '乙' }, '新', '📝'])).toEqual(['甲乙', { d: '新📝' }]);
        expect(rustTextInverse('甲乙', ['新', { d: '旧' }])).toBeUndefined();
        expect(rustTextInverse('📝', [{ d: 2 }])).toBeUndefined();
        expect(rustTextInverse('a', ['\uD800'])).toBeUndefined();
        expect(inverseTextOperation([0, { p: 0, d: 0 }, 'text', { es: ['a'] }], before)).toBeUndefined();
        expect(original(() => inverseTextOperation(op, before))).toBeUndefined();
        const mixed = json1.type.compose(op, json1.insertOp([1], asDoc(paragraph('尾'))))!;
        expect(inverseTextOperation(mixed, before)).toBeUndefined();
        expect(historyInverse(mixed, before)).toEqual(json1.type.invertWithDoc(mixed, asDoc(before)));
    });

    it('bounds history transfers on both sides of a short edit', () => {
        const fallback = vi.spyOn(json1.type, 'invertWithDoc');
        const op = json1.editOp([0, 'text'], 'text-unicode', ['a'])!;
        historyInverse(op, [paragraph('文'.repeat(124))]);
        expect(fallback).not.toHaveBeenCalled();
        historyInverse(op, [paragraph('文'.repeat(125))]);
        historyInverse(json1.editOp([0, 'text'], 'text-unicode', ['📝'.repeat(65)])!, [paragraph('')]);
        expect(fallback).toHaveBeenCalledTimes(2);
    });

    it('records, undoes and redoes one nested leaf without cloning the rest of the document', () => {
        const editor = boot('> 甲📝乙\n\n尾\n');
        const { jsonState } = editor.editor;
        const before = jsonState.rawState;
        const op = json1.editOp([0, 'children', 0, 'text'], 'text-unicode', [1, { d: 1 }, '💡'])!;
        const inverse = json1.type.invertWithDoc(op, asDoc(before));
        const clone = vi.spyOn(jsonState, 'getState');
        const invert = vi.spyOn(json1.type, 'invertWithDoc');
        editor.editor.updateContents(op, null, ChangeSource.User);
        expect(editor.getHistory().stack.undo[0].operation).toEqual(inverse);
        const after = jsonState.rawState;
        editor.undo();
        expect(jsonState.rawState).toEqual(before);
        editor.redo();
        expect(jsonState.rawState).toEqual(after);
        expect(jsonState.rawState[1]).toBe(before[1]);
        expect(clone).not.toHaveBeenCalled();
        expect(invert).not.toHaveBeenCalled();
        expect(editor.getMarkdown()).toBe('> 甲💡乙\n\n尾\n');
    });

    it('tracks both endpoints through all 2,058 combinations of a seven-block move', () => {
        const endpoint = (index: number, offset: number) => ({ path: [index, 'children', 1, 'text'], offset });
        const fallback = vi.spyOn(json1.type, 'transformPosition');
        let count = 0;
        for (let from = 0; from < 7; from++) {
            for (let to = 0; to < 7; to++) {
                if (from === to)
                    continue;
                for (let a = 0; a < 7; a++) {
                    for (let f = 0; f < 7; f++) {
                        const selection = { kind: SelectionType.TEXT, anchor: endpoint(a, 5), focus: endpoint(f, 2) } as const;
                        const expected = original(() => selectionAfterMove(selection, from, to));
                        const calls = fallback.mock.calls.length;
                        const moved = selectionAfterMove(selection, from, to);
                        expect(moved).toEqual(expected);
                        expect(selectionAfterMove(moved, to, from)).toEqual(selection);
                        expect(fallback).toHaveBeenCalledTimes(calls);
                        count++;
                    }
                }
            }
        }
        expect(count).toBe(2058);
    });
});

describe('single commit after candidate comparison', () => {
    it('dispatches a contiguous top-level paragraph run and retains ownership of inserted blocks', () => {
        const editor = boot('AB\n\n尾\n');
        const state = editor.editor.jsonState;
        const rows = Array.from({ length: 512 }, (_, i) => paragraph(`第${i}段`));
        const writer = json1.type.writeCursor();
        writer.writeAtPath([0, 'text'], 'es', [1, '📝']);
        rows.forEach((row, i) => writer.writeAtPath([i + 1], 'i', asDoc(row)));
        const operation = writer.get()!;
        const before = state.rawState;
        const expected = original(() => state.preview(operation));
        const jsonApply = vi.spyOn(json1.type, 'apply');
        const actual = state.preview(operation);
        expect(jsonApply).not.toHaveBeenCalled();
        expect(actual).toEqual(expected);
        expect(actual.at(-1)).toBe(before[1]);
        rows[0].text = 'changed after preview';
        expect(actual[1]).toEqual(paragraph('第0段'));
        expect(state.rawState).toBe(before);

        expect(previewParagraphRun(before, operation.slice(0, 31))).toBeUndefined();
        const mixed = [...operation, [513, { i: { name: 'block-quote', children: [paragraph('引文')] } }]];
        expect(previewParagraphRun(before, mixed)).toBeUndefined();
        expect(state.preview(mixed)).toEqual(original(() => state.preview(mixed)));
        expect(jsonApply).toHaveBeenCalledTimes(2);
    });

    it.each([20, 31, 32])('does not promote a %i-branch paste to the tree planner just to loosen its list', (count) => {
        const editor = boot('- 前文📝后文\n- 尾\n');
        const state = editor.editor.jsonState;
        const before = state.rawState;
        const path = [0, 'children', 0, 'children'];
        const writer = json1.type.writeCursor();
        writer.writeAtPath([...path, 0, 'text'], 'es', [3, { d: 2 }, '第一段']);
        for (let i = 1; i < count; i++)
            writer.writeAtPath([...path, i], 'i', asDoc(paragraph(`第${i + 1}段`)));
        const op = writer.get()!;
        const correction = listLoosenessOperations(before, state.preview(op), op, editor.options);
        expect(correction).toEqual(json1.replaceOp([0, 'meta', 'loose'], false, true));
        const complete = json1.type.compose(op, correction)!;
        const expected = original(() => state.preview(complete));
        const apply = vi.spyOn(json1.type, 'apply');
        const actual = state.preview(complete);
        expect(actual).toEqual(expected);
        expect(apply).toHaveBeenCalledTimes(count < 32 ? 1 : 0);
        const undo = json1.type.invertWithDoc(complete, asDoc(before))!;
        const redo = json1.type.invertWithDoc(undo, asDoc(actual));
        const fallback = vi.spyOn(json1.type, 'invertWithDoc');
        expect(historyInverse(complete, before)).toEqual(undo);
        expect(historyInverse(undo, actual)).toEqual(redo);
        expect(fallback).toHaveBeenCalledTimes(count < 32 ? 2 : 0);
        expect(state.rawState).toBe(before);
        expect(before[0]).toMatchObject({ meta: { loose: false } });
    });

    it('routes moves and nested runs through Rust and keeps small text edits on JSON1', () => {
        const editor = boot('- A📝BC\n- B\n\n尾\n');
        const state = editor.editor.jsonState;
        const before = state.rawState;
        const path = [0, 'children', 0, 'children'];
        const writer = json1.type.writeCursor();
        for (let i = 1; i <= 32; i++)
            writer.writeAtPath([...path, i], 'i', asDoc(paragraph(String(i))));
        const run = writer.get()!;
        const move = json1.moveOp([0], [1]);
        const loose = json1.replaceOp([1, 'meta', 'loose'], false, true);
        const complete = json1.type.compose(json1.type.compose(run, move), loose);
        const apply = vi.spyOn(json1.type, 'apply');
        for (const op of [move, run, complete]) {
            const expected = original(() => state.preview(op));
            apply.mockClear();
            expect(state.preview(op)).toEqual(expected);
            expect(apply).not.toHaveBeenCalled();
        }
        expect(state.preview(move)[1]).toBe(before[0]);
        expect(state.preview(run)[1]).toBe(before[1]);
        expect(state.rawState).toBe(before);
        state.preview(json1.editOp([...path, 0, 'text'], 'text-unicode', ['键']));
        expect(apply).toHaveBeenCalledOnce();
    });

    it('rejects a partially planned move on an invalid leaf and rolls back nested scopes without history', () => {
        const editor = boot('> abc\n\n尾\n');
        const { jsonState, transactions } = editor.editor;
        const before = jsonState.rawState;
        const revision = jsonState.revision;
        const move = json1.moveOp([0], [1]);
        const path = [1, 'children', 0, 'text'];
        const stale = json1.type.compose(move, json1.editOp(path, 'text-unicode', [{ d: 'xyz' }, '新']));
        const expected = original(() => jsonState.preview(stale));
        expect(previewRustOperation(before, stale)).toBeUndefined();
        const apply = vi.spyOn(json1.type, 'apply');
        expect(jsonState.preview(stale)).toEqual(expected);
        expect(apply).toHaveBeenCalledOnce();
        const changes = vi.fn();
        editor.on('json-change', changes);
        expect(() => editor.transact(() => {
            editor.editor.updateContents(move, null, ChangeSource.User);
            editor.transact(() => {
                editor.editor.updateContents(json1.editOp(path, 'text-unicode', ['📝']), null, ChangeSource.User);
                expect(transactions.candidateState).toEqual(liveState(editor));
                expect(transactions.candidateState[1]).toMatchObject({ children: [{ text: '📝abc' }] });
                throw new Error('cancel nested move');
            });
        })).toThrow('cancel nested move');
        expect(changes).not.toHaveBeenCalled();
        expect(jsonState.rawState).toBe(before);
        expect(jsonState.revision).toBe(revision);
        expect(liveState(editor)).toEqual(before);
        expect(editor.getHistory().stack.undo).toHaveLength(0);
        expect(editor.getMarkdown()).toBe('> abc\n\n尾\n');
    });

    it('falls back to the complete JSON1 edit if an anchor is rejected after planning the insertions', () => {
        const editor = boot('abc\n\n尾\n');
        const state = editor.editor.jsonState;
        const writer = json1.type.writeCursor();
        writer.writeAtPath([0, 'text'], 'es', [{ d: 'xyz' }, 'new']);
        for (let i = 1; i < 40; i++)
            writer.writeAtPath([i], 'i', asDoc(paragraph(`第${i}段`)));
        const op = writer.get()!;
        const expected = original(() => state.preview(op));
        expect(previewParagraphRun(state.rawState, op)).toBeUndefined();
        const jsonApply = vi.spyOn(json1.type, 'apply');
        expect(state.preview(op)).toEqual(expected);
        expect(jsonApply).toHaveBeenCalledOnce();
        expect(state.rawState).toEqual([paragraph('abc'), paragraph('尾')]);
    });

    it('compares provisional nested edits and rolls back the entire failed scope without events', () => {
        const editor = boot('[r]: ./one.md\n\n[文档][r]\n');
        const { jsonState, transactions } = editor.editor;
        const { candidates, apply, changes } = observe(editor);
        const before = jsonState.rawState;
        const history = editor.getHistory();
        const edit = (from: string, to: string) => editor.editor.updateContents(
            json1.editOp([0, 'text'], 'text-unicode', [7, { d: from }, to]),
            null,
            ChangeSource.User,
        );
        expect(() => editor.transact(() => {
            edit('one', 'two');
            editor.transact(() => {
                edit('two', '三📝');
                expect(transactions.candidateState[0]).toEqual(paragraph('[r]: ./三📝.md'));
                expect(jsonState.rawState).toBe(before);
                throw new Error('cancel nested edit');
            });
        })).toThrow('cancel nested edit');
        expect(candidates).toHaveLength(2);
        expect(candidates.every(Boolean)).toBe(true);
        expect(changes).not.toHaveBeenCalled();
        expect(apply).not.toHaveBeenCalled();
        expect(liveState(editor)).toEqual(before);
        expect(editor.getHistory()).toEqual(history);
        expect(editor.domNode.querySelector('a')?.getAttribute('href')).toBe('./one.md');

        editor.transact(() => {
            edit('one', 'two');
            editor.transact(() => edit('two', 'three'));
        });
        expect(candidates.every(Boolean)).toBe(true);
        expect(apply).toHaveBeenCalledOnce();
        expect(changes).toHaveBeenCalledOnce();
        expect(liveState(editor)).toEqual(editor.getState());
        expect(editor.domNode.querySelector('a')?.getAttribute('href')).toBe('./three.md');
        expect(editor.getHistory().stack.undo).toHaveLength(1);
    });

    it('flushes only once before replacing the document in the same frame', () => {
        const editor = boot('刚写完\n');
        const { candidates, apply, changes } = observe(editor);
        const state = editor.editor.jsonState;
        const revision = state.revision;
        editor.editor.scrollPage!.firstContentInDescendant()!.text = '刚写完📝';
        expect(state.revision).toBe(revision);
        editor.flush();
        editor.flush();
        expect(state.revision).toBe(revision + 1);
        expect(editor.getMarkdown()).toBe('刚写完📝\n');
        expect(changes).toHaveBeenCalledOnce();
        expect(apply).toHaveBeenCalledOnce();
        expect(candidates.length).toBeGreaterThan(0);
        expect(candidates.every(Boolean)).toBe(true);
        editor.setContent('下一份\n');
        editor.flush();
        expect(editor.getMarkdown()).toBe('下一份\n');
        expect(changes).toHaveBeenCalledOnce();
    });

    it('compares a backward cross-block paste, undo and redo at the real clipboard entry', async () => {
        const original = 'AB\n\n删除这段\n\nCD\n\n尾\n';
        const editor = boot(original);
        const { candidates, apply, changes } = observe(editor);
        expect(editor.setSelection({
            kind: SelectionType.TEXT,
            anchor: { path: [2, 'text'], offset: 1 },
            focus: { path: [0, 'text'], offset: 1 },
        })).toBe(true);
        const input = Array.from({ length: 512 }, (_, i) => `段落 ${i}👩‍💻`).join('\n\n');
        await pastePlainText(editor.editor.clipboard, input);
        const saved = `A${input}D\n\n尾\n`;
        expect(editor.getMarkdown()).toBe(saved);
        expect(liveState(editor)).toEqual(editor.getState());
        expect(candidates.some(result => result?.changes.some(change => change.kind === 'siblings'))).toBe(true);
        expect(editor.getHistory().stack.undo).toHaveLength(1);
        editor.undo();
        expect(editor.getMarkdown()).toBe(original);
        editor.redo();
        expect(editor.getMarkdown()).toBe(saved);
        expect(candidates.every(Boolean)).toBe(true);
        expect(apply).toHaveBeenCalledTimes(3);
        expect(changes).toHaveBeenCalledTimes(3);
        expect(liveState(editor)).toEqual(editor.getState());
    });

    it('replaces a batch candidate when an inner edit loosens the shifted list', () => {
        const editor = boot('- 北\n- 南\n\n收尾\n');
        const { jsonState, transactions } = editor.editor;
        const before = jsonState.rawState;
        const revision = jsonState.revision;
        const { apply, changes } = observe(editor);
        const writer = json1.type.writeCursor();
        for (let i = 0; i < 32; i++)
            writer.writeAtPath([i], 'i', asDoc(paragraph(`段落 ${i}📝`)));
        const batch = writer.get()!;
        const initial = previewParagraphRun(before, batch);
        expect(initial?.[32]).toBe(before[0]);
        editor.transact(() => {
            editor.editor.updateContents(batch, null, ChangeSource.User);
            const pending = transactions.candidateState;
            expect(pending).toEqual(initial);
            editor.transact(() => {
                const extra = json1.insertOp([32, 'children', 0, 'children', 1], asDoc(paragraph('中')));
                editor.editor.updateContents(extra, null, ChangeSource.User);
            });
            expect(transactions.candidateState).not.toBe(pending);
            expect(transactions.candidateState[32]).toMatchObject({ meta: { loose: false } });
            expect(pending[32]).toBe(before[0]);
            expect(jsonState.rawState).toBe(before);
            expect(changes).not.toHaveBeenCalled();
        });
        const after = editor.getState();
        expect(after[32]).toMatchObject({ meta: { loose: true } });
        expect(editor.getMarkdown()).toContain('- 北\n\n  中\n\n- 南');
        expect(liveState(editor)).toEqual(after);
        expect(jsonState.revision).toBe(revision + 1);
        expect(editor.getHistory().stack.undo).toHaveLength(1);
        editor.undo();
        expect(editor.getState()).toEqual(before);
        expect(liveState(editor)).toEqual(before);
        editor.redo();
        expect(editor.getState()).toEqual(after);
        expect(liveState(editor)).toEqual(after);
        expect(changes).toHaveBeenCalledTimes(3);
        expect(apply).toHaveBeenCalledTimes(3);
    });

    it.each([
        { label: 'bullets', markdown: '- a\n- b', loose: [true] },
        { label: 'ordered items', markdown: '1. a\n2. b', loose: [true] },
        { label: 'tasks', markdown: '- [ ] a\n- [x] b', loose: [true] },
        { label: 'mixed lists with a shared marker', markdown: '- a\n- [ ] task\n- b', loose: [true, true, true] },
        { label: 'mixed lists with different markers', markdown: '- a\n* [ ] task\n- b', loose: [true, false, false] },
        { label: 'an already loose list', markdown: '- a\n\n- b', loose: [true] },
    ])('compares corrections and replay after deleting the paragraph before $label', ({ markdown, loose }) => {
        const editor = boot(`intro\n\n${markdown}\n`);
        const state = editor.editor.jsonState;
        const before = state.rawState;
        const op = json1.type.compose(
            json1.removeOp([0]),
            json1.insertOp([0, 'children', 0, 'children', 1], asDoc(paragraph('插入📝'))),
        );
        const candidate = previewRustOperation(before, op)!;
        const baseline = original(() => state.preview(op));
        expect(candidate.state).toEqual(baseline);
        const correction = listLoosenessOperations(before, candidate.state, op, editor.options);
        expect(correction).toEqual(original(() => listLoosenessOperations(before, baseline, op, editor.options)));
        expect(correction === null).toBe(markdown.includes('\n\n'));
        const complete = json1.type.compose(op, correction);
        const expected = original(() => state.preview(complete));
        const corrected = previewRustOperation(before, complete);
        expect(corrected?.state).toEqual(expected);
        expect(corrected?.changes.filter(change => change.kind === 'loose')).toHaveLength(correction === null ? 0 : loose.filter(Boolean).length);
        const inverse = json1.type.invertWithDoc(complete, asDoc(before));
        expect(previewRustOperation(expected, inverse)?.state).toEqual(before);
        expect(expected).toMatchObject(loose.map(value => ({ meta: { loose: value } })));

        const { apply, changes } = observe(editor);
        editor.editor.updateContents(op, null, ChangeSource.User);
        expect(editor.getState()).toEqual(expected);
        expect(liveState(editor)).toEqual(expected);
        expect(editor.getHistory().stack.undo).toHaveLength(1);
        editor.undo();
        expect(editor.getState()).toEqual(before);
        expect(liveState(editor)).toEqual(before);
        editor.redo();
        expect(editor.getState()).toEqual(expected);
        expect(liveState(editor)).toEqual(expected);
        expect(apply).toHaveBeenCalledTimes(3);
        expect(changes).toHaveBeenCalledTimes(3);
    });

    it('applies the list rule and the original edit in the same candidate', () => {
        const editor = boot('- a\n- c\n');
        const { candidates, apply, changes } = observe(editor);
        editor.transact(() => {
            const op = json1.insertOp([0, 'children', 0, 'children', 1], asDoc(paragraph('b')));
            editor.editor.updateContents(op, null, ChangeSource.User);
        });
        expect(candidates[0]?.changes[0]).toMatchObject({ kind: 'siblings', path: [0, 'children', 0, 'children'] });
        expect(candidates).toHaveLength(2);
        expect(candidates[1]?.state).toEqual(editor.getState());
        expect(candidates[1]?.changes).toContainEqual({ kind: 'loose', path: [0, 'meta', 'loose'], before: false, after: true });
        expect(apply).toHaveBeenCalledOnce();
        expect(changes).toHaveBeenCalledOnce();
        expect(editor.getState()[0]).toMatchObject({ meta: { loose: true } });
        expect(liveState(editor)).toEqual(editor.getState());
    });
});
