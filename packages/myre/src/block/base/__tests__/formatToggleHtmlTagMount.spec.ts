// @vitest-environment jsdom

import type Format from '../format';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLASS_NAMES } from '../../../config';
import { MyRE } from '../../../myre';

// Split out from formatToggle.spec.ts: these assert that applying an html_tag
// format mounts a LIVE element into the editor DOM, which routes through
// DOMPurify. DOMPurify 3.4.8+ strips every element under happy-dom (its
// namespace hardening isn't satisfied there), so these run under jsdom — which
// matches production DOM behavior. The rest of formatToggle.spec.ts stays on
// happy-dom because its selection/picker assertions depend on happy-dom.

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
    document.getSelection()?.removeAllRanges();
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

function selectInFirstBlock(myRE: MyRE, start: number, end: number): Format {
    const content = myRE.editor.scrollPage!.firstContentInDescendant() as unknown as Format;
    myRE.editor.activeContentBlock = content as never;
    content.setCursor(start, start, true);
    (content as unknown as { getCursor: () => unknown }).getCursor = () => ({
        start: { offset: start },
        end: { offset: end },
        anchor: { offset: start },
        focus: { offset: end },
        isCollapsed: start === end,
        isSelectionInSameBlock: true,
        direction: 'forward',
        type: start === end ? 'Caret' : 'Range',
    });
    return content;
}

describe('format.format() mounts the html_tag into the live editor DOM', () => {
    it('u: applying renders a live `<u>` element wrapping `abc`', async () => {
        const myRE = bootMyRE('abc\n');
        const content = selectInFirstBlock(myRE, 0, 3);
        content.format('u');
        // The html_tag mounts on a later render tick; poll rather than wait a
        // single rAF (one frame is not always enough under CI load → flaky).
        const u = await vi.waitFor(() => {
            const el = content.domNode!.querySelector<HTMLElement>(
                `u.${CLASS_NAMES.MU_INLINE_RULE}`,
            );
            expect(el).toBeTruthy();
            return el!;
        });
        expect(u.textContent).toBe('abc');
    });

    it('mark: applying renders a live `<mark>` element wrapping `abc`', async () => {
        const myRE = bootMyRE('abc\n');
        const content = selectInFirstBlock(myRE, 0, 3);
        content.format('mark');
        // The html_tag mounts on a later render tick; poll rather than wait a
        // single rAF (one frame is not always enough under CI load → flaky).
        const mark = await vi.waitFor(() => {
            const el = content.domNode!.querySelector<HTMLElement>(
                `mark.${CLASS_NAMES.MU_INLINE_RULE}`,
            );
            expect(el).toBeTruthy();
            return el!;
        });
        expect(mark.textContent).toBe('abc');
    });
});
