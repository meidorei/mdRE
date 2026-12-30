// @vitest-environment happy-dom

import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { replaceBlockByLabel } from '../block/blockTransforms';
import { MyRE } from '../myre';

// The table grid stays open while the document changes under it: typing, undo
// and redo. A pick must turn the block that opened the grid into the table,
// never the block that holds the caret, and only while that block is still in
// the document holding its text from when the grid opened, or nothing. Any
// other pick changes nothing at all, including the caret (#5355).

const bootedMyREs: MyRE[] = [];

beforeEach(() => {
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedMyREs.length)
        bootedMyREs.pop()!.destroy();
    delete (window as Partial<Window>).MYRE_VERSION;
});

type TPick = (row: number, column: number) => void;

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedMyREs.push(myRE);
    return myRE;
}

function contentWithText(myRE: MyRE, text: string): Content {
    let leaf = myRE.editor.scrollPage!.firstContentInDescendant();
    while (leaf && leaf.text !== text)
        leaf = leaf.nextContentInContext() ?? null;
    if (!leaf)
        throw new Error(`no content block with text "${text}"`);
    return leaf;
}

function openGrid(myRE: MyRE, trigger: Parent): TPick {
    let pick: TPick | null = null;
    myRE.eventCenter.subscribe('myre-table-picker', (_data: unknown, _reference: unknown, cb: TPick) => {
        pick = cb;
    });
    replaceBlockByLabel({ block: trigger, myRE, label: 'table' });
    if (!pick)
        throw new Error('the table grid was not requested');
    return pick;
}

// Enter at the end of "Hello" and typing "/" as the file's first edit, then
// opening the grid from that line, as the `/` menu's Table entry does.
function openGridFromSlashLine(myRE: MyRE): { trigger: Parent; pick: TPick } {
    const hello = contentWithText(myRE, 'Hello');
    hello.setCursor(hello.text.length, hello.text.length, true);
    myRE.insertParagraph('after', '/');
    myRE.editor.transactions.flush();
    const trigger = contentWithText(myRE, '/').parent!;
    return { trigger, pick: openGrid(myRE, trigger) };
}

function pickAndFlush(myRE: MyRE, pick: TPick) {
    pick(1, 1);
    myRE.editor.transactions.flush();
}

// Everything a pick could move: what myRE believes the caret is, and where the
// browser's focus sits.
function caretOf(myRE: MyRE) {
    const { editor } = myRE;
    const { anchorBlock, focusBlock, anchor, focus } = editor.selection;
    return {
        activeContentBlock: editor.activeContentBlock,
        anchorBlock,
        focusBlock,
        anchorOffset: anchor?.offset,
        focusOffset: focus?.offset,
        activeElement: document.activeElement,
    };
}

const TABLE_2X2 = '|     |     |\n| --- | --- |\n|     |     |\n';

