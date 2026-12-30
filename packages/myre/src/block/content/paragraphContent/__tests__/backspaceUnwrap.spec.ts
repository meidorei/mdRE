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

function backspaceAtStart(myRE: MyRE, content: Content): void {
    myRE.editor.activeContentBlock = content;
    content.setCursor(0, 0, true);
    const event = {
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        key: 'Backspace',
    } as unknown as KeyboardEvent;
    content.backspaceHandler(event);
}

function flush(): Promise<void> {
    return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

function blockText(state: ReturnType<MyRE['getState']>, index: number): string {
    return (state[index] as { text: string }).text;
}

describe('backspace at start-of-paragraph — merge with previous block', () => {
    it('merges `beta` onto the end of `alpha` into a single paragraph', async () => {
        const myRE = bootMyRE('alpha\n\nbeta\n');
        const beta = contentByText(myRE, 'beta');

        backspaceAtStart(myRE, beta);

        await flush();
        const state = myRE.getState();
        expect(state.length).toBe(1);
        expect(state[0].name).toBe('paragraph');
        expect(blockText(state, 0)).toBe('alphabeta');
    });

    it('lands the caret at the join point (end of the former first paragraph)', async () => {
        const myRE = bootMyRE('alpha\n\nbeta\n');
        const beta = contentByText(myRE, 'beta');

        backspaceAtStart(myRE, beta);

        // The merge flushes on the next animation frame; await it before reading
        // the merged tree, otherwise contentByText/getCursor observe the
        // pre-merge state.
        await flush();
        const merged = contentByText(myRE, 'alphabeta');
        const cursor = merged.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe(5);
    });

    it('is a no-op for the first paragraph in the document (no previous block)', async () => {
        const myRE = bootMyRE('only\n');
        const only = contentByText(myRE, 'only');

        backspaceAtStart(myRE, only);

        await flush();
        const state = myRE.getState();
        expect(state.length).toBe(1);
        expect(blockText(state, 0)).toBe('only');
    });
});

describe('backspace at start-of-paragraph — unwrap block-quote / list', () => {
    it('unwraps an only-child quote paragraph out of the block-quote', async () => {
        const myRE = bootMyRE('> quoted\n');
        const quoted = contentByText(myRE, 'quoted');

        backspaceAtStart(myRE, quoted);

        await flush();
        const state = myRE.getState();
        expect(state.length).toBe(1);
        expect(state[0].name).toBe('paragraph');
        expect(blockText(state, 0)).toBe('quoted');
    });

    it('unwraps an only/first list item out of the list to a paragraph', async () => {
        const myRE = bootMyRE('- item one\n');
        const item = contentByText(myRE, 'item one');

        backspaceAtStart(myRE, item);

        await flush();
        const state = myRE.getState();
        expect(state.length).toBe(1);
        expect(state[0].name).toBe('paragraph');
        expect(blockText(state, 0)).toBe('item one');
    });

    it('keeps the remaining items when the FIRST of several list items is unwrapped', async () => {
        const myRE = bootMyRE('- one\n- two\n- three\n');
        const first = contentByText(myRE, 'one');

        backspaceAtStart(myRE, first);

        await flush();
        const md = myRE.getMarkdown();
        expect(md).toContain('one');
        expect(md).toContain('two');
        expect(md).toContain('three');
        const state = myRE.getState();
        expect(state[0].name).toBe('paragraph');
        expect(blockText(state, 0)).toBe('one');
        expect(state[1].name).toBe('bullet-list');
    });

    it('merges a MIDDLE list item into the previous item, preserving all text', async () => {
        const myRE = bootMyRE('- one\n- two\n- three\n');
        const two = contentByText(myRE, 'two');

        backspaceAtStart(myRE, two);

        await flush();
        const md = myRE.getMarkdown();
        expect(md).toContain('one');
        expect(md).toContain('two');
        expect(md).toContain('three');
        const state = myRE.getState();
        expect(state.length).toBe(1);
        expect(state[0].name).toBe('bullet-list');
    });
});
