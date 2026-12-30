// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type Parent from '../../block/base/parent';
import type { MyRE } from '../../myre';
import type { TState } from '../../state/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../myre';
import { SelectionDirection } from '../../selection/types';

// #5368: a cut that starts in the language line of a code block nested in a
// list item or quote collapses that code block into a paragraph, as #918 does
// at the top level. It used to replace the whole list or quote.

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

function findContent(myRE: MyRE, blockName: string, text: string): Content {
    let block: Content | null = myRE.editor.scrollPage!.firstContentInDescendant();
    while (block && !(block.blockName === blockName && block.text.includes(text)))
        block = block.nextContentInContext() ?? null;
    if (!block)
        throw new Error(`no ${blockName} containing ${JSON.stringify(text)}`);
    return block;
}

function cutFromLanguageInput(myRE: MyRE, languageOffset: number, end: { blockName: string; text: string; offset: number }): void {
    const anchor = findContent(myRE, 'language-input', '');
    const focus = findContent(myRE, end.blockName, end.text);
    const anchorPath = anchor.path;
    const focusPath = focus.path;
    myRE.editor.selection.getTextSelection = () => ({
        anchor: { offset: languageOffset, block: anchor, path: anchorPath },
        focus: { offset: end.offset, block: focus, path: focusPath },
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

const paragraph = (text: string) => ({ name: 'paragraph', text });

describe('cut from the language line of a nested code block (#5368)', () => {
    it('keeps the list when the cut ends in the same code block', () => {
        const myRE = bootMyRE('- item one\n\n  ```js\n  const a = 1\n  ```\n\n- item two\n');

        cutFromLanguageInput(myRE, 1, { blockName: 'codeblock.content', text: 'const', offset: 3 });

        const [list] = settledState(myRE) as Array<{ name: string; children: Array<{ children: unknown[] }> }>;
        expect(list.name).toBe('bullet-list');
        expect(list.children.map(item => item.children)).toEqual([
            [paragraph('item one'), paragraph('jst a = 1')],
            [paragraph('item two')],
        ]);
    });

    it('keeps the quote when the cut ends in the same code block', () => {
        const myRE = bootMyRE('> quote\n>\n> ```js\n> code\n> ```\n>\n> tail\n');

        cutFromLanguageInput(myRE, 0, { blockName: 'codeblock.content', text: 'code', offset: 2 });

        expect(settledState(myRE)).toEqual([
            { name: 'block-quote', children: [paragraph('quote'), paragraph('de'), paragraph('tail')] },
        ]);
    });

    it('keeps the content before the code block when the cut ends after the list', () => {
        const myRE = bootMyRE('- item one\n\n  ```js\n  const a = 1\n  ```\n\n- item two\n\nafter\n');

        cutFromLanguageInput(myRE, 1, { blockName: 'paragraph.content', text: 'after', offset: 2 });

        const [list] = settledState(myRE) as Array<{ name: string; children: Array<{ children: unknown[] }> }>;
        expect(list.name).toBe('bullet-list');
        expect(list.children[0].children).toEqual([paragraph('item one'), paragraph('jter')]);
    });

    it('still collapses a top-level code block into a paragraph', () => {
        const myRE = bootMyRE('before\n\n```js\nconst a = 1\n```\n\nafter\n');

        cutFromLanguageInput(myRE, 1, { blockName: 'codeblock.content', text: 'const', offset: 3 });

        expect(settledState(myRE)).toEqual([paragraph('before'), paragraph('jst a = 1'), paragraph('after')]);
    });
});
