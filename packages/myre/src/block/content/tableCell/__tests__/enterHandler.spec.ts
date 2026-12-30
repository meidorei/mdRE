// @vitest-environment happy-dom

import type Content from '../../../base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isOsx } from '../../../../config';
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

function makeEnterEvent(
    modifiers: { shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean } = {},
): KeyboardEvent {
    return {
        key: 'Enter',
        shiftKey: modifiers.shiftKey ?? false,
        metaKey: modifiers.metaKey ?? false,
        ctrlKey: modifiers.ctrlKey ?? false,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
    } as unknown as KeyboardEvent;
}

function enterAt(
    myRE: MyRE,
    cell: Content,
    offset: number,
    modifiers?: { shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean },
): void {
    myRE.editor.activeContentBlock = cell;
    cell.setCursor(offset, offset, true);
    cell.enterHandler(makeEnterEvent(modifiers));
}

function flush(): Promise<void> {
    return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

describe('tableCellContent.enterHandler', () => {
    it('sanity-checks the happy-dom isOsx assumption', () => {
        // The command branch in this env is reached via ctrlKey, not metaKey.
        expect(isOsx).toBe(false);
    });

    it('shift+Enter inserts a literal <br/> at the caret and advances it by 5', async () => {
        const myRE = bootMyRE('| ab | cd |\n| --- | --- |\n| ef | gh |\n');
        const cells = tableCells(myRE);
        expect(cells.length).toBe(4);

        const cell = cells[0]; // header cell `ab`
        enterAt(myRE, cell, 1, { shiftKey: true });

        await flush();
        expect(cell.text).toContain('<br/>');
        expect(cell.text).toBe('a<br/>b');

        const cursor = cell.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe(1 + '<br/>'.length);
        expect(cursor!.start.offset).toBe(6);
    });

    it('plain Enter in a header cell moves the caret to the next row, same column', async () => {
        const myRE = bootMyRE('| ab | cd |\n| --- | --- |\n| ef | gh |\n');
        const cells = tableCells(myRE);

        enterAt(myRE, cells[0], 0);

        await flush();
        const state = myRE.getState();
        expect(state.length).toBe(1);
        expect(state[0].name).toBe('table');

        const target = cells[2];
        const cursor = target.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe(0);
        expect(target.text).toBe('ef');
    });

    it('plain Enter in a last-row cell with nothing after appends a trailing paragraph and moves the caret there', async () => {
        const myRE = bootMyRE('| ab | cd |\n| --- | --- |\n| ef | gh |\n');
        const cells = tableCells(myRE);
        // Last-row first cell is `ef` (cells[2]); the row's last content is `gh`.
        // Nothing follows the table in the document, so a trailing paragraph is
        // appended.
        enterAt(myRE, cells[2], 0);

        await flush();
        const state = myRE.getState();
        expect(state.length).toBe(2);
        expect(state[0].name).toBe('table');
        expect(state[1].name).toBe('paragraph');
        expect((state[1] as { text: string }).text).toBe('');

        const newCells = tableCells(myRE);
        const trailing = myRE.editor.scrollPage!.lastContentInDescendant()!;
        expect(newCells.includes(trailing as unknown as Content)).toBe(false);
        const cursor = (trailing as unknown as Content).getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe(0);
    });

    it('ctrl+Enter (command branch when !isOsx) inserts a new row, rowCount + 1', async () => {
        const myRE = bootMyRE('| ab | cd |\n| --- | --- |\n| ef | gh |\n');
        const cells = tableCells(myRE);
        const table = (cells[0] as unknown as { table: { rowCount: number } }).table;
        const beforeRowCount = table.rowCount;
        expect(beforeRowCount).toBe(2);

        enterAt(myRE, cells[0], 0, { ctrlKey: true });

        await flush();
        expect(table.rowCount).toBe(beforeRowCount + 1);
        expect(table.rowCount).toBe(3);

        const state = myRE.getState();
        expect(state.length).toBe(1);
        expect(state[0].name).toBe('table');
        expect((state[0] as { children: unknown[] }).children.length).toBe(3);
    });

    it('metaKey+Enter does NOT take the command branch under happy-dom (isOsx false) and behaves as plain Enter', async () => {
        const myRE = bootMyRE('| ab | cd |\n| --- | --- |\n| ef | gh |\n');
        const cells = tableCells(myRE);
        const table = (cells[0] as unknown as { table: { rowCount: number } }).table;
        const beforeRowCount = table.rowCount;

        // metaKey alone, ctrlKey false: because isOsx === false, this falls
        // through to normalEnter rather than commandEnter, so no row is added.
        enterAt(myRE, cells[0], 0, { metaKey: true });

        await flush();
        expect(table.rowCount).toBe(beforeRowCount);

        const target = cells[2];
        const cursor = target.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe(0);
    });
});
