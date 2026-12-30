// @vitest-environment happy-dom

import type Content from '../../../base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../../../myre';

// #3223: Shift+Tab on a list item whose containing list is the FIRST child of
// an outer list item takes the REPLACEMENT path in `_unindentListItem`. That
// branch promoted the paragraph but — unlike the INDENT branch — never called
// setCursor, so the caret was left on the detached original block and lost.
// These tests boot real MyRE, drive Shift+Tab through the handler, and assert
// the caret lands on the promoted paragraph.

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

describe('paragraphContent.tabHandler — Shift+Tab REPLACEMENT keeps the caret (#3223)', () => {
    // `- - A\n  - B\n`: the outer list item's first (and only) child is the
    // inner list [A, B], so `list.prev` is null -> REPLACEMENT path.
    it('promotes B and lands the caret on the promoted paragraph', async () => {
        const myRE = bootMyRE('- - A\n  - B\n');
        const b = contentByText(myRE, 'B');

        tabAt(myRE, b, 1, true);

        await flush();

        const promoted = contentByText(myRE, 'B');
        const cursor = promoted.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe(1);
        expect(myRE.editor.activeContentBlock).toBe(promoted);
    });
});
