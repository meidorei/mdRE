// @vitest-environment happy-dom

import type Format from '../format';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../../myre';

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

function bootMyRE(
    markdown: string,
    options: Partial<ConstructorParameters<typeof MyRE>[1]> = {},
): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown, ...options } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function firstBlock(myRE: MyRE): Format {
    const content = myRE.editor.scrollPage!.firstContentInDescendant() as unknown as Format;
    myRE.editor.activeContentBlock = content as never;
    return content;
}

function pressKey(content: Format, key: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
    });
    content.keydownHandler(event);
    return event;
}

function expectSelectedRange(content: Format, start: number, end: number) {
    const cursor = content.getCursor();
    expect(cursor?.start.offset).toBe(start);
    expect(cursor?.end.offset).toBe(end);
}

describe('autoPair — wraps selected text on keydown before native replacement', () => {
    it('wraps a selected word with brackets', () => {
        const myRE = bootMyRE('hello world\n');
        const content = firstBlock(myRE);
        content.setCursor(0, 5);
        const markInputBoundary = vi.spyOn(myRE.editor.history, 'markInputBoundary');

        const event = pressKey(content, '(');

        expect(event.defaultPrevented).toBe(true);
        expect(markInputBoundary).toHaveBeenCalledWith('insertText', '(');
        expect(content.text).toBe('(hello) world');
        expectSelectedRange(content, 1, 6);
    });

    it('wraps a full-line selection with quotes', () => {
        const myRE = bootMyRE('hello world\n');
        const content = firstBlock(myRE);
        content.setCursor(0, 11);

        const event = pressKey(content, '"');

        expect(event.defaultPrevented).toBe(true);
        expect(content.text).toBe('"hello world"');
        expectSelectedRange(content, 1, 12);
    });

    it('wraps a selected word with markdown syntax markers', () => {
        const myRE = bootMyRE('hello world\n');
        const content = firstBlock(myRE);
        content.setCursor(0, 5);

        const event = pressKey(content, '*');

        expect(event.defaultPrevented).toBe(true);
        expect(content.text).toBe('*hello* world');
        expectSelectedRange(content, 1, 6);
    });

    it('wraps a selected word with backticks', () => {
        const myRE = bootMyRE('hello world\n');
        const content = firstBlock(myRE);
        content.setCursor(0, 5);

        const event = pressKey(content, '`');

        expect(event.defaultPrevented).toBe(true);
        expect(content.text).toBe('`hello` world');
        expectSelectedRange(content, 1, 6);
    });

    it('leaves ordinary selected-text replacement to the browser', () => {
        const myRE = bootMyRE('hello world\n');
        const content = firstBlock(myRE);
        content.setCursor(0, 5);

        const event = pressKey(content, 'X');

        expect(event.defaultPrevented).toBe(false);
        expect(content.text).toBe('hello world');
    });

    it('does not wrap when the relevant auto-pair option is disabled', () => {
        const myRE = bootMyRE('hello world\n', { autoPairBracket: false });
        const content = firstBlock(myRE);
        content.setCursor(0, 5);

        const event = pressKey(content, '(');

        expect(event.defaultPrevented).toBe(false);
        expect(content.text).toBe('hello world');
    });
});