describe('table grid pick (#5355)', () => {
    it('replaces the empty paragraph that opened the grid, not the paragraph holding the caret', () => {
        const myRE = bootMyRE('Hello\n\nWorld\n');
        const hello = contentWithText(myRE, 'Hello');
        hello.setCursor(5, 5, true);
        myRE.insertParagraph('after');
        myRE.editor.transactions.flush();
        const trigger = contentWithText(myRE, '').parent!;
        const world = contentWithText(myRE, 'World');
        world.setCursor(5, 5, true);

        pickAndFlush(myRE, openGrid(myRE, trigger));

        expect(myRE.getMarkdown()).toBe(`Hello\n\n${TABLE_2X2}\nWorld\n`);
    });

    it('changes nothing, caret included, once undo removed the line that opened the grid', () => {
        const myRE = bootMyRE('Hello\n\nWorld\n');
        const { trigger, pick } = openGridFromSlashLine(myRE);
        myRE.undo();
        expect(trigger.parent).toBeNull();
        const before = caretOf(myRE);

        expect(() => pickAndFlush(myRE, pick)).not.toThrow();

        expect(myRE.getMarkdown()).toBe('Hello\n\nWorld\n');
        expect(caretOf(myRE)).toEqual(before);
    });

    it('leaves the caret alone when the pick is ignored and the caret is elsewhere in the document', () => {
        const myRE = bootMyRE('Hello\n\nWorld\n');
        const { pick } = openGridFromSlashLine(myRE);
        myRE.undo();
        contentWithText(myRE, 'World').setCursor(2, 2, true);
        const before = caretOf(myRE);

        pickAndFlush(myRE, pick);

        expect(myRE.getMarkdown()).toBe('Hello\n\nWorld\n');
        expect(caretOf(myRE)).toEqual(before);
        expect(before.anchorBlock?.text).toBe('World');
        expect(before.anchorOffset).toBe(2);
    });

    it('changes nothing after undo then redo re-created the line as another block', () => {
        const myRE = bootMyRE('Hello\n\nWorld\n');
        const { trigger, pick } = openGridFromSlashLine(myRE);
        myRE.undo();
        myRE.redo();
        expect(myRE.getMarkdown()).toBe('Hello\n\n/\n\nWorld\n');
        expect(trigger.outMostBlock).toBeNull();

        pickAndFlush(myRE, pick);

        expect(myRE.getMarkdown()).toBe('Hello\n\n/\n\nWorld\n');
    });

    it('keeps a line of the same text that moved into the place of the line undo removed', () => {
        const myRE = bootMyRE('Hello\n\n/\n\nWorld\n');
        const { pick } = openGridFromSlashLine(myRE);
        expect(myRE.getMarkdown()).toBe('Hello\n\n/\n\n/\n\nWorld\n');
        myRE.undo();
        expect(myRE.getMarkdown()).toBe('Hello\n\n/\n\nWorld\n');

        pickAndFlush(myRE, pick);

        expect(myRE.getMarkdown()).toBe('Hello\n\n/\n\nWorld\n');
    });

    it('ignores the pick once setContent loaded another document with the same line at that place', () => {
        const myRE = bootMyRE('Hello\n\nWorld\n');
        const { pick } = openGridFromSlashLine(myRE);
        myRE.setContent('Other\n\n/\n\nDoc\n');

        expect(() => pickAndFlush(myRE, pick)).not.toThrow();

        expect(myRE.getMarkdown()).toBe('Other\n\n/\n\nDoc\n');
    });

    it('keeps real text that replaced the query in the line that opened the grid', () => {
        const myRE = bootMyRE('Hello\n\nWorld\n');
        const { trigger, pick } = openGridFromSlashLine(myRE);
        trigger.firstContentInDescendant()!.text = 'Important';
        myRE.editor.transactions.flush();

        pickAndFlush(myRE, pick);

        expect(myRE.getMarkdown()).toBe('Hello\n\nImportant\n\nWorld\n');
    });

    it('still replaces the line that opened the grid once its query was deleted', () => {
        const myRE = bootMyRE('Hello\n\nWorld\n');
        const { trigger, pick } = openGridFromSlashLine(myRE);
        trigger.firstContentInDescendant()!.text = '';
        myRE.editor.transactions.flush();

        pickAndFlush(myRE, pick);

        expect(myRE.getMarkdown()).toBe(`Hello\n\n${TABLE_2X2}\nWorld\n`);
    });

    it('does not open the grid from a block that is no longer in the document', () => {
        const myRE = bootMyRE('- one\n- two\n');
        const nested = contentWithText(myRE, 'one').parent!;
        myRE.editor.scrollPage!.firstChild!.remove();
        const emit = vi.spyOn(myRE.eventCenter, 'emit');

        expect(() => replaceBlockByLabel({ block: nested, myRE, label: 'table' })).not.toThrow();

        expect(emit).not.toHaveBeenCalledWith('myre-table-picker', expect.anything(), expect.anything(), expect.anything());
    });

    it('createTable ignores an explicit block that is no longer in the document', () => {
        const myRE = bootMyRE('Hello\n\nWorld\n');
        const world = contentWithText(myRE, 'World');
        world.setCursor(5, 5, true);
        const removed = contentWithText(myRE, 'Hello').parent!;
        removed.remove();
        myRE.editor.transactions.flush();

        expect(() => myRE.createTable({ rows: 2, columns: 2 }, { replace: true, block: removed })).not.toThrow();
        myRE.editor.transactions.flush();

        expect(myRE.getMarkdown()).toBe('World\n');
    });
});
