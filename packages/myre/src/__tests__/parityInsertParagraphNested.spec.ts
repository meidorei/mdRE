// @vitest-environment happy-dom

import type Content from '../block/base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../myre';

// Context-menu insertion stays inside the immediate container; Create Paragraph
// Below explicitly opts into the outermost container.

const bootedMyREs: MyRE[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    // `destroy()` detaches the engine's DOM listeners — including the
    // `document`-level handlers registered during init — and removes the host
    // node, so listeners don't leak across tests.
    while (bootedMyREs.length)
        bootedMyREs.pop()!.destroy();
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
    bootedMyREs.push(myRE);
    return myRE;
}

// Find the leaf content block whose text matches `text` and place the cursor on
// it (the way a click sets `activeContentBlock`).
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

interface IStateNode { name: string; text?: string; children?: IStateNode[] }

// Does any block at the TOP level of the document carry this text directly?
function topLevelHasParagraph(myRE: MyRE, text: string): boolean {
    return (myRE.getState() as unknown as IStateNode[]).some(
        node => node.name === 'paragraph' && node.text === text,
    );
}

// Is the text present anywhere in the (nested) document state?
function existsAnywhere(myRE: MyRE, text: string): boolean {
    return JSON.stringify(myRE.getState()).includes(text);
}

describe('parity PG13: insertParagraph anchors to the immediate block in nested structures', () => {
    it(
        'PG13: inserting after a nested list item keeps the new paragraph inside the list, not at document root',
        async () => {
            const myRE = bootMyRE('- outer\n\n  - inner1\n  - inner2\n');
            placeCursorOn(myRE, 'inner1');

            myRE.insertParagraph('after', 'INNERSIBLING');

            await vi.waitFor(() => {
                expect(existsAnywhere(myRE, 'INNERSIBLING')).toBe(true);
            });

            // Desired: the new paragraph is an INNER sibling — the top-level
            // block count is unchanged (still just the one bullet-list) and the
            // paragraph is NOT a root-level sibling.
            expect(myRE.getState().length).toBe(1);
            expect(topLevelHasParagraph(myRE, 'INNERSIBLING')).toBe(false);
        },
    );

    it(
        'PG13: inserting after a paragraph inside a blockquote stays inside the blockquote',
        async () => {
            const myRE = bootMyRE('> quoted line\n');
            placeCursorOn(myRE, 'quoted line');

            myRE.insertParagraph('after', 'QUOTESIBLING');

            await vi.waitFor(() => {
                expect(existsAnywhere(myRE, 'QUOTESIBLING')).toBe(true);
            });

            // Desired: still a single top-level block (the blockquote) with the
            // new paragraph nested inside it.
            expect(myRE.getState().length).toBe(1);
            expect(myRE.getState()[0].name).toBe('block-quote');
            expect(topLevelHasParagraph(myRE, 'QUOTESIBLING')).toBe(false);
        },
    );
});
