// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLASS_NAMES } from '../../config';
import { MyRE } from '../../myre';

// Regression: two images that share the same src render with a cache-derived,
// duplicate DOM id (`loadImageMap` keys the image id by src). Clicking the
// second image used to place the resize bar (`myre-transformer`) on the FIRST
// image, because the handler located the container via a document-wide
// `querySelector('#id ...')` that resolves to the first occurrence. The fix
// resolves the container from the clicked wrapper instead.

const bootedMyREs: MyRE[] = [];

beforeEach(() => {
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedMyREs.length)
        bootedMyREs.pop()!.destroy();
    delete (window as Partial<Window>).MYRE_VERSION;
});

function boot(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedMyREs.push(myRE);
    return myRE;
}

// Inject the loaded <img> the async path would produce (it never resolves under
// happy-dom) and return the per-wrapper image containers.
function injectImages(myRE: MyRE, src: string): HTMLElement[] {
    const wrappers = Array.from(
        myRE.domNode.querySelectorAll<HTMLElement>(`span.${CLASS_NAMES.MU_INLINE_IMAGE}`),
    );
    return wrappers.map((wrapper) => {
        const container = wrapper.querySelector<HTMLElement>(
            `.${CLASS_NAMES.MU_IMAGE_CONTAINER}`,
        )!;
        const img = document.createElement('img');
        img.setAttribute('src', src);
        container.appendChild(img);
        return container;
    });
}

describe('duplicate same-src images: resize bar targets the clicked image', () => {
    it('emits myre-transformer with the clicked image\'s own container', () => {
        const src = 'https://example.com/pic.png';
        const myRE = boot(`![alt](${src})\n\n![alt](${src})`);

        const wrappers = myRE.domNode.querySelectorAll<HTMLElement>(
            `span.${CLASS_NAMES.MU_INLINE_IMAGE}`,
        );
        expect(wrappers).toHaveLength(2);

        // Force the post-load collision: once the shared src has loaded, both
        // wrappers re-render with the same cache-derived id.
        wrappers[1]!.id = wrappers[0]!.id;
        expect(wrappers[1]!.id).toBe(wrappers[0]!.id);

        const containers = injectImages(myRE, src);

        const handler = vi.fn();
        myRE.eventCenter.on('selection-change', ({ selection }) => {
            if (selection?.kind === 'image')
                handler(selection.context.domNode);
        });

        containers[1]!
            .querySelector('img')!
            .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

        expect(handler).toHaveBeenCalledTimes(1);
        expect(handler).toHaveBeenCalledWith(containers[1]);
    });
});
