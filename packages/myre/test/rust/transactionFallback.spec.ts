import * as json1 from 'ot-json1';
import { afterEach, expect, it, vi } from 'vitest';
import { historyInverse } from '../../src/history/inverse';
import { MyRE } from '../../src/myre';
import { selectionAfterMove } from '../../src/selection/move';
import { SelectionType } from '../../src/selection/types';
import { asDoc } from '../../src/state';
import { previewTransaction } from '../../src/state/transactionPreview';
import { ChangeSource } from '../../src/types';
import * as rust from '../../src/utils/rustText';
import { rustTextPreview } from '../../src/utils/rustTransactions';

// Give each case its own instance. A trap disables that instance for all
// later edits. Keep the real memory and replace only the optional exports.
async function intercept(adapt: (api: WebAssembly.Exports) => void) {
    vi.resetModules();
    const { withTextModule: load } = await import('../../src/utils/rustText');
    vi.spyOn(rust, 'withTextModule').mockImplementation(run => load((api) => {
        const wrapped = { ...api };
        adapt(wrapped);
        return run(wrapped);
    }));
}

afterEach(() => vi.restoreAllMocks());

it.each([1, 2, 3])('replays a whole paragraph batch once when inverse plan %i traps', async (failAt) => {
    const host = document.body.appendChild(document.createElement('div'));
    const editor = new MyRE(host, { markdown: '甲📝\n\n乙\n' });
    editor.init({ focus: false });
    try {
        const before = { kind: SelectionType.TEXT, anchor: { path: [1, 'text'], offset: 1 }, focus: { path: [0, 'text'], offset: 3 } } as const;
        const after = { ...before, anchor: { path: [33, 'text'], offset: 1 } };
        expect(editor.setSelection(before)).toBe(true);
        const saved = editor.getHistoryPosition();
        const revision = editor.editor.jsonState.revision;
        const changes = vi.fn();
        editor.on('json-change', changes);
        const writer = json1.type.writeCursor();
        const values = Array.from({ length: 32 }, (_, i) => `插入${i}`);
        values.forEach((text, i) => writer.writeAtPath([i + 1], 'i', asDoc({ name: 'paragraph', text })));
        const expected = `甲📝\n\n${values.join('\n\n')}\n\n乙\n`;
        let calls = 0;
        await intercept((api) => {
            const invert = api.invert_siblings;
            if (typeof invert !== 'function')
                throw new Error('Missing batch inverse');
            Object.assign(api, {
                invert_siblings(...args: number[]) {
                    const result = invert(...args);
                    if (++calls === failAt)
                        throw new WebAssembly.RuntimeError('interrupted before reading the batch inverse');
                    return result;
                },
            });
        });
        const fallback = vi.spyOn(json1.type, 'invertWithDoc');
        editor.editor.updateContents(writer.get(), after, ChangeSource.User);
        expect(editor.getMarkdown()).toBe(expected);
        expect(editor.getSelectionState()).toEqual(after);
        const changed = editor.getHistoryPosition();
        expect(changed).not.toBe(saved);
        editor.undo();
        expect(editor.getHistoryPosition()).toBe(saved);
        expect(editor.getMarkdown()).toBe('甲📝\n\n乙\n');
        expect(editor.getSelectionState()).toEqual(before);
        editor.redo();
        expect(editor.getHistoryPosition()).toBe(changed);
        expect(editor.getMarkdown()).toBe(expected);
        expect(editor.getSelectionState()).toEqual(after);
        expect(changes).toHaveBeenCalledTimes(3);
        expect(editor.editor.jsonState.revision).toBe(revision + 3);
        expect(calls).toBe(failAt);
        expect(fallback).toHaveBeenCalledTimes(4 - failAt);
    }
    finally {
        editor.destroy();
        host.remove();
        document.getSelection()?.removeAllRanges();
    }
});

it.each(['missing', 'preview', 'inverse', 'undo', 'redo'])('recovers one whole replace-all when text_batch fails at %s', async (phase) => {
    const host = document.body.appendChild(document.createElement('div'));
    const lines = Array.from({ length: 32 }, (_, i) => `旧${i}📝`);
    const markdown = `${lines.join('\n\n')}\n`;
    const editor = new MyRE(host, { markdown });
    editor.init({ focus: false });
    try {
        const saved = editor.getHistoryPosition();
        const revision = editor.editor.jsonState.revision;
        const changes = vi.fn();
        editor.on('json-change', changes);
        let failures = 0;
        let inversions = 0;
        await intercept((api) => {
            if (phase === 'missing') {
                Reflect.deleteProperty(api, 'text_batch');
                return;
            }
            const batch = api.text_batch;
            if (typeof batch !== 'function')
                throw new Error('Missing text batch');
            Object.assign(api, {
                text_batch(inverse: number) {
                    const result = batch(inverse);
                    if ((inverse ? ['inverse', 'undo', 'redo'][inversions++] : 'preview') === phase) {
                        failures++;
                        throw new WebAssembly.RuntimeError('interrupted after computing a text batch');
                    }
                    return result;
                },
            });
        });
        const fallback = vi.spyOn(json1.type, 'invertWithDoc');
        editor.search('旧', { selectHighlight: false });
        editor.replace('新', { isSingle: false });
        editor.flush();
        const position = editor.getHistoryPosition();
        expect(position).not.toBe(saved);
        const changed = markdown.replaceAll('旧', '新');
        expect(editor.getMarkdown()).toBe(changed);
        editor.undo();
        expect(editor.getHistoryPosition()).toBe(saved);
        expect(editor.getMarkdown()).toBe(markdown);
        editor.redo();
        expect(editor.getHistoryPosition()).toBe(position);
        expect(editor.getMarkdown()).toBe(changed);
        expect(editor.editor.jsonState.revision).toBe(revision + 3);
        expect(changes).toHaveBeenCalledTimes(3);
        expect(failures).toBe(phase === 'missing' ? 0 : 1);
        expect(fallback).toHaveBeenCalledTimes(phase === 'redo' ? 1 : phase === 'undo' ? 2 : 3);
    }
    finally {
        editor.destroy();
        host.remove();
        document.getSelection()?.removeAllRanges();
    }
});

