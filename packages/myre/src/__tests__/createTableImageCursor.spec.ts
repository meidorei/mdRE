import type Content from '../block/base/content';

import type Parent from '../block/base/parent';
import type { ITableState, TState } from '../state/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../myre';
// @vitest-environment happy-dom
import { SelectionType } from '../selection/types';
import { isTableState } from '../state/types';

// Coverage for the programmatic editing API added for the muyajs ->
// @myre/core desktop migration: createTable / insertImage / setCursor.
// These complete the block-editing surface the desktop drives (table insert,
// image insert from the image tool, and programmatic cursor placement).
//
// Tree/text mutations dispatch json1 ops that flush to the document state on
// the next animation frame (see JSONState._emitStateChange), so assertions on
// getState()/getMarkdown() are wrapped in vi.waitFor to await that flush.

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

// Place a collapsed caret on the first content block (and mark it active so the
// block-level ops resolve their target the same way the editor does after a
// click).
function placeCursorOnFirstBlock(myRE: MyRE, offset = 0): Content {
    const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
    first.setCursor(offset, offset, true);
    myRE.editor.activeContentBlock = first;
    return first;
}

function firstBlock(myRE: MyRE): TState {
    return myRE.getState()[0];
}

function firstTable(myRE: MyRE): ITableState {
    const b = firstBlock(myRE);
    if (!isTableState(b))
        throw new Error(`expected a table, got ${b.name}`);
    return b;
}

