import type Format from '../../block/base/format';

import type Table from '../../block/gfm/table';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../myre';
import { getImageInfo } from '../../utils/image';
// @vitest-environment happy-dom
import { createTextSelectionState } from '../state';
import { SelectionDirection, SelectionType } from '../types';

const bootedMyREs: MyRE[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedMyREs.length)
        bootedMyREs.pop()!.destroy();
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedMyREs.push(myRE);
    return myRE;
}

describe('selection facade', () => {
    it('skips syntax and layout for duplicate caret notifications but refreshes on edits and queries', () => {
        const myRE = bootMyRE('hello world\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()! as Format;
        const { selection } = myRE.editor;
        first.setCursor(3, 3);
        selection.flush();
        const changed = vi.fn();
        myRE.on('selection-change', changed);
        const formats = vi.spyOn(first, 'getFormatsInRange');
        const rects = vi.spyOn(Range.prototype, 'getClientRects');
        const bounds = vi.spyOn(Range.prototype, 'getBoundingClientRect');
        try {
            selection.notify();
            selection.syncTextSelection();
            selection.flush();
            expect(changed).not.toHaveBeenCalled();
            expect(formats).not.toHaveBeenCalled();
            expect(rects).not.toHaveBeenCalled();
            expect(bounds).not.toHaveBeenCalled();

            selection.notify(true);
            expect(changed).toHaveBeenCalledTimes(1);
            expect(changed.mock.lastCall?.[0].docChanged).toBe(true);
            expect(formats).toHaveBeenCalledOnce();
            expect(rects).toHaveBeenCalled();
            expect(bounds).toHaveBeenCalled();
            rects.mockClear();
            expect(selection.getSelection()?.kind).toBe(SelectionType.TEXT);
            expect(formats).toHaveBeenCalledTimes(2);
            expect(rects).toHaveBeenCalled();
        }
        finally {
            formats.mockRestore();
            rects.mockRestore();
            bounds.mockRestore();
        }
    });

    it('refreshes formats at unchanged backward endpoints when syntax options change', () => {
        const myRE = bootMyRE('==highlight==\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
        const { selection } = myRE.editor;
        const endpoint = (offset: number) => ({ offset, block: first, path: first.path });
        selection.setSelection(createTextSelectionState(endpoint(7), endpoint(3)));
        const changed = vi.fn();
        myRE.on('selection-change', changed);
        myRE.setOptions({ highlightSyntax: true });
        selection.notify();
        expect(changed).toHaveBeenCalledOnce();
        expect(changed.mock.lastCall?.[0]).toMatchObject({
            docChanged: false,
            selection: { context: { direction: SelectionDirection.BACKWARD, formats: [{ type: 'mark' }] } },
        });
        selection.notify();
        expect(changed).toHaveBeenCalledOnce();
        myRE.setOptions({ highlightSyntax: false });
        selection.notify();
        expect(changed).toHaveBeenCalledTimes(2);
        expect(changed.mock.lastCall?.[0].selection.context.formats).toEqual([]);
    });

    it('does not measure the native range for endpoints, selected text or an absent image', () => {
        const myRE = bootMyRE('前📝后\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
        const { selection } = myRE.editor;
        const endpoint = (offset: number) => ({ offset, block: first, path: first.path });
        expect(selection.setSelection(createTextSelectionState(endpoint(3), endpoint(1)))).toBe(true);
        const measure = vi.spyOn(Range.prototype, 'getClientRects');
        try {
            const range = selection.getTextSelection()!;
            expect(range.direction).toBe(SelectionDirection.BACKWARD);
            expect(range.anchor.offset).toBe(3);
            expect(range.focus.offset).toBe(1);
            range.anchor.path[0] = 42;
            expect(selection.getTextSelection()!.anchor.path).toEqual(first.path);
            expect(selection.getSelectedText()).toBe('📝');
            expect(selection.getImageSelection()).toBeNull();
            expect(measure).not.toHaveBeenCalled();
            expect(selection.getSelection()?.kind).toBe(SelectionType.TEXT);
            expect(measure).toHaveBeenCalled();
        }
        finally {
            measure.mockRestore();
        }
    });

    it('reports type "text" after a normal text setSelection', () => {
        const myRE = bootMyRE('hello world\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;

        myRE.editor.selection.setSelection(
            createTextSelectionState(
                {
                    offset: 0,
                    block: first,
                    path: first.path,
                },
                {
                    offset: 5,
                    block: first,
                    path: first.path,
                },
            ),
        );

        expect(myRE.editor.selection.type).toBe('text');
    });

    it('selects an image, emits the unified payload and clears to null', () => {
        const myRE = bootMyRE('![alt](image.png)\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()! as Format;
        const wrapper = first.domNode!.querySelector<HTMLElement>('.mu-inline-image')!;
        const listener = vi.fn();
        myRE.on('selection-change', listener);
        myRE.editor.selection.selectImage({
            ...getImageInfo(wrapper),
            block: first,
        });
        expect(myRE.getSelection()?.kind).toBe(SelectionType.IMAGE);
        expect(listener.mock.lastCall?.[0].selection.kind).toBe(SelectionType.IMAGE);
        expect(myRE.getSelectedText()).toBe('');
        myRE.editor.selection.clear();
        expect(myRE.getSelection()).toBeNull();
    });

    it('reports type "table" and current table while a table rectangle is frozen', () => {
        const myRE = bootMyRE('| a | b |\n| --- | --- |\n| c | d |\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
        const table = first.closestBlock('table') as Table;
        const { selection } = myRE.editor;

        selection.table.selectTable(table);

        expect(selection.type).toBe('table');
        expect(myRE.getSelection()?.kind).toBe(SelectionType.TABLE);
        expect(myRE.getSelectedText()).toBe('a\tb\nc\td');

        selection.clear();

        expect(selection.type).toBeNull();
    });

    it('text setSelection emits only the unified event fields', () => {
        const myRE = bootMyRE('hello world\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;

        let payload: Record<string, unknown> | null = null;
        myRE.on('selection-change', (p: unknown) => {
            payload = p as Record<string, unknown>;
        });

        myRE.editor.selection.setSelection(
            createTextSelectionState(
                {
                    offset: 0,
                    block: first,
                    path: first.path,
                },
                {
                    offset: 5,
                    block: first,
                    path: first.path,
                },
            ),
        );

        expect(payload).not.toBeNull();
        expect(payload).toHaveProperty('selection.kind', 'text');
        expect(Object.keys(payload!).sort()).toEqual(['docChanged', 'selection']);
    });
});
