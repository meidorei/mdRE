// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../myre';

// Regression: pressing ArrowDown inside an HTML block's code content used to
// crash with "Cannot destructure property 'y' of getCursorCoords(...) as it is
// null". `getCursorCoords()` returns `DOMRect | null` (no client rects for the
// collapsed caret), but `getCursorYOffset` dereferenced it with a `!`.
// In happy-dom `Range.getClientRects()` always returns an empty list, so this
// reproduces the null-coords condition deterministically.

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

describe('arrowHandler from an HTML block (null cursor coords)', () => {
    it('does not throw on ArrowDown when getCursorCoords() returns null', () => {
        const myRE = bootMyRE('<div>html content</div>\n\nafter\n');
        const codeContent = myRE.editor.scrollPage!.firstContentInDescendant()!;
        codeContent.setCursor(0, 0, true);

        const event = new KeyboardEvent('keydown', { key: 'ArrowDown' });

        expect(() => codeContent.arrowHandler(event)).not.toThrow();
    });
});
