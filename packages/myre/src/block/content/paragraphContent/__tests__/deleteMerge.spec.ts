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

function deleteAtEnd(myRE: MyRE, content: Content): { preventDefault: ReturnType<typeof vi.fn> } {
    myRE.editor.activeContentBlock = content;
    const offset = content.text.length;
    content.setCursor(offset, offset, true);
    const event = {
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        key: 'Delete',
    } as unknown as KeyboardEvent & { preventDefault: ReturnType<typeof vi.fn> };
    content.deleteHandler(event);
    return event;
}

function flush(): Promise<void> {
    return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

function blockText(state: ReturnType<MyRE['getState']>, index: number): string {
    return (state[index] as { text: string }).text;
}

describe('forward Delete at end-of-paragraph — merge with next block', () => {
    it('appends `beta` onto the end of `alpha` into a single paragraph', async () => {
        const myRE = bootMyRE('alpha\n\nbeta\n');
        const alpha = contentByText(myRE, 'alpha');

        deleteAtEnd(myRE, alpha);

        await flush();
        const state = myRE.getState();
        expect(state.length).toBe(1);
        expect(state[0].name).toBe('paragraph');
        expect(blockText(state, 0)).toBe('alphabeta');
    });

    it('calls preventDefault so the native delete cannot drop the first appended char', () => {
        const myRE = bootMyRE('alpha\n\nbeta\n');
        const alpha = contentByText(myRE, 'alpha');

        const event = deleteAtEnd(myRE, alpha);

        expect(event.preventDefault).toHaveBeenCalled();
    });

    it('lands the caret at the join point (end of the former first paragraph)', async () => {
        const myRE = bootMyRE('alpha\n\nbeta\n');
        const alpha = contentByText(myRE, 'alpha');

        deleteAtEnd(myRE, alpha);

        await flush();
        const merged = contentByText(myRE, 'alphabeta');
        const cursor = merged.getCursor();
        expect(cursor).not.toBeNull();
        expect(cursor!.start.offset).toBe(5);
    });
});

// #1845 — forward-Delete at the end of an empty list item must pull the next
// item's WHOLE content up, not just its paragraph. The next item held a nested
// sublist (`- D`) as a sibling of its paragraph; merging only the paragraph and
// removing it stranded that sublist as the item's sole child, which serializes
// with a doubled bullet (`* - D`).
describe('forward Delete merging a list item that owns a nested sublist (#1845)', () => {
    function emptyFirstItemThenDelete(myRE: MyRE): void {
        const first = contentByText(myRE, 'a');
        first.text = '';
        deleteAtEnd(myRE, first);
    }

    it('does not strand the nested sublist with a doubled bullet', async () => {
        const myRE = bootMyRE('* a\n\n* C\n  \n  - D\n');

        emptyFirstItemThenDelete(myRE);

        await flush();
        const markdown = myRE.getMarkdown();
        expect(markdown).not.toMatch(/\*\s+-\s+D/);
        expect(markdown).toContain('  - D');
    });

    it('moves the merged text and sublist into the first item and drops the empty one', async () => {
        const myRE = bootMyRE('* a\n\n* C\n  \n  - D\n');

        emptyFirstItemThenDelete(myRE);

        await flush();
        const state = myRE.getState();
        expect(state.length).toBe(1);
        const list = state[0] as { name: string; children: unknown[] };
        expect(list.name).toBe('bullet-list');
        expect(list.children.length).toBe(1);
        const item = list.children[0] as { name: string; children: unknown[] };
        expect(item.name).toBe('list-item');
        expect(item.children[0]).toMatchObject({ name: 'paragraph', text: 'C' });
        expect(item.children[1]).toMatchObject({ name: 'bullet-list' });
        const sublist = item.children[1] as { children: Array<{ children: unknown[] }> };
        expect(sublist.children[0].children[0]).toMatchObject({
            name: 'paragraph',
            text: 'D',
        });
    });

    it('moves the nested sublist of a task list item as well', () => {
        const myRE = bootMyRE('- [ ] a\n- [ ] C\n  - D\n');

        emptyFirstItemThenDelete(myRE);

        myRE.flush();
        expect(myRE.getMarkdown()).toBe('- [ ] C\n  - D\n');
    });
});

// #5423 — the #1845 move applies to list items only.
describe('forward Delete merging the first paragraph of a blockquote (#5423)', () => {
    it('keeps the rest of the blockquote quoted', () => {
        const myRE = bootMyRE('a\n\n> p\n>\n> q\n');

        deleteAtEnd(myRE, contentByText(myRE, 'a'));

        myRE.flush();
        expect(myRE.getMarkdown()).toBe('ap\n\n> q\n');
    });

    it('keeps the rest of a blockquote nested in a list item quoted', () => {
        const myRE = bootMyRE('- a\n\n  > p\n  >\n  > q\n');

        deleteAtEnd(myRE, contentByText(myRE, 'a'));

        myRE.flush();
        expect(myRE.getMarkdown()).toBe('- ap\n\n  > q\n');
    });
});

describe('forward Delete at end of a code block — no merge', () => {
    it('leaves the state unchanged (codeBlockContent has no merging deleteHandler)', async () => {
        const myRE = bootMyRE('```js\nx\n```\n');
        const before = JSON.stringify(myRE.getState());
        const code = contentByText(myRE, 'x');

        deleteAtEnd(myRE, code);

        await flush();
        const after = JSON.stringify(myRE.getState());
        expect(after).toBe(before);
        const state = myRE.getState();
        expect(state.length).toBe(1);
        expect(state[0].name).toBe('code-block');
    });

    it('preventDefaults at end-of-text but performs no model merge', () => {
        const myRE = bootMyRE('```js\nx\n```\n');
        const code = contentByText(myRE, 'x');

        const event = deleteAtEnd(myRE, code);

        expect(event.preventDefault).toHaveBeenCalled();
        expect(code.text).toBe('x');
    });
});
