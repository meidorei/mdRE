// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type { MyRE } from '../../myre';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../myre';
import { SelectionDirection } from '../../selection/types';

// muyajs `pasteCtrl` list MERGE: pasting a same-type, same-marker list into a
// list item merges the first pasted item inline into the current item, appends
// the remaining pasted items to the list, and reconciles loose/tight.

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => null,
    search: () => [],
}));

vi.mock('../../utils/paste', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../utils/paste')>();
    return { ...actual, normalizePastedHTML: async (html: string) => html };
});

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
    const out: Content[] = [];
    let c: Content | null = myRE.editor.scrollPage!.firstContentInDescendant();
    while (c) {
        out.push(c);
        c = c.nextContentInContext() ?? null;
    }
    return out;
}

function pasteEvent(text: string) {
    return {
        preventDefault() {},
        stopPropagation() {},
        clipboardData: { getData: (t: string) => (t === 'text/plain' ? text : ''), files: [], items: [] },
    } as unknown as ClipboardEvent;
}

async function paste(myRE: MyRE, block: Content, start: number, end: number, text: string): Promise<string> {
    const path = block.path;
    myRE.editor.selection.getTextSelection = () => ({
        anchor: { offset: start, block, path },
        focus: { offset: end, block, path },
        isCollapsed: start === end,
        isSelectionInSameBlock: true,
        direction: SelectionDirection.FORWARD,

    });
    await myRE.editor.clipboard.pasteHandler(pasteEvent(text), text, '');
    await new Promise(r => setTimeout(r, 40));
    return myRE.getMarkdown();
}

describe('paste — same-type list merges into the enclosing list (A5, muyajs parity)', () => {
    it('merges the first pasted item inline and appends the rest', async () => {
        const myRE = bootMyRE('- a\n');
        const block = contentBlocks(myRE)[0]; // list-item paragraph 'a'
        expect(await paste(myRE, block, 1, 1, '- x\n- y')).toBe('- ax\n- y\n');
    });

    it('does NOT fold the first item for a task list — appends all (muyajs parity)', async () => {
        const myRE = bootMyRE('- [ ] a\n');
        const block = contentBlocks(myRE)[0]; // task-list-item content 'a'
        // muyajs never inline-folds a task item; 'a' stays, x and y are new items.
        expect(await paste(myRE, block, 1, 1, '- [ ] x\n- [ ] y')).toBe(
            '- [ ] a\n- [ ] x\n- [ ] y\n',
        );
    });

    it('reconciles tight + loose into a loose list', async () => {
        const myRE = bootMyRE('- a\n');
        const block = contentBlocks(myRE)[0];
        // a loose pasted list (blank line between items)
        expect(await paste(myRE, block, 1, 1, '- x\n\n- y')).toBe('- ax\n\n- y\n');
    });

    it('does not merge when the bullet marker differs', async () => {
        const myRE = bootMyRE('- a\n');
        const block = contentBlocks(myRE)[0];
        const md = await paste(myRE, block, 1, 1, '* x');
        expect(md).not.toContain('- ax');
    });

    it('merges into the cursor paragraph of a loose item, not the first paragraph', async () => {
        // Loose item with two paragraphs; cursor in the SECOND ("second"@2).
        const myRE = bootMyRE('- a\n\n  second\n');
        const blocks = contentBlocks(myRE);
        const second = blocks.find(b => b.text === 'second')!;
        // 'a' must survive; 'second'@2 -> 'se' + 'x', tail 'cond' sews to 'y'.
        expect(await paste(myRE, second, 2, 2, '- x\n- y')).toBe('- a\n\n  sex\n\n- ycond\n');
    });

    it('places the caret after the folded text on a single-item merge', async () => {
        const myRE = bootMyRE('- abc\n');
        const block = contentBlocks(myRE)[0];
        await paste(myRE, block, 3, 3, '- X'); // end of 'abc'
        const { selection } = myRE.editor;
        expect(myRE.editor.activeContentBlock?.text).toBe('abcX');
        expect(selection.anchor?.offset).toBe(4);
        expect(selection.focus?.offset).toBe(4);
    });

    // #3549 — pasting into a non-last item must keep the pasted items in order
    // right after the anchor item, not append them to the end of the list.
    it('inserts pasted items after the anchor item, not at the list end', async () => {
        const myRE = bootMyRE('- Item A\n- \n- Item B\n');
        const empty = contentBlocks(myRE).find(b => b.text === '')!;
        expect(await paste(myRE, empty, 0, 0, '- Item 1\n- Item 2\n- Item 3')).toBe(
            '- Item A\n- Item 1\n- Item 2\n- Item 3\n- Item B\n',
        );
    });

    it('keeps order for an ordered list pasted into the middle', async () => {
        const myRE = bootMyRE('1. A\n2. \n3. B\n');
        const empty = contentBlocks(myRE).find(b => b.text === '')!;
        expect(await paste(myRE, empty, 0, 0, '1. one\n2. two')).toBe(
            '1. A\n2. one\n3. two\n4. B\n',
        );
    });
});
