import type Content from '../../block/base/content';

import type Table from '../../block/gfm/table';
import type { IResolvedTextSelection } from '../types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../myre';
// @vitest-environment happy-dom
import { createTextSelectionState } from '../state';
import { SelectionDirection } from '../types';

// happy-dom cannot extend native ranges; mirror tracked endpoints for live-selection reads.

const bootedMyREs: MyRE[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    vi.restoreAllMocks();
    while (bootedMyREs.length)
        bootedMyREs.pop()!.destroy();
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MYRE_VERSION;
});

interface ITrackedEndpoints {
    anchorBlock: Content | null;
    focusBlock: Content | null;
    anchor: { offset: number } | null;
    focus: { offset: number } | null;
}

// Mirror the engine's tracked text endpoints back through getSelection so the
// live read inside selectAll sees what a real browser would report.
function mirrorLiveSelection(myRE: MyRE): void {
    const selection = myRE.editor.selection;
    const text = (selection as unknown as { _text: ITrackedEndpoints })._text;

    vi.spyOn(selection, 'getTextSelection').mockImplementation((): IResolvedTextSelection | null => {
        const { anchorBlock, focusBlock, anchor, focus } = text;
        if (!anchorBlock || !focusBlock || anchor == null || focus == null)
            return null;

        const isSelectionInSameBlock = anchorBlock === focusBlock;
        const isCollapsed = isSelectionInSameBlock && anchor.offset === focus.offset;

        return {
            anchor: { offset: anchor.offset, block: anchorBlock, path: anchorBlock.path },
            focus: { offset: focus.offset, block: focusBlock, path: focusBlock.path },
            isCollapsed,
            isSelectionInSameBlock,
            direction: SelectionDirection.NONE,

        };
    });
}

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedMyREs.push(myRE);
    mirrorLiveSelection(myRE);
    return myRE;
}

const TABLE_MD = '| a | b |\n| --- | --- |\n| c | d |\n';

function getTable(myRE: MyRE): Table {
    const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
    return first.closestBlock('table') as Table;
}

function cellContent(table: Table, row: number, column: number): Content {
    return table.cellAt(row, column)!.firstChild as unknown as Content;
}

describe('selection.selectAll table escalation', () => {
    it('cursor inside a single cell freezes that 1x1 cell (no document selection)', () => {
        const myRE = bootMyRE(TABLE_MD);
        const table = getTable(myRE);
        const { selection } = myRE.editor;
        const tableSelection = selection.table;

        cellContent(table, 0, 0).setCursor(0, 0, false);

        selection.selectAll();

        expect(tableSelection.hasSelection).toBe(true);
        expect(tableSelection.isSingleCellSelected()).toBe(true);
        expect(tableSelection.isWholeTableSelected()).toBe(false);
    });

    it('escalates a frozen single cell to the whole table on the next Cmd+A', () => {
        const myRE = bootMyRE(TABLE_MD);
        const table = getTable(myRE);
        const { selection } = myRE.editor;
        const tableSelection = selection.table;

        cellContent(table, 0, 0).setCursor(0, 0, false);
        selection.selectAll();
        expect(tableSelection.isSingleCellSelected()).toBe(true);

        selection.selectAll();

        expect(tableSelection.hasSelection).toBe(true);
        expect(tableSelection.isWholeTableSelected()).toBe(true);
        expect(tableSelection.isSingleCellSelected()).toBe(false);
    });

    it('escalates a frozen whole table to the whole document and clears the table selection', () => {
        const myRE = bootMyRE(`${TABLE_MD}\nbelow\n`);
        const table = getTable(myRE);
        const { selection } = myRE.editor;
        const tableSelection = selection.table;
        const sp = myRE.editor.scrollPage!;

        tableSelection.selectTable(table);
        expect(tableSelection.isWholeTableSelected()).toBe(true);

        selection.selectAll();

        expect(tableSelection.hasSelection).toBe(false);
        expect(selection.anchorBlock).toBe(sp.firstContentInDescendant());
        expect(selection.focusBlock).toBe(sp.lastContentInDescendant());
    });

    it('escalates cell → whole table → whole document across three sequential Cmd+A presses', () => {
        const myRE = bootMyRE(`${TABLE_MD}\nbelow\n`);
        const table = getTable(myRE);
        const { selection } = myRE.editor;
        const tableSelection = selection.table;
        const sp = myRE.editor.scrollPage!;

        cellContent(table, 0, 0).setCursor(0, 0, false);

        selection.selectAll();
        expect(tableSelection.isSingleCellSelected()).toBe(true);

        selection.selectAll();
        expect(tableSelection.isWholeTableSelected()).toBe(true);

        selection.selectAll();
        expect(tableSelection.hasSelection).toBe(false);
        expect(selection.anchorBlock).toBe(sp.firstContentInDescendant());
        expect(selection.focusBlock).toBe(sp.lastContentInDescendant());
    });

    it('selecting two cells of the SAME table escalates to the whole document', () => {
        const myRE = bootMyRE(`${TABLE_MD}\nbelow\n`);
        const table = getTable(myRE);
        const { selection } = myRE.editor;
        const tableSelection = selection.table;
        const sp = myRE.editor.scrollPage!;

        const a = cellContent(table, 0, 0);
        const b = cellContent(table, 1, 1);
        selection.setSelection(
            createTextSelectionState(
                {
                    offset: 0,
                    block: a,
                    path: a.path,
                },
                {
                    offset: b.text.length,
                    block: b,
                    path: b.path,
                },
            ),
        );

        selection.selectAll();

        expect(tableSelection.hasSelection).toBe(false);
        expect(selection.anchorBlock).toBe(sp.firstContentInDescendant());
        expect(selection.focusBlock).toBe(sp.lastContentInDescendant());
    });

    it('selecting cells across TWO different tables escalates to the whole document', () => {
        const myRE = bootMyRE(`${TABLE_MD}\n${TABLE_MD}`);
        const sp = myRE.editor.scrollPage!;
        const { selection } = myRE.editor;
        const tableSelection = selection.table;

        const firstContent = sp.firstContentInDescendant()!;
        const firstTable = firstContent.closestBlock('table') as Table;
        const lastContent = sp.lastContentInDescendant()!;
        const secondTable = lastContent.closestBlock('table') as Table;
        expect(firstTable).not.toBe(secondTable);

        const a = cellContent(firstTable, 0, 0);
        const b = cellContent(secondTable, 0, 0);
        selection.setSelection(
            createTextSelectionState(
                {
                    offset: 0,
                    block: a,
                    path: a.path,
                },
                {
                    offset: b.text.length,
                    block: b,
                    path: b.path,
                },
            ),
        );

        selection.selectAll();

        expect(tableSelection.hasSelection).toBe(false);
        expect(selection.anchorBlock).toBe(sp.firstContentInDescendant());
        expect(selection.focusBlock).toBe(sp.lastContentInDescendant());
    });
});

