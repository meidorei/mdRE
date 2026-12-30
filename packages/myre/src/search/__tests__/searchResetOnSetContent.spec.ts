// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../../myre';

// Tab switches must discard matches pointing to the previous document’s detached blocks (#1932).

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    document.getSelection()?.removeAllRanges();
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

describe('search resets when the document content is replaced (#1932)', () => {
    it('clears stale matches/index/value on setContent', () => {
        const myRE = bootMyRE('foo foo foo\n');
        const search = myRE.editor.searchModule;
        search.search('foo');
        expect(search.matches.length).toBe(3);
        expect(search.value).toBe('foo');

        myRE.editor.setContent('bar baz\n');

        expect(search.matches).toEqual([]);
        expect(search.index).toBe(-1);
        expect(search.value).toBe('');
    });

    it('find next after a tab switch is a no-op (no stale matches to act on)', () => {
        const myRE = bootMyRE('foo foo\n');
        const search = myRE.editor.searchModule;
        search.search('foo');
        expect(search.matches.length).toBe(2);

        myRE.editor.setContent('unrelated content\n');

        expect(() => search.find('next')).not.toThrow();
        expect(search.matches).toEqual([]);
        expect(search.index).toBe(-1);
    });

    it('a fresh search after setContent finds matches in the new document', () => {
        const myRE = bootMyRE('foo\n');
        const search = myRE.editor.searchModule;
        search.search('foo');

        myRE.editor.setContent('foo foo\n');
        search.search('foo');

        expect(search.matches.length).toBe(2);
        expect(search.matches.every(m => m.block.parent !== null)).toBe(true);
    });
});
