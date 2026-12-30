import type Content from '../block/base/content';
// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../myre';
import { createTextSelectionState } from '../selection/state';

// Coverage for myRE.updateParagraph — the block-type conversions the desktop
// Paragraph menu drives (added for the muyajs -> @myre/core migration). It
// accepts the marktext/muyajs label vocabulary and maps onto myRE's
// replaceBlockByLabel + list/heading handling. State flushes on rAF, so
// assertions wait via vi.waitFor.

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

function placeCursorOnFirstBlock(myRE: MyRE): Content {
    const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
    myRE.editor.activeContentBlock = first;
    return first;
}

// eslint-disable-next-line ts/no-explicit-any
function firstBlock(myRE: MyRE): any {
    return myRE.getState()[0];
}

describe('myRE.updateParagraph()', () => {
    it('turns a paragraph into a heading (text preserved)', async () => {
        const myRE = bootMyRE('hello world\n');
        placeCursorOnFirstBlock(myRE);
        myRE.updateParagraph('heading 1');
        await vi.waitFor(() => {
            const b = firstBlock(myRE);
            expect(b.name).toBe('atx-heading');
            expect(b.meta.level).toBe(1);
        });
        expect(myRE.getMarkdown()).toContain('hello world');
    });

    it('reset-to-paragraph turns a heading back into a paragraph', async () => {
        const myRE = bootMyRE('## a heading\n');
        placeCursorOnFirstBlock(myRE);
        myRE.updateParagraph('reset-to-paragraph');
        await vi.waitFor(() => {
            expect(firstBlock(myRE).name).toBe('paragraph');
        });
    });

    it('upgrade heading cycles paragraph -> h6 and h2 -> h1', async () => {
        const myRE = bootMyRE('plain\n');
        placeCursorOnFirstBlock(myRE);
        myRE.updateParagraph('upgrade heading');
        await vi.waitFor(() => {
            expect(firstBlock(myRE).name).toBe('atx-heading');
            expect(firstBlock(myRE).meta.level).toBe(6);
        });

        const myRE2 = bootMyRE('## two\n');
        placeCursorOnFirstBlock(myRE2);
        myRE2.updateParagraph('upgrade heading');
        await vi.waitFor(() => {
            expect(firstBlock(myRE2).meta.level).toBe(1);
        });
    });

    it('degrade heading lowers h1 -> h2', async () => {
        const myRE = bootMyRE('# one\n');
        placeCursorOnFirstBlock(myRE);
        myRE.updateParagraph('degrade heading');
        await vi.waitFor(() => {
            expect(firstBlock(myRE).meta.level).toBe(2);
        });
    });

    // Promote clamp: H1 is the top heading level, so `upgrade heading` on an
    // H1 is a no-op (the level stays 1) — _changeHeadingLevel returns early
    // when `level === 1`.
    it('upgrade heading on h1 is a no-op (stays level 1)', async () => {
        const myRE = bootMyRE('# one\n');
        placeCursorOnFirstBlock(myRE);
        expect(firstBlock(myRE).name).toBe('atx-heading');
        expect(firstBlock(myRE).meta.level).toBe(1);
        myRE.updateParagraph('upgrade heading');
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        expect(firstBlock(myRE).name).toBe('atx-heading');
        expect(firstBlock(myRE).meta.level).toBe(1);
        expect(myRE.getMarkdown()).toContain('# one');
    });

    // Demote clamp: degrading an H6 drops past the heading floor, so the block
    // becomes a plain paragraph (newLevel === 0 -> 'paragraph' label).
    it('degrade heading on h6 turns it into a paragraph', async () => {
        const myRE = bootMyRE('###### six\n');
        placeCursorOnFirstBlock(myRE);
        expect(firstBlock(myRE).name).toBe('atx-heading');
        expect(firstBlock(myRE).meta.level).toBe(6);
        myRE.updateParagraph('degrade heading');
        await vi.waitFor(() => {
            expect(firstBlock(myRE).name).toBe('paragraph');
        });
        expect(myRE.getMarkdown()).toContain('six');
        expect(myRE.getMarkdown()).not.toContain('# six');
    });

    it('turns a paragraph into a blockquote', async () => {
        const myRE = bootMyRE('quote me\n');
        placeCursorOnFirstBlock(myRE);
        myRE.updateParagraph('blockquote');
        await vi.waitFor(() => {
            expect(firstBlock(myRE).name).toBe('block-quote');
        });
    });

    it('turns a paragraph into a bullet list', async () => {
        const myRE = bootMyRE('item\n');
        placeCursorOnFirstBlock(myRE);
        myRE.updateParagraph('ul-bullet');
        await vi.waitFor(() => {
            expect(firstBlock(myRE).name).toBe('bullet-list');
        });
    });

    it('converts a bullet list to an ordered list, preserving items', async () => {
        const myRE = bootMyRE('- one\n- two\n');
        placeCursorOnFirstBlock(myRE);
        expect(firstBlock(myRE).name).toBe('bullet-list');
        myRE.updateParagraph('ol-order');
        await vi.waitFor(() => {
            const b = firstBlock(myRE);
            expect(b.name).toBe('order-list');
            expect(b.children.length).toBe(2);
        });
    });

    it('toggles loose/tight on the current list', async () => {
        const myRE = bootMyRE('- a\n- b\n');
        placeCursorOnFirstBlock(myRE);
        const before = firstBlock(myRE).meta.loose;
        myRE.updateParagraph('loose-list-item');
        await vi.waitFor(() => {
            expect(firstBlock(myRE).meta.loose).toBe(!before);
        });
    });

    it('keeps the cursor in the same list item when toggling loose/tight', async () => {
        const myRE = bootMyRE('- a\n- b\n');
        const list = myRE.editor.scrollPage!.firstContentInDescendant()!.outMostBlock!;
        const second = list.lastContentInDescendant()!;
        // Caret at the end of the SECOND item ('b').
        second.setCursor(1, 1, true);
        expect(myRE.editor.activeContentBlock).toBe(second);

        myRE.updateParagraph('loose-list-item');
        await vi.waitFor(() => {
            expect(firstBlock(myRE).meta.loose).toBe(true);
        });

        // The caret must stay in the second item at the same offset, not jump
        // back to the first item at offset 0.
        expect(myRE.editor.activeContentBlock?.text).toBe('b');
        expect(myRE.editor.selection.anchor?.offset).toBe(1);
    });

    it('keeps a multi-item selection spanning list items when toggling loose/tight', async () => {
        const myRE = bootMyRE('1. a\n2. b\n3. c\n');
        const list = myRE.editor.scrollPage!.firstContentInDescendant()!.outMostBlock!;
        const first = list.firstContentInDescendant()!;
        const third = list.lastContentInDescendant()!;

        // Simulate Chromium reporting a live selection spanning item 1 ('a') to
        // item 3 ('c'). happy-dom's Selection.extend can't build a cross-node
        // range, so the real menu scenario (getSelection returns the range) is
        // stubbed here; the assertions below exercise the path re-resolution.
        const liveSelection = {
            anchor: { offset: 0, block: first, path: first.path },
            focus: { offset: 1, block: third, path: third.path },
            isCollapsed: false,
            isSelectionInSameBlock: false,
            direction: 'forward',
        };
        myRE.setSelection(createTextSelectionState(liveSelection.anchor, liveSelection.focus));
        myRE.editor.activeContentBlock = third;

        myRE.updateParagraph('loose-list-item');
        await vi.waitFor(() => {
            expect(firstBlock(myRE).meta.loose).toBe(true);
        });

        // The selection must still span the first and third items, not collapse
        // to a single item.
        const sel = myRE.editor.selection;
        expect(sel.anchorBlock?.text).toBe('a');
        expect(sel.focusBlock?.text).toBe('c');
        expect(sel.anchorBlock).not.toBe(sel.focusBlock);
        expect(sel.anchor?.offset).toBe(0);
        expect(sel.focus?.offset).toBe(1);
    });

    it('maps the command-palette ol-bullet label to an ordered list', async () => {
        const myRE = bootMyRE('item\n');
        placeCursorOnFirstBlock(myRE);
        myRE.updateParagraph('ol-bullet');
        await vi.waitFor(() => {
            expect(firstBlock(myRE).name).toBe('order-list');
        });
    });

    it('reset-to-paragraph unwraps a list into paragraphs, preserving items', async () => {
        const myRE = bootMyRE('- one\n- two\n');
        placeCursorOnFirstBlock(myRE);
        myRE.updateParagraph('reset-to-paragraph');
        await vi.waitFor(() => {
            const state = myRE.getState();
            expect(state.length).toBe(2);
            expect(state.every(b => b.name === 'paragraph')).toBe(true);
        });
        expect(myRE.getMarkdown()).toContain('one');
        expect(myRE.getMarkdown()).toContain('two');
    });

    it('selecting the active list type toggles the list off, preserving items', async () => {
        const myRE = bootMyRE('- a\n- b\n');
        placeCursorOnFirstBlock(myRE);
        myRE.updateParagraph('ul-bullet');
        await vi.waitFor(() => {
            const state = myRE.getState();
            expect(state.length).toBe(2);
            expect(state.every(b => b.name === 'paragraph')).toBe(true);
        });
    });

    it('does not convert a non-empty paragraph to hr (content guard)', async () => {
        const myRE = bootMyRE('keep me\n');
        placeCursorOnFirstBlock(myRE);
        myRE.updateParagraph('hr');
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        expect(firstBlock(myRE).name).toBe('paragraph');
        expect(myRE.getMarkdown()).toContain('keep me');
    });

    // HR positive path: an empty paragraph passes the content guard, so `hr`
    // replaces it with a thematic-break AND inserts a fresh trailing paragraph
    // so the user is never stranded on the un-editable rule. The cursor lands
    // in that trailing paragraph.
    it('converts an empty paragraph to an hr, leaving a trailing paragraph with the cursor', async () => {
        const myRE = bootMyRE('');
        const first = placeCursorOnFirstBlock(myRE);
        expect(firstBlock(myRE).name).toBe('paragraph');
        expect(first.text).toBe('');

        myRE.updateParagraph('hr');

        await vi.waitFor(() => {
            const state = myRE.getState();
            expect(state.length).toBe(2);
            expect(state[0].name).toBe('thematic-break');
            expect(state[1].name).toBe('paragraph');
        });

        const state = myRE.getState();
        expect((state[1] as { text: string }).text).toBe('');

        // The cursor moved off the original paragraph into the trailing one:
        // the active content block is the trailing paragraph's leaf.
        const active = myRE.editor.activeContentBlock;
        expect(active).not.toBeNull();
        const trailing = myRE.editor.scrollPage!.lastContentInDescendant();
        expect(active).toBe(trailing);
    });

    // G4 regression: the plain 'paragraph' menu item must not collapse a list /
    // blockquote into a single paragraph built from the first item's text. Legacy
    // muyajs treated this as a no-op inside a container; the migrated engine used
    // to fall through to replaceBlockByLabel on the whole container and silently
    // lose every item but the first.
    it('\'paragraph\' on a 2-item bullet list is a no-op, preserving both items', async () => {
        const myRE = bootMyRE('- one\n- two\n');
        placeCursorOnFirstBlock(myRE);
        expect(firstBlock(myRE).name).toBe('bullet-list');
        myRE.updateParagraph('paragraph');
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        const state = myRE.getState();
        expect(state.length).toBe(1);
        expect(state[0].name).toBe('bullet-list');
        const md = myRE.getMarkdown();
        expect(md).toContain('one');
        expect(md).toContain('two');
    });

    it('\'paragraph\' on a 2-line blockquote is a no-op, preserving both lines', async () => {
        const myRE = bootMyRE('> a\n>\n> b\n');
        placeCursorOnFirstBlock(myRE);
        expect(firstBlock(myRE).name).toBe('block-quote');
        myRE.updateParagraph('paragraph');
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        const state = myRE.getState();
        expect(state.length).toBe(1);
        expect(state[0].name).toBe('block-quote');
        const md = myRE.getMarkdown();
        expect(md).toContain('a');
        expect(md).toContain('b');
    });

    it('\'paragraph\' still converts a leaf block (heading) back to a paragraph', async () => {
        const myRE = bootMyRE('## a heading\n');
        placeCursorOnFirstBlock(myRE);
        myRE.updateParagraph('paragraph');
        await vi.waitFor(() => {
            expect(firstBlock(myRE).name).toBe('paragraph');
        });
        expect(myRE.getMarkdown()).toContain('a heading');
    });

    // G4 follow-up: the leaf — not the whole container — is the conversion
    // target. A heading nested in a list item must convert to a paragraph in
    // place, leaving the list (and the rest of its items) untouched. The earlier
    // "no-op on any list/blockquote container" guard wrongly suppressed this.
    it('\'paragraph\' converts a heading inside a list item, leaving the list intact', async () => {
        const myRE = bootMyRE('- # heading in item\n- second item\n');
        // Cursor lands on the heading's content inside the first list item.
        placeCursorOnFirstBlock(myRE);
        expect(firstBlock(myRE).name).toBe('bullet-list');

        myRE.updateParagraph('paragraph');

        await vi.waitFor(() => {
            const list = firstBlock(myRE);
            // The first item's heading became a paragraph...
            expect(list.children[0].children[0].name).toBe('paragraph');
        });

        const list = firstBlock(myRE);
        // ...and the container is still a 2-item bullet list — nothing collapsed.
        expect(list.name).toBe('bullet-list');
        expect(list.children.length).toBe(2);
        const md = myRE.getMarkdown();
        expect(md).toContain('heading in item');
        expect(md).toContain('second item');
        // The atx hash run is gone now that the heading is a plain paragraph.
        expect(md).not.toContain('# heading in item');
    });
});
