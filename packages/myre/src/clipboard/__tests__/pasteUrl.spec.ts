// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type { MyRE } from '../../myre';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tokenizer } from '../../inline/lexer';
import { MyRE as MyREClass } from '../../myre';
import { SelectionDirection } from '../../selection/types';
import { getUrlPaste } from '../pasteUrl';
import { PasteType } from '../types';

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => null,
    search: () => [],
}));

// DOMPurify requires a richer DOM; native HTML normalization is covered in browser tests.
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
        direction: start <= end ? SelectionDirection.FORWARD : SelectionDirection.BACKWARD,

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

describe('paste URL over selected text (#2029)', () => {
    it.each([
        'https://home.com',
        'http://localhost:3000',
        'https://example.com/path?q=中文#section',
        '  https://home.com  ',
    ])('keeps the selected label for %s', async (url) => {
        const myRE = bootMyRE('foo bar foo\n');
        expect(await paste(myRE, contentBlocks(myRE)[0], 4, 7, url))
            .toBe(`foo [bar](${url.trim()}) foo\n`);
    });

    it.each([
        ['# foo bar', 6, 9, '# foo [bar](https://home.com)\n'],
        ['- foo bar', 4, 7, '- foo [bar](https://home.com)\n'],
        ['> foo bar', 4, 7, '> foo [bar](https://home.com)\n'],
        ['foo **bar**', 4, 11, 'foo [**bar**](https://home.com)\n'],
        ['foo **bar**', 6, 9, 'foo **[bar](https://home.com)**\n'],
        ['foo 中文😀', 4, 8, 'foo [中文😀](https://home.com)\n'],
        ['foo [bar]', 4, 9, 'foo [\\[bar\\]](https://home.com)\n'],
    ])('supports inline selections in %s', async (source, start, end, expected) => {
        const myRE = bootMyRE(`${source}\n`);
        expect(await paste(myRE, contentBlocks(myRE)[0], start, end, 'https://home.com')).toBe(expected);
    });

    it('uses the original label even with rich clipboard HTML', async () => {
        const myRE = bootMyRE('foo bar foo\n');
        stubSelection(myRE, contentBlocks(myRE)[0], 7, 4);
        await myRE.editor.clipboard.pasteHandler(pasteEvent('https://home.com'), 'https://home.com', '<a href="https://home.com">Page title</a>');
        await new Promise(r => setTimeout(r, 40));
        expect(myRE.getMarkdown()).toBe('foo [bar](https://home.com) foo\n');
    });

    it('preserves literal entity text in a URL pasted over selected text', async () => {
        const myRE = bootMyRE('bar\n');
        const url = 'https://example.com/?x=1&copy;';
        const markdown = await paste(myRE, contentBlocks(myRE)[0], 0, 3, url);
        expect(tokenizer(markdown)[0]).toMatchObject({ type: 'link', href: url });
    });

    it('escapes parentheses in URL destinations', async () => {
        const myRE = bootMyRE('bar\n');
        expect(await paste(myRE, contentBlocks(myRE)[0], 0, 3, 'https://home.com/a(b)'))
            .toBe('[bar](https://home.com/a\\(b\\))\n');
    });

    it.each([
        ['foo bar', 4, 7, 'javascript:alert(1)'],
        ['foo bar', 4, 7, 'See https://home.com'],
        ['foo bar', 4, 7, 'https://home.com\nhttps://other.com'],
        ['foo bar', 4, 4, 'https://home.com'],
        ['foo **bar**', 5, 9, 'https://home.com'],
        ['foo `bar`', 5, 8, 'https://home.com'],
        ['foo $bar$', 5, 8, 'https://home.com'],
        ['foo [bar](https://old.com)', 5, 8, 'https://home.com'],
        ['foo ![bar](image.png)', 6, 9, 'https://home.com'],
        ['```\nbar\n```', 0, 3, 'https://home.com'],
    ])('leaves unsupported selection/payload on the normal path: %s', (source, start, end, url) => {
        const myRE = bootMyRE(`${source}\n`);
        const block = contentBlocks(myRE).find(block => block.blockName !== 'language-input')!;
        stubSelection(myRE, block, start, end);
        expect(getUrlPaste(myRE.editor.clipboard, block, url, PasteType.NORMAL)).toBeNull();
    });

    it('creates a link inside one table cell', async () => {
        const myRE = bootMyRE('| foo bar | other |\n| --- | --- |\n| x | y |\n');
        const block = contentBlocks(myRE).find(block => block.text === 'foo bar')!;
        expect(await paste(myRE, block, 4, 7, 'https://home.com')).toContain('foo [bar](https://home.com)');
    });

    it('does not wrap a reference link', () => {
        const myRE = bootMyRE('[bar][ref]\n\n[ref]: https://old.com\n');
        const block = contentBlocks(myRE)[0];
        stubSelection(myRE, block, 1, 4);
        expect(getUrlPaste(myRE.editor.clipboard, block, 'https://home.com', PasteType.NORMAL)).toBeNull();
    });

    it('does not handle a table rectangle or cross-block selection', () => {
        const myRE = bootMyRE('foo bar\n\nother\n');
        const block = contentBlocks(myRE)[0];
        stubSelection(myRE, block, 4, 7);
        vi.spyOn(myRE.editor.selection.table, 'hasSelection', 'get').mockReturnValue(true);
        expect(getUrlPaste(myRE.editor.clipboard, block, 'https://home.com', PasteType.NORMAL)).toBeNull();
        vi.restoreAllMocks();
        const selection = myRE.editor.selection.getTextSelection()!;
        myRE.editor.selection.getTextSelection = () => ({
            ...selection,
            isSelectionInSameBlock: false,
        });
        expect(getUrlPaste(myRE.editor.clipboard, block, 'https://home.com', PasteType.NORMAL)).toBeNull();
    });

    it('plain-text paste still replaces the selection', async () => {
        const myRE = bootMyRE('foo bar foo\n');
        stubSelection(myRE, contentBlocks(myRE)[0], 4, 7);
        myRE.editor.clipboard.pasteType = PasteType.PASTE_AS_PLAIN_TEXT;
        await myRE.editor.clipboard.pasteHandler(pasteEvent('https://home.com'));
        await new Promise(r => setTimeout(r, 40));
        expect(myRE.getMarkdown()).toBe('foo https://home.com foo\n');
    });
});
