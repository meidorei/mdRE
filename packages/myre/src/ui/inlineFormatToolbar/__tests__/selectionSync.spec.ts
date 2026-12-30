import type { Token } from '../../../inline/model/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MyRE } from '../../../myre';
// @vitest-environment happy-dom
import { SelectionType } from '../../../selection/types';
import { InlineFormatToolbar } from '../index';

// The toolbar must perceive inline-format changes itself and update its
// active-state highlight, rather than the engine telling it to. Any format
// change — including ones applied OUTSIDE the toolbar (the desktop Format menu,
// a command, a keyboard shortcut) — ends in a selection update that
// re-broadcasts the selection's current formats via `selection-change`. While
// the toolbar is open it listens for that and re-renders, so e.g. bolding the
// selection from the menu lights up the bold button.

const bootedHosts: HTMLElement[] = [];

beforeEach(() => {
    window.MYRE_VERSION = 'test';
    // baseFloat observes its container with a ResizeObserver; happy-dom doesn't
    // ship one, so stand in a no-op.
    if (typeof globalThis.ResizeObserver === 'undefined') {
        globalThis.ResizeObserver = class {
            observe() {}
            unobserve() {}
            disconnect() {}
        } as never;
    }
});

afterEach(() => {
    while (bootedHosts.length) bootedHosts.pop()!.remove();
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function emitSelectionChange(
    myRE: MyRE,
    formats: Array<{ type: string }>,
    extra: { isCollapsed?: boolean; isSelectionInSameBlock?: boolean } = {},
): void {
    const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
    first.setCursor(0, Math.min(4, first.text.length), true);
    const selection = myRE.getSelection();
    if (selection?.kind !== SelectionType.TEXT)
        throw new Error('Expected a text selection');
    myRE.eventCenter.emit('selection-change', {
        selection: {
            ...selection,
            context: {
                ...selection.context,
                formats: formats as Token[],
                isCollapsed: extra.isCollapsed ?? false,
                isSelectionInSameBlock: extra.isSelectionInSameBlock ?? true,
            },
        },
        docChanged: false,
    });
}

describe('inlineFormatToolbar self-syncs its highlight on selection-change', () => {
    it('does not open for Find navigation while the editor retains focus', async () => {
        const myRE = bootMyRE('apple apple\n');
        const toolbar = new InlineFormatToolbar(myRE);
        const show = vi.spyOn(toolbar, 'show');
        myRE.domNode.focus();
        myRE.search('apple', { selectHighlight: true });
        myRE.setSearchVisible(false);
        myRE.setSearchVisible(true);
        myRE.find('next');
        myRE.find('previous');
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        expect(show).not.toHaveBeenCalled();
        expect(toolbar.status).toBe(false);
        emitSelectionChange(myRE, []);
        expect(show).toHaveBeenCalled();
    });

    it('hides while an external find input owns focus and ignores its retained editor selection', () => {
        const myRE = bootMyRE('hello world\n');
        const toolbar = new InlineFormatToolbar(myRE);
        emitSelectionChange(myRE, []);
        const selection = myRE.getSelection();
        const input = document.createElement('input');
        document.body.appendChild(input);
        input.focus();

        expect(toolbar.status).toBe(false);
        myRE.eventCenter.emit('selection-change', { selection, docChanged: false });
        expect(toolbar.status).toBe(false);
        input.remove();
    });

    it('lights up bold when a selection-change reports strong while the toolbar is open', () => {
        const myRE = bootMyRE('hello world\n');
        const toolbar = new InlineFormatToolbar(myRE);
        toolbar.status = true; // the toolbar is open over a selection

        emitSelectionChange(myRE, [{ type: 'strong' }]);

        const boldItem = toolbar.container!.querySelector('li.item.strong');
        expect(boldItem).toBeTruthy();
        expect(boldItem!.classList.contains('active')).toBe(true);
    });

    it('drops the highlight when a later selection-change no longer reports the format', () => {
        const myRE = bootMyRE('**bold** plain\n');
        const toolbar = new InlineFormatToolbar(myRE);
        toolbar.status = true;

        emitSelectionChange(myRE, [{ type: 'strong' }]);
        expect(toolbar.container!.querySelector('li.item.strong')!.classList.contains('active')).toBe(true);

        emitSelectionChange(myRE, []); // selection moved to unformatted text
        expect(toolbar.container!.querySelector('li.item.strong')!.classList.contains('active')).toBe(false);
    });

    it('opens for a noncollapsed text selection', () => {
        const myRE = bootMyRE('hello world\n');
        const toolbar = new InlineFormatToolbar(myRE);
        toolbar.status = false; // closed

        emitSelectionChange(myRE, [{ type: 'strong' }]);

        // The handler bails before the first render, so nothing is drawn.
        expect(toolbar.container!.querySelector('li.item.strong')).toBeTruthy();
    });

    it('ignores collapsed / cross-block selections (single-block tool)', () => {
        const myRE = bootMyRE('hello world\n');
        const toolbar = new InlineFormatToolbar(myRE);
        toolbar.status = true;

        emitSelectionChange(myRE, [{ type: 'strong' }], { isCollapsed: true });
        expect(toolbar.status).toBe(false);

        emitSelectionChange(myRE, [{ type: 'strong' }], { isSelectionInSameBlock: false });
        expect(toolbar.status).toBe(false);
    });
});
