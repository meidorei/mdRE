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

function backspaceAtStart(myRE: MyRE, cell: Content): void {
    myRE.editor.activeContentBlock = cell;
    cell.setCursor(0, 0, true);
    const event = {
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        key: 'Backspace',
    } as unknown as KeyboardEvent;
    cell.backspaceHandler(event);
}

function flush(): Promise<void> {
    return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

describe('tableCellContent backspace deletion safety', () => {
    it('replaces a wholly-empty table with an empty paragraph when there is no previous content', async () => {
        const myRE = bootMyRE('|  |  |\n| --- | --- |\n|  |  |\n');
        const cells = tableCells(myRE);
        expect(cells.length).toBe(4);

        backspaceAtStart(myRE, cells[0]);

        await flush();
        const state = myRE.getState();
        expect(state.length).toBe(1);
        expect(state[0].name).toBe('paragraph');
        expect((state[0] as { text: string }).text).toBe('');
    });

    it('jumps the caret to the end of the previous cell without destroying the table', async () => {
        const myRE = bootMyRE('| ab | cd |\n| --- | --- |\n| ef | gh |\n');
        const cells = tableCells(myRE);
        const secondCell = cells[1]; // header cell `cd`

        backspaceAtStart(myRE, secondCell);

        await flush();
        const state = myRE.getState();
        expect(state.length).toBe(1);
        expect(state[0].name).toBe('table');

        const previousCell = cells[0];
        const cursor = previousCell.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe(previousCell.text.length);
        expect(previousCell.text).toBe('ab');
    });

    it('preserves all cell text when backspacing at the start of a non-first cell', async () => {
        const myRE = bootMyRE('| ab | cd |\n| --- | --- |\n| ef | gh |\n');
        const cells = tableCells(myRE);

        backspaceAtStart(myRE, cells[1]);

        await flush();
        const md = myRE.getMarkdown();
        for (const text of ['ab', 'cd', 'ef', 'gh'])
            expect(md).toContain(text);
    });
});
