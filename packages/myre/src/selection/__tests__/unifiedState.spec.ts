// @vitest-environment happy-dom

import type Format from '../../block/base/format';
import type { ISelectionChangePayload, ITextSelectionState, TSelectionState } from '../types';
import * as json1 from 'ot-json1';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../myre';
import { asDoc } from '../../state';
import { ChangeSource } from '../../types';
import { SelectionType } from '../types';

let myRE: MyRE;

beforeEach(() => {
    window.MYRE_VERSION = 'test';
    const host = document.createElement('div');
    document.body.appendChild(host);
    myRE = new MyRE(host, {
        markdown: 'hello 😀 world\n\n![alt](image.png)\n\n| a | b |\n| --- | --- |\n| c | d |\n',
    });
    myRE.init();
});

afterEach(() => {
    myRE.destroy();
    delete (window as Partial<Window>).MYRE_VERSION;
});

function text(anchor = 1, focus = 4): ITextSelectionState {
    const path = myRE.editor.scrollPage!.firstContentInDescendant()!.path;
    return {
        kind: SelectionType.TEXT,
        anchor: {
            path,
            offset: anchor,
        },
        focus: {
            path,
            offset: focus,
        },
    };
}

function image(): TSelectionState {
    const parent = myRE.editor.scrollPage!.find(1)!;
    if (!parent.isParent())
        throw new Error('Expected image paragraph');
    const block = parent.firstContentInDescendant()!;
    return {
        kind: SelectionType.IMAGE,
        path: block.path,
        range: {
            start: 0,
            end: block.text.length,
        },
        raw: block.text,
    };
}

function table(): TSelectionState {
    return {
        kind: SelectionType.TABLE,
        tablePath: [2],
        anchor: {
            row: 1,
            column: 1,
        },
        focus: {
            row: 0,
            column: 0,
        },
    };
}

