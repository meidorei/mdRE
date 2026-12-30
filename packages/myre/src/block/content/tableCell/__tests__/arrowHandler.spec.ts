// @vitest-environment happy-dom

import type Content from '../../../base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../../../myre';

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

function arrowAtStart(myRE: MyRE, cell: Content, key: 'ArrowUp' | 'ArrowDown'): void {
    myRE.editor.activeContentBlock = cell;
    cell.setCursor(0, 0, true);
    const event = {
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        key,
    } as unknown as KeyboardEvent;
    cell.arrowHandler(event);
}

function flush(): Promise<void> {
    return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

describe('tableCellContent arrow navigation', () => {
    it('arrowDown from a header cell lands the caret in the same column of the body row', async () => {
        const myRE = bootMyRE('| ab | cd |\n| --- | --- |\n| ef | gh |\n');
        const cells = tableCells(myRE);
        expect(cells.length).toBe(4);

        arrowAtStart(myRE, cells[0], 'ArrowDown');
        await flush();

        const bodyCol0 = cells[2];
        expect(bodyCol0.text).toBe('ef');
        const cursor = bodyCol0.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe(0);
    });

    it('arrowDown preserves the column index when moving down (column 1)', async () => {
        const myRE = bootMyRE('| ab | cd |\n| --- | --- |\n| ef | gh |\n');
        const cells = tableCells(myRE);

        arrowAtStart(myRE, cells[1], 'ArrowDown');
        await flush();

        const bodyCol1 = cells[3];
        expect(bodyCol1.text).toBe('gh');
        const cursor = bodyCol1.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe(0);

        expect(cells[2].getCursor()).toBeNull();
    });

    it('arrowDown from the last body cell with no following block appends a trailing paragraph and lands the caret there', async () => {
        const myRE = bootMyRE('| ab | cd |\n| --- | --- |\n| ef | gh |\n');
        const cells = tableCells(myRE);
        expect(cells.length).toBe(4);

        arrowAtStart(myRE, cells[3], 'ArrowDown');
        await flush();

        const state = myRE.getState();
        expect(state.length).toBe(2);
        expect(state[0].name).toBe('table');
        expect(state[1].name).toBe('paragraph');
        expect((state[1] as { text: string }).text).toBe('');

        const appended = myRE.editor.scrollPage!.lastContentInDescendant() as Content;
        expect(appended.constructor.name).toBe('ParagraphContent');
        const cursor = appended.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe(0);
    });

    it('arrowUp from a header cell with a preceding paragraph jumps the caret to the END of that paragraph', async () => {
        const myRE = bootMyRE('intro\n\n| ab | cd |\n| --- | --- |\n| ef | gh |\n');
        const cells = tableCells(myRE);
        expect(cells.length).toBe(4);

        arrowAtStart(myRE, cells[0], 'ArrowUp');
        await flush();

        const first = myRE.editor.scrollPage!.firstContentInDescendant() as Content;
        expect(first.text).toBe('intro');
        const cursor = first.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe('intro'.length);
        expect(cursor!.end.offset).toBe('intro'.length);
    });

    it('arrowUp from a body cell lands the caret in the same column of the header row', async () => {
        const myRE = bootMyRE('| ab | cd |\n| --- | --- |\n| ef | gh |\n');
        const cells = tableCells(myRE);

        arrowAtStart(myRE, cells[3], 'ArrowUp');
        await flush();

        const headerCol1 = cells[1];
        expect(headerCol1.text).toBe('cd');
        const cursor = headerCol1.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe('cd'.length);
    });
});
