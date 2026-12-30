// @vitest-environment happy-dom

import type Table from '../../block/gfm/table';
import type TableBodyCell from '../../block/gfm/table/cell';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../myre';

// Coverage for the restored cross-cell table selection (Phase G). Dragging a
// rectangle of table cells highlights them and makes copy/cut operate on just
// that sub-range (legacy `tableSelectCellsCtrl`). These tests drive the
// `TableRectSelection` controller through real DOM mouse events and the
// `Clipboard` through a synthetic `copy`/`cut` event so the whole path —
// selection -> highlight -> clipboard payload / in-place clear — is exercised.

const bootedHosts: HTMLElement[] = [];
let hadVersion = false;
let originalVersion: string | undefined;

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

const TABLE_MD = [
    '| a1 | b1 | c1 |',
    '| --- | --- | --- |',
    '| a2 | b2 | c2 |',
    '| a3 | b3 | c3 |',
    '',
].join('\n');

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function firstTable(myRE: MyRE): Table {
    return myRE.editor.scrollPage!.firstContentInDescendant()!.closestBlock('table') as Table;
}

function cellDom(table: Table, row: number, column: number): HTMLElement {
    const cell = table.cellAt(row, column) as TableBodyCell;
    // Fire the event from the editable content node so `closest('td...')`
    // resolves to the cell exactly like a real pointer would.
    return (cell.firstChild as { domNode: HTMLElement }).domNode;
}

function fireMouse(node: HTMLElement, type: string): void {
    const event = new MouseEvent(type, { bubbles: true, button: 0 });
    // happy-dom's MouseEvent omits the `x`/`y` accessors that `isMouseEvent`
    // (`'x' in event`) keys off; define them so the controller treats the
    // synthetic event like a real pointer event (real browsers and the e2e
    // expose `x` natively).
    if (!('x' in event))
        Object.defineProperty(event, 'x', { value: 0, configurable: true });

    node.dispatchEvent(event);
}

function dragSelect(table: Table, r1: number, c1: number, r2: number, c2: number): void {
    fireMouse(cellDom(table, r1, c1), 'mousedown');
    fireMouse(cellDom(table, r2, c2), 'mousemove');
    fireMouse(cellDom(table, r2, c2), 'mouseup');
}

function selectedCount(table: Table): number {
    return table.domNode!.querySelectorAll('.mu-table-cell-selected').length;
}

function dispatchCopy(myRE: MyRE, type: 'copy' | 'cut') {
    const store = new Map<string, string>();
    const clipboardData = {
        setData: (fmt: string, value: string) => store.set(fmt, value),
        getData: (fmt: string) => store.get(fmt) ?? '',
    };
    const event = new Event(type, { bubbles: true, cancelable: true }) as Event & {
        clipboardData: typeof clipboardData;
    };
    event.clipboardData = clipboardData;
    myRE.domNode.dispatchEvent(event);
    return store;
}

describe('cross-cell table selection — highlight', () => {
    it('highlights the dragged rectangle of cells', () => {
        const myRE = bootMyRE(TABLE_MD);
        const table = firstTable(myRE);
        dragSelect(table, 0, 0, 1, 1); // 2x2 rectangle => 4 cells
        expect(selectedCount(table)).toBe(4);
        expect(myRE.editor.selection.table.hasSelection).toBe(true);
    });

    it('keeps the table selection exclusive of any text selection', () => {
        const myRE = bootMyRE(TABLE_MD);
        const table = firstTable(myRE);
        dragSelect(table, 0, 0, 1, 1);
        // The rectangle is the only selection: no model-level text caret and
        // no native range survive alongside it.
        expect(myRE.editor.selection.table.hasSelection).toBe(true);
        expect(myRE.editor.activeContentBlock).toBe(null);
        expect(document.getSelection()?.rangeCount).toBe(0);
    });

    it('does not start a selection when the pointer stays in one cell', () => {
        const myRE = bootMyRE(TABLE_MD);
        const table = firstTable(myRE);
        fireMouse(cellDom(table, 0, 0), 'mousedown');
        fireMouse(cellDom(table, 0, 0), 'mouseup');
        expect(selectedCount(table)).toBe(0);
        expect(myRE.editor.selection.table.hasSelection).toBe(false);
    });

    it('clears the previous selection on a new mousedown', () => {
        const myRE = bootMyRE(TABLE_MD);
        const table = firstTable(myRE);
        dragSelect(table, 0, 0, 1, 1);
        expect(selectedCount(table)).toBe(4);
        fireMouse(cellDom(table, 2, 2), 'mousedown');
        expect(selectedCount(table)).toBe(0);
    });

    it('cancels the selection when the pointer is released outside the table', () => {
        const myRE = bootMyRE(TABLE_MD);
        const table = firstTable(myRE);
        // Start a drag inside the table, then move/release outside it.
        fireMouse(cellDom(table, 0, 0), 'mousedown');
        fireMouse(cellDom(table, 0, 1), 'mousemove'); // selection arms + highlights
        expect(selectedCount(table)).toBeGreaterThan(0);
        fireMouse(myRE.domNode, 'mousemove'); // pointer leaves the table
        fireMouse(myRE.domNode, 'mouseup'); // released outside
        expect(selectedCount(table)).toBe(0);
        expect(myRE.editor.selection.table.hasSelection).toBe(false);
    });
});

describe('cross-cell table selection — copy', () => {
    it('copies a multi-cell rectangle as GFM table markdown', () => {
        const myRE = bootMyRE(TABLE_MD);
        const table = firstTable(myRE);
        dragSelect(table, 0, 0, 1, 1);

        const store = dispatchCopy(myRE, 'copy');
        const text = store.get('text/plain')!;
        // a1/b1 header row + a2/b2 body row, serialised as a table.
        expect(text).toContain('a1');
        expect(text).toContain('b1');
        expect(text).toContain('a2');
        expect(text).toContain('b2');
        expect(text).not.toContain('c1'); // the un-selected column is excluded
        expect(text).not.toContain('a3'); // the un-selected row is excluded
        expect(text).toMatch(/\|\s*-+/);
    });

    it('copies a single selected cell as plain text (no table, no html)', () => {
        const myRE = bootMyRE(TABLE_MD);
        const table = firstTable(myRE);
        // A genuine 1x1 selection: start the drag on a2, move onto a neighbour
        // (so selecting begins), then shrink the focus back to the anchor cell.
        fireMouse(cellDom(table, 1, 0), 'mousedown');
        fireMouse(cellDom(table, 1, 1), 'mousemove'); // starts selecting
        fireMouse(cellDom(table, 1, 0), 'mousemove'); // shrink back to anchor
        fireMouse(cellDom(table, 1, 0), 'mouseup');

        const store = dispatchCopy(myRE, 'copy');
        expect(store.get('text/plain')).toBe('a2');
        expect(store.get('text/html')).toBe('');
    });
});

describe('cross-cell table selection — cut', () => {
    it('empties only the selected cells, leaving the rest intact', async () => {
        const myRE = bootMyRE(TABLE_MD);
        const table = firstTable(myRE);
        dragSelect(table, 0, 0, 1, 1);

        dispatchCopy(myRE, 'cut');

        await vi.waitFor(() => {
            const md = myRE.getMarkdown();
            expect(md).not.toMatch(/\ba1\b/);
            expect(md).not.toMatch(/\bb2\b/);
            expect(md).toContain('c1');
            expect(md).toContain('a3');
        });
        expect(myRE.editor.selection.table.hasSelection).toBe(false);
    });
});
