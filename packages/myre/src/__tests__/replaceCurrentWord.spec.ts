// @vitest-environment happy-dom

import type Content from '../block/base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../myre';

// Coverage for myRE.replaceCurrentWordInlineUnsafe — the spellcheck word
// replacement API added for the muyajs -> @myre/core desktop migration.
// Legacy muyajs exposed `_replaceCurrentWordInlineUnsafe(word, replacement)`;
// the desktop spell checker calls it when the user picks a suggestion from the
// misspelled-word context menu (Chromium has already selected the whole word).
//
// The method finds the word at the cursor, asserts it matches `word`, replaces
// it inline through the text setter (which dispatches a json edit op), and
// places the cursor after the replacement. State flushes on rAF, so markdown
// assertions wait via vi.waitFor.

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

// Place the cursor inside the first content block at `offset` and mark it as
// the active block — mirrors the editor state after a click lands the caret.
function placeCursorAt(myRE: MyRE, offset: number): Content {
    const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
    myRE.editor.activeContentBlock = first;
    first.setCursor(offset, offset, true);
    return first;
}

describe('myRE.replaceCurrentWordInlineUnsafe()', () => {
    it('replaces the misspelled word at the cursor and updates markdown', async () => {
        const myRE = bootMyRE('teh quick brown fox\n');
        // Cursor sits inside `teh`.
        placeCursorAt(myRE, 1);

        const ok = myRE.replaceCurrentWordInlineUnsafe('teh', 'the');
        expect(ok).toBe(true);

        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toContain('the quick brown fox');
        });
        expect(myRE.getMarkdown()).not.toContain('teh');
    });

    it('replaces a word in the middle of the line', async () => {
        const myRE = bootMyRE('the quikc brown fox\n');
        // Cursor inside `quikc` (offset of the `i`).
        placeCursorAt(myRE, 'the qu'.length);

        const ok = myRE.replaceCurrentWordInlineUnsafe('quikc', 'quick');
        expect(ok).toBe(true);

        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toContain('the quick brown fox');
        });
    });

    it('places the cursor after the replacement', () => {
        const myRE = bootMyRE('teh end\n');
        const block = placeCursorAt(myRE, 0);

        myRE.replaceCurrentWordInlineUnsafe('teh', 'the');

        const cursor = block.getCursor();
        expect(cursor).not.toBeNull();
        // `the` is 3 chars, so the caret should sit at offset 3.
        expect(cursor!.start.offset).toBe(3);
        expect(cursor!.end.offset).toBe(3);
    });

    it('is a no-op when the word at the cursor does not match (Chromium mismatch)', async () => {
        const myRE = bootMyRE('teh quick\n');
        placeCursorAt(myRE, 1);

        const ok = myRE.replaceCurrentWordInlineUnsafe('different', 'the');
        expect(ok).toBe(false);

        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        expect(myRE.getMarkdown()).toContain('teh quick');
    });

    it('returns false when there is no active content block', () => {
        const myRE = bootMyRE('teh quick\n');
        myRE.editor.activeContentBlock = null;

        expect(myRE.replaceCurrentWordInlineUnsafe('teh', 'the')).toBe(false);
    });

    it('returns false when there is no cursor in the active block', () => {
        const myRE = bootMyRE('teh quick\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
        myRE.editor.activeContentBlock = first;
        // No selection set — getCursor() returns null.
        myRE.setSelection(null);

        expect(myRE.replaceCurrentWordInlineUnsafe('teh', 'the')).toBe(false);
    });
});
