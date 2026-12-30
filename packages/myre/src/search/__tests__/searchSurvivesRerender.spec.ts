// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../../myre';

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length) {
        const host = bootedHosts.pop()!;
        host.remove();
    }
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function highlightCount(myRE: MyRE): number {
    return myRE.domNode.querySelectorAll('span.mu-highlight').length;
}

function selectionCount(myRE: MyRE): number {
    return myRE.domNode.querySelectorAll('span.mu-selection').length;
}

describe('search highlight survives a full re-render (#5651)', () => {
    it('keeps a word search highlighted across setOptions(..., true)', () => {
        const myRE = bootMyRE('line one\nline two\nline three\n');
        const search = myRE.editor.searchModule;
        search.search('line');
        expect(search.matches.length).toBe(3);
        expect(highlightCount(myRE)).toBe(1);
        expect(selectionCount(myRE)).toBe(2);

        myRE.setOptions({ softNewlineAsSpace: true }, true);

        expect(search.matches.length).toBe(3);
        expect(highlightCount(myRE)).toBe(1);
        expect(selectionCount(myRE)).toBe(2);
    });

    it('re-highlights the rebuilt blocks, not the discarded ones', () => {
        const myRE = bootMyRE('line one\nline two\nline three\n');
        const search = myRE.editor.searchModule;
        search.search('line');
        const before = search.matches[0].block;

        myRE.setOptions({ softNewlineAsSpace: true }, true);

        expect(search.matches[0].block).not.toBe(before);
        expect(search.matches[0].block.domNode?.isConnected).toBe(true);
    });

    it('keeps the active match index across the re-render', () => {
        const myRE = bootMyRE('line one\n\nline two\n\nline three\n');
        const search = myRE.editor.searchModule;
        search.search('line', { selectHighlight: true });
        search.find('next');
        expect(search.index).toBe(1);

        myRE.setOptions({ softNewlineAsSpace: true }, true);

        expect(search.index).toBe(1);
        expect(search.matches[search.index].block.text).toBe('line two');
        expect(highlightCount(myRE)).toBe(1);
        expect(selectionCount(myRE)).toBe(2);
    });

    it('does not resurrect a find bar that was closed (empty query)', () => {
        const myRE = bootMyRE('line one\nline two\n');
        const search = myRE.editor.searchModule;
        search.search('line');
        search.search('');

        myRE.setOptions({ softNewlineAsSpace: true }, true);

        expect(search.matches.length).toBe(0);
        expect(highlightCount(myRE)).toBe(0);
        expect(selectionCount(myRE)).toBe(0);
    });

    it('restores the caret into a block that also holds a match', () => {
        const myRE = bootMyRE('line one\n\nline two\n\nline three\n');
        const search = myRE.editor.searchModule;
        search.search('line');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
        first.setCursor(2, 2);

        myRE.setOptions({ softNewlineAsSpace: true }, true);

        expect(myRE.editor.selection.anchorBlock?.text).toBe('line one');
        expect(myRE.editor.selection.anchor?.offset).toBe(2);
        expect(document.getSelection()?.anchorOffset).toBe(2);
    });
});

// Toggling the parse-affecting `multilineBlockquote` stops `>>>` being text, so
// it changes the result set of an open search.
describe('search refresh after a parse-affecting toggle', () => {
    it('drops the active index when the parse removed every match', () => {
        const myRE = bootMyRE('>>>\nquote\n>>>\n');
        const search = myRE.editor.searchModule;
        search.search('>>>');
        expect(search.matches.length).toBe(2);
        expect(search.index).toBe(0);

        myRE.setOptions({ multilineBlockquote: true }, true);

        expect(search.matches.length).toBe(0);
        expect(search.index).toBe(-1);
        expect(highlightCount(myRE)).toBe(0);
    });

    it('clamps an active index the new parse no longer has', () => {
        const myRE = bootMyRE('>>>\nquote\n>>>\n\nplain >>> here\n');
        const search = myRE.editor.searchModule;
        search.search('>>>', { selectHighlight: true });
        expect(search.matches.length).toBe(3);
        search.find('next');
        search.find('next');
        expect(search.index).toBe(2);

        myRE.setOptions({ multilineBlockquote: true }, true);

        expect(search.matches.length).toBe(1);
        expect(search.index).toBe(0);
        expect(highlightCount(myRE)).toBe(1);
    });

    it('notifies consumers with the refreshed result', () => {
        const myRE = bootMyRE('>>>\nquote\n>>>\n');
        const search = myRE.editor.searchModule;
        search.search('>>>');

        const refreshed: unknown[] = [];
        myRE.on('search-refreshed', payload => refreshed.push(payload));

        myRE.setOptions({ multilineBlockquote: true }, true);

        expect(refreshed).toHaveLength(1);
        expect(refreshed[0]).toBe(search);
        expect(search.value).toBe('>>>');
    });
});
