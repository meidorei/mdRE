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

function placeCursorOnFirstContent(myRE: MyRE): void {
    const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
    myRE.editor.activeContentBlock = first;
    first.setCursor(0, 0, true);
}

function secondBlockContent(myRE: MyRE): Format {
    const blocks: { firstContentInDescendant: () => Format }[] = [];
    (myRE.editor.scrollPage as unknown as {
        children: { forEach: (cb: (b: { firstContentInDescendant: () => Format }) => void) => void };
    }).children.forEach(b => blocks.push(b));
    return blocks[1].firstContentInDescendant();
}

function undoDepth(myRE: MyRE): number {
    // @ts-expect-error — reach into the private stack for test assertions.
    return myRE.editor.history._stack.undo.length;
}

describe('undo/redo of a coalesced paragraph→list + text edit', () => {
    it('restores the typed list-item text on redo', async () => {
        const myRE = bootMyRE('# anchor\n\nseed\n');

        const para = secondBlockContent(myRE);
        para.text = '- ';
        para.checkInlineUpdate();
        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toContain('- ');
            expect(undoDepth(myRE)).toBe(1);
        });

        const listContent = secondBlockContent(myRE);
        listContent.text = 'foo';
        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toContain('foo');
        });
        expect(undoDepth(myRE)).toBe(1);

        placeCursorOnFirstContent(myRE);
        myRE.undo();
        await vi.waitFor(() => {
            const md = myRE.getMarkdown();
            expect(md).toContain('seed');
            expect(md).not.toContain('foo');
        });
        expect(myRE.getMarkdown()).not.toContain('- ');

        placeCursorOnFirstContent(myRE);
        myRE.redo();
        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toContain('foo');
        });
    });

    it('undo/redo with the caret left inside the converted block does not crash', async () => {
        const myRE = bootMyRE('hello world\n\nx\n');

        const para = secondBlockContent(myRE);
        para.setCursor(0, 0, true);
        para.text = '- ';
        para.checkInlineUpdate();
        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toContain('- ');
        });

        const listContent = secondBlockContent(myRE);
        listContent.setCursor(0, 0, true);
        listContent.text = 'foo';
        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toContain('foo');
        });

        myRE.editor.history.cutoff();
        const listContent2 = secondBlockContent(myRE);
        listContent2.setCursor(3, 3, true);
        listContent2.text = 'foo bar';
        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toContain('foo bar');
        });

        myRE.undo();
        await vi.waitFor(() => expect(myRE.getMarkdown()).not.toContain(' bar'));
        myRE.undo();
        await vi.waitFor(() => expect(myRE.getMarkdown()).not.toContain('foo'));

        myRE.redo();
        await vi.waitFor(() => expect(myRE.getMarkdown()).toContain('foo'));
        myRE.redo();
        await vi.waitFor(() => expect(myRE.getMarkdown()).toContain('foo bar'));

        const live = secondBlockContent(myRE);
        expect((live as unknown as { text: string }).text).toBe('foo bar');
        expect((live as unknown as { blockName: string }).blockName).toContain('paragraph');
    });
});
