// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type { MyRE } from '../../myre';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../myre';
import { SelectionDirection } from '../../selection/types';

// muyajs `cutHandler` runs `checkInlineUpdate` after a cut so the start block's
// type tracks its new text: cutting away a heading's `# ` marker demotes it to a
// paragraph, and cutting text so a paragraph starts with `# ` promotes it.

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => null,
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

function firstContent(myRE: MyRE): Content {
    return myRE.editor.scrollPage!.firstContentInDescendant()!;
}

function stubSameBlockSelection(myRE: MyRE, block: Content, start: number, end: number) {
    // Capture `path` eagerly: the cut triggers a block-type conversion that
    // detaches `block`, and a re-entrant `getSelection` would otherwise read a
    // null parent off the stale node.
    const path = block.path;
    myRE.editor.selection.getTextSelection = () => ({
        anchor: { offset: start, block, path },
        focus: { offset: end, block, path },
        isCollapsed: false,
        isSelectionInSameBlock: true,
        direction: SelectionDirection.FORWARD,

    });
}

async function cut(myRE: MyRE): Promise<void> {
    myRE.editor.clipboard.cutHandler();
    await new Promise(r => setTimeout(r, 40));
}

describe('track C — same-block cut re-evaluates block type', () => {
    it('cutting the "## " marker from a heading demotes it to a paragraph', async () => {
        const myRE = bootMyRE('## Heading\n');
        const block = firstContent(myRE);
        stubSameBlockSelection(myRE, block, 0, 3); // select "## "
        await cut(myRE);

        expect(myRE.editor.scrollPage!.firstChild!.blockName).toBe('paragraph');
        expect(myRE.getMarkdown()).toBe('Heading\n');
    });

    it('cutting text so a paragraph starts with "# " promotes it to a heading', async () => {
        const myRE = bootMyRE('a# title\n');
        const block = firstContent(myRE);
        stubSameBlockSelection(myRE, block, 0, 1); // select "a"
        await cut(myRE);

        expect(myRE.editor.scrollPage!.firstChild!.blockName).toBe('atx-heading');
        expect(myRE.getMarkdown()).toBe('# title\n');
    });
});
