// @vitest-environment happy-dom

import type Format from '../format';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../../myre';

// #1250 — pressing Tab while an IME composition is active (e.g. cycling
// Japanese candidates) must reach the IME, not run the editor's tabHandler.
// keydownHandler already guards Enter and the arrow keys with `!isComposed`;
// Tab was missing the same guard and inserted indentation mid-composition.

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

function firstBlock(myRE: MyRE): Format {
    const content = myRE.editor.scrollPage!.firstContentInDescendant() as unknown as Format;
    myRE.editor.activeContentBlock = content as never;
    return content;
}

function pressTab(content: Format): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    content.keydownHandler(event);
    return event;
}

describe('tab during IME composition (#1250)', () => {
    it('does not run tabHandler while composing — Tab is left to the IME', () => {
        const myRE = bootMyRE('hello\n');
        const content = firstBlock(myRE);
        content.setCursor(0, 5);
        content.composeHandler(new Event('compositionstart'));
        const tabHandler = vi.spyOn(content, 'tabHandler');

        const event = pressTab(content);

        expect(tabHandler).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
        expect(content.text).toBe('hello');
    });

    it('runs tabHandler normally when not composing', () => {
        const myRE = bootMyRE('hello\n');
        const content = firstBlock(myRE);
        content.setCursor(0, 5);
        const tabHandler = vi.spyOn(content, 'tabHandler');

        pressTab(content);

        expect(tabHandler).toHaveBeenCalled();
    });
});
