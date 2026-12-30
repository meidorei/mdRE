// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type { MyRE } from '../../myre';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../myre';
import { SelectionDirection } from '../../selection/types';

// #918: a cross-block cut whose selection starts inside a code fence's
// language-input line must collapse the start code block to a paragraph
// holding the merged text, rather than corrupting the code block (the old
// path spliced the merged text into the language identifier and left an
// inconsistent block tree).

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
    const out: Content[] = [];
    let c: Content | null = myRE.editor.scrollPage!.firstContentInDescendant();
    while (c) {
        out.push(c);
        c = c.nextContentInContext() ?? null;
    }
    return out;
}

function stubSelection(myRE: MyRE, a: Content, aOff: number, f: Content, fOff: number) {
    // Capture paths eagerly — the cut detaches the start code block, and a
    // re-entrant getSelection would otherwise read a null parent off it.
    const aPath = a.path;
    const fPath = f.path;
    myRE.editor.selection.getTextSelection = () => ({
        anchor: { offset: aOff, block: a, path: aPath },
        focus: { offset: fOff, block: f, path: fPath },
        isCollapsed: false,
        isSelectionInSameBlock: a === f,
        direction: SelectionDirection.FORWARD,

    });
}

async function cutAndRead(myRE: MyRE): Promise<string> {
    myRE.editor.clipboard.cutHandler();
    await new Promise(r => setTimeout(r, 40));
    return myRE.getMarkdown();
}

describe('track C — cross-block cut starting in a code fence language line (#918)', () => {
    it('collapses the code block to a paragraph holding the merged text', async () => {
        const myRE = bootMyRE('```js\nconst x = 1\n```\n\nhello world\n');
        const blocks = contentBlocks(myRE);
        const langInput = blocks.find(b => b.blockName === 'language-input')!;
        const para = blocks[blocks.length - 1];
        // 'js'@1 -> 'j' merged with 'hello world'@5 -> ' world'.
        stubSelection(myRE, langInput, 1, para, 5);
        expect(await cutAndRead(myRE)).toBe('j world\n');
    });
});