it('keeps the original text operations usable when an older module lacks tree and history exports', async () => {
    const doc = [{ name: 'paragraph', text: 'a' }, { name: 'paragraph', text: 'b' }] as const;
    const move = json1.moveOp([0], [1])!;
    const text = json1.editOp([0, 'text'], 'text-unicode', ['文'])!;
    const caret = { path: [0, 'text'], offset: 1 };
    const expected = json1.type.invertWithDoc(text, asDoc(doc));
    await intercept((api) => {
        Reflect.deleteProperty(api, 'plan_tree');
        Reflect.deleteProperty(api, 'invert_text');
    });
    const fallback = vi.spyOn(json1.type, 'invertWithDoc');
    expect(previewTransaction(doc, move)).toBeUndefined();
    expect(historyInverse(text, doc)).toEqual(expected);
    expect(fallback).toHaveBeenCalledOnce();
    expect(selectionAfterMove({ kind: SelectionType.TEXT, anchor: caret, focus: caret }, 0, 1))
        .toMatchObject({ anchor: { path: [1, 'text'] }, focus: { path: [1, 'text'] } });
    expect(rustTextPreview('a', ['文'])?.text).toBe('文a');
});

it.each([1, 2, 3])('preserves the save point and caret if inverse call %i traps during edit, undo or redo', async (failAt) => {
    const host = document.body.appendChild(document.createElement('div'));
    const editor = new MyRE(host, { markdown: '甲📝乙\n' });
    editor.init({ focus: false });
    try {
        const caret = (offset: number) => {
            const point = { path: [0, 'text'], offset } as const;
            return { kind: SelectionType.TEXT, anchor: point, focus: point } as const;
        };
        expect(editor.setSelection(caret(3))).toBe(true);
        const saved = editor.getHistoryPosition();
        const revision = editor.editor.jsonState.revision;
        const changes = vi.fn();
        editor.on('json-change', changes);
        let calls = 0;
        await intercept((api) => {
            const invert = api.invert_text;
            if (typeof invert !== 'function')
                throw new Error('Missing test export');
            Object.assign(api, {
                invert_text(length: number) {
                    const result = invert(length);
                    if (++calls === failAt)
                        throw new WebAssembly.RuntimeError('interrupted before reading the inverse');
                    return result;
                },
            });
        });
        const fallback = vi.spyOn(json1.type, 'invertWithDoc');
        const remove = json1.editOp([0, 'text'], 'text-unicode', [1, { d: 1 }]);
        editor.transact(() => editor.editor.updateContents(remove, caret(1), ChangeSource.User));
        const edited = editor.getHistoryPosition();
        expect(edited).not.toBe(saved);
        expect(editor.getMarkdown()).toBe('甲乙\n');
        expect(editor.getSelectionState()).toEqual(caret(1));
        editor.undo();
        expect(editor.getHistoryPosition()).toBe(saved);
        expect(editor.getMarkdown()).toBe('甲📝乙\n');
        expect(editor.getSelectionState()).toEqual(caret(3));
        editor.redo();
        expect(editor.getHistoryPosition()).toBe(edited);
        expect(editor.getMarkdown()).toBe('甲乙\n');
        expect(editor.getSelectionState()).toEqual(caret(1));
        expect(changes).toHaveBeenCalledTimes(3);
        expect(editor.editor.jsonState.revision).toBe(revision + 3);
        expect(calls).toBe(failAt);
        expect(fallback).toHaveBeenCalledTimes(4 - failAt);
    }
    finally {
        editor.destroy();
        host.remove();
        document.getSelection()?.removeAllRanges();
    }
});

it('uses the original document once after a trap between a move and its nested text edit', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const editor = new MyRE(host, { markdown: '> 甲📝\n\n尾\n' });
    editor.init({ focus: false });
    try {
        const state = editor.editor.jsonState;
        const before = state.rawState;
        const revision = state.revision;
        const move = json1.type.compose(
            json1.moveOp([0], [1]),
            json1.editOp([1, 'children', 0, 'text'], 'text-unicode', [1, '新']),
        );
        const expected = json1.type.apply(asDoc(before), move);
        const changes = vi.fn();
        editor.on('json-change', changes);
        const calls: string[] = [];
        await intercept((api) => {
            const plan = api.plan_tree;
            if (typeof plan !== 'function')
                throw new Error('Missing test export');
            Object.assign(api, {
                plan_tree() {
                    const count = plan();
                    if (count)
                        calls.push('planned');
                    return count;
                },
                preview_text() {
                    calls.push('interrupted');
                    throw new WebAssembly.RuntimeError('interrupted during move');
                },
            });
        });
        editor.editor.updateContents(move, null, ChangeSource.User);
        expect(calls).toEqual(['planned', 'interrupted']);
        expect(changes).toHaveBeenCalledOnce();
        expect(state.revision).toBe(revision + 1);
        expect(state.rawState).toEqual(expected);
        expect(editor.getMarkdown()).toBe('尾\n\n> 甲新📝\n');
        expect(editor.getHistory().stack.undo).toHaveLength(1);
        editor.undo();
        expect(state.rawState).toEqual(before);
        editor.redo();
        expect(state.rawState).toEqual(expected);
        expect(calls).toHaveLength(2);
    }
    finally {
        editor.destroy();
        host.remove();
    }
});
