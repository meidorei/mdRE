// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type { MyRE } from '../../myre';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../myre';
import { SelectionDirection } from '../../selection/types';

// muyajs `pasteCtrl` MERGE semantics ported into @myre/core: pasting a
// paragraph into a non-empty text block merges its first paragraph inline
// (head + pasted + tail) instead of inserting it as a separate block below;
// the trailing text of the anchor is sewn onto the last pasted block; a
// multi-line paragraph pasted into a heading keeps only its first line in the
// heading; a same-type list pasted into a list item merges into that list.

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => null,
    search: () => [],
}));

// normalizePastedHTML uses DOMPurify which needs a richer DOM than happy-dom
// gives; we only paste plain-text markdown here, so pass the html through.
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

function stubSelection(myRE: MyRE, block: Content, start: number, end: number) {
    const path = block.path;
    myRE.editor.selection.getTextSelection = () => ({
        anchor: { offset: start, block, path },
        focus: { offset: end, block, path },
        isCollapsed: start === end,
        isSelectionInSameBlock: true,
        direction: SelectionDirection.FORWARD,

    });
}

function pasteEvent(text: string) {
    return {
        preventDefault() {},
        stopPropagation() {},
        clipboardData: {
            getData: (t: string) => (t === 'text/plain' ? text : ''),
            files: [],
            items: [],
        },
    } as unknown as ClipboardEvent;
}

async function paste(myRE: MyRE, block: Content, start: number, end: number, text: string): Promise<string> {
    stubSelection(myRE, block, start, end);
    await myRE.editor.clipboard.pasteHandler(pasteEvent(text), text, '');
    await new Promise(r => setTimeout(r, 40));
    return myRE.getMarkdown();
}

describe('paste — paragraph merges inline into a non-empty text block (A3)', () => {
    it('pasting a paragraph at the cursor merges it into the paragraph', async () => {
        const myRE = bootMyRE('foobar\n');
        const block = contentBlocks(myRE)[0];
        expect(await paste(myRE, block, 3, 3, 'hello')).toBe('foohellobar\n');
    });

    it('pasting over a selection replaces it inline (A4)', async () => {
        const myRE = bootMyRE('foobar\n');
        const block = contentBlocks(myRE)[0];
        expect(await paste(myRE, block, 3, 5, 'X')).toBe('fooXr\n');
    });

    it('pasting multiple paragraphs merges the first and sews the tail onto the last', async () => {
        const myRE = bootMyRE('foobar\n');
        const block = contentBlocks(myRE)[0];
        expect(await paste(myRE, block, 3, 3, 'one\n\ntwo')).toBe('fooone\n\ntwobar\n');
    });
});

describe('paste — same-line display math (#4904)', () => {
    it('renders pasted double-dollar math without rewriting its markdown', async () => {
        const source = '$$ E=MC^2 $$';
        const myRE = bootMyRE('');
        const block = contentBlocks(myRE)[0];

        expect(await paste(myRE, block, 0, 0, source)).toBe(`${source}\n`);
        expect(myRE.domNode.querySelector('.katex-display')).not.toBeNull();
    });
});

describe('paste — multi-line paragraph into a heading keeps only the first line (A6)', () => {
    it.each([
        ['one\n\ntwo', '## titleone ###\n\ntwo rest\n'],
        ['# one\n\ntwo', '## titleone ###\n\ntwo rest\n'],
        ['- one\n\ntwo', '## title ###\n\n- one\n\ntwo rest\n'],
        ['# one', '## titleone rest ###\n'],
    ])('keeps the closing marker on the heading when pasting %j', async (pasted, expected) => {
        const myRE = bootMyRE('## title rest ###\n');
        expect(await paste(myRE, contentBlocks(myRE)[0], 8, 8, pasted)).toBe(expected);
    });

    it('only the first soft-line lands in the heading, the rest become a paragraph', async () => {
        const myRE = bootMyRE('# Title\n');
        const block = contentBlocks(myRE)[0]; // atx-heading content, text '# Title'
        expect(await paste(myRE, block, block.text.length, block.text.length, 'a\nb\nc')).toBe(
            '# Titlea\n\nb\nc\n',
        );
    });

    it('pasting multiple paragraphs mid-heading sews the heading tail after the paste', async () => {
        const myRE = bootMyRE('# hello world\n');
        const block = contentBlocks(myRE)[0]; // '# hello world'
        // cursor between 'hello ' and 'world' (offset 8); 'world' must trail the
        // whole paste, not stay in the heading.
        expect(await paste(myRE, block, 8, 8, 'A\n\nB')).toBe('# hello A\n\nBworld\n');
    });

    it('pasting a single paragraph mid-heading keeps it on the heading line', async () => {
        const myRE = bootMyRE('# hello world\n');
        const block = contentBlocks(myRE)[0];
        expect(await paste(myRE, block, 8, 8, 'A')).toBe('# hello Aworld\n');
    });

    it('a multi-line paragraph pasted into a SETEXT heading stays one block (only atx splits)', async () => {
        const myRE = bootMyRE('Title\n===\n');
        const block = contentBlocks(myRE)[0]; // setext-heading content 'Title'
        const md = await paste(myRE, block, block.text.length, block.text.length, 'aaa\nbbb');
        // muyajs keeps the whole paragraph inside the setext heading — one block.
        expect(myRE.editor.scrollPage!.length()).toBe(1);
        expect(md).toContain('Titleaaa');
        expect(md).toContain('bbb');
    });
});

describe('paste — NEWLINE into an emptied non-paragraph wrapper (muyajs removeBlock parity)', () => {
    it('removes the emptied heading wrapper instead of leaving a stray empty block', async () => {
        const myRE = bootMyRE('# heading\n');
        const block = contentBlocks(myRE)[0];
        // cursor before the heading text (offset 0); paste a non-mergeable block.
        await paste(myRE, block, 0, 0, '---');
        // muyajs's NEWLINE branch removes the now-empty wrapper unconditionally;
        // the heading must not linger as a stray empty block.
        expect(myRE.editor.scrollPage!.length()).toBe(1);
    });
});

// marktext #3848: pasting a URL (which the clipboard delivers as a smart-link
// `[Title](url)`) inside an existing link's parentheses `[text](|)` produced a
// nested `[text]([Title](url))`. When the caret is in a link destination, a
// pasted whole markdown link should contribute only its URL.
describe('paste — markdown link into a link destination uses only the URL (#3848)', () => {
    it('pasting `[title](url)` inside `[text](|)` yields `[text](url)`, not a nested link', async () => {
        const myRE = bootMyRE('[my text]()\n');
        const block = contentBlocks(myRE)[0];
        // caret between the parentheses of `[my text]()` (offset 10)
        const md = await paste(myRE, block, 10, 10, '[Some Page Title](https://example.com/page)');
        expect(md).toBe('[my text](https://example.com/page)\n');
    });
});
