// @vitest-environment happy-dom

import type Table from '..';
import type { ITableState } from '../../../../state/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../../../../myre';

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
    const block = myRE.editor.scrollPage!.firstContentInDescendant()!.closestBlock('table');
    return block as Table;
}

function cellTexts(state: ITableState): string[][] {
    return state.children.map(row => row.children.map(cell => cell.text));
}

describe('table.cellAt', () => {
    it('resolves a body cell by (row, column) offsets', () => {
        const table = firstTable(bootMyRE(TABLE_MD));
        const cell = table.cellAt(2, 1); // 3rd row, 2nd column => "b3"
        expect(cell).not.toBeNull();
        expect(cell!.getState().text).toBe('b3');
    });

    it('returns null for an out-of-range row or column', () => {
        const table = firstTable(bootMyRE(TABLE_MD));
        expect(table.cellAt(9, 0)).toBeNull();
        expect(table.cellAt(0, 9)).toBeNull();
    });
});

describe('table.getSubTableState', () => {
    it('extracts the rectangle between two corners (header becomes the sub-table header)', () => {
        const table = firstTable(bootMyRE(TABLE_MD));
        const state = table.getSubTableState(0, 0, 1, 1);
        expect(cellTexts(state)).toEqual([
            ['a1', 'b1'],
            ['a2', 'b2'],
        ]);
    });

    it('normalises reversed bounds (focus before anchor)', () => {
        const table = firstTable(bootMyRE(TABLE_MD));
        const state = table.getSubTableState(2, 2, 1, 1);
        expect(cellTexts(state)).toEqual([
            ['b2', 'c2'],
            ['b3', 'c3'],
        ]);
    });

    it('clamps bounds that exceed the table dimensions', () => {
        const table = firstTable(bootMyRE(TABLE_MD));
        const state = table.getSubTableState(0, 0, 99, 99);
        expect(cellTexts(state)).toEqual([
            ['a1', 'b1', 'c1'],
            ['a2', 'b2', 'c2'],
            ['a3', 'b3', 'c3'],
        ]);
    });

    it('preserves per-column alignment in the extracted cells', () => {
        const aligned = [
            '| h1 | h2 |',
            '| :--- | ---: |',
            '| x | y |',
            '',
        ].join('\n');
        const table = firstTable(bootMyRE(aligned));
        const state = table.getSubTableState(0, 0, 1, 1);
        expect(state.children[0].children[0].meta.align).toBe('left');
        expect(state.children[0].children[1].meta.align).toBe('right');
    });
});
