// @vitest-environment happy-dom

import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import type { TState } from '../state/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../myre';

// #5360: Promote / Demote Heading change the paragraph or heading that holds
// the caret. They used to act on the outermost block, so in a list or quote
// Promote replaced the whole list or quote with one heading, and Demote on a
// heading in a list item did nothing.

vi.mock('../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => Promise.resolve([]),
    search: () => [],
}));

const bootedMyREs: MyRE[] = [];
let hadVersion = false;
let originalVersion: string | undefined;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedMyREs.length)
        bootedMyREs.pop()!.destroy();
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown, texMathDollars: true, frontMatter: true } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedMyREs.push(myRE);
    return myRE;
}

function placeCaret(myRE: MyRE, text: string, offset = 0): void {
    let block: Content | null = myRE.editor.scrollPage!.firstContentInDescendant();
    while (block && block.text !== text)
        block = block.nextContentInContext() ?? null;
    if (!block)
        throw new Error(`no content ${JSON.stringify(text)}`);
    block.setCursor(offset, offset, true);
}

function treeState(myRE: MyRE): TState[] {
    const states: TState[] = [];
    myRE.editor.scrollPage!.forEach(block => states.push((block as Parent).getState()));
    return states;
}

function settledState(myRE: MyRE): TState[] {
    myRE.editor.transactions.flush();
    const state = myRE.editor.jsonState.getState();
    expect(state).toEqual(treeState(myRE));
    return state;
}

const heading = (level: number, text: string) => ({ name: 'atx-heading', meta: { level }, text: `${'#'.repeat(level)} ${text}` });
const paragraph = (text: string) => ({ name: 'paragraph', text });

describe('promote / demote heading act on the caret\'s paragraph or heading (#5360)', () => {
    it('promotes only the list item paragraph that holds the caret', () => {
        const myRE = bootMyRE('- item one\n- item two\n');
        placeCaret(myRE, 'item two', 4);

        myRE.updateParagraph('upgrade heading');

        const [list] = settledState(myRE) as Array<{ name: string; children: Array<{ children: unknown[] }> }>;
        expect(list.name).toBe('bullet-list');
        expect(list.children.map(item => item.children)).toEqual([[paragraph('item one')], [heading(6, 'item two')]]);
        expect(myRE.editor.selection.anchorBlock?.text).toBe('###### item two');
        expect(myRE.editor.selection.anchor?.offset).toBe(11);
    });

    it('demotes a heading inside a list item', () => {
        const myRE = bootMyRE('- item one\n- ## item two\n');
        placeCaret(myRE, '## item two');

        myRE.updateParagraph('degrade heading');

        const [list] = settledState(myRE) as Array<{ children: Array<{ children: unknown[] }> }>;
        expect(list.children.map(item => item.children)).toEqual([[paragraph('item one')], [heading(3, 'item two')]]);
    });

    it('promotes only the quote paragraph that holds the caret', () => {
        const myRE = bootMyRE('> quote line\n>\n> second\n');
        placeCaret(myRE, 'second');

        myRE.updateParagraph('upgrade heading');

        const [quote] = settledState(myRE) as Array<{ name: string; children: unknown[] }>;
        expect(quote.name).toBe('block-quote');
        expect(quote.children).toEqual([paragraph('quote line'), heading(6, 'second')]);
    });

    it('promotes a nested list item without touching the outer list', () => {
        const myRE = bootMyRE('1. one\n2. two\n   - nested\n');
        placeCaret(myRE, 'nested');

        myRE.updateParagraph('upgrade heading');

        const [list] = settledState(myRE) as Array<{ name: string; children: Array<{ children: Array<{ name: string; text?: string; children?: Array<{ children: unknown[] }> }> }> }>;
        expect(list.name).toBe('order-list');
        expect(list.children[0].children).toEqual([paragraph('one')]);
        const [secondParagraph, sublist] = list.children[1].children;
        expect(secondParagraph).toEqual(paragraph('two'));
        expect(sublist.children!.map(item => item.children)).toEqual([[heading(6, 'nested')]]);
    });

    it.each([
        { where: 'a table cell', markdown: '| a | b |\n| --- | --- |\n| 1 | 2 |\n', caret: '2' },
        { where: 'a code block', markdown: '```js\ncode\n```\n', caret: 'code' },
        { where: 'a math block', markdown: '$$\na+b\n$$\n', caret: 'a+b' },
        { where: 'front matter', markdown: '---\ntitle: x\n---\n\nbody\n', caret: 'title: x' },
    ])('leaves $where unchanged', ({ markdown, caret }) => {
        const myRE = bootMyRE(markdown);
        const before = settledState(myRE);
        placeCaret(myRE, caret);

        myRE.updateParagraph('upgrade heading');
        myRE.updateParagraph('degrade heading');

        expect(settledState(myRE)).toEqual(before);
    });

    it.each([
        { markdown: 'text\n', caret: 'text', type: 'upgrade heading', expected: [heading(6, 'text')] },
        { markdown: '## Two\n', caret: '## Two', type: 'upgrade heading', expected: [heading(1, 'Two')] },
        { markdown: '###### Six\n', caret: '###### Six', type: 'degrade heading', expected: [paragraph('Six')] },
    ])('still changes a top-level block: $type on $caret', ({ markdown, caret, type, expected }) => {
        const myRE = bootMyRE(markdown);
        placeCaret(myRE, caret);

        myRE.updateParagraph(type);

        expect(settledState(myRE)).toEqual(expected);
    });
});
