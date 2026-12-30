// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type Parent from '../../block/base/parent';
import type { MyRE } from '../../myre';
import type { TState } from '../../state/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../myre';
import { SelectionDirection } from '../../selection/types';

// #5371: a cross-block cut that ends inside a code block's language line
// keeps that code block and its language input; only the selected start of
// the language goes. The rest of the language used to be merged into the
// start block (duplicating it) and the language input node was dropped.

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => Promise.resolve([]),
    search: () => [],
}));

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

function findContent(myRE: MyRE, blockName: string, text: string, nth = 0): Content {
    const block = contentBlocks(myRE).filter(b => b.blockName === blockName && b.text.includes(text))[nth];
    if (!block)
        throw new Error(`no ${blockName} containing ${JSON.stringify(text)}`);
    return block;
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

function settledState(myRE: MyRE): TState[] {
    myRE.editor.transactions.flush();
    const state = myRE.editor.jsonState.getState();
    const tree: TState[] = [];
    myRE.editor.scrollPage!.forEach(block => tree.push((block as Parent).getState()));
    expect(state).toEqual(tree);
    return state;
}

function expectLanguageInputs(myRE: MyRE, languages: string[]): void {
    const inputs = contentBlocks(myRE).filter(b => b.blockName === 'language-input');
    expect(inputs.map(input => input.text)).toEqual(languages);
    const codeBlocks = contentBlocks(myRE).filter(b => b.blockName === 'codeblock.content').map(code => code.parent!.parent!);
    expect(codeBlocks.map(codeBlock => (codeBlock as Parent).firstContentInDescendant()?.blockName)).toEqual(languages.map(() => 'language-input'));
}

const paragraph = (text: string) => ({ name: 'paragraph', text });
const codeBlock = (lang: string, text: string) => ({ name: 'code-block', meta: { type: 'fenced', lang, fenceChar: '`' }, text });

describe('cross-block cut ending in a code block\'s language line (#5371)', () => {
    it('trims the selected start of the language and keeps the code block', () => {
        const myRE = bootMyRE('Intro paragraph\n\n```js\ncode\n```\n\nOutro\n');

        cut(myRE, findContent(myRE, 'paragraph.content', 'Intro'), 3, findContent(myRE, 'language-input', 'js'), 1);

        expect(settledState(myRE)).toEqual([paragraph('Int'), codeBlock('s', 'code'), paragraph('Outro')]);
        expectLanguageInputs(myRE, ['s']);
    });

    it('removes the blocks before a nested code block and keeps its language', () => {
        const myRE = bootMyRE('intro\n\n- item\n\n  ```js\n  code\n  ```\n\n  tail\n');

        cut(myRE, findContent(myRE, 'paragraph.content', 'intro'), 2, findContent(myRE, 'language-input', 'js'), 0);

        const [first, list] = settledState(myRE) as [unknown, { name: string; children: Array<{ children: unknown[] }> }];
        expect(first).toEqual(paragraph('in'));
        expect(list.name).toBe('bullet-list');
        expect(list.children.map(item => item.children)).toEqual([[codeBlock('js', 'code'), paragraph('tail')]]);
        expectLanguageInputs(myRE, ['js']);
    });

    it('clears the language when the whole language line is selected', () => {
        const myRE = bootMyRE('Intro\n\n```js\ncode\n```\n');

        cut(myRE, findContent(myRE, 'paragraph.content', 'Intro'), 5, findContent(myRE, 'language-input', 'js'), 2);

        expect(settledState(myRE)).toEqual([paragraph('Intro'), codeBlock('', 'code')]);
        expectLanguageInputs(myRE, ['']);
    });

    it('from one language line into another: collapses the first code block and keeps the second', () => {
        const myRE = bootMyRE('```js\na\n```\n\nmid\n\n```py\nb\n```\n');

        cut(myRE, findContent(myRE, 'language-input', 'js'), 1, findContent(myRE, 'language-input', 'py'), 1);

        expect(settledState(myRE)).toEqual([paragraph('j'), codeBlock('y', 'b')]);
        expectLanguageInputs(myRE, ['y']);
    });
});
