// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../myre';
import { injectSentinels, resolveSentinelCursor } from '../selection/offsetCursor';

// PARITY (gap PG2): the source-code -> WYSIWYG handoff carries only a
// CodeMirror `{ line, ch }` index cursor. `setCursorByOffset` reproduces the
// legacy muyajs index->block-key cursor conversion (sentinel injection + tree
// walk) so the WYSIWYG caret lands on the block the source-mode cursor was in.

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

describe('myRE.setCursorByOffset() (PG2)', () => {
    it('PG2: maps a source-mode {line, ch} cursor onto the matching paragraph block', async () => {
        const myRE = bootMyRE('first para\n\nsecond para\n\nthird para here\n');
        // Line 4 = "third para here" (lines: 0 first, 1 blank, 2 second, 3 blank, 4 third).
        const restored = myRE.setCursorByOffset({
            anchor: { line: 4, ch: 6 },
            focus: { line: 4, ch: 6 },
        });
        expect(restored).toBe(true);

        await vi.waitFor(() => {
            const sel = myRE.editor.selection.getTextSelection();
            expect(sel).not.toBeNull();
            expect(sel!.anchor.block.text).toBe('third para here');
            expect(sel!.anchor.offset).toBe(6);
        });
        // The document content is left clean (no sentinel residue).
        expect(myRE.getMarkdown()).not.toContain('mYrEcUrSoR');
        expect(myRE.getMarkdown().trim()).toBe('first para\n\nsecond para\n\nthird para here');
    });

    it('PG2: maps a cursor inside a heading block', async () => {
        const myRE = bootMyRE('# Title\n\nbody text\n');
        const restored = myRE.setCursorByOffset({
            anchor: { line: 0, ch: 4 }, // inside "# Title" (after "# Ti")
            focus: { line: 0, ch: 4 },
        });
        expect(restored).toBe(true);
        await vi.waitFor(() => {
            const sel = myRE.editor.selection.getTextSelection();
            // This engine keeps the `# ` marker in the heading content block's
            // text, so the caret lands at offset 4 of "# Title".
            expect(sel!.anchor.block.text).toBe('# Title');
            expect(sel!.anchor.offset).toBe(4);
        });
    });

    it('PG2: resolves a non-collapsed selection within a block to the right offsets', () => {
        // Asserted at the resolver level: happy-dom does not preserve a
        // non-collapsed DOM range across the contenteditable re-render, so the
        // DOM-readback `getSelection()` would collapse it (works in Chromium).
        // The resolver is what computes the sentinel-free anchor/focus offsets.
        const myRE = bootMyRE('hello world\n');
        const sentinelMarkdown = injectSentinels(myRE.getMarkdown(), {
            anchor: { line: 0, ch: 0 },
            focus: { line: 0, ch: 5 },
        });
        expect(sentinelMarkdown).not.toBeNull();
        myRE.editor.setContent(sentinelMarkdown!);
        const cursor = resolveSentinelCursor(myRE.editor.scrollPage!);
        expect(cursor).not.toBeNull();
        expect(cursor!.anchor!.offset).toBe(0);
        expect(cursor!.focus!.offset).toBe(5);
        // Both endpoints resolve to the same block (same path).
        expect(cursor!.anchor.path).toEqual(cursor!.focus.path);
    });

    it('PG2: returns false and leaves the document intact for a stale line', () => {
        const myRE = bootMyRE('only line\n');
        const restored = myRE.setCursorByOffset({
            anchor: { line: 99, ch: 0 },
            focus: { line: 99, ch: 0 },
        });
        expect(restored).toBe(false);
        expect(myRE.getMarkdown().trim()).toBe('only line');
    });

    it('PG2: returns false for a null cursor', () => {
        const myRE = bootMyRE('text\n');
        expect(myRE.setCursorByOffset({ anchor: null, focus: null })).toBe(false);
    });

    it('PG2: preserves the undo history across the internal setContent rebuild', async () => {
        const myRE = bootMyRE('alpha\n');
        // Seed a non-empty undo stack so we can detect a clobber. The text-setter
        // op flushes to the history on the next frame (JSONState._emitStateChange).
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
        first.setCursor(5, 5, true);
        myRE.editor.activeContentBlock = first;
        first.text = 'alpha beta';
        await vi.waitFor(() => {
            expect(myRE.getHistory().stack.undo.length).toBeGreaterThan(0);
        });
        const before = myRE.getHistory();

        const restored = myRE.setCursorByOffset({
            anchor: { line: 0, ch: 3 },
            focus: { line: 0, ch: 3 },
        });
        expect(restored).toBe(true);

        // The undo stack survives the caret-restore (setContent would otherwise
        // have cleared it).
        const after = myRE.getHistory();
        expect(after.stack.undo.length).toBe(before.stack.undo.length);
    });

    it.each([
        ['paragraph', 'plain text\n', 0, 3, 0, 1],
        ['initial heading', '# Title\n\ntext\n', 0, 0, 0, 0],
        ['heading body', '# Title\n\ntext\n', 0, 5, 2, 2],
        ['nested', '> - abcdef\n> - ghijk\n', 1, 7, 0, 5],
        ['fenced code', '```ts\nconst x = 3;\n```\n', 1, 2, 1, 9],
        ['code language', '```ts\nconst x = 3;\n```\n', 0, 4, 0, 5],
        ['table', '| a | b |\n| - | - |\n| one | two |\n', 2, 3, 2, 9],
        ['Unicode', '👋🏽甲乙\n\n📝字\n', 2, 2, 0, 4],
    ] as const)('matches the DOM resolver without rebuilding the live tree: %s', (_, source, a, b, c, d) => {
        const myRE = bootMyRE(source);
        const cursor = { anchor: { line: a, ch: b }, focus: { line: c, ch: d } };
        const markdown = myRE.getMarkdown();
        const marked = injectSentinels(markdown, cursor);
        expect(marked).not.toBeNull();
        const original = bootMyRE(marked!);
        const expected = resolveSentinelCursor(original.editor.scrollPage!);
        expect(expected).not.toBeNull();
        expect(resolveSentinelCursor(myRE.editor.jsonState.markdownToState(marked!))).toEqual(expected);
        const block = myRE.editor.scrollPage!.firstContentInDescendant();
        const revision = myRE.editor.jsonState.revision;
        const set = vi.spyOn(myRE, 'setSelection');
        const rebuild = vi.spyOn(myRE.editor, 'setContent');
        myRE.setCursorByOffset(cursor);
        expect(set).toHaveBeenCalledWith(expected);
        expect(rebuild).not.toHaveBeenCalled();
        expect(myRE.editor.scrollPage!.firstContentInDescendant()).toBe(block);
        expect(myRE.editor.jsonState.revision).toBe(revision);
        expect(myRE.getMarkdown()).toBe(markdown);
    });
});
