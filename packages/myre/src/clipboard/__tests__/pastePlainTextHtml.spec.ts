// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type { MyRE } from '../../myre';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../myre';
import { SelectionDirection } from '../../selection/types';

// muyajs `pasteAsPlainText`: block-level HTML present in text/plain is inserted
// as literal text, not rendered into a live html-block (which is what NORMAL
// paste does).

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

function bootMyRE(markdown: string, options: Record<string, unknown> = {}): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyREClass(host, { markdown, ...options } as ConstructorParameters<typeof MyREClass>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function firstContent(myRE: MyRE): Content {
    return myRE.editor.scrollPage!.firstContentInDescendant()!;
}

describe('paste as plain text — block-level HTML is literal (A8, muyajs parity)', () => {
    it('inserts <ul>...</ul> as literal text rather than a live html-block', async () => {
        const html = '<ul><li>a</li><li>b</li></ul>';
        const myRE = bootMyRE('foo\n', { clipboardText: () => html });
        const block = firstContent(myRE);
        const path = block.path;
        myRE.editor.selection.getTextSelection = () => ({
            anchor: { offset: 3, block, path },
            focus: { offset: 3, block, path },
            isCollapsed: true,
            isSelectionInSameBlock: true,
            direction: SelectionDirection.FORWARD,

        });

        await myRE.editor.clipboard.pasteAsPlainText();
        await new Promise(r => setTimeout(r, 40));

        // The HTML merged into the paragraph as literal text — one block, no
        // separate html-block.
        expect(myRE.getMarkdown()).toBe(`foo${html}\n`);
        expect(myRE.editor.scrollPage!.length()).toBe(1);
    });

    it('folds the first line into the anchor and makes the rest one html-block (muyajs parity)', async () => {
        const html = '<ul>\n<li>a</li>\n</ul>';
        const myRE = bootMyRE('foo\n', { clipboardText: () => html });
        const block = firstContent(myRE);
        const path = block.path;
        myRE.editor.selection.getTextSelection = () => ({
            anchor: { offset: 3, block, path },
            focus: { offset: 3, block, path },
            isCollapsed: true,
            isSelectionInSameBlock: true,
            direction: SelectionDirection.FORWARD,

        });

        await myRE.editor.clipboard.pasteAsPlainText();
        await new Promise(r => setTimeout(r, 40));

        // muyajs: line 0 folds into 'foo' as literal text, the remaining lines
        // become a single live html-block — two blocks, not three paragraphs.
        const md = myRE.getMarkdown();
        expect(md).toBe('foo<ul>\n\n<li>a</li>\n</ul>\n');
        expect(myRE.editor.scrollPage!.length()).toBe(2);
    });
});
