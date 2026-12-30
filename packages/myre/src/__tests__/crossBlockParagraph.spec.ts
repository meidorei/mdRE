import type Parent from '../block/base/parent';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../myre';
// @vitest-environment happy-dom
import { createTextSelectionState } from '../selection/state';

interface IStateBlock { name: string; text: string; children: IStateBlock[] }

const hosts: HTMLElement[] = [];
beforeEach(() => {
    window.MYRE_VERSION = 'test';
});
afterEach(() => {
    while (hosts.length)
        hosts.pop()!.remove();
});
function boot(md: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown: md } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    hosts.push(myRE.domNode);
    return myRE;
}
// Select a range spanning the first two top-level paragraphs.
function selectFirstTwoBlocks(myRE: MyRE) {
    const sp = myRE.editor.scrollPage!;
    const first = sp.firstContentInDescendant()!;
    const second = (sp.firstChild!.next as Parent).firstContentInDescendant()!;
    myRE.editor.activeContentBlock = second;
    myRE.editor.selection.setSelection(
        createTextSelectionState(
            {
                offset: 0,
                block: first,
                path: first.path,
            },
            {
                offset: second.text.length,
                block: second,
                path: second.path,
            },
        ),
    );
}

describe('cross-block paragraph wrapping', () => {
    it('wraps selected paragraphs into a bullet list (one item per block)', async () => {
        const myRE = boot('alpha\n\nbravo\n');
        selectFirstTwoBlocks(myRE);
        myRE.updateParagraph('ul-bullet');
        await vi.waitFor(() => {
            const s = myRE.getState() as unknown as IStateBlock[];
            expect(s[0].name).toBe('bullet-list');
            expect(s[0].children.length).toBe(2);
            expect(s[0].children[0].children[0].text).toBe('alpha');
            expect(s[0].children[1].children[0].text).toBe('bravo');
        });
    });

    it('wraps selected paragraphs into an ordered list', async () => {
        const myRE = boot('alpha\n\nbravo\n');
        selectFirstTwoBlocks(myRE);
        myRE.updateParagraph('ol-order');
        await vi.waitFor(() => {
            const s = myRE.getState() as unknown as IStateBlock[];
            expect(s[0].name).toBe('order-list');
            expect(s[0].children.length).toBe(2);
        });
    });

    it('wraps selected paragraphs into a task list', async () => {
        const myRE = boot('alpha\n\nbravo\n');
        selectFirstTwoBlocks(myRE);
        myRE.updateParagraph('ul-task');
        await vi.waitFor(() => {
            const s = myRE.getState() as unknown as IStateBlock[];
            expect(s[0].name).toBe('task-list');
            expect(s[0].children.length).toBe(2);
        });
    });

    it('wraps selected paragraphs into a single block-quote', async () => {
        const myRE = boot('alpha\n\nbravo\n');
        selectFirstTwoBlocks(myRE);
        myRE.updateParagraph('blockquote');
        await vi.waitFor(() => {
            const s = myRE.getState() as unknown as IStateBlock[];
            expect(s[0].name).toBe('block-quote');
            expect(s[0].children.length).toBe(2);
            expect(s[0].children[0].text).toBe('alpha');
            expect(s[0].children[1].text).toBe('bravo');
        });
    });

    it('joins selected paragraphs into a single code block', async () => {
        const myRE = boot('alpha\n\nbravo\n');
        selectFirstTwoBlocks(myRE);
        myRE.updateParagraph('pre');
        await vi.waitFor(() => {
            const s = myRE.getState() as unknown as IStateBlock[];
            expect(s.length).toBe(1);
            expect(s[0].name).toBe('code-block');
            const text = (s[0].text ?? '') as string;
            expect(text).toContain('alpha');
            expect(text).toContain('bravo');
        });
    });

    it('keeps the selection spanning the wrapped content after list wrap', async () => {
        const myRE = boot('alpha\n\nbravo\n');
        selectFirstTwoBlocks(myRE);
        myRE.updateParagraph('ul-bullet');
        await vi.waitFor(() => {
            expect(myRE.getState()[0].name).toBe('bullet-list');
        });
        // happy-dom collapses the live DOM selection, so assert via the cached
        // endpoints that setSelection records (the same ones the menu round-trip
        // relies on).
        const sel = myRE.editor.selection;
        expect(sel.anchorBlock!.text).toBe('alpha');
        expect(sel.focusBlock!.text).toBe('bravo');
    });

    it('preserves markdown syntax when wrapping a cross-block selection into a code block', async () => {
        const myRE = boot('# Title\n\nbody\n');
        selectFirstTwoBlocks(myRE);
        myRE.updateParagraph('pre');
        await vi.waitFor(() => {
            const s = myRE.getState() as unknown as IStateBlock[];
            expect(s.length).toBe(1);
            expect(s[0].name).toBe('code-block');
            expect(s[0].text).toContain('# Title');
            expect(s[0].text).toContain('body');
        });
    });

    it('preserves a multi-block selection across wrap then unwrap (paragraph + list)', async () => {
        const myRE = boot('alpha\n\n- bravo\n');
        selectFirstTwoBlocks(myRE);
        myRE.updateParagraph('ol-order'); // wrap both into an ordered list
        await vi.waitFor(() => expect(myRE.getState()[0].name).toBe('order-list'));

        myRE.updateParagraph('ol-order'); // click ordered again -> unwrap
        await vi.waitFor(() => {
            const s = myRE.getState() as unknown as IStateBlock[];
            expect(s.some(b => b.name === 'order-list')).toBe(false);
        });
        // the original span (alpha .. bravo) is restored
        const sel = myRE.editor.selection;
        expect(sel.anchorBlock!.text).toBe('alpha');
        expect(sel.focusBlock!.text).toBe('bravo');
    });
});
