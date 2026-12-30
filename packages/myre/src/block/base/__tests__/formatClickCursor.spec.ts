// @vitest-environment happy-dom

import type Format from '../format';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../../myre';
import { SelectionDirection } from '../../../selection/types';

// Regression for the PR3 conversion of `Format.clickHandler` (and its siblings)
// from a direct `this.selection.setSelection(anchor, focus)` to
// `this.setCursor(anchor.offset, focus.offset)`. `setCursor(begin, end)` maps
// `begin -> anchor.offset` and `end -> focus.offset`, so a BACKWARD click-drag
// (anchor AFTER focus) must survive the conversion: the resulting selection has
// to stay backward with the original anchor / focus offsets, NOT get normalized
// to min/max.
//
// happy-dom collapses a non-collapsed selection whose two endpoints land in the
// same text node (anchorOffset and focusOffset both snap to the anchor), so a
// genuine backward selection cannot be planted through the native DOM and read
// back via `getSelection()`. We therefore exercise the conversion at the two
// deterministic seams it actually routes through:
//   1. `setCursor(begin, end)` itself — the method the handlers now call — must
//      keep `begin > end` backward, asserted via the engine-stored anchor/focus
//      (which the wrapper exposes directly, independent of the DOM readback).
//   2. `clickHandler` must forward `cursor.anchor.offset` / `cursor.focus.offset`
//      (NOT the normalized `start` / `end`) into `setCursor`, so a backward
//      `getCursor()` is passed through backward.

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

function firstBlock(myRE: MyRE): Format {
    const content = myRE.editor.scrollPage!.firstContentInDescendant() as unknown as Format;
    myRE.editor.activeContentBlock = content as never;
    return content;
}

function directionOf(anchorOffset: number, focusOffset: number): SelectionDirection {
    return anchorOffset < focusOffset ? SelectionDirection.FORWARD : SelectionDirection.BACKWARD;
}

function flushFrame(): Promise<void> {
    return new Promise(resolve => requestAnimationFrame(() => resolve()));
}

function clickContent(content: Format): void {
    // happy-dom omits x/y and clears the target after dispatch.
    const event = new MouseEvent('click', { bubbles: true });
    const target = content.domNode!.querySelector('span') ?? content.domNode!;
    Object.defineProperty(event, 'target', { value: target, configurable: true });
    Object.assign(event, { x: 0, y: 0 });
    content.clickHandler(event);
}

it('leaves focus with an outside input when it takes over before the click frame', async () => {
    const myRE = bootMyRE('hello world\n');
    const content = firstBlock(myRE);
    const input = document.createElement('textarea');
    document.body.appendChild(input);
    bootedHosts.push(input);
    myRE.domNode.focus();
    content.setCursor(4, 4);
    const setCursor = vi.spyOn(content, 'setCursor');

    clickContent(content);
    input.focus();
    // A textarea can take focus while the previous DOM selection is still readable.
    expect(content.getCursor()?.anchor.offset).toBe(4);
    await flushFrame();

    expect(setCursor).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
});

describe('setCursor preserves a backward selection (begin > end stays backward)', () => {
    it('setCursor(7, 2) leaves anchor 7 / focus 2 — a Backward selection, not min/max', () => {
        const myRE = bootMyRE('hello world\n');
        const content = firstBlock(myRE);

        content.setCursor(7, 2);

        const { selection } = myRE.editor;
        expect(selection.anchor!.offset).toBe(7);
        expect(selection.focus!.offset).toBe(2);
        expect(directionOf(selection.anchor!.offset, selection.focus!.offset)).toBe(
            SelectionDirection.BACKWARD,
        );
    });

    it('setCursor(2, 7) leaves anchor 2 / focus 7 — a Forward selection', () => {
        const myRE = bootMyRE('hello world\n');
        const content = firstBlock(myRE);

        content.setCursor(2, 7);

        const { selection } = myRE.editor;
        expect(selection.anchor!.offset).toBe(2);
        expect(selection.focus!.offset).toBe(7);
        expect(directionOf(selection.anchor!.offset, selection.focus!.offset)).toBe(
            SelectionDirection.FORWARD,
        );
    });
});

describe('clickHandler forwards the backward anchor/focus (not normalized start/end) into setCursor', () => {
    it('a backward cursor (anchor 7, focus 2) is passed straight through to setCursor(7, 2)', async () => {
        const myRE = bootMyRE('hello world\n');
        const content = firstBlock(myRE);

        // happy-dom can't hold a real backward DOM selection in a single text
        // node, so feed the handler a backward cursor directly. This is exactly
        // the value `getCursor()` returns for a right-to-left drag in a real
        // browser: `start`/`end` are normalized (2/7) but `anchor`/`focus` carry
        // the true direction (7/2).
        vi.spyOn(content, 'getCursor').mockReturnValue({
            start: { offset: 2 },
            end: { offset: 7 },
            anchor: { offset: 7, block: content as never, path: content.path },
            focus: { offset: 2, block: content as never, path: content.path },
            isCollapsed: false,
            isSelectionInSameBlock: true,
            direction: SelectionDirection.BACKWARD,
        });
        const setCursorSpy = vi.spyOn(content, 'setCursor');

        myRE.domNode.focus();
        clickContent(content);

        await flushFrame();

        await vi.waitFor(() => {
            expect(setCursorSpy).toHaveBeenCalledWith(7, 2);
        });
    });
});