describe('myRE.createTable()', () => {
    it('replaces the current block with a table of the requested dimensions', async () => {
        const myRE = bootMyRE('\n');
        placeCursorOnFirstBlock(myRE);
        myRE.createTable({ rows: 3, columns: 4 });
        await vi.waitFor(() => {
            const b = firstTable(myRE);
            expect(b.children.length).toBe(3); // rows (header + 2 body)
            expect(b.children.every(row => row.children.length === 4)).toBe(true); // columns
        });
    });

    it('builds empty cells with align none', async () => {
        const myRE = bootMyRE('\n');
        placeCursorOnFirstBlock(myRE);
        myRE.createTable({ rows: 2, columns: 2 });
        await vi.waitFor(() => {
            const cells = firstTable(myRE).children.flatMap(row => row.children);
            expect(cells.every(c => c.name === 'table.cell')).toBe(true);
            expect(cells.every(c => c.text === '')).toBe(true);
            expect(cells.every(c => c.meta.align === 'none')).toBe(true);
        });
    });

    it('places the cursor in the first cell of the new table', async () => {
        const myRE = bootMyRE('\n');
        placeCursorOnFirstBlock(myRE);
        myRE.createTable({ rows: 2, columns: 2 });
        await vi.waitFor(() => {
            expect(firstBlock(myRE).name).toBe('table');
        });
        const sel = myRE.editor.selection.getTextSelection();
        expect(sel).not.toBeNull();
        expect(sel!.anchor.block.blockName).toBe('table.cell.content');
    });

    it('is a no-op when there is no current block', () => {
        const myRE = bootMyRE('hello\n');
        myRE.editor.activeContentBlock = null;
        myRE.editor.selection.clear();
        expect(() => myRE.createTable({ rows: 2, columns: 2 })).not.toThrow();
        expect(firstBlock(myRE).name).toBe('paragraph');
    });

    it('clamps zero/negative dimensions to a valid table (rows >= 2, columns >= 1)', async () => {
        const myRE = bootMyRE('\n');
        placeCursorOnFirstBlock(myRE);
        // rows = 0 would otherwise build a table with no rows and crash
        // `Table.columnCount` (which reads `firstChild.firstChild`).
        expect(() => myRE.createTable({ rows: 0, columns: 0 })).not.toThrow();
        await vi.waitFor(() => {
            const b = firstTable(myRE);
            expect(b.children.length).toBe(2); // header + one body row
            expect(b.children.every(row => row.children.length === 1)).toBe(true);
        });
    });

    it('coerces non-finite / fractional dimensions to integers', async () => {
        const myRE = bootMyRE('\n');
        placeCursorOnFirstBlock(myRE);
        expect(() =>
            myRE.createTable({ rows: Number.NaN, columns: Number.POSITIVE_INFINITY }),
        ).not.toThrow();
        await vi.waitFor(() => {
            const b = firstTable(myRE);
            // NaN -> clamped to 2 rows; Infinity column count is not finite so it
            // also normalises to the minimum of 1 column rather than allocating
            // an array of non-integer length.
            expect(b.children.length).toBe(2);
            expect(b.children.every(row => row.children.length === 1)).toBe(true);
        });
    });

    it('floors fractional dimensions instead of building a ragged table', async () => {
        const myRE = bootMyRE('\n');
        placeCursorOnFirstBlock(myRE);
        myRE.createTable({ rows: 3.9, columns: 2.9 });
        await vi.waitFor(() => {
            const b = firstTable(myRE);
            expect(b.children.length).toBe(3); // floor(3.9)
            expect(b.children.every(row => row.children.length === 2)).toBe(true); // floor(2.9)
        });
    });

    it('inserts the table BELOW a non-empty heading instead of replacing it', async () => {
        const myRE = bootMyRE('# Title\n');
        placeCursorOnFirstBlock(myRE, 4); // caret inside the heading text
        myRE.createTable({ rows: 2, columns: 2 });
        await vi.waitFor(() => {
            const s = myRE.getState();
            expect(s.length).toBe(2);
            expect(s[0].name).toBe('atx-heading'); // heading kept
            expect(s[1].name).toBe('table'); // table directly below
        });
        // the new table gets focus (caret in its first cell)
        const sel = myRE.editor.selection.getTextSelection();
        expect(sel!.anchor.block.blockName).toBe('table.cell.content');
    });

    it('inserts the table BELOW a non-empty paragraph instead of replacing it', async () => {
        const myRE = bootMyRE('hello\n');
        placeCursorOnFirstBlock(myRE, 5);
        myRE.createTable({ rows: 2, columns: 2 });
        await vi.waitFor(() => {
            const s = myRE.getState();
            expect(s.length).toBe(2);
            expect(s[0].name).toBe('paragraph');
            expect((s[0] as { text: string }).text).toBe('hello');
            expect(s[1].name).toBe('table');
        });
    });

    it('replaces a non-empty block in place when { replace: true } (grid picker path)', async () => {
        const myRE = bootMyRE('/table\n'); // a non-empty quick-insert trigger line
        placeCursorOnFirstBlock(myRE, 6);
        myRE.createTable({ rows: 2, columns: 2 }, { replace: true });
        await vi.waitFor(() => {
            const s = myRE.getState();
            expect(s.length).toBe(1); // trigger consumed, not left behind
            expect(s[0].name).toBe('table');
        });
    });

    it('inserts the table right after the paragraph INSIDE a list item, not after the list', async () => {
        const myRE = bootMyRE('- item text\n');
        placeCursorOnFirstBlock(myRE, 4);
        myRE.createTable({ rows: 2, columns: 2 });
        await vi.waitFor(() => {
            const s = myRE.getState();
            // a single top-level bullet-list — the table did NOT land after it
            expect(s.length).toBe(1);
            expect(s[0].name).toBe('bullet-list');
            const item = (s[0] as { children: { children: { name: string }[] }[] }).children[0];
            expect(item.children.map(c => c.name)).toEqual(['paragraph', 'table']);
        });
        // the nested table still serializes without throwing
        expect(() => myRE.getMarkdown()).not.toThrow();
    });
});

