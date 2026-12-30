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

function enterAt(myRE: MyRE, content: Content, offset: number): { preventDefault: ReturnType<typeof vi.fn> } {
    myRE.editor.activeContentBlock = content;
    content.setCursor(offset, offset, true);
    const event = {
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        shiftKey: false,
        key: 'Enter',
    } as unknown as KeyboardEvent & { preventDefault: ReturnType<typeof vi.fn> };
    content.enterHandler(event);
    return event;
}

function flush(): Promise<void> {
    return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

function blockText(state: ReturnType<MyRE['getState']>, index: number): string {
    return (state[index] as { text: string }).text;
}

describe('enter mid-paragraph — split into two paragraphs', () => {
    it('keeps `hello` on the first block and moves ` world` onto the new block', async () => {
        const myRE = bootMyRE('hello world\n');
        const content = contentByText(myRE, 'hello world');

        enterAt(myRE, content, 5);

        await flush();
        const state = myRE.getState();
        expect(state.length).toBe(2);
        expect(state[0].name).toBe('paragraph');
        expect(state[1].name).toBe('paragraph');
        expect(blockText(state, 0)).toBe('hello');
        expect(blockText(state, 1)).toBe(' world');
    });

    it('lands the caret at offset 0 of the new (second) block', async () => {
        const myRE = bootMyRE('hello world\n');
        const content = contentByText(myRE, 'hello world');

        enterAt(myRE, content, 5);

        await flush();
        const newBlock = contentByText(myRE, ' world');
        const cursor = newBlock.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe(0);
    });

    it('calls preventDefault so the browser cannot also insert a native newline', () => {
        const myRE = bootMyRE('hello world\n');
        const content = contentByText(myRE, 'hello world');

        const event = enterAt(myRE, content, 5);

        expect(event.preventDefault).toHaveBeenCalled();
    });
});

describe('enter at offset 0 — all text moves to the new block', () => {
    it('leaves the first block empty and carries the whole text onto the second', async () => {
        const myRE = bootMyRE('hello world\n');
        const content = contentByText(myRE, 'hello world');

        enterAt(myRE, content, 0);

        await flush();
        const state = myRE.getState();
        expect(state.length).toBe(2);
        expect(state[0].name).toBe('paragraph');
        expect(state[1].name).toBe('paragraph');
        expect(blockText(state, 0)).toBe('');
        expect(blockText(state, 1)).toBe('hello world');
    });

    it('lands the caret at offset 0 of the new block holding the text', async () => {
        const myRE = bootMyRE('hello world\n');
        const content = contentByText(myRE, 'hello world');

        enterAt(myRE, content, 0);

        await flush();
        const newBlock = contentByText(myRE, 'hello world');
        const cursor = newBlock.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe(0);
    });
});

describe('enter at end-of-text — appends an empty paragraph with the caret in it', () => {
    it('keeps the full text on the first block and adds an empty second block', async () => {
        const myRE = bootMyRE('hello world\n');
        const content = contentByText(myRE, 'hello world');

        enterAt(myRE, content, content.text.length);

        await flush();
        const state = myRE.getState();
        expect(state.length).toBe(2);
        expect(state[0].name).toBe('paragraph');
        expect(state[1].name).toBe('paragraph');
        expect(blockText(state, 0)).toBe('hello world');
        expect(blockText(state, 1)).toBe('');
    });

    it('lands the caret at offset 0 of the new empty block', async () => {
        const myRE = bootMyRE('hello world\n');
        const content = contentByText(myRE, 'hello world');

        enterAt(myRE, content, content.text.length);

        await flush();
        const state = myRE.getState();
        expect(blockText(state, 1)).toBe('');
        const empty = contentByText(myRE, '');
        const cursor = empty.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe(0);
    });
});
