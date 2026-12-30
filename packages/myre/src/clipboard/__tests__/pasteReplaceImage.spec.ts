// @vitest-environment happy-dom

import type Format from '../../block/base/format';
import type { ImageToken } from '../../inline/model/types';
import type { MyRE } from '../../myre';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../myre';
import { SelectionDirection } from '../../selection/types';

// muyajs `pasteImage` replaces a selected inline image when an image is pasted,
// instead of inserting a second image at a (now collapsed) text cursor.

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => null,
    search: () => [],
}));

const bootedHosts: HTMLElement[] = [];
let hadVersion = false;
let originalVersion: string | undefined;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string, options: Record<string, unknown> = {}): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyREClass(host, { markdown, ...options } as ConstructorParameters<typeof MyREClass>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function selectWholeImage(myRE: MyRE): Format {
    const block = myRE.editor.scrollPage!.firstContentInDescendant() as Format;
    const raw = block.text;
    const token = {
        type: 'image',
        raw,
        range: { start: 0, end: raw.length },
    } as unknown as ImageToken;
    myRE.editor.selection.selectImage({ token, imageId: 'sel-img', block });

    // happy-dom doesn't round-trip the range that `setCursor` writes, so stub
    // `getSelection` to the image's range — what a real browser would report
    // after the replace path selects the old image.
    const path = block.path;
    myRE.editor.selection.getTextSelection = () => ({
        anchor: { offset: 0, block, path },
        focus: { offset: raw.length, block, path },
        isCollapsed: false,
        isSelectionInSameBlock: true,
        direction: SelectionDirection.FORWARD,

    });
    return block;
}

function pasteEvent() {
    return {
        preventDefault() {},
        stopPropagation() {},
        clipboardData: { getData: () => '', files: [], items: [] },
    } as unknown as ClipboardEvent;
}

describe('paste — replace a selected inline image (muyajs parity)', () => {
    it('pasting an image while one is selected replaces it', async () => {
        const myRE = bootMyRE('![old](https://example.com/old.png)\n', {
            clipboardFilePath: () => Promise.resolve('/tmp/new.png'),
        });
        selectWholeImage(myRE);

        await myRE.editor.clipboard.pasteHandler(pasteEvent(), '', '');
        await new Promise(r => setTimeout(r, 40));

        expect(myRE.getMarkdown()).toBe('![](/tmp/new.png)\n');
    });

    it('replaces by the token range even when the DOM selection clamps to one position', async () => {
        // Real browsers collapse a text selection spanning the atomic
        // (contenteditable=false) image to a single position — this is what
        // broke replacing a resized `<img>`: the splice consumed only the
        // leading character and orphaned the rest of the tag. The replace must
        // use the image token's range, not the clamped DOM selection.
        const myRE = bootMyRE('![old](https://example.com/old.png)\n', {
            clipboardFilePath: () => Promise.resolve('/tmp/new.png'),
        });
        const block = myRE.editor.scrollPage!.firstContentInDescendant() as Format;
        const raw = block.text;
        myRE.editor.selection.selectImage({
            token: { type: 'image', raw, range: { start: 0, end: raw.length } } as unknown as ImageToken,
            imageId: 'sel-img',
            block,
        });
        const path = block.path;
        myRE.editor.selection.getTextSelection = () => ({
            anchor: { offset: 0, block, path },
            focus: { offset: 1, block, path }, // clamped across the atomic image
            isCollapsed: false,
            isSelectionInSameBlock: true,
            direction: SelectionDirection.FORWARD,

        });

        await myRE.editor.clipboard.pasteHandler(pasteEvent(), '', '');
        await new Promise(r => setTimeout(r, 40));

        expect(myRE.getMarkdown()).toBe('![](/tmp/new.png)\n');
    });

    it('leaves the replaced image selected so the toolbar / resize bar follow it', async () => {
        const myRE = bootMyRE('![old](https://example.com/old.png)\n', {
            clipboardFilePath: () => Promise.resolve('/tmp/new.png'),
        });
        selectWholeImage(myRE);

        await myRE.editor.clipboard.pasteHandler(pasteEvent(), '', '');
        await new Promise(r => setTimeout(r, 40));

        const selected = myRE.editor.selection.image;
        expect(selected).not.toBeNull();
        expect(selected!.imageInfo.token.attrs.src).toContain('/tmp/new.png');
    });
});
