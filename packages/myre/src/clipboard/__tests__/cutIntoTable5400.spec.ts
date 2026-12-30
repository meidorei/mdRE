// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type Parent from '../../block/base/parent';
import type { MyRE } from '../../myre';
import type { TState } from '../../state/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE as MyREClass } from '../../myre';
import { SelectionDirection } from '../../selection/types';

// A cross-block cut that ends inside a table:
// #5400 removed every block after the block where the selection starts when the
//       table was inside a list item or a quote;
// #5399 kept the rest of the list the selection starts in;
// #5405 moved the unselected text of the end cell out of the table, and left a
//       fully selected table behind as an empty grid;
// #5398 left the emptied cells showing their old text.

const bootedHosts: HTMLElement[] = [];
let hadVersion = false;
let originalVersion: string | undefined;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyREClass(host, { markdown } as ConstructorParameters<typeof MyREClass>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function contentBlocks(myRE: MyRE): Content[] {
    const blocks: Content[] = [];
    let block: Content | null = myRE.editor.scrollPage!.firstContentInDescendant();
    while (block) {
        blocks.push(block);
        block = block.nextContentInContext() ?? null;
    }
    return blocks;
}

function findContent(myRE: MyRE, text: string): Content {
    const block = contentBlocks(myRE).find(b => b.text === text);
    if (!block)
        throw new Error(`no content leaf with text ${JSON.stringify(text)}`);
    return block;
}

function outline(myRE: MyRE): string[] {
    return contentBlocks(myRE).map(block => `${block.blockName}:${block.text}`);
}

function topLevelNames(myRE: MyRE): string[] {
    const names: string[] = [];
    myRE.editor.scrollPage!.forEach(block => names.push(block.blockName));
    return names;
}

function cut(myRE: MyRE, anchor: Content, anchorOffset: number, focus: Content, focusOffset: number): void {
    const anchorPath = anchor.path;
    const focusPath = focus.path;
    myRE.editor.selection.getTextSelection = () => ({
        anchor: { offset: anchorOffset, block: anchor, path: anchorPath },
        focus: { offset: focusOffset, block: focus, path: focusPath },
        isCollapsed: false,
        isSelectionInSameBlock: false,
        direction: SelectionDirection.FORWARD,

    });
    myRE.editor.clipboard.cutHandler();
}

function expectNoDrift(myRE: MyRE): void {
    myRE.editor.transactions.flush();
    const tree: TState[] = [];
    myRE.editor.scrollPage!.forEach(block => tree.push((block as Parent).getState()));
    expect(myRE.editor.jsonState.getState()).toEqual(tree);
}

describe('cross-block cut ending in a table', () => {
    it('keeps the blocks after the list the table is nested in (#5400)', () => {
        const myRE = bootMyRE('- a\n\n  | h |\n  | --- |\n  | 1 |\n\nafter\n\nmore\n');

        cut(myRE, findContent(myRE, 'a'), 1, findContent(myRE, '1'), 0);

        expect(outline(myRE)).toEqual([
            'paragraph.content:a',
            'table.cell.content:',
            'table.cell.content:1',
            'paragraph.content:after',
            'paragraph.content:more',
        ]);
        expectNoDrift(myRE);
    });

    it('keeps the quote holding the table and the blocks after it (#5400)', () => {
        const myRE = bootMyRE('- a\n\n> | h |\n> | --- |\n> | 1 |\n\nafter\n');

        cut(myRE, findContent(myRE, 'a'), 1, findContent(myRE, '1'), 0);

        expect(topLevelNames(myRE)).toEqual(['bullet-list', 'block-quote', 'paragraph']);
        expect(outline(myRE)).toEqual([
            'paragraph.content:a',
            'table.cell.content:',
            'table.cell.content:1',
            'paragraph.content:after',
        ]);
        expectNoDrift(myRE);
    });

    it('removes the rest of the list before the table and keeps the unselected cell text (#5399, #5405)', () => {
        const myRE = bootMyRE('- a\n- b\n\n| h |\n| --- |\n| 12 |\n| 34 |\n');

        cut(myRE, findContent(myRE, 'a'), 1, findContent(myRE, '12'), 1);

        expect(outline(myRE)).toEqual([
            'paragraph.content:a',
            'table.cell.content:',
            'table.cell.content:2',
            'table.cell.content:34',
        ]);
        expectNoDrift(myRE);
    });

    it('removes a table that lies entirely inside the selection (#5405)', () => {
        const myRE = bootMyRE('- a\n\n| h |\n| --- |\n| 1 |\n\ntail\n');

        cut(myRE, findContent(myRE, 'a'), 1, findContent(myRE, '1'), 1);

        expect(topLevelNames(myRE)).toEqual(['bullet-list', 'paragraph']);
        expect(outline(myRE)).toEqual(['paragraph.content:a', 'paragraph.content:tail']);
        expectNoDrift(myRE);
    });

    it('removes the quote a fully selected table leaves empty (#5405)', () => {
        const myRE = bootMyRE('- a\n\n> | h |\n> | --- |\n> | 1 |\n\ntail\n');

        cut(myRE, findContent(myRE, 'a'), 1, findContent(myRE, '1'), 1);

        expect(topLevelNames(myRE)).toEqual(['bullet-list', 'paragraph']);
        expectNoDrift(myRE);
    });

    it('shows the emptied cells as empty (#5398)', () => {
        const myRE = bootMyRE('- a\n\n| h |\n| --- |\n| 1 |\n\ntail\n');

        cut(myRE, findContent(myRE, 'a'), 1, findContent(myRE, '1'), 0);

        const cells = contentBlocks(myRE).filter(block => block.blockName === 'table.cell.content');
        expect(cells.map(cell => cell.text)).toEqual(['', '1']);
        expect(cells.map(cell => cell.domNode!.textContent)).toEqual(['', '1']);
        expectNoDrift(myRE);
    });

    it('shows the cells a cut inside one table empties as empty (#5398)', () => {
        const myRE = bootMyRE('| a1 | b1 |\n| --- | --- |\n| c1 | d1 |\n');

        // Both ends in one table: the end cell's tail joins the start cell and
        // the spanned cells are emptied, as before.
        cut(myRE, findContent(myRE, 'a1'), 1, findContent(myRE, 'd1'), 1);

        const cells = contentBlocks(myRE).filter(block => block.blockName === 'table.cell.content');
        expect(cells.map(cell => cell.text)).toEqual(['a1', '', '', '']);
        expect(cells.map(cell => cell.domNode!.textContent)).toEqual(['a1', '', '', '']);
        expectNoDrift(myRE);
    });

    it('removes a table the selection passes over', () => {
        const myRE = bootMyRE('- a\n\n| h |\n| --- |\n| 1 |\n\ntail\n');

        cut(myRE, findContent(myRE, 'a'), 1, findContent(myRE, 'tail'), 1);

        expect(topLevelNames(myRE)).toEqual(['bullet-list']);
        expect(outline(myRE)).toEqual(['paragraph.content:aail']);
        expectNoDrift(myRE);
    });
});
