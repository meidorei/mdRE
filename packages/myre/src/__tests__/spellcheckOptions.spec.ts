// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLASS_NAMES } from '../config';
import { MyRE } from '../myre';

// `spellcheckEnabled` (native check + right-click suggestions) and
// `spellcheckHideMarks` (hide the squiggle only) must be INDEPENDENT engine
// options. Historically the desktop "no underline" preference reused
// `spellcheckEnabled`, so hiding the underline also disabled the native
// checker and killed context-menu suggestions. These assertions pin the
// decoupled behaviour: one toggles the container `spellcheck` attribute, the
// other toggles a container class, and neither touches the other.

const bootedHosts: HTMLElement[] = [];
let hadVersion = false;
let originalVersion: string | undefined;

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

describe('spellcheck options decoupling', () => {
    it('spellcheckEnabled only toggles the container spellcheck attribute', () => {
        const myRE = bootMyRE('helllo wrold\n');
        const node = myRE.domNode;

        myRE.setOptions({ spellcheckEnabled: true });
        expect(node.getAttribute('spellcheck')).toBe('true');
        expect(node.classList.contains(CLASS_NAMES.MU_HIDE_SPELLING_MARKS)).toBe(false);

        myRE.setOptions({ spellcheckEnabled: false });
        expect(node.getAttribute('spellcheck')).toBe('false');
        expect(node.classList.contains(CLASS_NAMES.MU_HIDE_SPELLING_MARKS)).toBe(false);
    });

    it('spellcheckHideMarks only toggles the hide-marks class, never the spellcheck attribute', () => {
        const myRE = bootMyRE('helllo wrold\n');
        const node = myRE.domNode;

        // Enable native checking first; hiding marks must not disturb it.
        myRE.setOptions({ spellcheckEnabled: true });
        expect(node.getAttribute('spellcheck')).toBe('true');

        myRE.setOptions({ spellcheckHideMarks: true });
        expect(node.classList.contains(CLASS_NAMES.MU_HIDE_SPELLING_MARKS)).toBe(true);
        // Native checker stays on => right-click suggestions still work.
        expect(node.getAttribute('spellcheck')).toBe('true');

        myRE.setOptions({ spellcheckHideMarks: false });
        expect(node.classList.contains(CLASS_NAMES.MU_HIDE_SPELLING_MARKS)).toBe(false);
        expect(node.getAttribute('spellcheck')).toBe('true');
    });

    it('the two options compose for the "check but no underline" state', () => {
        const myRE = bootMyRE('helllo wrold\n');
        const node = myRE.domNode;

        myRE.setOptions({ spellcheckEnabled: true, spellcheckHideMarks: true });
        expect(node.getAttribute('spellcheck')).toBe('true');
        expect(node.classList.contains(CLASS_NAMES.MU_HIDE_SPELLING_MARKS)).toBe(true);
    });
});