describe('unified selection state', () => {
    it.each([SelectionType.IMAGE, SelectionType.TABLE])('keeps the selected %s across a batch insertion, deletion and replay', (kind) => {
        const before = kind === SelectionType.IMAGE ? image() : table();
        expect(myRE.setSelection(before)).toBe(true);
        const saved = myRE.getHistoryPosition();
        const cursor = json1.type.writeCursor();
        for (let i = 0; i < 32; i++)
            cursor.at([i], c => c.write('i', asDoc({ name: 'paragraph', text: String(i) })));
        const op = cursor.get()!;
        const inverse = json1.type.invertWithDoc(op, asDoc(myRE.getState()));
        const shifted = kind === SelectionType.IMAGE ? { ...before, path: [33, 'text'] } : { ...before, tablePath: [34] };
        myRE.editor.updateContents(op, null, ChangeSource.Api);
        expect(myRE.getSelectionState()).toEqual(shifted);
        expect(myRE.getSelection()?.kind).toBe(kind);
        myRE.undo();
        expect(myRE.getHistoryPosition()).toBe(saved);
        expect(myRE.getSelectionState()).toEqual(before);
        myRE.redo();
        expect(myRE.getSelectionState()).toEqual(shifted);
        myRE.editor.updateContents(inverse, null, ChangeSource.Api);
        expect(myRE.getSelectionState()).toEqual(before);
        expect(myRE.getSelection()?.kind).toBe(kind);
    });

    it('maps against each pending snapshot and respects a later explicit destination', () => {
        const before = image();
        expect(myRE.setSelection(before)).toBe(true);
        const cursor = json1.type.writeCursor();
        for (let i = 0; i < 32; i++)
            cursor.writeAtPath([i], 'i', asDoc({ name: 'paragraph', text: '新段落' }));
        const op = cursor.get()!;
        const inverse = json1.type.invertWithDoc(op, asDoc(myRE.getState()));
        const imageAfter = { ...before, path: [33, 'text'] };
        myRE.transact(() => {
            myRE.editor.updateContents(op, null, ChangeSource.Api);
            expect(myRE.getSelectionState()).toEqual(imageAfter);
            myRE.editor.updateContents(inverse, null, ChangeSource.Api);
            expect(myRE.getSelectionState()).toEqual(before);
            const explicit = text(2, 1);
            myRE.editor.updateContents(op, explicit, ChangeSource.Api);
            expect(myRE.getSelectionState()).toEqual(explicit);
        });
        expect(myRE.getSelectionState()).toEqual(text(2, 1));
        myRE.undo();
        expect(myRE.getSelectionState()).toEqual(before);
    });

    it('clears the selected image when a sibling batch replaces its paragraph at the same path', () => {
        const before = image();
        expect(myRE.setSelection(before)).toBe(true);
        const cursor = json1.type.writeCursor();
        const doc = myRE.getState();
        for (const i of [0, 1]) {
            cursor.writeAtPath([i], 'r', true);
            cursor.writeAtPath([i], 'i', asDoc(doc[i]));
        }
        myRE.editor.updateContents(cursor.get(), null, ChangeSource.Api);
        expect(myRE.getSelectionState()).toBeNull();
        myRE.undo();
        expect(myRE.getSelectionState()).toEqual(before);
    });

    it('keeps an identical focused caret but repairs a lost or moved DOM selection', () => {
        myRE.domNode.focus();
        expect(document.activeElement).toBe(myRE.domNode);
        const caret = text(2, 2);
        expect(myRE.setSelection(caret)).toBe(true);
        const native = document.getSelection()!;
        const original = native.getRangeAt(0);
        expect(myRE.setSelection(caret)).toBe(true);
        expect(native.getRangeAt(0)).toBe(original);
        expect(myRE.getSelectionState()).toEqual(caret);
        native.removeAllRanges();
        expect(myRE.setSelection(caret)).toBe(true);
        expect(native.rangeCount).toBe(1);
        expect(native.anchorOffset).toBe(2);
        native.extend(native.anchorNode!, 0);
        expect(native.isCollapsed).toBe(false);
        expect(myRE.setSelection(caret)).toBe(true);
        expect(native.isCollapsed).toBe(true);
        expect(native.focusOffset).toBe(2);
        expect(myRE.setSelection(text(4, 1))).toBe(true);
        expect(native.anchorOffset).toBe(4);
        expect(native.focusOffset).toBe(1);
    });

    it('reinstalls the native range if the editor lost focus', () => {
        myRE.domNode.focus();
        expect(myRE.setSelection(text(1, 1))).toBe(true);
        const native = document.getSelection()!;
        const original = native.getRangeAt(0);
        myRE.domNode.blur();
        expect(document.activeElement).not.toBe(myRE.domNode);
        expect(myRE.setSelection(text(1, 1))).toBe(true);
        expect(native.getRangeAt(0)).not.toBe(original);
    });

    it('round-trips every kind without runtime references or shared arrays', () => {
        for (const state of [text(4, 1), image(), table()]) {
            expect(myRE.setSelection(state)).toBe(true);
            const snapshot = myRE.getSelectionState()!;
            expect(snapshot).toEqual(state);
            expect(snapshot).not.toBe(state);
            expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
            expect(snapshot).not.toHaveProperty('context');
            expect(myRE.setSelection(null)).toBe(true);
            expect(myRE.getSelection()).toBeNull();
            expect(myRE.setSelection(snapshot)).toBe(true);
            expect(myRE.getSelectionState()).toEqual(state);
        }
        expect(myRE.getSelectedText()).toBe('a\tb\nc\td');
    });

    it('strips extra runtime fields from nested coordinates and image ranges', () => {
        const block = myRE.editor.scrollPage!.firstContentInDescendant()!;
        const rectangle = {
            kind: SelectionType.TABLE as const,
            tablePath: [2],
            anchor: {
                row: 1,
                column: 1,
                block,
            },
            focus: {
                row: 0,
                column: 0,
                domNode: document.body,
            },
        };
        expect(myRE.setSelection(rectangle)).toBe(true);
        expect(myRE.getSelectionState()).toEqual(table());
        const target = image();
        if (target.kind !== SelectionType.IMAGE)
            throw new Error('Expected image state');
        const withRuntimeRange = {
            ...target,
            range: {
                ...target.range,
                block,
            },
        };
        expect(myRE.setSelection(withRuntimeRange)).toBe(true);
        expect(myRE.getSelectionState()).toEqual(target);
    });

    it('rejects invalid targets atomically, including split surrogate pairs', () => {
        myRE.setSelection(text());
        const initial = myRE.getSelectionState();
        const invalid = [text(-1), text(100), text(7), {
            ...image(),
            raw: 'different image',
        }, {
            kind: SelectionType.TABLE,
            tablePath: [2],
            anchor: {
                row: -1,
                column: 0,
            },
            focus: {
                row: 0,
                column: 0,
            },
        }, {
            kind: 'text',
        }];
        for (const state of invalid) {
            expect(myRE.setSelection(state as TSelectionState)).toBe(false);
            expect(myRE.getSelectionState()).toEqual(initial);
        }
    });

    it('keeps logical text while a tool temporarily owns the native range', () => {
        myRE.setSelection(text());
        document.getSelection()?.removeAllRanges();
        expect(myRE.getSelectedText()).toBe('ell');
        expect(myRE.getSelectionState()).toEqual(text());
    });

    it('publishes the final document and selection once per transaction', () => {
        const listener = vi.fn((_payload: ISelectionChangePayload) => {
            expect(myRE.getMarkdown()).toContain('changed');
            expect(myRE.getSelectionState()).toEqual(text(0, 7));
        });
        myRE.on('selection-change', listener);
        myRE.transact(() => {
            const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
            first.text = 'changed';
            first.update();
            first.setCursor(0, 3);
            first.setCursor(0, 7);
            expect(listener).not.toHaveBeenCalled();
        });
        expect(listener).toHaveBeenCalledTimes(1);
        expect(listener.mock.lastCall?.[0]).toEqual(expect.objectContaining({
            docChanged: true,
        }));
    });

    it('rolls back a failed transaction without publishing intermediate selections', () => {
        myRE.setSelection(text());
        const before = myRE.getMarkdown();
        const listener = vi.fn();
        myRE.on('selection-change', listener);
        expect(() => myRE.transact(() => {
            myRE.editor.scrollPage!.firstContentInDescendant()!.text = 'temporary';
            myRE.setSelection(table());
            throw new Error('cancel');
        })).toThrow('cancel');
        expect(myRE.getMarkdown()).toBe(before);
        expect(myRE.getSelectionState()).toEqual(text());
        expect(listener).not.toHaveBeenCalled();
    });

    it('notifies when cell content changes at unchanged rectangle coordinates', () => {
        myRE.setSelection(table());
        const listener = vi.fn();
        myRE.on('selection-change', listener);
        myRE.transact(() => myRE.editor.selection.table.emptySelectedCells());
        expect(myRE.getSelectionState()).toEqual(table());
        expect(myRE.getSelectedText()).toBe('\t\n\t');
        expect(listener).toHaveBeenCalledTimes(1);
        expect(listener.mock.lastCall?.[0].docChanged).toBe(true);
        myRE.undo();
        expect(myRE.getSelectionState()).toEqual(table());
        expect(myRE.getSelectedText()).toBe('a\tb\nc\td');
        myRE.redo();
        expect(myRE.getSelectionState()).toEqual(table());
        expect(myRE.getSelectedText()).toBe('\t\n\t');
    });

    it('undo restores an image selection and redo restores the deletion caret', () => {
        const state = image();
        myRE.setSelection(state);
        const selection = myRE.getSelection();
        if (selection?.kind !== SelectionType.IMAGE)
            throw new Error('Expected image selection');
        myRE.transact(() => (selection.context.block as Format).deleteImage(selection.context.imageInfo));
        const after = myRE.getSelectionState();
        expect(after?.kind).toBe(SelectionType.TEXT);
        myRE.undo();
        expect(myRE.getSelectionState()).toEqual(state);
        expect(myRE.getSelectedText()).toBe('');
        myRE.redo();
        expect(myRE.getSelectionState()).toEqual(after);
    });

    it('serializes language and code endpoints to distinct paths', () => {
        myRE.setContent('```js\ncode\n```\n');
        const language: ITextSelectionState = {
            kind: SelectionType.TEXT,
            anchor: {
                path: [0, 'meta', 'lang'],
                offset: 1,
            },
            focus: {
                path: [0, 'text'],
                offset: 2,
            },
        };
        expect(myRE.setSelection(language)).toBe(true);
        expect(myRE.getSelectionState()).toEqual(language);
        const selection = myRE.getSelection();
        if (selection?.kind !== SelectionType.TEXT)
            throw new Error('Expected text selection');
        expect(selection.context.anchorBlock.blockName).toBe('language-input');
        expect(selection.context.focusBlock.blockName).toBe('codeblock.content');
        expect(myRE.getSelectedText()).toBe('s\nco');
    });

    it('ignores native selections belonging to a different editor', () => {
        myRE.setSelection(text());
        const host = document.createElement('div');
        document.body.appendChild(host);
        const other = new MyRE(host, {
            markdown: 'other',
        });
        other.init();
        try {
            document.dispatchEvent(new Event('selectionchange'));
            expect(myRE.getSelectionState()).toEqual(text());
            expect(myRE.getSelectedText()).toBe('ell');
        }
        finally {
            other.destroy();
        }
    });

    it.each([false, true])('preserves another editor native selection on load (collapsed: %s)', (collapsed) => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const inactive = new MyRE(host, {
            markdown: 'inactive',
        });
        inactive.init({
            focus: false,
        });
        try {
            myRE.setSelection(text(1, collapsed ? 1 : 4));
            const native = document.getSelection()!;
            const anchor = native.anchorNode;
            const offset = native.anchorOffset;
            const selected = native.toString();
            inactive.setContent('loaded');
            expect(native.rangeCount).toBe(1);
            expect(native.anchorNode).toBe(anchor);
            expect(native.anchorOffset).toBe(offset);
            expect(native.toString()).toBe(selected);
            myRE.setSelection(null);
            expect(native.rangeCount).toBe(0);
        }
        finally {
            inactive.destroy();
        }
    });

    it('refreshes explicit image reselection while deduplicating passive notifications', () => {
        myRE.setSelection(image());
        const current = myRE.getSelection();
        if (current?.kind !== SelectionType.IMAGE)
            throw new Error('Expected image selection');
        const changed = vi.fn();
        myRE.on('selection-change', changed);
        myRE.editor.selection.notify();
        expect(changed).not.toHaveBeenCalled();
        myRE.editor.selection.selectImage({
            ...current.context.imageInfo,
            block: current.context.block,
        });
        expect(changed).toHaveBeenCalledTimes(1);
        expect(changed.mock.lastCall?.[0]).toMatchObject({
            selection: {
                kind: 'image',
            },
            docChanged: false,
        });
        myRE.editor.selection.notify();
        expect(changed).toHaveBeenCalledTimes(1);
    });

    it('transitions a read-only rectangle to the complete text selection', () => {
        myRE.setReadOnly(true);
        myRE.setSelection(table());
        const state = myRE.getState();
        const history = myRE.getHistory();
        myRE.selectAll();
        expect(myRE.getSelection()?.kind).toBe(SelectionType.TEXT);
        expect(myRE.editor.selection.table.hasSelection).toBe(false);
        expect(myRE.getSelectedText()).toContain('hello 😀 world');
        expect(myRE.getSelectedText()).toContain('c\nd');
        expect(myRE.getState()).toEqual(state);
        expect(myRE.getHistory()).toEqual(history);
    });
});
