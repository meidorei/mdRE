// @vitest-environment happy-dom

import type Content from '../block/base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../myre';

// Coverage for the programmatic block-editing API added for the
// muyajs -> @myre/core desktop migration: duplicate / insertParagraph /
// deleteParagraph. These drive the desktop Edit/Paragraph menu actions,
// which previously had no public entrypoint on @myre/core.
//
// Block-tree mutations dispatch json1 ops that flush to the document state on
// the next animation frame (see JSONState._emitStateChange), so assertions on
// getState() are wrapped in vi.waitFor to await that flush.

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

// Block-level ops resolve their target via the active content block's
// outMostBlock — the way the editor tracks the cursor after a click. Set it
// directly to simulate the cursor sitting in the first block.
function placeCursorOnFirstBlock(myRE: MyRE): Content {
    const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
    myRE.editor.activeContentBlock = first;
    return first;
}

// Place the cursor on the leaf content block whose text matches `text`, the way
// a click sets `activeContentBlock`. Used to exercise nested-block anchoring.
function placeCursorOn(myRE: MyRE, text: string): Content {
    let target: Content | null = null;
    const visit = (block: { text?: string; constructor: { blockName?: string }; children?: { forEach: (cb: (b: unknown) => void) => void } }) => {
        if (
            (block.constructor as { blockName?: string }).blockName?.endsWith('.content')
            && block.text === text
        ) {
            target = block as unknown as Content;
        }
        block.children?.forEach(b => visit(b as typeof block));
    };
    visit(myRE.editor.scrollPage as unknown as Parameters<typeof visit>[0]);
    if (!target)
        throw new Error(`content block with text "${text}" not found`);
    myRE.editor.activeContentBlock = target;
    return target;
}

describe('myRE block editing api', () => {
    it('duplicate() copies the current block in place', async () => {
        const myRE = bootMyRE('# Title\n\nbody\n');
        placeCursorOnFirstBlock(myRE);
        myRE.duplicate();
        await vi.waitFor(() => {
            const after = myRE.getState();
            expect(after.length).toBe(3);
            expect(after[0].name).toBe('atx-heading');
            expect(after[1].name).toBe('atx-heading');
            expect(after[2].name).toBe('paragraph');
        });
    });

    it('insertParagraph() inserts an empty paragraph after by default', async () => {
        const myRE = bootMyRE('# Title\n');
        placeCursorOnFirstBlock(myRE);
        myRE.insertParagraph();
        await vi.waitFor(() => {
            const after = myRE.getState();
            expect(after.length).toBe(2);
            expect(after[0].name).toBe('atx-heading');
            expect(after[1].name).toBe('paragraph');
        });
    });

    it('insertParagraph("before", text) inserts before with the given text', async () => {
        const myRE = bootMyRE('# Title\n');
        placeCursorOnFirstBlock(myRE);
        myRE.insertParagraph('before', 'intro');
        await vi.waitFor(() => {
            const after = myRE.getState();
            expect(after.length).toBe(2);
            expect(after[0].name).toBe('paragraph');
            expect(after[1].name).toBe('atx-heading');
        });
        expect(myRE.getMarkdown()).toContain('intro');
    });

    it('insertParagraph("after", text, true) anchors at the outermost block in nested structures', async () => {
        // The explicit "Create Paragraph Below" caller passes outMost=true, so a
        // cursor inside a blockquote inserts the new paragraph AFTER the whole
        // blockquote at document root — not as an inner sibling.
        const myRE = bootMyRE('> quoted line\n');
        placeCursorOn(myRE, 'quoted line');
        myRE.insertParagraph('after', 'OUTERSIBLING', true);
        await vi.waitFor(() => {
            const after = myRE.getState();
            expect(after.length).toBe(2);
            expect(after[0].name).toBe('block-quote');
            expect(after[1].name).toBe('paragraph');
        });
        expect(myRE.getMarkdown()).toContain('OUTERSIBLING');
    });

    it('deleteParagraph() removes the current block and keeps the rest', async () => {
        const myRE = bootMyRE('# Title\n\nbody\n');
        placeCursorOnFirstBlock(myRE);
        myRE.deleteParagraph();
        await vi.waitFor(() => {
            const after = myRE.getState();
            expect(after.length).toBe(1);
            expect(after[0].name).toBe('paragraph');
        });
    });

    it('deleteParagraph() on the only block leaves a single empty paragraph', async () => {
        const myRE = bootMyRE('# Title\n');
        placeCursorOnFirstBlock(myRE);
        myRE.deleteParagraph();
        await vi.waitFor(() => {
            const after = myRE.getState();
            expect(after.length).toBe(1);
            expect(after[0].name).toBe('paragraph');
        });
    });
});
