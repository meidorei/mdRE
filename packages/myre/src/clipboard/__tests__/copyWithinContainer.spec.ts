// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type { MyRE } from '../../myre';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../myre';
import { SelectionDirection } from '../../selection/types';

// Copying a multi-leaf selection that stays inside a single list or block-quote
// must truncate both boundary items to the caret, not carry whole items / the
// whole quote. Regression: `collectSameOutMostBlockState` pushed the whole
// block-quote and sliced list items by index without truncating their text.

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => null,
    search: () => [],
}));

const bootedHosts: HTMLElement[] = [];

beforeEach(() => {
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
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

function stubCrossSelection(
    myRE: MyRE,
    anchorBlock: Content,
    anchorOffset: number,
    focusBlock: Content,
    focusOffset: number,
    direction = SelectionDirection.FORWARD,
) {
    myRE.editor.selection.getTextSelection = () => ({
        anchor: { offset: anchorOffset, block: anchorBlock, path: anchorBlock.path },
        focus: { offset: focusOffset, block: focusBlock, path: focusBlock.path },
        isCollapsed: false,
        isSelectionInSameBlock: false,
        direction,

    });
}

describe('copy within a single list', () => {
    it('truncates both boundary items and keeps fully-selected middle items', () => {
        const myRE = bootMyRE('- one\n- two\n- three\n');
        const scrollPage = myRE.editor.scrollPage!;

        const oneContent = scrollPage.firstContentInDescendant()!;
        const threeContent = scrollPage.lastContentInDescendant()!;

        // after "o" in "one" to after "th" in "three"
        stubCrossSelection(myRE, oneContent, 1, threeContent, 2);

        const { text } = myRE.editor.clipboard.getClipboardData();

        expect(text).toBe('- ne\n- two\n- th\n');
    });
});

describe('copy within a single block-quote', () => {
    it('truncates both boundary paragraphs, not the whole quote', () => {
        const myRE = bootMyRE('> alpha\n>\n> beta\n');
        const scrollPage = myRE.editor.scrollPage!;

        const alphaContent = scrollPage.firstContentInDescendant()!;
        const betaContent = scrollPage.lastContentInDescendant()!;

        // after "al" in "alpha" to after "be" in "beta"
        stubCrossSelection(myRE, alphaContent, 2, betaContent, 2);

        const { text } = myRE.editor.clipboard.getClipboardData();

        expect(text).toBe('> pha\n>\n> be\n');
    });
});

describe('reverse container selection (#5753)', () => {
    it.each([
        '- alpha\n- beta\n',
        '* alpha\n* beta\n',
        '1. alpha\n2. beta\n',
        '- [ ] alpha\n- [x] beta\n',
        '- alpha\n  - nested\n- beta\n',
        '> alpha\n>\n> beta\n',
    ])('copies the same text and HTML in both directions: %s', (markdown) => {
        const myRE = bootMyRE(markdown);
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
        const last = myRE.editor.scrollPage!.lastContentInDescendant()!;

        stubCrossSelection(myRE, first, 0, last, last.text.length);
        const forward = myRE.editor.clipboard.getClipboardData();
        expect(forward.text).toBe(markdown);
        expect(forward.html).toContain('alpha');
        expect(forward.html).toContain('beta');

        stubCrossSelection(myRE, last, last.text.length, first, 0, SelectionDirection.BACKWARD);
        expect(myRE.editor.clipboard.getClipboardData()).toEqual(forward);
    });

    it('truncates reversed endpoints and preserves intervening items', () => {
        const myRE = bootMyRE('- one\n- two\n- three\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
        const last = myRE.editor.scrollPage!.lastContentInDescendant()!;

        stubCrossSelection(myRE, last, 2, first, 1, SelectionDirection.BACKWARD);

        expect(myRE.editor.clipboard.getClipboardData().text).toBe('- ne\n- two\n- th\n');
    });
});

describe('reverse selection across outermost blocks', () => {
    it('copies partial endpoints and the intervening list in document order', () => {
        const myRE = bootMyRE('alpha\n\n- middle\n\nbeta\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
        const last = myRE.editor.scrollPage!.lastContentInDescendant()!;

        stubCrossSelection(myRE, last, 2, first, 2, SelectionDirection.BACKWARD);

        expect(myRE.editor.clipboard.getClipboardData().text).toBe('pha\n\n- middle\n\nbe\n');
    });
});
