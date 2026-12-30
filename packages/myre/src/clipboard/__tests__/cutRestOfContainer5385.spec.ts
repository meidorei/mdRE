// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type Parent from '../../block/base/parent';
import type { MyRE } from '../../myre';
import type { TState } from '../../state/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../myre';
import { SelectionDirection } from '../../selection/types';

// #5385: a cross-block cut that starts inside a list or quote removed the
// blocks between the two ends and the end side, but kept the selected blocks
// after the start inside its own list item, list or quote.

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
    while (block && !(block.blockName === blockName && block.text === text))
        block = block.nextContentInContext() ?? null;
    if (!block)
        throw new Error(`no ${blockName} with text ${JSON.stringify(text)}`);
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

// The json state matches the block tree, and serializes to `markdown`.
function expectDocument(myRE: MyRE, markdown: string): void {
    myRE.editor.transactions.flush();
    const tree: TState[] = [];
    myRE.editor.scrollPage!.forEach(block => tree.push((block as Parent).getState()));
    expect(myRE.editor.jsonState.getState()).toEqual(tree);
    expect(myRE.getMarkdown()).toBe(markdown);
}

const paragraph = (myRE: MyRE, text: string) => findContent(myRE, 'paragraph.content', text);

describe('cross-block cut starting inside a list or quote (#5385)', () => {
    it('removes the rest of the list when the cut ends after it', () => {
        const myRE = bootMyRE('- a\n- b\n- c\n\ntail\n');

        cut(myRE, paragraph(myRE, 'a'), 1, paragraph(myRE, 'tail'), 1);

        expectDocument(myRE, '- aail\n');
    });

    it('removes the rest of a quote', () => {
        const myRE = bootMyRE('> a\n>\n> b\n\ntail\n');

        cut(myRE, paragraph(myRE, 'a'), 1, paragraph(myRE, 'tail'), 1);

        expectDocument(myRE, '> aail\n');
    });

    it('removes the rest of every list the start is nested in', () => {
        const myRE = bootMyRE('- a\n  - x\n  - y\n- b\n\ntail\n');

        cut(myRE, paragraph(myRE, 'x'), 1, paragraph(myRE, 'tail'), 1);

        expectDocument(myRE, '- a\n  - xail\n');
    });

    it('removes the blocks after the start inside its list item, code blocks included', () => {
        const myRE = bootMyRE('- a\n\n  more\n\n  ```js\n  code\n  ```\n\n- b\n\ntail\n');

        cut(myRE, paragraph(myRE, 'a'), 1, paragraph(myRE, 'tail'), 1);

        expectDocument(myRE, '- aail\n');
    });

    it('removes a sub-list the cut passes over inside one list', () => {
        const myRE = bootMyRE('- a\n  - nested\n- c\n');

        cut(myRE, paragraph(myRE, 'a'), 1, paragraph(myRE, 'c'), 1);

        expectDocument(myRE, '- a\n');
    });

    it('removes the rest of the list when the cut ends in another list', () => {
        const myRE = bootMyRE('- a\n- b\n\n1. x\n2. y\n');

        cut(myRE, paragraph(myRE, 'a'), 1, paragraph(myRE, 'x'), 1);

        expectDocument(myRE, '- a\n1. y\n');
    });

    it('removes the rest of the list after a cut from a nested language line (#918)', () => {
        const myRE = bootMyRE('- a\n\n  ```js\n  code\n  ```\n\n  more\n\n- b\n\ntail\n');

        cut(myRE, findContent(myRE, 'language-input', 'js'), 1, paragraph(myRE, 'tail'), 1);

        expectDocument(myRE, '- a\n\n  jail\n');
    });
});
