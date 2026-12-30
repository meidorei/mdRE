// @vitest-environment happy-dom

import type { MyRE as MyREType } from '../../myre';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../../myre';

// #3548 — a CommonMark autolink's href is the literal source between `< >`,
// which the author already percent-encoded (`%20` etc). The renderer used
// `encodeURI(href)`, re-encoding the `%` to `%25` and turning `%20` into
// `%2520`, so the followed link pointed at the wrong URL. Standard
// `[text](url)` links never encode the href, so autolinks must match.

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

function bootMyRE(markdown: string): MyREType {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

describe('#3548 — autolink hrefs are not double percent-encoded', () => {
    it('keeps an already-encoded `%20` intact instead of turning it into `%2520`', () => {
        const myRE = bootMyRE('<https://www.google.com/search?q=marktext%20foo%20bar>\n');
        const anchor = myRE.domNode.querySelector<HTMLAnchorElement>('a.mu-auto-link')!;
        const href = anchor.getAttribute('href')!;
        expect(href).toContain('%20');
        expect(href).not.toContain('%2520');
    });

    it('does not re-encode reserved characters in a query string', () => {
        const myRE = bootMyRE('<https://example.com/a?b=c&d=e>\n');
        const anchor = myRE.domNode.querySelector<HTMLAnchorElement>('a.mu-auto-link')!;
        expect(anchor.getAttribute('href')).toBe('https://example.com/a?b=c&d=e');
    });
});
