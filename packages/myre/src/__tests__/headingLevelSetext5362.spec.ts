// @vitest-environment happy-dom

import type Parent from '../block/base/parent';
import type { TState } from '../state/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../myre';

// #5362: Promote / Demote Heading take a setext heading's level from its
// state, so `Title` / `---` promotes to `# Title` and demotes to `### Title`.
// Its level used to count as 0, as for a paragraph.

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

function bootWithCaretInTitle(markdown: string, offset: number): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedMyREs.push(myRE);
    myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(offset, offset, true);
    return myRE;
}

function settledState(myRE: MyRE): TState[] {
    myRE.editor.transactions.flush();
    const state = myRE.editor.jsonState.getState();
    const tree: TState[] = [];
    myRE.editor.scrollPage!.forEach(block => tree.push((block as Parent).getState()));
    expect(state).toEqual(tree);
    return state;
}

const SETEXT_1 = 'Title\n===\n\nafter\n';
const SETEXT_2 = 'Title\n---\n\nafter\n';
const after = { name: 'paragraph', text: 'after' };

describe('promote / demote heading on a setext heading (#5362)', () => {
    it.each([
        { heading: 'level-2 setext', markdown: SETEXT_2, type: 'upgrade heading', level: 1 },
        { heading: 'level-2 setext', markdown: SETEXT_2, type: 'degrade heading', level: 3 },
        { heading: 'level-1 setext', markdown: SETEXT_1, type: 'degrade heading', level: 2 },
    ])('$type on a $heading heading gives level $level', ({ markdown, type, level }) => {
        const myRE = bootWithCaretInTitle(markdown, 2);

        myRE.updateParagraph(type);

        const title = `${'#'.repeat(level)} Title`;
        expect(settledState(myRE)).toEqual([{ name: 'atx-heading', meta: { level }, text: title }, after]);
        expect(myRE.editor.selection.anchorBlock?.text).toBe(title);
        expect(myRE.editor.selection.anchor?.offset).toBe(level + 3);
    });

    it('leaves a level-1 setext heading unchanged on promote', () => {
        const myRE = bootWithCaretInTitle(SETEXT_1, 2);
        const before = settledState(myRE);

        myRE.updateParagraph('upgrade heading');

        expect(settledState(myRE)).toEqual(before);
    });
});
