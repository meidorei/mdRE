// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLASS_NAMES } from '../../config';
import { MyRE } from '../../myre';

const bootedMyREs: MyRE[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedMyREs.length)
        bootedMyREs.pop()!.destroy();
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
    bootedMyREs.push(myRE);
    return myRE;
}

// Boot an image and inject the loaded <img> the renderer would have produced
// (the async image-load path never resolves under happy-dom). Returns the myRE
// instance and the <img>.
function bootImage(src: string): { myRE: MyRE; img: HTMLImageElement } {
    const myRE = bootMyRE(`![alt](${src})`);
    const wrapper = myRE.domNode.querySelector<HTMLElement>(
        `span.${CLASS_NAMES.MU_INLINE_IMAGE}`,
    )!;
    const container = wrapper.querySelector<HTMLElement>(
        `.${CLASS_NAMES.MU_IMAGE_CONTAINER}`,
    )!;
    const img = document.createElement('img');
    img.setAttribute('src', src);
    container.appendChild(img);
    return { myRE, img };
}

// Plain-click the image to populate `selection.image` (the same state a
// real user click leaves behind before pressing Space).
function selectImage(img: HTMLImageElement): void {
    img.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

describe('parity PG10: Space previews a selected image', () => {
    it(
        'PG10: pressing Space with an image selected emits preview-image',
        () => {
            const src = 'https://example.com/pic.png';
            const { myRE, img } = bootImage(src);
            selectImage(img);
            expect(myRE.editor.selection.image).toBeTruthy();

            const handler = vi.fn();
            myRE.on('preview-image', handler);

            document.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: ' ',
                    bubbles: true,
                    cancelable: true,
                }),
            );

            expect(handler).toHaveBeenCalledTimes(1);
        },
    );

    it(
        'PG10: the preview-image payload carries the selected image src',
        () => {
            const src = 'https://example.com/pic.png';
            const { myRE, img } = bootImage(src);
            selectImage(img);

            let payload: unknown = null;
            myRE.on('preview-image', (p: unknown) => {
                payload = p;
            });

            document.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: ' ',
                    bubbles: true,
                    cancelable: true,
                }),
            );

            expect(JSON.stringify(payload)).toContain(src);
        },
    );
});
