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

describe('source cells beyond the GFM header width', () => {
    const tail = ' 额外📝 | 参考\\|文档 |';
    const input = `| a | b |\n| --- | --- |\n| 甲 | 乙 |${tail}\n| 下一行 | 末列 |\n`;

    it('keeps the tail on its row across edits and history without including it in copied cells', () => {
        const myRE = bootMyRE(input);
        const table = findTable(myRE);
        const original = myRE.getState();
        expect(table.columnCount).toBe(2);
        expect(table.getState().children[1].syntax).toEqual({ trailingCells: tail });
        expect(table.getSubTableState(1, 0, 1, 1).children[0].syntax).toBeUndefined();
        myRE.transact(() => {
            table.insertRow(1);
            table.insertColumn(1);
        });
        expect(myRE.getMarkdown()).toContain(tail);
        expect(table.getState().children[2].syntax).toEqual({ trailingCells: tail });
        const updated = myRE.getState();
        expect(bootMyRE(myRE.getMarkdown()).getState()).toEqual(updated);
        myRE.undo();
        expect(myRE.getState()).toEqual(original);
        expect(findTable(myRE).getState()).toEqual(original[0]);
        myRE.redo();
        expect(myRE.getState()).toEqual(updated);
        expect(findTable(myRE).getState()).toEqual(updated[0]);
    });

    it('decodes only escaped pipes when promoting cells with adjacent backslashes', () => {
        const slashes = '\\\\';
        const myRE = bootMyRE(`| a | b |\n| --- | --- |\n|甲|乙|x${slashes}|y${slashes}\\|z${slashes}|\n`);
        myRE.transact(() => {
            findTable(myRE).removeRow(0);
        });
        expect(findTable(myRE).cellAt(0, 1)?.getState().text).toBe(`乙 | x${slashes}|y${slashes}|z${slashes}`);
        expect(bootMyRE(myRE.getMarkdown()).getState()).toEqual(myRE.getState());
    });

    it('keeps the promoted header valid and its text visible when the header is removed', () => {
        const myRE = bootMyRE(input);
        const original = myRE.getState();
        myRE.transact(() => {
            findTable(myRE).removeRow(0);
        });
        const updated = myRE.getState();
        const table = findTable(myRE);
        expect(table.cellAt(0, 1)?.getState().text).toBe('乙 | 额外📝 | 参考|文档');
        expect(table.getState()).toEqual(updated[0]);
        expect(bootMyRE(myRE.getMarkdown()).getState()).toEqual(updated);
        myRE.undo();
        expect(myRE.getState()).toEqual(original);
        expect(findTable(myRE).getState()).toEqual(original[0]);
        myRE.redo();
        expect(myRE.getState()).toEqual(updated);
        expect(findTable(myRE).getState()).toEqual(updated[0]);
    });
});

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