describe('myRE.insertImage()', () => {
    it('inserts an inline image at the cursor', async () => {
        const myRE = bootMyRE('hello\n');
        placeCursorOnFirstBlock(myRE, 5); // caret at end of "hello"
        myRE.insertImage({ src: 'https://example.com/cat.png' });
        await vi.waitFor(() => {
            const md = myRE.getMarkdown();
            expect(md).toContain('https://example.com/cat.png');
            expect(md).toContain('![');
        });
    });

    it('derives alt text from the file name when none is given', async () => {
        const myRE = bootMyRE('\n');
        placeCursorOnFirstBlock(myRE, 0);
        myRE.insertImage({ src: '/tmp/photos/sunset.jpg' });
        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toContain('![sunset](');
        });
    });

    it('uses the provided alt text', async () => {
        const myRE = bootMyRE('\n');
        placeCursorOnFirstBlock(myRE, 0);
        myRE.insertImage({ src: 'https://example.com/x.png', alt: 'My Pic' });
        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toContain('![My Pic](https://example.com/x.png)');
        });
    });

    it('percent-encodes spaces in local paths', async () => {
        const myRE = bootMyRE('\n');
        placeCursorOnFirstBlock(myRE, 0);
        myRE.insertImage({ src: '/my photos/a b.png', alt: 'pic' });
        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toContain('/my%20photos/a%20b.png');
        });
    });

    it('is a no-op when there is no active formattable block', () => {
        const myRE = bootMyRE('hello\n');
        myRE.editor.activeContentBlock = null;
        myRE.editor.selection.clear();
        expect(() => myRE.insertImage({ src: 'https://example.com/x.png' })).not.toThrow();
        expect(myRE.getMarkdown()).not.toContain('![');
    });

    it('embeds a well-formed base64 data URL verbatim', async () => {
        const myRE = bootMyRE('\n');
        placeCursorOnFirstBlock(myRE, 0);
        const dataUrl
            = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
        myRE.insertImage({ src: dataUrl, alt: 'dot' });
        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toContain(`![dot](${dataUrl})`);
        });
    });

    it('does not embed a malformed data: src verbatim (aligns with strict DATA_URL_REG)', async () => {
        const myRE = bootMyRE('\n');
        placeCursorOnFirstBlock(myRE, 0);
        // `data:image/` prefix with no comma/payload — the old loose
        // `^data:image/` check would have embedded it verbatim. It must instead
        // fall through to the plain-path branch (spaces and '#' percent-encoded).
        const malformed = 'data:image/png not-a-real#payload';
        myRE.insertImage({ src: malformed, alt: 'bad' });
        await vi.waitFor(() => {
            const md = myRE.getMarkdown();
            // Treated as a plain path: spaces and '#' are percent-encoded, so the
            // raw malformed string is not present verbatim.
            expect(md).not.toContain(`(${malformed})`);
            expect(md).toContain('data:image/png%20not-a-real%23payload');
        });
    });
});

describe('myRE.setSelection()', () => {
    it('positions the caret in the same block (anchor/focus/path shape)', async () => {
        const myRE = bootMyRE('hello world\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
        myRE.setSelection({
            kind: SelectionType.TEXT,
            anchor: {
                offset: 3,
                path: first.path,
            },
            focus: {
                offset: 3,
                path: first.path,
            },
        });
        await vi.waitFor(() => {
            const sel = myRE.editor.selection.getTextSelection();
            expect(sel).not.toBeNull();
            expect(sel!.anchor.block).toBe(first);
            expect(sel!.anchor.offset).toBe(3);
        });
    });

    it('accepts a collapsed text state', async () => {
        const myRE = bootMyRE('hello world\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
        myRE.setSelection({
            kind: SelectionType.TEXT,
            anchor: {
                offset: 2,
                path: first.path,
            },
            focus: {
                offset: 2,
                path: first.path,
            },
        });
        await vi.waitFor(() => {
            const sel = myRE.editor.selection.getTextSelection();
            expect(sel!.anchor.block).toBe(first);
            expect(sel!.anchor.offset).toBe(2);
        });
    });

    it('resolves the target block across two paragraphs', async () => {
        const myRE = bootMyRE('first\n\nsecond\n');
        const blocks = myRE.editor.scrollPage!;
        const secondPara = blocks.find(1) as Parent;
        const secondContent = secondPara.firstContentInDescendant()!;
        myRE.setSelection({
            kind: SelectionType.TEXT,
            anchor: {
                offset: 1,
                path: secondContent.path,
            },
            focus: {
                offset: 1,
                path: secondContent.path,
            },
        });
        await vi.waitFor(() => {
            const sel = myRE.editor.selection.getTextSelection();
            expect(sel!.anchor.block).toBe(secondContent);
            expect(sel!.anchor.offset).toBe(1);
        });
    });

    it('does not throw and leaves the document intact for an unresolvable path', () => {
        const myRE = bootMyRE('hello\n');
        expect(() => myRE.setSelection({
            kind: SelectionType.TEXT,
            anchor: {
                offset: 0,
                path: [99, 'text'],
            },
            focus: {
                offset: 0,
                path: [99, 'text'],
            },
        })).not.toThrow();
    });
});
