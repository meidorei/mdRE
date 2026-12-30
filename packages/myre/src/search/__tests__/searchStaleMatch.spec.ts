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

describe('search with matches whose blocks left the document (#5163)', () => {
    it('closing the search with selectHighlight skips a detached active match', () => {
        const myRE = bootMyRE('# foo\n\nbar\n');
        const search = myRE.editor.searchModule;
        search.search('foo');
        expect(search.matches.length).toBe(1);

        search.matches[0].block.parent!.remove();

        expect(() => search.search('', { selectHighlight: true })).not.toThrow();
        expect(search.matches).toEqual([]);
    });
});
