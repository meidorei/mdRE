// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../myre';

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length) {
        const host = bootedHosts.pop()!;
        host.remove();
    }
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string, options: Partial<ConstructorParameters<typeof MyRE>[1]> = {}): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown, ...options } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function placeCursorOnFirstBlock(myRE: MyRE): Content {
    const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
    myRE.editor.activeContentBlock = first;
    return first;
}

// eslint-disable-next-line ts/no-explicit-any
function firstBlock(myRE: MyRE): any {
    return myRE.getState()[0];
}

describe('list marker option — bulletListMarker', () => {
    it('default bullet list uses "- " marker', async () => {
        const myRE = bootMyRE('item\n');
        placeCursorOnFirstBlock(myRE);
        myRE.updateParagraph('ul-bullet');
        await vi.waitFor(() => {
            expect(firstBlock(myRE).name).toBe('bullet-list');
            expect(firstBlock(myRE).meta.marker).toBe('-');
        });
        const lines = myRE.getMarkdown().split('\n').filter(l => l.trim() !== '');
        expect(lines[0].startsWith('- ')).toBe(true);
    });

    it('{bulletListMarker:"*"} emits "* " markers', async () => {
        const myRE = bootMyRE('item\n', { bulletListMarker: '*' });
        placeCursorOnFirstBlock(myRE);
        myRE.updateParagraph('ul-bullet');
        await vi.waitFor(() => {
            expect(firstBlock(myRE).name).toBe('bullet-list');
            expect(firstBlock(myRE).meta.marker).toBe('*');
        });
        const lines = myRE.getMarkdown().split('\n').filter(l => l.trim() !== '');
        expect(lines[0].startsWith('* ')).toBe(true);
        expect(lines[0].startsWith('- ')).toBe(false);
    });

    it('{bulletListMarker:"+"} emits "+ " markers', async () => {
        const myRE = bootMyRE('item\n', { bulletListMarker: '+' });
        placeCursorOnFirstBlock(myRE);
        myRE.updateParagraph('ul-bullet');
        await vi.waitFor(() => {
            expect(firstBlock(myRE).name).toBe('bullet-list');
            expect(firstBlock(myRE).meta.marker).toBe('+');
        });
        const lines = myRE.getMarkdown().split('\n').filter(l => l.trim() !== '');
        expect(lines[0].startsWith('+ ')).toBe(true);
    });
});

describe('list marker option — orderListDelimiter', () => {
    it('default ordered list uses "1. " delimiter', async () => {
        const myRE = bootMyRE('item\n');
        placeCursorOnFirstBlock(myRE);
        myRE.updateParagraph('ol-order');
        await vi.waitFor(() => {
            expect(firstBlock(myRE).name).toBe('order-list');
            expect(firstBlock(myRE).meta.delimiter).toBe('.');
        });
        const lines = myRE.getMarkdown().split('\n').filter(l => l.trim() !== '');
        expect(lines[0].startsWith('1. ')).toBe(true);
    });

    it('{orderListDelimiter:")"} emits "1) " not "1. "', async () => {
        const myRE = bootMyRE('item\n', { orderListDelimiter: ')' });
        placeCursorOnFirstBlock(myRE);
        myRE.updateParagraph('ol-order');
        await vi.waitFor(() => {
            expect(firstBlock(myRE).name).toBe('order-list');
            expect(firstBlock(myRE).meta.delimiter).toBe(')');
        });
        const lines = myRE.getMarkdown().split('\n').filter(l => l.trim() !== '');
        expect(lines[0].startsWith('1) ')).toBe(true);
        expect(lines[0].startsWith('1. ')).toBe(false);
    });

    it('{orderListDelimiter:")"} carries to the ol-bullet command label too', async () => {
        const myRE = bootMyRE('item\n', { orderListDelimiter: ')' });
        placeCursorOnFirstBlock(myRE);
        myRE.updateParagraph('ol-bullet');
        await vi.waitFor(() => {
            expect(firstBlock(myRE).name).toBe('order-list');
            expect(firstBlock(myRE).meta.delimiter).toBe(')');
        });
        const lines = myRE.getMarkdown().split('\n').filter(l => l.trim() !== '');
        expect(lines[0].startsWith('1) ')).toBe(true);
    });
});
