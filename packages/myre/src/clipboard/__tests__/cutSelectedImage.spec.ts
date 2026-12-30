// @vitest-environment happy-dom

import type Format from '../../block/base/format';
import type { ImageToken } from '../../inline/model/types';
import type { MyRE } from '../../myre';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../myre';

// Cutting a selected inline image removes it from the document (muyajs parity).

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

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyREClass(host, { markdown } as ConstructorParameters<typeof MyREClass>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

// The same selection payload the click handler produces; range spans the whole
// `![..](..)` markdown.
function selectImage(myRE: MyRE): Format {
    const block = myRE.editor.scrollPage!.firstContentInDescendant() as Format;
    const raw = block.text;
    const token = {
        type: 'image',
        raw,
        range: { start: 0, end: raw.length },
    } as unknown as ImageToken;
    myRE.editor.selection.selectImage({ token, imageId: 'cut-img', block });
    return block;
}

describe('track C — cut a selected inline image deletes it (muyajs parity)', () => {
    it('cutHandler removes the selected image from the document', async () => {
        const myRE = bootMyRE('![alt](https://example.com/a.png)\n');
        selectImage(myRE);
        expect(myRE.editor.selection.image).not.toBeNull();

        myRE.editor.clipboard.cutHandler();
        await new Promise(r => setTimeout(r, 40));

        expect(myRE.getMarkdown()).toBe('\n');
        expect(myRE.editor.selection.image).toBeNull();
    });

    it('cutting an image among text only removes the image markdown', async () => {
        const myRE = bootMyRE('before ![alt](https://example.com/a.png) after\n');
        const block = myRE.editor.scrollPage!.firstContentInDescendant() as Format;
        const raw = block.text;
        const start = raw.indexOf('![');
        const end = raw.indexOf(')', start) + 1;
        const token = {
            type: 'image',
            raw: raw.slice(start, end),
            range: { start, end },
        } as unknown as ImageToken;
        myRE.editor.selection.selectImage({ token, imageId: 'cut-img', block });

        myRE.editor.clipboard.cutHandler();
        await new Promise(r => setTimeout(r, 40));

        expect(myRE.getMarkdown()).toBe('before  after\n');
        expect(myRE.editor.selection.image).toBeNull();
    });
});
