// @vitest-environment happy-dom

import type Content from '../../../base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../../../myre';

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

const SPACE = String.fromCharCode(32);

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

function bootMyRE(markdown: string, options: Record<string, unknown> = {}): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown, ...options } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function contentByText(myRE: MyRE, text: string): Content {
    let target: Content | null = null;
    const visit = (block: {
        text?: string;
        constructor: { blockName?: string };
        children?: { forEach: (cb: (b: unknown) => void) => void };
    }) => {
        if (block.constructor.blockName?.endsWith('.content') && block.text === text)
            target = block as unknown as Content;
        block.children?.forEach(b => visit(b as typeof block));
    };
    visit(myRE.editor.scrollPage as unknown as Parameters<typeof visit>[0]);
    if (!target)
        throw new Error(`content block with text "${text}" not found`);
    return target;
}

function tabAt(myRE: MyRE, content: Content, offset: number, shiftKey = false): void {
    myRE.editor.activeContentBlock = content;
    content.setCursor(offset, offset, true);
    const event = {
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        key: 'Tab',
        shiftKey,
    } as unknown as KeyboardEvent;
    content.tabHandler(event);
}

function flush(): Promise<void> {
    return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

function blockText(state: ReturnType<MyRE['getState']>, index: number): string {
    return (state[index] as { text: string }).text;
}

describe('paragraphContent.tabHandler — insertTab in a plain paragraph', () => {
    it('inserts `tabSize` ordinary spaces and advances the caret by that width (default 4)', async () => {
        const myRE = bootMyRE('hello\n');
        expect(myRE.options.tabSize).toBe(4);
        const content = contentByText(myRE, 'hello');

        tabAt(myRE, content, 5);

        await flush();
        const text = blockText(myRE.getState(), 0);
        expect(text).toBe(`hello${SPACE.repeat(4)}`);
        expect(text.length).toBe(9);
        expect([...text.slice(5)].every(ch => ch.charCodeAt(0) === 32)).toBe(true);

        const cursor = content.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe(9);
    });

    // #3273: Tab used to insert U+00A0 (charCode 160), which leaked into the
    // saved markdown and was not treated as whitespace by other tools. The
    // serialized document must contain only ordinary spaces.
    it('does not write any non-breaking space into the serialized markdown', async () => {
        const myRE = bootMyRE('hello\n');
        const content = contentByText(myRE, 'hello');

        tabAt(myRE, content, 5);

        await flush();
        const markdown = myRE.getMarkdown();
        expect(markdown).toContain(`hello${SPACE.repeat(4)}`);
        expect([...markdown].some(ch => ch.charCodeAt(0) === 160)).toBe(false);
    });

    it('honors a custom tabSize of 2 (narrower insert, caret advances by 2)', async () => {
        const myRE = bootMyRE('hello\n', { tabSize: 2 });
        expect(myRE.options.tabSize).toBe(2);
        const content = contentByText(myRE, 'hello');

        tabAt(myRE, content, 5);

        await flush();
        const text = blockText(myRE.getState(), 0);
        expect(text).toBe(`hello${SPACE.repeat(2)}`);
        expect(text.length).toBe(7);

        const cursor = content.getCursor();
        expect(cursor!.start.offset).toBe(7);
    });

    it('the tabSize-2 insert is strictly narrower than the tabSize-4 insert', async () => {
        // Only one DOM selection exists at a time, so capture each instance's
        // caret offset immediately after driving it, before booting the other.
        const wide = bootMyRE('x\n');
        const wideContent = contentByText(wide, 'x');
        tabAt(wide, wideContent, 1);
        await flush();
        const wideLen = blockText(wide.getState(), 0).length;
        const wideCaret = wideContent.getCursor()!.start.offset;

        const narrow = bootMyRE('x\n', { tabSize: 2 });
        const narrowContent = contentByText(narrow, 'x');
        tabAt(narrow, narrowContent, 1);
        await flush();
        const narrowLen = blockText(narrow.getState(), 0).length;
        const narrowCaret = narrowContent.getCursor()!.start.offset;

        expect(wideLen).toBe(5);
        expect(narrowLen).toBe(3);
        expect(narrowLen).toBeLessThan(wideLen);
        expect(wideCaret).toBe(5);
        expect(narrowCaret).toBe(3);
    });
});

describe('paragraphContent.tabHandler — indent / unindent a list item', () => {
    it('tab nests the second item under the first (2-space markdown indent)', async () => {
        const myRE = bootMyRE('- a\n- b\n');
        expect(myRE.getMarkdown()).toBe('- a\n- b\n');
        const b = contentByText(myRE, 'b');

        tabAt(myRE, b, 0);

        await flush();
        expect(myRE.getMarkdown()).toBe('- a\n  - b\n');
        const state = myRE.getState();
        expect(state.length).toBe(1);
        expect(state[0].name).toBe('bullet-list');
    });

    it('shift+Tab lifts the nested item back out to the top level', async () => {
        const myRE = bootMyRE('- a\n- b\n');
        const b = contentByText(myRE, 'b');

        tabAt(myRE, b, 0);
        await flush();
        expect(myRE.getMarkdown()).toBe('- a\n  - b\n');

        const nestedB = contentByText(myRE, 'b');
        tabAt(myRE, nestedB, 0, true);
        await flush();

        expect(myRE.getMarkdown()).toBe('- a\n- b\n');
        const state = myRE.getState();
        expect(state.length).toBe(1);
        expect(state[0].name).toBe('bullet-list');
    });
});

describe('paragraphContent.tabHandler — jump past a closing inline marker', () => {
    it('tab just inside a closing `**` moves the caret past the marker with no text change', async () => {
        const myRE = bootMyRE('**bold**\n');
        const content = contentByText(myRE, '**bold**');
        // Content text carries the raw markers: `**bold**` (length 8); the
        // closing `**` occupies offsets 6..8, so "just inside" is offset 6.
        expect(content.text).toBe('**bold**');

        tabAt(myRE, content, 6);

        await flush();
        expect(blockText(myRE.getState(), 0)).toBe('**bold**');
        const cursor = content.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe(8);
    });

    it('tab at the true end of the paragraph still inserts a tab (no marker to jump)', async () => {
        const myRE = bootMyRE('**bold**\n');
        const content = contentByText(myRE, '**bold**');

        tabAt(myRE, content, 8);

        await flush();
        const text = blockText(myRE.getState(), 0);
        expect(text).toBe(`**bold**${SPACE.repeat(4)}`);
        expect(content.getCursor()!.start.offset).toBe(12);
    });
});
