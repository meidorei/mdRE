// @vitest-environment happy-dom

import type Content from '../block/base/content';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../myre';

// Focusing the editor must return the caret to where the user left it, not
// jump to the top of the document. The command palette blurs the editor
// (clearing activeContentBlock) and then re-focuses it before running a
// command; if focus() relocated to the first block, palette-only commands
// such as "Reset Paragraph" would operate on the wrong block.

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

describe('editor.focus()', () => {
    it('restores the last cursor block after a blur instead of jumping to the first block', () => {
        const myRE = bootMyRE('first\n\nsecond\n\nthird\n');
        const last = myRE.editor.scrollPage!.lastContentInDescendant() as Content;
        last.setCursor(0, 0, true);
        expect(myRE.editor.activeContentBlock).toBe(last);

        myRE.blur();
        expect(myRE.editor.activeContentBlock).toBeNull();

        myRE.focus();
        expect(myRE.editor.activeContentBlock).toBe(last);
    });

    it('falls back to the first block when there is no live prior selection', () => {
        const myRE = bootMyRE('alpha\n\nbeta\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant() as Content;

        myRE.focus();
        expect(myRE.editor.activeContentBlock).toBe(first);
    });
});
