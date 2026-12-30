// @vitest-environment happy-dom

import type Format from '../../block/base/format';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../myre';

const bootedHosts: HTMLElement[] = [];

beforeEach(() => {
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function firstContent(myRE: MyRE): Format {
    return myRE.editor.scrollPage!.firstContentInDescendant() as unknown as Format;
}

function undoDepth(myRE: MyRE): number {
    // @ts-expect-error — reach into the private stack for test assertions.
    return myRE.editor.history._stack.undo.length;
}

async function editText(myRE: MyRE, text: string): Promise<void> {
    const content = firstContent(myRE) as unknown as { text: string; checkInlineUpdate: () => void };
    content.text = text;
    content.checkInlineUpdate();
    await vi.waitFor(() => {
        expect(myRE.getMarkdown()).toContain(text);
    });
}

describe('history recorder recovery after an undo/redo exception', () => {
    it('keeps recording when replayContents throws', async () => {
        const myRE = bootMyRE('seed\n');

        await editText(myRE, 'seedX');
        await vi.waitFor(() => expect(undoDepth(myRE)).toBe(1));

        const spy = vi
            .spyOn(myRE.editor, 'replayContents')
            .mockImplementationOnce(() => {
                throw new Error('simulated replay failure');
            });

        expect(() => myRE.undo()).toThrow('simulated replay failure');

        spy.mockRestore();

        await editText(myRE, 'seedXY');
        await vi.waitFor(() => expect(undoDepth(myRE)).toBeGreaterThan(0));
    });

    it('records new edits started by a listener during history replay', async () => {
        const myRE = bootMyRE('seed\n');
        await editText(myRE, 'seedX');
        myRE.once('json-change', () => {
            firstContent(myRE).text = 'listener edit';
            myRE.flush();
        });
        myRE.undo();
        expect(myRE.getMarkdown()).toBe('listener edit\n');
        expect(myRE.getHistory().stack.undo).toHaveLength(1);
        expect(myRE.getHistory().stack.redo).toHaveLength(0);
        myRE.undo();
        expect(myRE.getMarkdown()).toBe('seed\n');
    });
});
