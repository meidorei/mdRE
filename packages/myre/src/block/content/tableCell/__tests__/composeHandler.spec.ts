// @vitest-environment happy-dom

import type Content from '../../../base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../../../myre';

// `TableCellContent.composeHandler` (tableCell/index.ts) guards an empty cell
// against the IME bug where composing CJK in an empty contenteditable table
// cell corrupts the table: on `compositionstart` it seeds a zero-width space
// (`\u200B`) ONLY when the cell is empty, and on `compositionend` it strips the
// trailing char (the committed text is inserted before the seed, so the seed
// ends up last) leaving the clean text. The e2e ime.spec.ts deliberately seeds
// a NON-empty cell to avoid this branch, so the empty-cell path is unit-only.

const ZWSP = '\u200B';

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
    document.getSelection()?.removeAllRanges();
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
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function tableCells(myRE: MyRE): Content[] {
    const out: Content[] = [];
    const visit = (block: {
        constructor: { blockName?: string };
        children?: { forEach: (cb: (b: unknown) => void) => void };
    }) => {
        if (block.constructor.blockName === 'table.cell.content')
            out.push(block as unknown as Content);
        block.children?.forEach(b => visit(b as typeof block));
    };
    visit(myRE.editor.scrollPage as unknown as Parameters<typeof visit>[0]);
    return out;
}

function flush(): Promise<void> {
    return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

function composeEvent(type: 'compositionstart' | 'compositionend'): Event {
    return { type } as unknown as Event;
}

// `_hasZeroWidthSpaceAtBeginning` is a private flag; the spec reads it to prove
// the guard fired (test files are exempt from myRE's strict cast rule).
function zwspFlag(cell: Content): boolean {
    return (cell as unknown as { _hasZeroWidthSpaceAtBeginning: boolean })._hasZeroWidthSpaceAtBeginning;
}

const TABLE = '|  | b |\n| --- | --- |\n| c | d |\n';

describe('tableCellContent.composeHandler — empty-cell ZWSP guard', () => {
    it('compositionstart in an EMPTY cell seeds a zero-width space and sets the flag', async () => {
        const myRE = bootMyRE(TABLE);
        await flush();
        const cell = tableCells(myRE)[0];
        expect(cell.text).toBe('');

        myRE.editor.activeContentBlock = cell;
        cell.setCursor(0, 0, true);
        cell.composeHandler(composeEvent('compositionstart'));

        expect(cell.domNode!.textContent).toBe(ZWSP);
        expect(zwspFlag(cell)).toBe(true);
    });

    it('compositionstart in a NON-empty cell does NOT seed a zero-width space', async () => {
        const myRE = bootMyRE(TABLE);
        await flush();
        const cell = tableCells(myRE)[1]; // header cell `b`
        expect(cell.text).toBe('b');
        const before = cell.domNode!.textContent;

        myRE.editor.activeContentBlock = cell;
        cell.setCursor(1, 1, true);
        cell.composeHandler(composeEvent('compositionstart'));

        expect(cell.domNode!.textContent).not.toContain(ZWSP);
        expect(cell.domNode!.textContent).toBe(before);
        expect(zwspFlag(cell)).toBe(false);
    });

    it('compositionend strips the trailing seed, leaving the committed CJK text', async () => {
        const myRE = bootMyRE(TABLE);
        await flush();
        const cell = tableCells(myRE)[0];
        myRE.editor.activeContentBlock = cell;
        cell.setCursor(0, 0, true);

        cell.composeHandler(composeEvent('compositionstart'));
        expect(zwspFlag(cell)).toBe(true);

        // The browser commits `你好` before the seed, then `compositionend`'s
        // base inputHandler syncs the DOM into `this.text`. Isolate the
        // tableCell strip branch: stub inputHandler (covered elsewhere, and
        // depends on real-browser composition) and present the synced text.
        vi.spyOn(cell, 'inputHandler').mockImplementation(() => {});
        cell.text = `你好${ZWSP}`;

        cell.composeHandler(composeEvent('compositionend'));

        expect(cell.text).toBe('你好');
        expect(cell.text).not.toContain(ZWSP);
        expect(zwspFlag(cell)).toBe(false);
        const cursor = cell.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe('你好'.length);
    });
});
