// @vitest-environment happy-dom

import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import type { TState } from '../state/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../myre';

// #4944 / #5012 / #5046 ("Cannot use numerical key for object container"): the
// paragraph commands resolved "the block at the cursor" as the caret leaf's
// parent. Inside a table cell that is the cell, inside a code, math, html,
// diagram or front matter block it is the inner code node, so a new block was
// inserted into a table row or into the code block and the json flush threw.
// Like muyajs, a table or code-like block is the block at the cursor there: a
// paragraph or table is inserted around it, and it is never converted.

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

function placeCaret(myRE: MyRE, blockName: string, text: string): Content {
    let block: Content | null = myRE.editor.scrollPage!.firstContentInDescendant();
    while (block && !(block.blockName === blockName && block.text === text))
        block = block.nextContentInContext() ?? null;
    if (!block)
        throw new Error(`no ${blockName} with text ${JSON.stringify(text)}`);
    block.setCursor(0, 0, true);
    return block;
}

function treeState(myRE: MyRE): TState[] {
    const states: TState[] = [];
    myRE.editor.scrollPage!.forEach(block => states.push((block as Parent).getState()));
    return states;
}

function settle(myRE: MyRE): TState[] {
    expect(() => myRE.editor.transactions.flush()).not.toThrow();
    const state = myRE.editor.jsonState.getState();
    expect(state).toEqual(treeState(myRE));
    return state;
}

const TABLE = '| a | b |\n| --- | --- |\n|  | 2 |\n';
const CODE = '```js\ncode\n```\n';

describe('paragraph commands with the caret in a table or code-like block (#4944)', () => {
    it.each([
        { where: 'a table cell', markdown: TABLE, blockName: 'table.cell.content', text: '2', type: 'heading 1' },
        { where: 'an empty table cell', markdown: TABLE, blockName: 'table.cell.content', text: '', type: 'pre' },
        { where: 'a table cell', markdown: TABLE, blockName: 'table.cell.content', text: 'a', type: 'paragraph' },
        { where: 'code', markdown: CODE, blockName: 'codeblock.content', text: 'code', type: 'heading 1' },
        { where: 'code', markdown: CODE, blockName: 'codeblock.content', text: 'code', type: 'paragraph' },
        { where: 'an empty language input', markdown: '```\ncode\n```\n', blockName: 'language-input', text: '', type: 'heading 1' },
        { where: 'a math block', markdown: '$$\na+b\n$$\n', blockName: 'codeblock.content', text: 'a+b', type: 'ul-bullet' },
        { where: 'an html block', markdown: '<div>\nhi\n</div>\n', blockName: 'codeblock.content', text: '<div>\nhi\n</div>', type: 'hr' },
    ])('converting from $where to $type leaves the document unchanged', ({ markdown, blockName, text, type }) => {
        const myRE = bootMyRE(markdown);
        const before = settle(myRE);
        placeCaret(myRE, blockName, text);

        myRE.updateParagraph(type);

        expect(settle(myRE)).toEqual(before);
    });

    it('inserts a paragraph after the table, not into its row', () => {
        const myRE = bootMyRE(TABLE);
        placeCaret(myRE, 'table.cell.content', '2');

        myRE.insertParagraph('after');

        expect(settle(myRE).map(block => block.name)).toEqual(['table', 'paragraph']);
    });

    it('inserts a paragraph before the code block, not into it', () => {
        const myRE = bootMyRE(CODE);
        placeCaret(myRE, 'codeblock.content', 'code');

        myRE.insertParagraph('before');

        expect(settle(myRE).map(block => block.name)).toEqual(['paragraph', 'code-block']);
    });

    it('never inserts a paragraph before front matter', () => {
        const myRE = bootMyRE('---\ntitle: x\n---\n\nbody\n');
        placeCaret(myRE, 'codeblock.content', 'title: x');

        myRE.insertParagraph('before');
        expect(settle(myRE).map(block => block.name)).toEqual(['frontmatter', 'paragraph']);

        myRE.insertParagraph('after');
        expect(settle(myRE).map(block => block.name)).toEqual(['frontmatter', 'paragraph', 'paragraph']);
    });

    it.each([
        { where: 'a table whose first cell is empty', markdown: '|  | b |\n| --- | --- |\n| 1 | 2 |\n', blockName: 'table.cell.content', text: '1', kept: 'table' },
        { where: 'a code block without a language', markdown: '```\ncode\n```\n', blockName: 'codeblock.content', text: 'code', kept: 'code-block' },
    ])('creates a table after $where and keeps it', ({ markdown, blockName, text, kept }) => {
        const myRE = bootMyRE(markdown);
        placeCaret(myRE, blockName, text);

        myRE.createTable({ rows: 2, columns: 2 });

        expect(settle(myRE).map(block => block.name)).toEqual([kept, 'table']);
    });
});
