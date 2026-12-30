import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MyRE } from '../../myre';
// @vitest-environment happy-dom
import { createTextSelectionState } from '../state';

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

describe('selection-change payload', () => {
    it('includes cursorCoords and a formats array', () => {
        const myRE = bootMyRE('hello world\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;

        let payload: Record<string, unknown> | null = null;
        myRE.on('selection-change', (p: unknown) => {
            payload = p as Record<string, unknown>;
        });

        myRE.editor.selection.setSelection(
            createTextSelectionState(
                {
                    offset: 0,
                    block: first,
                    path: first.path,
                },
                {
                    offset: 5,
                    block: first,
                    path: first.path,
                },
            ),
        );

        expect(payload).not.toBeNull();
        // cursorCoords is a DOMRect | null (null under happy-dom, which has no
        // real layout) — assert the key is present so the desktop typewriter
        // path always receives it.
        expect(payload!).toHaveProperty('selection.context.cursorCoords');
        expect(Array.isArray((payload!.selection as { context: { formats: unknown } }).context.formats)).toBe(true);
    });

    it('reports the active inline format when the cursor is inside bold text', () => {
        const myRE = bootMyRE('**bold**\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;

        let payload: Record<string, unknown> | null = null;
        myRE.on('selection-change', (p: unknown) => {
            payload = p as Record<string, unknown>;
        });

        // `**bold**` — place the selection inside the bolded word (offsets 3–5).
        myRE.editor.selection.setSelection(
            createTextSelectionState(
                {
                    offset: 3,
                    block: first,
                    path: first.path,
                },
                {
                    offset: 5,
                    block: first,
                    path: first.path,
                },
            ),
        );

        expect(payload).not.toBeNull();
        const formats = (payload!.selection as { context: { formats: unknown } }).context.formats as Array<{ type: string }>;
        expect(formats.some(f => f.type === 'strong')).toBe(true);
    });

    it('reports BOTH strong and em when the cursor is inside overlapping markers', () => {
        // `**_x_**` nests an emphasis token inside a strong token. With the
        // selection inside the shared `x`, `getFormatsInRange` recurses into the
        // strong token's children and surfaces both inline formats so the
        // desktop toolbar lights up bold AND italic at once.
        const myRE = bootMyRE('**_x_**\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;

        let payload: Record<string, unknown> | null = null;
        myRE.on('selection-change', (p: unknown) => {
            payload = p as Record<string, unknown>;
        });

        // Text is `**_x_**`: `**_` is offsets 0-3, the `x` is offset 3-4, the
        // closing `_**` is 4-7. Select just the `x` (3..4) — inside both ranges.
        myRE.editor.selection.setSelection(
            createTextSelectionState(
                {
                    offset: 3,
                    block: first,
                    path: first.path,
                },
                {
                    offset: 4,
                    block: first,
                    path: first.path,
                },
            ),
        );

        expect(payload).not.toBeNull();
        const formats = ((payload!.selection as { context: { formats: unknown } }).context.formats as Array<{ type: string }>).map(f => f.type);
        expect(formats).toContain('strong');
        expect(formats).toContain('em');
    });

    it('forwards the caret rect with a numeric cursorCoords.y for typewriter scrolling', () => {
        // happy-dom has no real layout, so `range.getClientRects()` returns an
        // empty list and `getCursorCoords()` yields null. Stub the Range rects
        // with a numeric `.y` to prove the engine forwards it unchanged — this
        // is the value the desktop typewriter scroll reads as `cursorCoords.y`.
        const myRE = bootMyRE('hello world\n');
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;

        let payload: Record<string, unknown> | null = null;
        myRE.on('selection-change', (p: unknown) => {
            payload = p as Record<string, unknown>;
        });

        const fakeRect = { x: 7, y: 123, width: 1, height: 18, top: 123, left: 7, right: 8, bottom: 141 } as DOMRect;
        const fakeRects = Object.assign([fakeRect], { item: (i: number) => [fakeRect][i] ?? null }) as unknown as DOMRectList;
        const original = Range.prototype.getClientRects;
        Range.prototype.getClientRects = function getClientRects(): DOMRectList {
            return fakeRects;
        };

        try {
            myRE.editor.selection.setSelection(
                createTextSelectionState(
                    {
                        offset: 0,
                        block: first,
                        path: first.path,
                    },
                    {
                        offset: 5,
                        block: first,
                        path: first.path,
                    },
                ),
            );
        }
        finally {
            Range.prototype.getClientRects = original;
        }

        expect(payload).not.toBeNull();
        const cursorCoords = (payload!.selection as { context: { cursorCoords: unknown } }).context.cursorCoords as DOMRect;
        expect(cursorCoords).not.toBeNull();
        expect(typeof cursorCoords.y).toBe('number');
        expect(cursorCoords.y).toBe(123);
    });
});
