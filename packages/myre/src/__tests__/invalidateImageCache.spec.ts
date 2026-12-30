// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../myre';
import { resolveExportImageSrc } from '../utils/fileUrl';
import { displayImageUrl, getImageSrc } from '../utils/image';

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

function renderer(myRE: MyRE) {
    return myRE.editor.inlineEngine.renderer;
}

describe('myRE.invalidateImageCache()', () => {
    it('keeps host display URLs out of source and export paths', () => {
        const file = 'file:///tmp/pic.png';
        expect(displayImageUrl(file)).toBe(file);
        window.resolveDisplayImage = url => `display:${url}`;
        try {
            expect(displayImageUrl(file)).toBe(`display:${file}`);
            expect(getImageSrc(file).src).toBe(file);
            expect(resolveExportImageSrc('/tmp/pic.png')).toBe(file);
        }
        finally {
            delete window.resolveDisplayImage;
        }
    });

    it('exposes the method on the MyRE instance', () => {
        const myRE = bootMyRE('# hi');
        expect(typeof myRE.invalidateImageCache).toBe('function');
    });

    it('invalidates pending resources and previews', () => {
        const myRE = bootMyRE('plain text');
        const { images } = renderer(myRE);
        void images.request('file:///tmp/pic.png', false);
        myRE.editor.inlineEngine.setImagePreview('file:///tmp/pic.png', 'data:image/png;base64,AAAA');
        expect(images.size).toBe(1);
        myRE.invalidateImageCache();
        expect(images.size).toBe(0);
        expect(images.getPreview('file:///tmp/pic.png')).toBeUndefined();
    });

    it('re-renders content blocks so inline images load again', async () => {
        const myRE = bootMyRE('![alt](/tmp/pic.png)');
        const inlineEngine = myRE.editor.inlineEngine;
        const patchSpy = vi.spyOn(inlineEngine, 'patch');

        myRE.invalidateImageCache();

        // The image cache is flushed synchronously...
        expect(renderer(myRE).images.get('file:///tmp/pic.png')).toBeUndefined();
        // ...and the content block carrying the image is re-patched, which
        // re-runs `loadImageAsync` for it.
        await vi.waitFor(() => {
            expect(patchSpy).toHaveBeenCalled();
        });

        patchSpy.mockRestore();
    });

    it('does not throw on a document with no images', () => {
        const myRE = bootMyRE('just a paragraph, no images here');
        expect(() => myRE.invalidateImageCache()).not.toThrow();
        expect(renderer(myRE).images.size).toBe(0);
    });

    it('does not throw on an empty document', () => {
        const myRE = bootMyRE('');
        expect(() => myRE.invalidateImageCache()).not.toThrow();
    });
});
