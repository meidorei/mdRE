// @vitest-environment happy-dom

import type Content from '../../../base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../../../myre';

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

function codeContent(myRE: MyRE): Content {
    let target: Content | null = null;
    const visit = (block: {
        constructor: { blockName?: string };
        children?: { forEach: (cb: (b: unknown) => void) => void };
    }) => {
        if (block.constructor.blockName === 'codeblock.content')
            target = block as unknown as Content;
        block.children?.forEach(b => visit(b as typeof block));
    };
    visit(myRE.editor.scrollPage as unknown as Parameters<typeof visit>[0]);
    if (!target)
        throw new Error('codeblock.content block not found');
    return target;
}

function keyEvent(over: Partial<KeyboardEvent> = {}): KeyboardEvent {
    return {
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        key: 'Enter',
        shiftKey: false,
        ...over,
    } as unknown as KeyboardEvent;
}

function flush(): Promise<void> {
    return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

describe('codeBlockContent.backspaceHandler — offset-0 converts to paragraph', () => {
    it('replaces the code block with a paragraph whose text equals the code text', async () => {
        const myRE = bootMyRE('```js\nconst a = 1\n```\n');
        const content = codeContent(myRE);
        myRE.editor.activeContentBlock = content;
        content.setCursor(0, 0, true);

        const original = content.text;
        const event = keyEvent({ key: 'Backspace' });
        content.backspaceHandler(event);

        await flush();
        const state = myRE.getState();
        expect(state[0].name).toBe('paragraph');
        expect((state[0] as { text: string }).text).toBe(original);
        expect(event.preventDefault).toHaveBeenCalledTimes(1);
    });

    it('lands the caret at offset 0 of the new paragraph', async () => {
        const myRE = bootMyRE('```js\nhello\n```\n');
        const content = codeContent(myRE);
        myRE.editor.activeContentBlock = content;
        content.setCursor(0, 0, true);

        content.backspaceHandler(keyEvent({ key: 'Backspace' }));

        await flush();
        const newContent = myRE.editor.activeContentBlock!;
        const cursor = newContent.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe(0);
        expect(cursor!.end.offset).toBe(0);
    });

    it('does NOT convert to a paragraph when the cursor is past offset 0', async () => {
        const myRE = bootMyRE('```js\nfoo\n```\n');
        const content = codeContent(myRE);
        myRE.editor.activeContentBlock = content;
        content.setCursor(1, 1, true);

        const event = keyEvent({ key: 'Backspace' });
        content.backspaceHandler(event);

        await flush();
        const state = myRE.getState();
        expect(state[0].name).toBe('code-block');
    });
});

describe('codeBlockContent.backspaceHandler — caret at the end of a highlighted token', () => {
    // A lone surrogate left in the text cannot be encoded by ot-text-unicode,
    // so the next op on this block crashed the renderer with "Invalid offset -
    // splits unicode bytes" (#4926).
    it('removes a trailing astral emoji as one character', async () => {
        const myRE = bootMyRE('```js\n// ship \u{1F680}\n```\n');
        const content = codeContent(myRE);
        myRE.editor.activeContentBlock = content;
        const offset = content.text.length;
        content.setCursor(offset, offset, true);

        const event = keyEvent({ key: 'Backspace' });
        content.backspaceHandler(event);

        expect(content.text).toBe('// ship ');
        expect(content.getCursor()!.start.offset).toBe(8);
        expect(event.preventDefault).toHaveBeenCalledTimes(1);

        await flush();
        expect((myRE.getState()[0] as { text: string }).text).toBe('// ship ');
    });

    it('removes a trailing emoji with a skin tone modifier as one character', async () => {
        const myRE = bootMyRE('```js\n// ok \u{1F44D}\u{1F3FD}\n```\n');
        const content = codeContent(myRE);
        myRE.editor.activeContentBlock = content;
        const offset = content.text.length;
        content.setCursor(offset, offset, true);

        content.backspaceHandler(keyEvent({ key: 'Backspace' }));

        expect(content.text).toBe('// ok ');
        expect(content.getCursor()!.start.offset).toBe(6);
    });

    it('still removes a single trailing ASCII character', () => {
        const myRE = bootMyRE('```js\n// done\n```\n');
        const content = codeContent(myRE);
        myRE.editor.activeContentBlock = content;
        const offset = content.text.length;
        content.setCursor(offset, offset, true);

        content.backspaceHandler(keyEvent({ key: 'Backspace' }));

        expect(content.text).toBe('// don');
        expect(content.getCursor()!.start.offset).toBe(6);
    });
});

describe('codeBlockContent.enterHandler — plain Enter inserts newline + indent', () => {
    it('keeps the 2-space indent and advances the caret by 1 + indent.length', () => {
        const myRE = bootMyRE('```js\nfoo\n```\n');
        const content = codeContent(myRE);
        // Drive the indent logic on a known single-line text without depending
        // on the parser-produced text shape: the handler reads `this.text` and
        // the caret offset, then rewrites `this.text` in place.
        content.text = '  foo';
        myRE.editor.activeContentBlock = content;
        content.setCursor(5, 5, true);

        const event = keyEvent({ key: 'Enter' });
        content.enterHandler(event);

        expect(content.text).toBe('  foo\n  ');
        const cursor = content.getCursor()!;
        expect(cursor.start.offset).toBe(8);
        expect(event.preventDefault).toHaveBeenCalledTimes(1);
    });

    it('inherits the CURRENT line indent when Enter is pressed on a later line, not line 0', () => {
        const myRE = bootMyRE('```js\nfoo\n```\n');
        const content = codeContent(myRE);
        content.text = 'def foo():\n    bar()';
        myRE.editor.activeContentBlock = content;
        const offset = content.text.length; // caret at end of the indented 2nd line
        content.setCursor(offset, offset, true);

        content.enterHandler(keyEvent({ key: 'Enter' }));

        expect(content.text).toBe('def foo():\n    bar()\n    ');
        const cursor = content.getCursor()!;
        expect(cursor.start.offset).toBe(offset + 1 + 4);
    });

    it('adds an extra tabSize block when the caret sits inside an auto-indent pair', () => {
        const myRE = bootMyRE('```js\nfoo\n```\n');
        const content = codeContent(myRE);
        content.text = '{}';
        myRE.editor.activeContentBlock = content;
        content.setCursor(1, 1, true);

        content.enterHandler(keyEvent({ key: 'Enter' }));

        expect(content.text).toBe('{\n    \n}');
        const cursor = content.getCursor()!;
        expect(cursor.start.offset).toBe(6);
        expect(myRE.options.tabSize).toBe(4);
    });
});

describe('codeBlockContent.enterHandler — Shift+Enter jumps out of the code block', () => {
    it('appends a trailing paragraph and moves the caret to it when nothing follows', async () => {
        const myRE = bootMyRE('```js\ncode\n```');
        const content = codeContent(myRE);
        myRE.editor.activeContentBlock = content;
        content.setCursor(content.text.length, content.text.length, true);

        const before = myRE.getState().length;
        const event = keyEvent({ key: 'Enter', shiftKey: true });
        content.enterHandler(event);

        await flush();
        const state = myRE.getState();
        expect(state.length).toBe(before + 1);
        expect(state[state.length - 1].name).toBe('paragraph');
        const active = myRE.editor.activeContentBlock!;
        expect(active.blockName).toBe('paragraph.content');
        expect(active.getCursor()!.start.offset).toBe(0);
        expect(event.preventDefault).toHaveBeenCalledTimes(1);
    });

    it('moves the caret to the following block when one already exists (no new block)', async () => {
        const myRE = bootMyRE('```js\ncode\n```\n\nafter\n');
        const content = codeContent(myRE);
        myRE.editor.activeContentBlock = content;
        content.setCursor(content.text.length, content.text.length, true);

        const before = myRE.getState().length;
        content.enterHandler(keyEvent({ key: 'Enter', shiftKey: true }));

        await flush();
        const state = myRE.getState();
        expect(state.length).toBe(before);
        const active = myRE.editor.activeContentBlock!;
        expect(active.text).toBe('after');
    });
});
