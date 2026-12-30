// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type Parent from '../../block/base/parent';
import type { MyRE } from '../../myre';
import type { TState } from '../../state/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../myre';
import { SelectionDirection } from '../../selection/types';

// #4903 / #5148: a cross-block cut (paste, typing or Backspace over the
// selection) that ends inside a code, math or html block nested in a list item
// or quote, with more content after that block in the same container, must
// remove the block once. The json state then still matches the block tree and
// its flush does not throw.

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
    const myRE = new MyREClass(host, { markdown, texMathDollars: true } as ConstructorParameters<typeof MyREClass>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function findContent(myRE: MyRE, blockName: string): Content {
    let block: Content | null = myRE.editor.scrollPage!.firstContentInDescendant();
    while (block && block.blockName !== blockName)
        block = block.nextContentInContext() ?? null;
    if (!block)
        throw new Error(`no ${blockName} in the document`);
    return block;
}

function treeState(myRE: MyRE): TState[] {
    const states: TState[] = [];
    myRE.editor.scrollPage!.forEach(block => states.push((block as Parent).getState()));
    return states;
}

function stubSelection(myRE: MyRE, anchor: Content, anchorOffset: number, focus: Content, focusOffset: number) {
    const anchorPath = anchor.path;
    const focusPath = focus.path;
    myRE.editor.selection.getTextSelection = () => ({
        anchor: { offset: anchorOffset, block: anchor, path: anchorPath },
        focus: { offset: focusOffset, block: focus, path: focusPath },
        isCollapsed: false,
        isSelectionInSameBlock: false,
        direction: SelectionDirection.FORWARD,

    });
}

describe('cross-block cut into a nested code, math or html block (#4903, #5148)', () => {
    it.each([
        {
            kind: 'code block in a list item',
            markdown: 'intro\n\n- item\n\n  ```js\n  code\n  ```\n\n  tail\n',
            codeOffset: 2,
            expected: 'inde\n\n- tail\n',
        },
        {
            kind: 'math block in a quote',
            markdown: 'intro\n\n> quote\n>\n> $$\n> a+b\n> $$\n>\n> tail\n',
            codeOffset: 1,
            expected: 'in+b\n\n> tail\n',
        },
        {
            kind: 'html block in a list item',
            markdown: 'intro\n\n- item\n\n  <div>\n  hi\n  </div>\n\n  tail\n',
            codeOffset: 5,
            expected: 'in\nhi\n</div>\n\n- tail\n',
        },
    ])('removes the $kind once and keeps what follows it', ({ markdown, codeOffset, expected }) => {
        const myRE = bootMyRE(markdown);
        stubSelection(myRE, findContent(myRE, 'paragraph.content'), 2, findContent(myRE, 'codeblock.content'), codeOffset);

        myRE.editor.clipboard.cutHandler();

        expect(() => myRE.editor.transactions.flush()).not.toThrow();
        expect(myRE.editor.jsonState.getState()).toEqual(treeState(myRE));
        expect(myRE.getMarkdown()).toBe(expected);
    });
});
