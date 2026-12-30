// @vitest-environment happy-dom

import type Parent from '../block/base/parent';
import type { TState } from '../state/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../myre';

// #5366: an ATX heading is one line, so turning a block whose text has line
// breaks into one joins the lines with a space. The heading used to keep the
// newlines, and saving wrote only its first line.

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

function bootWithCaretInFirstBlock(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedMyREs.push(myRE);
    myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(3, 3, true);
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

describe('turning a multi-line block into an ATX heading keeps every line (#5366)', () => {
    it.each([
        { block: 'a paragraph with a line break', markdown: 'Line one\nline two\n\nafter\n', type: 'heading 1', expected: '# Line one line two' },
        { block: 'a paragraph with a line break', markdown: 'Line one\nline two\n\nafter\n', type: 'upgrade heading', expected: '###### Line one line two' },
        { block: 'a two-line setext heading', markdown: 'Line one\nline two\n---\n\nafter\n', type: 'upgrade heading', expected: '# Line one line two' },
        { block: 'a three-line paragraph', markdown: 'one\ntwo\nthree\n\nafter\n', type: 'heading 3', expected: '### one two three' },
    ])('$type on $block', ({ markdown, type, expected }) => {
        const myRE = bootWithCaretInFirstBlock(markdown);

        myRE.updateParagraph(type);

        const [heading] = settledState(myRE) as Array<{ name: string; text: string }>;
        expect(heading.name).toBe('atx-heading');
        expect(heading.text).toBe(expected);
        expect(myRE.getMarkdown()).toBe(`${expected}\n\nafter\n`);
    });
});
