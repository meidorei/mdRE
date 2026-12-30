// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLASS_NAMES } from '../../config';
import { MyRE } from '../../myre';

// PARITY SCOREBOARD — gap PG12 (file PG12).
//
// Legacy `packages/muyajs` read `myRE.options.hideLinkPopup` in
// `eventHandler/mouseEvent.js`: the link-hover handler only dispatched
// `myre-link-tools` (the link-edit/jump popover) when `!hideLinkPopup`. So
// `hideLinkPopup: true` suppressed the popover on link hover.
//
// `editor/linkMouseEvents.ts#overHandler` now reads `myRE.options.hideLinkPopup`
// and returns early when it is set, so the popover is suppressed on hover —
// restoring parity. The gap test below asserts that suppression; the positive
// control proves the harness actually drives the hover emit.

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

function bootMyRE(markdown: string, options: Record<string, unknown> = {}): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, {
        markdown,
        ...options,
    } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedMyREs.push(myRE);
    return myRE;
}

// Return the rendered link wrapper, forced into preview mode (the preceding
// source-marker sibling carries `.mu-hide`, which `isPopoverTarget` requires).
function previewLink(myRE: MyRE): HTMLElement {
    const link = myRE.domNode.querySelector<HTMLElement>(`span.${CLASS_NAMES.MU_LINK}`)!;
    link.previousElementSibling?.classList.add(CLASS_NAMES.MU_HIDE);
    return link;
}

function hover(link: HTMLElement): void {
    link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }));
}

// A `myre-link-tools` payload with a truthy `reference` opens the popover; a
// null reference hides it. Count only the popover-opening emits.
function countOpenEmits(handler: ReturnType<typeof vi.fn>): number {
    return handler.mock.calls.filter(c => c[0]?.reference).length;
}

describe('parity PG12: hideLinkPopup gates the link hover popover', () => {
    it('control: with hideLinkPopup=false, hovering a preview link opens the popover', () => {
        const myRE = bootMyRE('[hello](https://example.com)\n', { hideLinkPopup: false });
        const link = previewLink(myRE);

        const handler = vi.fn();
        myRE.on('myre-link-tools', handler);
        hover(link);

        expect(countOpenEmits(handler)).toBe(1);
    });

    it(
        'PG12: with hideLinkPopup=true, hovering a preview link does NOT open the popover',
        () => {
            const myRE = bootMyRE('[hello](https://example.com)\n', { hideLinkPopup: true });
            const link = previewLink(myRE);

            const handler = vi.fn();
            myRE.on('myre-link-tools', handler);
            hover(link);

            expect(countOpenEmits(handler)).toBe(0);
        },
    );
});
