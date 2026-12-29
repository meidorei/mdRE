// @vitest-environment happy-dom

import type Content from '../block/base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../muya';

// Coverage for `Muya.replaceContent` — the single-undo-boundary whole-document
// replacement used when the desktop shell hands a tab back from source-code
// mode (parity gap PG14). The first `undo()` after a bulk replacement must
// revert the ENTIRE change in one step, and `redo()` must re-apply it; both
// directions must reconcile the live tree with the authoritative json state,
// including when a single plain paragraph can be replaced in place.
//
// Each case asserts on `getMarkdown()` (the authoritative json state) AND on a
// fresh `setContent` of the same target (the ground-truth DOM) so a walker that
// silently desynced the tree would be caught: `domHtml()` of the rebuilt tree
// must equal the ground truth.

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MUYA_VERSION' in window;
    originalVersion = window.MUYA_VERSION;
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length) {
        const host = bootedHosts.pop()!;
        host.remove();
    }
    if (hadVersion)
        window.MUYA_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function placeCursorOnFirstBlock(muya: Muya): Content {
    const first = muya.editor.scrollPage!.firstContentInDescendant()!;
    muya.editor.activeContentBlock = first;
    first.setCursor(0, 0, true);
    return first;
}

// Normalize the editor DOM for structural comparison: drop the volatile
// attributes (ids, keys, classes, contenteditable flags) and zero-width
// markers so two trees built from the same state compare equal.
function domHtml(muya: Muya): string {
    const clone = muya.domNode.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('*').forEach((el) => {
        el.removeAttribute('id');
        el.removeAttribute('data-key');
        el.removeAttribute('class');
        el.removeAttribute('contenteditable');
        el.removeAttribute('spellcheck');
        el.removeAttribute('style');
    });
    return clone.innerHTML.replace(/\u200B/g, '').replace(/\s+/g, ' ').trim();
}

// Build a detached ground-truth tree for `markdown` and return both its
// canonical (engine-rendered) markdown and its normalized DOM — what the live
// tree MUST look like after a replaceContent / undo / redo settles on the same
// content. The engine re-renders some constructs canonically (e.g. table cell
// padding), so the target is compared against the engine's own output, not the
// raw source string.
function groundTruth(markdown: string): { md: string; dom: string } {
    const muya = bootMuya(markdown);
    return { md: muya.getMarkdown(), dom: domHtml(muya) };
}

function undoDepth(muya: Muya): number {
    // @ts-expect-error — reach into the private stack for test assertions.
    return muya.editor.history._stack.undo.length;
}

function redoDepth(muya: Muya): number {
    // @ts-expect-error — reach into the private stack for test assertions.
    return muya.editor.history._stack.redo.length;
}

const cases: Array<[string, string, string]> = [
    ['paragraph add block', 'base\n', 'base\n\nSOURCE ADDED LINE\n'],
    ['paragraph -> heading', 'hello\n', '# hello\n'],
    ['heading -> paragraph', '# hello\n', 'hello\n'],
    ['paragraph -> bullet list', 'item\n', '- item\n'],
    ['list add item', '- a\n- b\n', '- a\n- b\n- c\n'],
    ['list remove item', '- a\n- b\n- c\n', '- a\n- c\n'],
    ['list nest', '- a\n- b\n', '- a\n  - b\n'],
    ['bullet -> ordered list', '- a\n- b\n', '1. a\n2. b\n'],
    ['paragraph -> table', 'x\n', '| a | b |\n| --- | --- |\n| 1 | 2 |\n'],
    ['paragraph -> code block', 'x\n', '```js\nconst a = 1\n```\n'],
    ['code block -> paragraph', '```js\nconst a = 1\n```\n', 'plain\n'],
    ['add frontmatter', 'body\n', '---\ntitle: x\n---\n\nbody\n'],
    ['remove frontmatter', '---\ntitle: x\n---\n\nbody\n', 'body\n'],
    ['inline edit', 'hello world\n', 'hello WORLD\n'],
    ['inline emphasis added', 'plain text\n', 'plain **bold** text\n'],
    ['multi-block reorder', 'A\n\nB\n\nC\n', 'C\n\nA\n\nB\n'],
    ['delete middle block', 'A\n\nB\n\nC\n', 'A\n\nC\n'],
    ['blockquote', 'quote me\n', '> quote me\n'],
    [
        'mixed bulk replacement',
        '# Title\n\npara\n\n- l1\n- l2\n',
        '## Changed\n\nnew para\n\n1. ol1\n2. ol2\n\n```\ncode\n```\n',
    ],
    ['clear to single empty paragraph', 'A\n\nB\n', '\n'],
];

