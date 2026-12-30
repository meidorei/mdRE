// @vitest-environment happy-dom

import type TreeNode from '../../../base/treeNode';
import type Table from '../index';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

function findTable(myRE: MyRE): Table {
    let table: Table | null = null;
    const visit = (block: TreeNode) => {
        if ((block.constructor as typeof TreeNode)?.blockName === 'table')
            table = block as Table;
        if (block.isParent())
            block.children.forEach(c => visit(c));
    };
    visit(myRE.editor.scrollPage!);
    if (!table)
        throw new Error('no table found');
    return table;
}

function flush(): Promise<void> {
    return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

const ALIGNED_TABLE = '| a | b |\n| :--- | ---: |\n| 1 | 2 |\n';

describe('table.insertRow', () => {
    it('inserts an empty body row and grows the row count', async () => {
        const myRE = bootMyRE(ALIGNED_TABLE);
        const table = findTable(myRE);
        expect(table.rowCount).toBe(2);

        table.insertRow(1);

        await flush();
        expect(table.rowCount).toBe(3);
        const state = table.getState();
        const newRow = state.children[1];
        expect(newRow.children.length).toBe(2);
        expect(newRow.children.every((c: { text: string }) => c.text === '')).toBe(true);
    });

    it('inherits the header row\'s per-column alignment in the new row', async () => {
        const myRE = bootMyRE(ALIGNED_TABLE);
        const table = findTable(myRE);

        table.insertRow(1);

        await flush();
        const state = table.getState();
        const newRow = state.children[1];
        expect(newRow.children[0].meta.align).toBe('left');
        expect(newRow.children[1].meta.align).toBe('right');
    });

    it('returns the first cell content of the new row for caret placement', () => {
        const myRE = bootMyRE(ALIGNED_TABLE);
        const table = findTable(myRE);

        const caretCell = table.insertRow(1);

        expect(caretCell).toBeTruthy();
        expect((caretCell.constructor as { blockName?: string }).blockName).toBe('table.cell.content');
        expect(caretCell.text).toBe('');
    });

    it('round-trips the alignment delimiter row after the insert', async () => {
        const myRE = bootMyRE(ALIGNED_TABLE);
        findTable(myRE).insertRow(1);

        await flush();
        const md = myRE.getMarkdown();
        expect(md).toContain(':---');
        expect(md).toContain('---:');
    });
});

describe('table.insertColumn', () => {
    it('inserts an empty column and grows the column count', async () => {
        const myRE = bootMyRE(ALIGNED_TABLE);
        const table = findTable(myRE);
        expect(table.columnCount).toBe(2);

        table.insertColumn(1, 'center');

        await flush();
        expect(table.columnCount).toBe(3);
        const state = table.getState();
        for (const row of state.children)
            expect(row.children.length).toBe(3);
    });

    it('applies the requested alignment to the whole new column', async () => {
        const myRE = bootMyRE(ALIGNED_TABLE);
        const table = findTable(myRE);

        table.insertColumn(1, 'center');

        await flush();
        const state = table.getState();
        for (const row of state.children)
            expect(row.children[1].meta.align).toBe('center');
    });

    it('returns the new column\'s first cell content for caret placement', () => {
        const myRE = bootMyRE(ALIGNED_TABLE);
        const table = findTable(myRE);

        const caretCell = table.insertColumn(1, 'center');

        expect(caretCell).toBeTruthy();
        expect((caretCell.constructor as { blockName?: string }).blockName).toBe('table.cell.content');
        expect(caretCell.text).toBe('');
    });

    it('serializes the new center column as a :---: delimiter between the existing ones', async () => {
        const myRE = bootMyRE(ALIGNED_TABLE);
        findTable(myRE).insertColumn(1, 'center');

        await flush();
        const md = myRE.getMarkdown();
        expect(md).toContain(':---:');
    });
});
