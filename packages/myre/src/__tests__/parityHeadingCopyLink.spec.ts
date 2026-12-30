// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../myre';

// Heading-copy events carry the stable navigation slug so the host can resolve
// the heading through getTOC() and copy its export anchor.

const bootedMyREs: MyRE[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    // `destroy()` detaches the engine's DOM listeners — including the
    // `document`-level handlers registered during init — and removes the host
    // node, so listeners don't leak across tests.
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

// The legacy affordance class was `ag-copy-header-link`; the rewrite would use
// the `mu-` prefix. Match either so this test survives the exact class choice.
const COPY_LINK_SELECTOR
    = '.ag-copy-header-link, .mu-copy-header-link, [class*="copy-header-link"]';

describe('parity PG11: heading hover-to-copy-anchor affordance', () => {
    it(
        'PG11: a heading renders a copy-link affordance',
        () => {
            const myRE = bootMyRE('# Getting Started\n');
            const affordance = myRE.domNode.querySelector(COPY_LINK_SELECTOR);

            expect(affordance).toBeTruthy();
        },
    );

    it(
        'PG11: activating the heading copy affordance emits heading-copy-link with the block key',
        () => {
            const myRE = bootMyRE('# Getting Started\n');

            const handler = vi.fn();
            myRE.on('heading-copy-link', handler);

            const affordance = myRE.domNode.querySelector<HTMLElement>(COPY_LINK_SELECTOR);
            // The affordance must exist to drive the click; its absence is the
            // gap. Guard so the assertion below fails with a clear message
            // rather than a null-deref.
            affordance?.dispatchEvent(
                new MouseEvent('click', { bubbles: true, cancelable: true }),
            );

            // Desired: clicking the affordance emits heading-copy-link carrying
            // the heading's block key so the host can copy its anchor/slug.
            expect(handler).toHaveBeenCalledTimes(1);
            const payload = handler.mock.calls[0]?.[0];
            expect(payload?.key).toBeTruthy();
        },
    );

    it(
        'PG11: the affordance is an accessible, keyboard-focusable button',
        () => {
            const myRE = bootMyRE('# Getting Started\n');
            const affordance = myRE.domNode.querySelector<HTMLElement>(COPY_LINK_SELECTOR)!;

            expect(affordance.getAttribute('role')).toBe('button');
            expect(affordance.getAttribute('tabindex')).toBe('0');
            expect(affordance.getAttribute('aria-label')).toBeTruthy();
            // The icon image is decorative — the button carries the label — so
            // it must expose an (empty) alt to satisfy the image-alt a11y rule.
            const img = affordance.querySelector('img')!;
            expect(img.getAttribute('alt')).toBe('');
        },
    );

    it.each(['Enter', ' '])(
        'PG11: pressing %s on the focused affordance emits heading-copy-link',
        (key) => {
            const myRE = bootMyRE('# Getting Started\n');

            const handler = vi.fn();
            myRE.on('heading-copy-link', handler);

            const affordance = myRE.domNode.querySelector<HTMLElement>(COPY_LINK_SELECTOR);
            affordance?.dispatchEvent(
                new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
            );

            // Keyboard activation mirrors click so the control is operable
            // without a pointer.
            expect(handler).toHaveBeenCalledTimes(1);
            expect(handler.mock.calls[0]?.[0]?.key).toBeTruthy();
        },
    );
});