describe('muya replaceContent — single undo boundary', () => {
    it('reparses untouched paragraphs after a deferred inline syntax change', () => {
        const muya = bootMuya('==highlight==\n\nold\n');
        muya.editor.scrollPage!.lastContentInDescendant()!.setCursor(2, 2, true);
        expect(muya.domNode.querySelector('mark')).toBeNull();
        muya.setOptions({ highlightSyntax: true });
        expect(muya.replaceContent('==highlight==\n\nnew\n')).toBe(true);
        expect(muya.domNode.querySelector('mark')?.textContent).toBe('highlight');
    });

    it.each([0, 1, 2])('retains sibling DOM and restores selections across a change to paragraph %i', (index) => {
        const original = 'first paragraph\n\nmiddle paragraph\n\nlast\n';
        const lines = ['first paragraph', 'middle paragraph', 'last paragraph'];
        const before = groundTruth(lines.join('\n\n'));
        const edited = [...lines];
        edited[index] = 'edited paragraph';
        const after = groundTruth(edited.join('\n\n'));
        const muya = bootMuya(original);
        const page = muya.editor.scrollPage!;
        muya.transact(() => {
            const last = page.lastContentInDescendant()!;
            last.text = lines[2];
            last.update();
        });
        muya.editor.history.cutoff();
        const prior = muya.getHistory().stack.undo;
        expect(prior).toHaveLength(1);
        const nodes = page.children.map(block => block.domNode);
        const content = () => {
            const leaf = page.queryBlock([index, 'text']);
            if (!leaf?.isContent())
                throw new Error('Expected a live paragraph');
            return leaf;
        };
        const check = (truth: typeof before, start: number, end: number) => {
            expect(muya.getMarkdown()).toBe(truth.md);
            expect(domHtml(muya)).toBe(truth.dom);
            for (const [i, node] of nodes.entries()) {
                if (i !== index) {
                    expect(node?.isConnected).toBe(true);
                    expect(page.find(i)?.domNode).toBe(node);
                }
            }
            const span = content();
            expect(muya.editor.activeContentBlock).toBe(span);
            expect(muya.getSelectionState()).toEqual({
                kind: 'text',
                anchor: { path: [index, 'text'], offset: start },
                focus: { path: [index, 'text'], offset: end },
            });
            expect(muya.getSelectedText()).toBe(span.text.slice(start, end));
            expect(span.domNode!.contains(document.getSelection()!.anchorNode)).toBe(true);
        };
        muya.editor.activeContentBlock = content();
        content().setCursor(1, 4, true);
        expect(muya.replaceContent(after.md)).toBe(true);
        check(after, 1, 4);
        expect(undoDepth(muya)).toBe(2);
        expect(redoDepth(muya)).toBe(0);

        content().setCursor(6, 6, true);
        muya.undo();
        check(before, 1, 4);
        expect(muya.getHistory().stack.undo).toEqual(prior);
        expect(redoDepth(muya)).toBe(1);
        muya.redo();
        check(after, 6, 6);
        expect(undoDepth(muya)).toBe(2);
        expect(redoDepth(muya)).toBe(0);
        muya.undo();
        muya.undo();
        expect(muya.getMarkdown()).toBe(original);
    });

    it.each<[string, (paragraph: HTMLElement) => void]>([
        ['cloned content wrapper', paragraph => paragraph.replaceChildren(paragraph.firstChild!.cloneNode(true))],
        ['bare text', (paragraph) => { paragraph.textContent = 'native text'; }],
        ['extra paragraph child', paragraph => paragraph.append(document.createElement('br'))],
        ['reordered paragraphs', paragraph => paragraph.previousSibling!.before(paragraph)],
        ['missing paragraph', paragraph => paragraph.remove()],
        ['trailing root node', paragraph => paragraph.parentNode!.append(document.createTextNode(''))],
    ])('rebuilds instead of patching stale DOM with %s', (_reason, mutate) => {
        const before = groundTruth('first\n\nmiddle\n\nlast\n');
        const after = groundTruth('first\n\nchanged\n\nlast\n');
        const muya = bootMuya(before.md);
        const page = muya.editor.scrollPage!;
        const first = page.firstChild!.domNode!;
        const check = (truth: typeof before) => {
            expect(muya.getMarkdown()).toBe(truth.md);
            expect(domHtml(muya)).toBe(truth.dom);
            page.forEach((block, index) => {
                expect(block.domNode).toBe(page.domNode!.children[index]);
                expect(page.queryBlock([index, 'text'])?.domNode).toBe(block.domNode!.firstChild);
            });
        };

        mutate(page.find(1)!.domNode!);
        expect(muya.replaceContent(after.md)).toBe(true);
        expect(first.isConnected).toBe(false);
        check(after);
        muya.undo();
        check(before);
        muya.redo();
        check(after);
    });

    it('keeps untouched ATX controls and duplicate heading slugs through a paragraph edit and replay', () => {
        const before = groundTruth('first\n\n## Topic\n\nold paragraph\n\n## Topic\n\nlast\n');
        const after = groundTruth(before.md.replace('old', 'new'));
        const muya = bootMuya(before.md);
        const page = muya.editor.scrollPage!;
        const nodes = page.children.map(block => block.domNode);
        const outline = muya.getTOC();
        expect(outline).toHaveLength(2);
        expect(outline[0].slug).not.toBe(outline[1].slug);
        const heading = nodes[1]!;
        const copy = heading.querySelector<HTMLElement>('.mu-copy-header-link')!;
        const fold = heading.querySelector<HTMLElement>('.mu-fold-toggle')!;
        const callback = vi.fn();
        muya.on('heading-copy-link', callback);
        copy.click();
        expect(callback.mock.calls[0][0].key).toBe(outline[0].slug);
        const paragraph = page.queryBlock([2, 'text']);
        if (!paragraph?.isContent())
            throw new Error('Missing paragraph');
        paragraph.setCursor(1, 4, true);
        const selected = muya.getSelectionState();
        const check = (truth: typeof before) => {
            expect(muya.getMarkdown()).toBe(truth.md);
            expect(domHtml(muya)).toBe(truth.dom);
            expect(muya.getSelectionState()).toEqual(selected);
            for (const [i, node] of nodes.entries())
                expect(page.find(i)?.domNode).toBe(node);
            expect(muya.getTOC()).toEqual(outline);
        };

        expect(muya.replaceContent(after.md)).toBe(true);
        check(after);
        callback.mock.calls[0][0].onCopied(true);
        expect(copy.classList.contains('mu-copy-success')).toBe(false);
        expect(undoDepth(muya)).toBe(1);
        muya.undo();
        check(before);
        muya.redo();
        check(after);
        fold.click();
        expect(muya.getHeadingFoldState()).toEqual([{ path: [1], end: 2 }]);
        fold.click();
        expect(muya.getHeadingFoldState()).toEqual([]);
        copy.click();
        expect(callback.mock.calls[1][0].key).toBe(outline[0].slug);
        callback.mock.calls[1][0].onCopied(true);
        expect(copy.classList.contains('mu-copy-success')).toBe(true);
    });

    it.each(['folded', 'attachment', 'label', 'marker', 'focus', 'selection'])('rebuilds a heading with changed %s state', (reason) => {
        const next = groundTruth('first\n\n## Topic\n\nnew\n');
        const muya = bootMuya('first\n\n## Topic\n\nold\n');
        const page = muya.editor.scrollPage!;
        const heading = page.find(1)!.domNode!;
        const copy = heading.querySelector<HTMLElement>('.mu-copy-header-link')!;
        const label = heading.querySelector<HTMLElement>('.mu-plain-text')!;
        placeCursorOnFirstBlock(muya);
        if (reason === 'folded')
            muya.setHeadingFoldState([{ path: [1], end: 2 }]);
        if (reason === 'attachment')
            copy.replaceWith(copy.cloneNode(true));
        if (reason === 'label')
            label.textContent = 'stale';
        if (reason === 'marker')
            label.parentElement!.firstElementChild!.remove();
        if (reason === 'focus')
            copy.focus();
        if (reason === 'selection') {
            const leaf = page.queryBlock([1, 'text']);
            if (!leaf?.isContent())
                throw new Error('Missing heading');
            leaf.setCursor(4, 4, true);
        }
        muya.replaceContent(next.md);
        expect(page.find(1)?.domNode).not.toBe(heading);
        expect(muya.getMarkdown()).toBe(next.md);
        expect(muya.getHeadingFoldState()).toEqual([]);
        expect(domHtml(muya)).toBe(next.dom);
    });

    it.each([
        ['formatted heading', '## **Title**\n\nold', '## **Title**\n\nnew'],
        ['modified heading', '## Title\n\nold', '## Other\n\nnew'],
        ['changed heading level', '# Title\n\nold', '## Title\n\nnew'],
        ['added definition', 'old', '[ref]: https://example.com'],
        ['removed definition', '[ref]: https://example.com', 'new'],
        ['changed reference target', '[ref]: https://a.example\n\n[text][ref]', '[ref]: https://b.example\n\n[text][ref]'],
        ['nested list', '- item\n\nold', '- item\n\nnew'],
        ['inserted paragraph', 'old', 'old\n\nnew'],
        ['removed paragraph', 'old\n\nnew', 'old'],
        ['two changed paragraphs', 'old\n\none', 'new\n\ntwo'],
    ])('rebuilds the document for %s', (_reason, from, to) => {
        const before = groundTruth(`anchor\n\n${from}`);
        const after = groundTruth(`anchor\n\n${to}`);
        const muya = bootMuya(before.md);
        const first = () => muya.editor.scrollPage!.find(0)!.domNode;
        const original = first();
        expect(muya.replaceContent(after.md)).toBe(true);
        expect(first()).not.toBe(original);
        expect(domHtml(muya)).toBe(after.dom);
        const replaced = first();
        muya.undo();
        expect(first()).not.toBe(replaced);
        expect(domHtml(muya)).toBe(before.dom);
        muya.redo();
        expect(domHtml(muya)).toBe(after.dom);
    });

    it.each(cases)(
        'records ONE boundary and round-trips: %s',
        async (_name, before, after) => {
            const muya = bootMuya(before);
            await vi.waitFor(() => expect(muya.getMarkdown().trim()).toBe(before.trim()));
            placeCursorOnFirstBlock(muya);

            const beforeMd = muya.getMarkdown();
            const beforeDom = groundTruth(before).dom;
            const truth = groundTruth(after);

            // Forward replacement records exactly ONE undo boundary.
            const depthBefore = undoDepth(muya);
            const changed = muya.replaceContent(after);
            expect(changed).toBe(true);
            expect(undoDepth(muya)).toBe(depthBefore + 1);

            // Json state AND live DOM both reflect the new content.
            expect(muya.getMarkdown()).toBe(truth.md);
            expect(domHtml(muya)).toBe(truth.dom);

            // FIRST undo reverts the entire bulk change in one step.
            placeCursorOnFirstBlock(muya);
            muya.undo();
            await vi.waitFor(() => {
                expect(muya.getMarkdown()).toBe(beforeMd);
            });
            // Live DOM is restored too (catches a desynced incremental walker).
            expect(domHtml(muya)).toBe(beforeDom);
            expect(redoDepth(muya)).toBe(1);

            // redo re-applies the entire change in one step.
            placeCursorOnFirstBlock(muya);
            muya.redo();
            await vi.waitFor(() => {
                expect(muya.getMarkdown()).toBe(truth.md);
            });
            expect(domHtml(muya)).toBe(truth.dom);
        },
    );

    it('returns false and records nothing when content is unchanged', async () => {
        const muya = bootMuya('same\n');
        await vi.waitFor(() => expect(muya.getMarkdown().trim()).toBe('same'));
        const depth = undoDepth(muya);
        expect(muya.replaceContent('same\n')).toBe(false);
        expect(undoDepth(muya)).toBe(depth);
        expect(muya.getMarkdown().trim()).toBe('same');
    });

    it('can record a source-only change between two representations of one empty paragraph', () => {
        const muya = bootMuya('\n');
        const before = muya.getHistoryPosition();
        const state = muya.getState();
        expect(muya.replaceContent('', undefined, { recordEquivalent: true })).toBe(true);
        const after = muya.getHistoryPosition();
        expect(after).not.toBe(before);
        expect(undoDepth(muya)).toBe(1);
        muya.undo();
        expect(muya.getHistoryPosition()).toBe(before);
        expect(muya.getState()).toEqual(state);
        muya.redo();
        expect(muya.getHistoryPosition()).toBe(after);
        expect(muya.getState()).toEqual(state);
    });

    it('remains lossless across repeated undo/redo toggles (remove-heavy op)', async () => {
        // A replacement that DELETES blocks exercises the `invert`-without-doc
        // path `_change` uses to repopulate the redo stack: the recorded undo op
        // must carry the removed block values so each toggle reproduces the exact
        // state. Toggle several times to catch any drift.
        const muya = bootMuya('A\n\nB\n\nC\n\nD\n');
        await vi.waitFor(() => expect(muya.getMarkdown().trim()).toBe('A\n\nB\n\nC\n\nD'));
        placeCursorOnFirstBlock(muya);

        const before = muya.getMarkdown();
        muya.replaceContent('A\n\nD\n'); // delete B and C
        const after = muya.getMarkdown();
        expect(after.trim()).toBe('A\n\nD');

        for (let i = 0; i < 3; i++) {
            placeCursorOnFirstBlock(muya);
            muya.undo();
            await vi.waitFor(() => expect(muya.getMarkdown()).toBe(before));

            placeCursorOnFirstBlock(muya);
            muya.redo();
            await vi.waitFor(() => expect(muya.getMarkdown()).toBe(after));
        }
    });

    it('does not mutate the stored undo-stack selection paths across replays', async () => {
        // Regression: applying a rebuild entry restores the caret via
        // Selection.setSelection -> _setCursor -> scrollPage.queryBlock(path),
        // and queryBlock drains the path array with shift(). The stored undo
        // entry's selection paths must survive repeated undo/redo replays (we
        // clone them before resolving), otherwise the second replay would query
        // an emptied path and lose the caret.
        const muya = bootMuya('first\n\nsecond\n');
        await vi.waitFor(() => expect(muya.getMarkdown().trim()).toBe('first\n\nsecond'));
        // Seat the caret in the SECOND block so the recorded selection has a
        // non-trivial path ([1, ...]) that would be visibly corrupted if drained.
        const second = muya.editor.scrollPage!.lastContentInDescendant()!;
        muya.editor.activeContentBlock = second;
        second.setCursor(0, 0, true);

        muya.replaceContent('first\n\nsecond\n\nthird\n');
        expect(undoDepth(muya)).toBe(1);

        // @ts-expect-error — reach into the private stack for assertions.
        const storedSel = muya.editor.history._stack.undo[0].selection;
        const pathLenBefore = (storedSel?.kind === 'text' ? storedSel.anchor.path.length : 0);
        expect(pathLenBefore).toBeGreaterThan(0);

        // Two full undo/redo cycles — each replay resolves the caret from paths.
        // Re-fetch a live block each iteration: the prior `second` ref is
        // detached after the rebuild and would crash on `.path` reads.
        for (let i = 0; i < 2; i++) {
            const live = muya.editor.scrollPage!.firstContentInDescendant()!;
            muya.editor.activeContentBlock = live;
            live.setCursor(0, 0, true);
            muya.undo();
            await vi.waitFor(() => expect(muya.getMarkdown()).not.toContain('third'));
            const live2 = muya.editor.scrollPage!.firstContentInDescendant()!;
            muya.editor.activeContentBlock = live2;
            live2.setCursor(0, 0, true);
            muya.redo();
            await vi.waitFor(() => expect(muya.getMarkdown()).toContain('third'));
        }

        // The stored selection's paths are untouched (not drained to []).
        // @ts-expect-error — private stack read.
        const after = muya.editor.history._stack;
        const finalSel = after.redo[0]?.selection ?? after.undo[0]?.selection;
        expect((finalSel?.kind === 'text' ? finalSel.anchor.path.length : 0)).toBeGreaterThan(0);
    });

    it('does not coalesce a later edit into the replacement boundary', async () => {
        const muya = bootMuya('base\n');
        await vi.waitFor(() => expect(muya.getMarkdown().trim()).toBe('base'));
        placeCursorOnFirstBlock(muya);

        muya.replaceContent('base\n\nADDED\n');
        expect(undoDepth(muya)).toBe(1);
        expect(muya.getMarkdown().trim()).toContain('ADDED');

        // A normal edit immediately afterwards must be its OWN boundary, even
        // within the History coalescing window (recordRebuild reset lastRecorded).
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;
        muya.editor.activeContentBlock = first;
        first.setCursor(4, 4, true);
        muya.insertParagraph('after', 'typed');
        await vi.waitFor(() => {
            expect(undoDepth(muya)).toBe(2);
            expect(muya.getMarkdown()).toContain('typed');
        });

        // Undo only the typed edit — the replacement stays applied.
        placeCursorOnFirstBlock(muya);
        muya.undo();
        await vi.waitFor(() => {
            expect(muya.getMarkdown()).not.toContain('typed');
            expect(muya.getMarkdown()).toContain('ADDED');
        });

        // Second undo reverts the bulk replacement.
        placeCursorOnFirstBlock(muya);
        muya.undo();
        await vi.waitFor(() => {
            expect(muya.getMarkdown().trim()).toBe('base');
        });
    });

    it('preserves the pre-existing undo stack beneath the boundary', async () => {
        const muya = bootMuya('# Title\n');
        placeCursorOnFirstBlock(muya);
        muya.insertParagraph('after', 'edit-one');
        await vi.waitFor(() => {
            expect(undoDepth(muya)).toBe(1);
            expect(muya.getMarkdown()).toContain('edit-one');
        });
        muya.editor.history.cutoff();

        // Bulk replacement on top of an existing 1-deep stack.
        placeCursorOnFirstBlock(muya);
        muya.replaceContent('completely different\n');
        expect(undoDepth(muya)).toBe(2);
        expect(muya.getMarkdown().trim()).toBe('completely different');

        // Undo the replacement: back to the post-edit-one document.
        placeCursorOnFirstBlock(muya);
        muya.undo();
        await vi.waitFor(() => {
            expect(muya.getMarkdown()).toContain('edit-one');
            expect(muya.getMarkdown()).not.toContain('completely different');
        });

        // The earlier op is still undoable — back to the original title.
        placeCursorOnFirstBlock(muya);
        muya.undo();
        await vi.waitFor(() => {
            expect(muya.getMarkdown().trim()).toBe('# Title');
        });
        expect(muya.editor.history.canUndo()).toBe(false);
    });

    it('replacement boundary survives getHistory / setHistory round-trip', async () => {
        const muya = bootMuya('start\n');
        await vi.waitFor(() => expect(muya.getMarkdown().trim()).toBe('start'));
        placeCursorOnFirstBlock(muya);

        muya.replaceContent('start\n\n## section\n\nrebuilt body\n');
        expect(undoDepth(muya)).toBe(1);
        const targetMd = muya.getMarkdown();

        // Persist through JSON exactly as the desktop shell does on tab switch.
        const snapshot = JSON.parse(JSON.stringify(muya.getHistory()));
        expect(snapshot.stack.undo[0].rebuild).toBe(true);

        muya.clearHistory();
        muya.setHistory(snapshot);
        expect(undoDepth(muya)).toBe(1);

        // Undo the restored rebuild boundary — reverts to the pre-replacement doc.
        placeCursorOnFirstBlock(muya);
        muya.undo();
        await vi.waitFor(() => {
            expect(muya.getMarkdown().trim()).toBe('start');
        });

        // redo reproduces the exact replacement target.
        placeCursorOnFirstBlock(muya);
        muya.redo();
        await vi.waitFor(() => {
            expect(muya.getMarkdown()).toBe(targetMd);
        });
    });

    it('records an explicit recordSelection for the rebuild boundary', async () => {
        // When the desktop shell hands a tab back from source-code mode, focus
        // lives in CodeMirror, so the live DOM selection no longer points into
        // the muya tree. The caller therefore passes the PRE-source-mode caret
        // explicitly so the first undo after the handoff restores the caret to
        // where it was when the user switched to source mode — not wherever the
        // (stale/empty) live DOM selection happened to be.
        const muya = bootMuya('first\n\nsecond\n');
        await vi.waitFor(() => expect(muya.getMarkdown().trim()).toBe('first\n\nsecond'));

        // Capture a selection pointing at the SECOND block — the pre-source caret.
        const second = muya.editor.scrollPage!.lastContentInDescendant()!;
        muya.editor.activeContentBlock = second;
        second.setCursor(1, 1, true);
        const recordSelection = muya.getSelectionState();
        const recordPath = recordSelection?.kind === 'text' ? recordSelection.anchor.path : undefined;
        expect(recordPath?.length ?? 0).toBeGreaterThan(0);

        // Move the LIVE caret to the FIRST block — this is what an unguarded
        // getSelection() would record at replaceContent time.
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;
        muya.editor.activeContentBlock = first;
        first.setCursor(0, 0, true);
        const livePath = muya.editor.selection.getTextSelection()?.anchor.path;
        expect(livePath).not.toEqual(recordPath);

        muya.replaceContent('first\n\nsecond\n\nthird\n', recordSelection);

        // The boundary recorded the EXPLICIT pre-source selection (second block),
        // not the live DOM caret (first block).
        // @ts-expect-error — reach into the private stack for assertions.
        const storedSel = muya.editor.history._stack.undo[0].selection;
        expect(storedSel?.kind === 'text' ? storedSel.anchor.path : undefined).toEqual(recordPath);
    });

    it('accepts a state array as well as markdown', async () => {
        const muya = bootMuya('one\n');
        await vi.waitFor(() => expect(muya.getMarkdown().trim()).toBe('one'));
        placeCursorOnFirstBlock(muya);

        const target = muya.editor.jsonState.markdownToState('# heading\n\ntwo\n');
        muya.replaceContent(target);
        expect(undoDepth(muya)).toBe(1);
        expect(muya.getMarkdown()).toContain('# heading');
        expect(muya.getMarkdown()).toContain('two');

        placeCursorOnFirstBlock(muya);
        muya.undo();
        await vi.waitFor(() => {
            expect(muya.getMarkdown().trim()).toBe('one');
        });
    });
});