describe('selection.selectAll code / language blocks', () => {
    it('selects the whole code block first, then escalates to the whole document', () => {
        const myRE = bootMyRE('```js\nconst a = 1\nconst b = 2\n```\n');
        const sp = myRE.editor.scrollPage!;
        const codeLeaf = sp.lastContentInDescendant()!;
        const { selection } = myRE.editor;

        codeLeaf.setCursor(0, 3, false);

        selection.selectAll();
        expect(selection.anchorBlock).toBe(codeLeaf);
        expect(selection.focusBlock).toBe(codeLeaf);
        expect(selection.anchor!.offset).toBe(0);
        expect(selection.focus!.offset).toBe(codeLeaf.text.length);

        selection.selectAll();
        expect(selection.anchorBlock).toBe(sp.firstContentInDescendant());
        expect(selection.focusBlock).toBe(sp.lastContentInDescendant());
    });

    it('selects the whole language-input first, then escalates to the whole document', () => {
        const myRE = bootMyRE('```js\nconst a = 1\n```\n\nbelow\n');
        const sp = myRE.editor.scrollPage!;
        const langInput = sp.firstContentInDescendant()!;
        expect(langInput.blockName).toBe('language-input');
        expect(langInput.text).toBe('js');
        const { selection } = myRE.editor;

        langInput.setCursor(0, 0, false);

        selection.selectAll();
        expect(selection.anchorBlock).toBe(langInput);
        expect(selection.focusBlock).toBe(langInput);
        expect(selection.anchor!.offset).toBe(0);
        expect(selection.focus!.offset).toBe(langInput.text.length);

        selection.selectAll();
        expect(selection.anchorBlock).toBe(sp.firstContentInDescendant());
        expect(selection.focusBlock).toBe(sp.lastContentInDescendant());
    });

    it('plain paragraph still escalates to the whole document', () => {
        const myRE = bootMyRE('hello world\n\nsecond line\n');
        const sp = myRE.editor.scrollPage!;
        const first = sp.firstContentInDescendant()!;
        const { selection } = myRE.editor;

        first.setCursor(0, 0, false);
        selection.selectAll();
        expect(selection.anchorBlock).toBe(first);
        expect(selection.focusBlock).toBe(first);

        selection.selectAll();
        expect(selection.anchorBlock).toBe(sp.firstContentInDescendant());
        expect(selection.focusBlock).toBe(sp.lastContentInDescendant());
    });
});

describe('selection.selectAll honors the live selection over stale cache', () => {
    it('selects the clicked block, not the document, after a whole-document selection', () => {
        const myRE = bootMyRE('hello world\n\nsecond line\n');
        const sp = myRE.editor.scrollPage!;
        const first = sp.firstContentInDescendant()!;
        const second = sp.lastContentInDescendant()!;
        const { selection } = myRE.editor;

        // The whole document is selected: the cached endpoints span first →
        // second across two blocks.
        selection.setSelection(
            createTextSelectionState(
                {
                    offset: 0,
                    block: first,
                    path: first.path,
                },
                {
                    offset: second.text.length,
                    block: second,
                    path: second.path,
                },
            ),
        );
        expect(selection.anchorBlock).toBe(first);
        expect(selection.focusBlock).toBe(second);

        // The user clicks into the second block: the live DOM is a caret there,
        // but the cached endpoints stay stale (the menu-driven selectAll never
        // saw a setSelection refreshing them).
        vi.mocked(selection.getTextSelection).mockReturnValue({
            anchor: { offset: 3, block: second, path: second.path },
            focus: { offset: 3, block: second, path: second.path },
            isCollapsed: true,
            isSelectionInSameBlock: true,
            direction: SelectionDirection.NONE,

        });

        selection.selectAll();
        vi.mocked(selection.getTextSelection).mockRestore();
        expect(selection.anchorBlock).toBe(second);
        expect(selection.focusBlock).toBe(second);
        expect(selection.anchor!.offset).toBe(0);
        expect(selection.focus!.offset).toBe(second.text.length);
    });
});
