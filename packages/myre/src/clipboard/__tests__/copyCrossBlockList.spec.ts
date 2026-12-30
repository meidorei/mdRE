// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type { MyRE } from '../../myre';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../myre';
import { SelectionDirection } from '../../selection/types';

// A cross-block copy/cut whose endpoint lands partway inside a list item must
// carry only the selected portion of that item, not the whole item. Regression:
// the list branch of `appendPartialState` sliced list items by index but never
// truncated the boundary item's text — so selecting up to "ba|" in `- bar`
// copied the whole `- bar`.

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

describe('cross-block copy into a trailing list', () => {
    it('copies only the selected head of the last list item, not the whole item', () => {
        const myRE = bootMyRE('foo\n\n- bar\n');
        const scrollPage = myRE.editor.scrollPage!;

        const fooContent = scrollPage.firstContentInDescendant()!;
        const barContent = scrollPage.lastContentInDescendant()!;

        // anchor after "f" in foo, focus after "ba" inside the list item
        stubCrossSelection(myRE, fooContent, 1, barContent, 2);

        const { text } = myRE.editor.clipboard.getClipboardData();

        expect(text).toBe('oo\n\n- ba\n');
    });

    it('preserves earlier fully-selected items and truncates only the boundary item', () => {
        const myRE = bootMyRE('foo\n\n- one\n- two\n');
        const scrollPage = myRE.editor.scrollPage!;

        const fooContent = scrollPage.firstContentInDescendant()!;
        const twoContent = scrollPage.lastContentInDescendant()!;

        // anchor after "f" in foo, focus after "t" inside the second item
        stubCrossSelection(myRE, fooContent, 1, twoContent, 1);

        const { text } = myRE.editor.clipboard.getClipboardData();

        expect(text).toBe('oo\n\n- one\n- t\n');
    });
});

describe('cross-block copy out of a leading list', () => {
    it('copies the selected tail of the first list item', () => {
        const myRE = bootMyRE('- bar\n\nfoo\n');
        const scrollPage = myRE.editor.scrollPage!;

        const barContent = scrollPage.firstContentInDescendant()!;
        const fooContent = scrollPage.lastContentInDescendant()!;

        // anchor after "ba" inside the list item, focus after "f" in foo
        stubCrossSelection(myRE, barContent, 2, fooContent, 1);

        const { text } = myRE.editor.clipboard.getClipboardData();

        expect(text).toBe('- r\n\nf\n');
    });
});
