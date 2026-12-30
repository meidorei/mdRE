// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../myre';

// Coverage for focus mode. marktext muyajs declared a `focusMode` option and
// reserved the `mu-focus-mode` class name but never applied it — focus mode was
// a complete no-op. `MyRE#setFocusMode` now toggles `mu-focus-mode` on the
// editor container (and the constructor applies it when `focusMode: true` is
// passed), with the dimming itself driven by CSS in blockSyntax.css. These
// tests lock in the class-toggling contract; the visual dimming is verified by
// the e2e suite.

const FOCUS_MODE_CLASS = 'mu-focus-mode';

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

function bootMyRE(options: Partial<ConstructorParameters<typeof MyRE>[1]> = {}): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown: '# heading\n\nparagraph A\n\nparagraph B\n', ...options } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

describe('myRE focus mode', () => {
    it('does not apply mu-focus-mode by default', () => {
        const myRE = bootMyRE();
        expect(myRE.options.focusMode).toBe(false);
        expect(myRE.domNode.classList.contains(FOCUS_MODE_CLASS)).toBe(false);
    });

    it('applies mu-focus-mode at construction when focusMode: true', () => {
        const myRE = bootMyRE({ focusMode: true });
        expect(myRE.options.focusMode).toBe(true);
        expect(myRE.domNode.classList.contains(FOCUS_MODE_CLASS)).toBe(true);
    });

    it('setFocusMode(false) removes the class and clears the option', () => {
        const myRE = bootMyRE({ focusMode: true });
        expect(myRE.domNode.classList.contains(FOCUS_MODE_CLASS)).toBe(true);

        myRE.setFocusMode(false);
        expect(myRE.options.focusMode).toBe(false);
        expect(myRE.domNode.classList.contains(FOCUS_MODE_CLASS)).toBe(false);
    });

    it('setFocusMode(true) adds the class and sets the option', () => {
        const myRE = bootMyRE();
        expect(myRE.domNode.classList.contains(FOCUS_MODE_CLASS)).toBe(false);

        myRE.setFocusMode(true);
        expect(myRE.options.focusMode).toBe(true);
        expect(myRE.domNode.classList.contains(FOCUS_MODE_CLASS)).toBe(true);
    });

    it('toggling is idempotent (re-adding keeps a single class)', () => {
        const myRE = bootMyRE();
        myRE.setFocusMode(true);
        myRE.setFocusMode(true);
        expect(myRE.domNode.classList.contains(FOCUS_MODE_CLASS)).toBe(true);

        myRE.setFocusMode(false);
        myRE.setFocusMode(false);
        expect(myRE.domNode.classList.contains(FOCUS_MODE_CLASS)).toBe(false);
    });
});
