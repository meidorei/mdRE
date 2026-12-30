// @vitest-environment happy-dom

import type Content from '../../../base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../../../myre';

// #5342: Shift+Tab only outdents when the caret paragraph really sits in a
// nested list item — `paragraph > list item > list > list item`. The unindent
// check used to look only at the paragraph's great-grandparent, so a paragraph
// in `list item > block-quote > block-quote` was "outdented": the inner quote
// was moved into the outer list and the outer quote was dropped.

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

function shiftTabAt(myRE: MyRE, text: string): KeyboardEvent {
    const content = contentByText(myRE, text);
    myRE.editor.activeContentBlock = content;
    content.setCursor(text.length, text.length, true);
    const event = {
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        key: 'Tab',
        shiftKey: true,
    } as unknown as KeyboardEvent;
    content.tabHandler(event);
    return event;
}

async function settle(myRE: MyRE): Promise<void> {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    myRE.editor.transactions.flush();
}

describe('paragraphContent — Shift+Tab outside a nested list item is a no-op (#5342)', () => {
    const cases: Array<[name: string, markdown: string, target: string, options?: Record<string, unknown>]> = [
        ['two-level quote in a list item', '- a\n\n  > > q\n', 'q'],
        ['two-level quote in a task list item', '- [ ] a\n\n  > > q\n', 'q'],
        ['two-level quote in a nested list item', '- a\n  - b\n\n    > > q\n', 'q'],
        ['two-level quote in a list nested in a quote', '> - a\n>\n>   > > q\n', 'q'],
        ['footnote in a quote in a list item', '- a\n\n  > [^1]: note\n', 'note', { footnote: true }],
        ['single-level quote in a list item (already a no-op)', '- a\n\n  > q\n', 'q'],
    ];

    for (const [name, markdown, target, options] of cases) {
        it(name, async () => {
            const myRE = bootMyRE(markdown, options);
            const stateBefore = myRE.getState();
            const markdownBefore = myRE.getMarkdown();

            const event = shiftTabAt(myRE, target);
            await settle(myRE);

            expect(event.preventDefault).toHaveBeenCalled();
            expect(myRE.getState()).toEqual(stateBefore);
            expect(myRE.getMarkdown()).toBe(markdownBefore);
        });
    }
});

describe('paragraphContent — Shift+Tab still outdents nested list items', () => {
    const cases: Array<[name: string, markdown: string, target: string, expected: string]> = [
        ['nested bullet item (INDENT)', '- a\n  - b\n', 'b', '- a\n- b\n'],
        ['nested ordered item (INDENT)', '1. a\n   1. b\n', 'b', '1. a\n2. b\n'],
        ['nested task item (INDENT)', '- [ ] a\n  - [ ] b\n', 'b', '- [ ] a\n- [ ] b\n'],
        ['nested item with trailing paragraph (#4899)', '- a\n  - b\n\n  c\n', 'b', '- a\n\n- b\n\n  c\n'],
        ['nested list as the first child of an item (REPLACEMENT)', '- - b\n', 'b', '- b\n'],
    ];

    for (const [name, markdown, target, expected] of cases) {
        it(name, async () => {
            const myRE = bootMyRE(markdown);

            shiftTabAt(myRE, target);
            await settle(myRE);

            expect(myRE.getMarkdown()).toBe(expected);
        });
    }
});
