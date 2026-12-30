// @vitest-environment happy-dom

import type Content from '../block/base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../myre';

// Coverage for the undo-history serialization API added for the
// muyajs -> @myre/core desktop migration: getHistory / setHistory /
// clearHistory. The desktop shell persists each tab's undo/redo history
// across tab switches — it reads getHistory() before deactivating a tab and
// restores it via setHistory() when the tab is re-selected.
//
// Block-tree mutations dispatch json1 ops that flow through the History
// recorder on the next animation frame (see JSONState._emitStateChange and
// History._record), so assertions on getState()/getMarkdown() and on the
// recorded stacks are wrapped in vi.waitFor to await that flush.
//
// History._record coalesces ops recorded within `options.delay` (1s) of the
// previous one into a single undo entry, so tests call `cutoff()` between
// edits to force one undo entry per edit and keep stack-depth assertions
// deterministic. The live-DOM selection that History reads while applying an
// undo can point at a block removed by the re-render, so we re-seat the
// cursor on a known-attached block right before each undo()/redo().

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
// directly to simulate the cursor sitting in the first block, and seat the
// live DOM caret there so History reads a valid selection.
function placeCursorOnFirstBlock(myRE: MyRE): Content {
    const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
    myRE.editor.activeContentBlock = first;
    first.setCursor(0, 0, true);
    return first;
}

function undoDepth(myRE: MyRE): number {
    // @ts-expect-error — reach into the private stack for test assertions.
    return myRE.editor.history._stack.undo.length;
}

describe('myRE history serialization api', () => {
    it('getHistory() returns a JSON-serializable snapshot of the undo/redo stacks', async () => {
        const myRE = bootMyRE('# Title\n');
        placeCursorOnFirstBlock(myRE);
        myRE.insertParagraph('after', 'one');
        await vi.waitFor(() => {
            expect(undoDepth(myRE)).toBe(1);
        });

        const snapshot = myRE.getHistory();
        // It must survive a JSON round-trip with no loss (no live block refs,
        // functions, or DOM nodes leaking into the serialized form).
        expect(() => JSON.stringify(snapshot)).not.toThrow();
        expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);

        expect(snapshot.stack.undo).toHaveLength(1);
        expect(snapshot.stack.redo).toHaveLength(0);
        // The recorded selection is path-only — no live anchorBlock / focusBlock.
        const recorded = snapshot.stack.undo[0];
        expect(Array.isArray(recorded.operation)).toBe(true);
        if (recorded.selection?.kind === 'text') {
            expect(recorded.selection).not.toHaveProperty('anchorBlock');
            expect(recorded.selection).not.toHaveProperty('focusBlock');
            expect(Array.isArray(recorded.selection.anchor.path)).toBe(true);
        }
    });

    it('setHistory(getHistory()) then undo() reproduces the snapshot-point state', async () => {
        const myRE = bootMyRE('# Title\n');

        // Make two edits, capturing the markdown + a history snapshot after the
        // SECOND one — this is the state the desktop persists when a tab is
        // deactivated (document + undo stack both at the same point).
        placeCursorOnFirstBlock(myRE);
        myRE.insertParagraph('after', 'one');
        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toContain('one');
            expect(undoDepth(myRE)).toBe(1);
        });
        myRE.editor.history.cutoff();
        placeCursorOnFirstBlock(myRE);
        myRE.insertParagraph('after', 'two');
        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toContain('two');
            expect(undoDepth(myRE)).toBe(2);
        });

        const snapshot = myRE.getHistory();
        expect(snapshot.stack.undo).toHaveLength(2);

        // Simulate the tab round-trip: the in-memory history is dropped (as it
        // is when another tab takes over the editor) while the document stays
        // put, then the persisted snapshot is restored.
        myRE.clearHistory();
        expect(undoDepth(myRE)).toBe(0);
        myRE.setHistory(snapshot);
        expect(undoDepth(myRE)).toBe(2);

        // Undoing twice against the restored stack must walk the document back
        // through "two" then "one" to the original "# Title" — proving the
        // restored ops reproduce the prior document states losslessly.
        placeCursorOnFirstBlock(myRE);
        myRE.undo();
        await vi.waitFor(() => {
            const md = myRE.getMarkdown();
            expect(md).toContain('one');
            expect(md).not.toContain('two');
        });
        placeCursorOnFirstBlock(myRE);
        myRE.undo();
        await vi.waitFor(() => {
            expect(myRE.getMarkdown().trim()).toBe('# Title');
        });
        expect(myRE.editor.history.canUndo()).toBe(false);
        expect(myRE.editor.history.canRedo()).toBe(true);
    });

    it('restored history round-trips through redo() back to the snapshot state', async () => {
        const myRE = bootMyRE('# Title\n');
        placeCursorOnFirstBlock(myRE);
        myRE.insertParagraph('after', 'alpha');
        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toContain('alpha');
            expect(undoDepth(myRE)).toBe(1);
        });
        const markdownAtSnapshot = myRE.getMarkdown();
        // Persist exactly as the desktop shell would — through JSON.
        const snapshot = JSON.parse(JSON.stringify(myRE.getHistory()));

        myRE.setHistory(snapshot);
        placeCursorOnFirstBlock(myRE);
        myRE.undo();
        await vi.waitFor(() => {
            expect(myRE.getMarkdown().trim()).toBe('# Title');
        });

        // redo must restore the exact pre-undo document state, proving the
        // serialized op is lossless in both directions.
        placeCursorOnFirstBlock(myRE);
        myRE.redo();
        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toBe(markdownAtSnapshot);
        });
    });

    it('clearHistory() empties both stacks', async () => {
        const myRE = bootMyRE('# Title\n');
        placeCursorOnFirstBlock(myRE);
        myRE.insertParagraph('after', 'one');
        await vi.waitFor(() => {
            expect(undoDepth(myRE)).toBe(1);
        });

        myRE.clearHistory();
        expect(myRE.editor.history.canUndo()).toBe(false);
        expect(myRE.editor.history.canRedo()).toBe(false);
        expect(myRE.getHistory().stack.undo).toHaveLength(0);
        expect(myRE.getHistory().stack.redo).toHaveLength(0);
    });
});
