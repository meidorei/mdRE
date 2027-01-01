import type { IParagraphState } from '../../src/state/types';
import * as json1 from 'ot-json1';
import { afterEach, expect, it, vi } from 'vitest';
import { historyInverse } from '../../src/history/inverse';
import { MyRE } from '../../src/myre';
import { SelectionType } from '../../src/selection/types';
import { asDoc, asState } from '../../src/state';
import { previewTransaction } from '../../src/state/transactionPreview';
import { original } from './reference';

const paragraph = (text: string): IParagraphState => ({ name: 'paragraph', text });

afterEach(() => {
    vi.restoreAllMocks();
    document.getSelection()?.removeAllRanges();
});

it.each([false, true])('commits an ordered replace-all once and preserves the save point with regexp=%s', (isRegexp) => {
    const host = document.body.appendChild(document.createElement('div'));
    const lines = Array.from({ length: 96 }, (_, i) => i % 2 ? `旧词${i} 👩‍💻 旧词${i}` : `正文${i}`);
    const markdown = `${lines.join('\n\n')}\n`;
    const editor = new MyRE(host, { markdown });
    editor.init({ focus: false });
    try {
        const point = { path: [0, 'text'], offset: 2 };
        const selection = { kind: SelectionType.TEXT, anchor: point, focus: point } as const;
        expect(editor.setSelection(selection)).toBe(true);
        const saved = editor.getHistoryPosition();
        const before = editor.getState();
        const changes = vi.fn();
        editor.on('json-change', changes);
        const options = { isRegexp, selectHighlight: false };
        const query = isRegexp ? '旧词(\\d+)' : '旧词';
        expect(editor.search(query, options).matches).toHaveLength(96);
        const compose = vi.spyOn(json1.type, 'compose');
        const invert = vi.spyOn(json1.type, 'invertWithDoc');
        editor.replace(isRegexp ? '📝$1' : '📝', { ...options, isSingle: false });
        editor.flush();
        expect(changes).toHaveBeenCalledOnce();
        const op = changes.mock.calls[0][0].op;
        expect(op).toHaveLength(48);
        expect(editor.getState()).toEqual(json1.type.apply(asDoc(before), op));
        const changed = markdown.replaceAll('旧词', '📝');
        expect(editor.getMarkdown()).toBe(changed);
        const position = editor.getHistoryPosition();
        expect(position).not.toBe(saved);
        editor.undo();
        expect(editor.getHistoryPosition()).toBe(saved);
        expect(editor.getMarkdown()).toBe(markdown);
        expect(editor.getSelectionState()).toEqual(selection);
        editor.redo();
        expect(editor.getHistoryPosition()).toBe(position);
        expect(editor.getMarkdown()).toBe(changed);
        expect(editor.getSelectionState()).toEqual(selection);
        expect(changes).toHaveBeenCalledTimes(3);
        expect(compose.mock.calls.length).toBeLessThan(4);
        expect(invert).not.toHaveBeenCalled();
    }
    finally {
        editor.destroy();
        host.remove();
    }
});

it('previews and inverts independent text edits with one bad final leaf rejecting the whole plan', () => {
    const doc = Array.from({ length: 65 }, (_, i) => paragraph(`甲📝e\u0301${i}`));
    const writer = json1.type.writeCursor();
    for (let i = 1; i < doc.length; i += 2)
        writer.writeAtPath([i, 'text'], 'es', [1, { d: i % 4 === 1 ? '📝' : 1 }, '👩‍💻', 2, '乙']);
    const op = writer.get()!;
    const after = asState(json1.type.apply(asDoc(doc), op));
    const undo = json1.type.invertWithDoc(op, asDoc(doc))!;
    const redo = json1.type.invertWithDoc(undo, asDoc(after))!;
    const fallback = vi.spyOn(json1.type, 'invertWithDoc');
    const preview = previewTransaction(doc, op);
    expect(preview).toEqual(after);
    expect(preview?.[0]).toBe(doc[0]);
    expect(historyInverse(op, doc)).toEqual(undo);
    expect(previewTransaction(after, undo)).toEqual(doc);
    expect(historyInverse(undo, after)).toEqual(redo);
    expect(fallback).not.toHaveBeenCalled();
    expect(original(() => previewTransaction(doc, op))).toBeUndefined();
    expect(previewTransaction(doc, op.slice(0, 31))).toBeUndefined();
    expect(previewTransaction(doc, [...op.slice(0, -1), [63, 'text', { es: [1, { d: '旧' }] }]])).toBeUndefined();
    const large = doc.slice();
    large[63] = paragraph(`${doc[63].text}${'甲'.repeat(128)}`);
    expect(previewTransaction(large, op)).toBeUndefined();
    expect(historyInverse(op, large)).toEqual(undo);
    expect(fallback).toHaveBeenCalledOnce();
});
