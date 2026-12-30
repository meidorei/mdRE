// @vitest-environment happy-dom

import type { TState } from '../../../../state/types';
import type Content from '../../../base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../../../myre';

// #5349: Tab nests an item under the previous item and appended it to that
// item's trailing sublist even when the sublist holds the other item kind, so
// a task item landed in a bullet list (or a plain item in a task list). The
// item keeps its kind and gets a list of its own kind after that sublist — the
// structure the parser builds when the saved markdown is reopened.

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

function indent(myRE: MyRE, text: string): void {
    const content = contentByText(myRE, text);
    myRE.editor.activeContentBlock = content;
    content.setCursor(0, 0, true);
    const event = {
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        key: 'Tab',
        shiftKey: false,
    } as unknown as KeyboardEvent;
    content.tabHandler(event);
    myRE.editor.transactions.flush();
}

const LIST_ITEM_KIND: Record<string, string> = {
    'bullet-list': 'list-item',
    'order-list': 'list-item',
    'task-list': 'task-list-item',
};

function assertListsHoldTheirOwnItems(state: TState[]): void {
    for (const node of state) {
        if (!('children' in node) || !Array.isArray(node.children))
            continue;
        const itemKind = LIST_ITEM_KIND[node.name];
        if (itemKind) {
            for (const child of node.children)
                expect(child.name, `${node.name} must not hold ${child.name}`).toBe(itemKind);
        }
        assertListsHoldTheirOwnItems(node.children as TState[]);
    }
}

/**
 * Ordered lists keep the markers they were parsed with (`sourceMarkers`,
 * `orderMarker`) as serialization hints. An edit leaves them describing the
 * parsed list, so they are not part of the structure compared across reopen.
 */
function structureOf(states: TState[]): TState[] {
    return JSON.parse(JSON.stringify(states, (key, value) => {
        if (key === 'sourceMarkers')
            return undefined;
        if (key === 'meta' && Object.keys(value).length === 1 && 'orderMarker' in value)
            return undefined;
        return value;
    }));
}

function expectStableAcrossReopen(myRE: MyRE): void {
    const state = structureOf(myRE.editor.jsonState.getState());
    const markdown = myRE.getMarkdown();
    myRE.setContent(markdown);
    expect(structureOf(myRE.editor.jsonState.getState())).toEqual(state);
    expect(myRE.getMarkdown()).toBe(markdown);
}

function paragraph(text: string): TState {
    return { name: 'paragraph', text } as TState;
}

function item(text: string, ...children: TState[]): TState {
    return { name: 'list-item', children: [paragraph(text), ...children] } as TState;
}

function task(text: string, checked = false, ...children: TState[]): TState {
    return { name: 'task-list-item', meta: { checked }, children: [paragraph(text), ...children] } as TState;
}

function bullets(...children: TState[]): TState {
    return { name: 'bullet-list', meta: { marker: '-', loose: false }, children } as TState;
}

function tasks(...children: TState[]): TState {
    return { name: 'task-list', meta: { marker: '-', loose: false }, children } as TState;
}

describe('paragraphContent — Tab into a sublist of the other item kind (#5349)', () => {
    it('gives a task item a task list after the previous item\'s bullet sublist', () => {
        const myRE = bootMyRE('- [ ] a\n  - b\n- [ ] c\n');
        indent(myRE, 'c');

        const state = myRE.editor.jsonState.getState();
        assertListsHoldTheirOwnItems(state);
        expect(state).toEqual([
            tasks(task('a', false, bullets(item('b')), tasks(task('c')))),
        ]);
        expectStableAcrossReopen(myRE);
    });

    it('gives a plain item a bullet list after the previous item\'s task sublist', () => {
        const myRE = bootMyRE('- a\n  - [ ] b\n- c\n');
        indent(myRE, 'c');

        const state = myRE.editor.jsonState.getState();
        assertListsHoldTheirOwnItems(state);
        expect(state).toEqual([
            bullets(item('a', tasks(task('b')), bullets(item('c')))),
        ]);
        expectStableAcrossReopen(myRE);
    });

    it('keeps an ordered item ordered next to a task sublist', () => {
        const myRE = bootMyRE('1. a\n   - [ ] b\n2. c\n');
        indent(myRE, 'c');

        const state = myRE.editor.jsonState.getState();
        assertListsHoldTheirOwnItems(state);
        const outer = state[0] as { name: string; children: Array<{ children: TState[] }> };
        expect(outer.name).toBe('order-list');
        expect(outer.children).toHaveLength(1);
        expect(outer.children[0].children.map(child => child.name)).toEqual(['paragraph', 'task-list', 'order-list']);
        expectStableAcrossReopen(myRE);
    });

    it('keeps the checked state and the caret, and the next item of that kind joins the new list', () => {
        const myRE = bootMyRE('- [ ] a\n  - b\n- [x] c\n- [ ] d\n');
        indent(myRE, 'c');

        const active = myRE.editor.activeContentBlock!;
        expect(active.text).toBe('c');
        expect(active.getCursor()!.start.offset).toBe(0);

        indent(myRE, 'd');
        const state = myRE.editor.jsonState.getState();
        assertListsHoldTheirOwnItems(state);
        expect(state).toEqual([
            tasks(task('a', false, bullets(item('b')), tasks(task('c', true), task('d')))),
        ]);
        expectStableAcrossReopen(myRE);
    });

    it('stays stable across a reopen when the lists are loose', () => {
        const myRE = bootMyRE('- [ ] a\n\n  - b\n\n- [ ] c\n');
        indent(myRE, 'c');

        assertListsHoldTheirOwnItems(myRE.editor.jsonState.getState());
        expectStableAcrossReopen(myRE);
    });
});

describe('paragraphContent — Tab keeps working where the kinds already match (#5349)', () => {
    it('appends to a sublist of the same kind', () => {
        const myRE = bootMyRE('- a\n  - b\n- c\n');
        indent(myRE, 'c');

        expect(myRE.editor.jsonState.getState()).toEqual([
            bullets(item('a', bullets(item('b'), item('c')))),
        ]);
        expectStableAcrossReopen(myRE);
    });

    it('creates a sublist of the item\'s own kind when the previous item has none', () => {
        const myRE = bootMyRE('- [ ] a\n- [ ] c\n');
        indent(myRE, 'c');

        expect(myRE.editor.jsonState.getState()).toEqual([
            tasks(task('a', false, tasks(task('c')))),
        ]);
        expectStableAcrossReopen(myRE);
    });

    it('undo restores the document', () => {
        const myRE = bootMyRE('- [ ] a\n  - b\n- [ ] c\n');
        const before = myRE.getMarkdown();
        indent(myRE, 'c');
        myRE.undo();
        myRE.editor.transactions.flush();

        expect(myRE.getMarkdown()).toBe(before);
    });
});
