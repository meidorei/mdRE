// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type { MyRE } from '../../myre';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../myre';
import { SelectionDirection } from '../../selection/types';

// A cross-block copy/cut whose endpoint lands partway inside a trailing
// block-quote must carry only the selected head of the quote, not the whole
// quote. Regression: `appendPartialState` pushed the entire block-quote state
// for any block-quote endpoint, ignoring the caret offset — so selecting up to
// "gam|" inside `> gamma` copied the whole `> gamma`.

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
) {
    myRE.editor.selection.getTextSelection = () => ({
        anchor: { offset: anchorOffset, block: anchorBlock, path: anchorBlock.path },
        focus: { offset: focusOffset, block: focusBlock, path: focusBlock.path },
        isCollapsed: false,
        isSelectionInSameBlock: false,
        direction: SelectionDirection.FORWARD,

    });
}

describe('cross-block copy into a trailing block-quote', () => {
    it('copies only the selected head of the quote, not the whole quote', () => {
        const myRE = bootMyRE('alpha\n\n- one\n- two\n\n> gamma\n');
        const scrollPage = myRE.editor.scrollPage!;

        const alphaContent = scrollPage.firstContentInDescendant()!;
        const gammaContent = scrollPage.lastContentInDescendant()!;

        // anchor after "al" in alpha, focus after "gam" inside the quote
        stubCrossSelection(myRE, alphaContent, 2, gammaContent, 3);

        const { text } = myRE.editor.clipboard.getClipboardData();

        expect(text).toBe('pha\n\n- one\n- two\n\n> gam\n');
    });

    it('copies the selected tail of a leading block-quote, not the whole quote', () => {
        const myRE = bootMyRE('> alpha\n\n- one\n- two\n\ngamma\n');
        const scrollPage = myRE.editor.scrollPage!;

        const alphaContent = scrollPage.firstContentInDescendant()!;
        const gammaContent = scrollPage.lastContentInDescendant()!;

        // anchor after "al" inside the leading quote, focus after "gam" in gamma
        stubCrossSelection(myRE, alphaContent, 2, gammaContent, 3);

        const { text } = myRE.editor.clipboard.getClipboardData();

        expect(text).toBe('> pha\n\n- one\n- two\n\ngam\n');
    });
});
