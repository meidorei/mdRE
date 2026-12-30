// @vitest-environment happy-dom

import type TreeNode from '../../base/treeNode';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootMyRE, useMyREHarness } from '../../../__tests__/myreHarness';
import { createTextSelectionState } from '../../../selection/state';
import { ChangeSource } from '../../../types';
import { isHiddenByFold } from '../../folding';

useMyREHarness();
afterEach(() => vi.restoreAllMocks());

describe('document traversal and replacement', () => {
    it.each(['depthFirstTraverse', 'breadthFirstTraverse'] as const)(
        'retains queued siblings and document order in %s',
        (traverse) => {
            const myRE = bootMyRE('one\n\n> two\n\nthree\n');
            const page = myRE.editor.scrollPage!;
            const [first, quote, last] = [...page.children.iterator()];
            if (!first.isParent() || !quote.isParent() || !last.isParent())
                throw new Error('Expected document blocks');
            const paragraph = quote.firstChild!;
            const one = first.firstChild!;
            const two = quote.firstContentInDescendant()!;
            const three = last.firstChild!;
            const visited: TreeNode[] = [];
            page[traverse]((block) => {
                visited.push(block);
                if (block === first)
                    page.removeChild(last, ChangeSource.Api);
            });
            const expected = traverse === 'depthFirstTraverse'
                ? [page, first, one, quote, paragraph, two, last, three]
                : [page, first, quote, last, one, paragraph, three, two];
            expect(visited).toHaveLength(expected.length);
            expected.forEach((block, index) => expect(visited[index]).toBe(block));
            expect(page.length()).toBe(2);
        },
    );

    it('releases discarded siblings across replacement, undo, redo and reload', () => {
        const original = 'first\n\nmiddle\n\nlast\n';
        const other = 'one\n\ntwo\n';
        const myRE = bootMyRE(original);
        const page = myRE.editor.scrollPage!;
        const check = (change: () => void, expected: string) => {
            const previous = [...page.children.iterator()];
            expect(previous.length).toBeGreaterThan(1);
            page.firstContentInDescendant()!.setCursor(1, 1, true);
            change();
            expect(previous.every(node => !node.parent && !node.domNode?.isConnected)).toBe(true);
            expect(previous.every(node => node.prev === null && node.next === null)).toBe(true);
            const current = [...page.children.iterator()];
            expect(current.every((node, i) => node.parent === page
                && node.prev === (current[i - 1] ?? null) && node.next === (current[i + 1] ?? null))).toBe(true);
            expect(myRE.getMarkdown()).toBe(expected);
        };
        check(() => myRE.replaceContent(other), other);
        check(() => myRE.undo(), original);
        check(() => myRE.redo(), other);
        check(() => myRE.setContent(original), original);
    });

    it('refreshes a large set of folded lists once per pass and retains all removal hooks', () => {
        const sections = Array.from({ length: 64 }, (_, i) => `# Title ${i}\n\n- one\n- two\n`);
        const markdown = sections.join('\n');
        const folds = sections.map((_, i) => ({ path: [2 * i], end: 2 * i + 1 }));
        const myRE = bootMyRE(markdown);
        const page = myRE.editor.scrollPage!;
        const original = [...page.children.iterator()];
        expect(original).toHaveLength(sections.length * 2);
        const last = page.lastChild!;
        const toggle = vi.spyOn(last.domNode!.classList, 'toggle');
        const visibilityWrites = () => toggle.mock.calls.filter(([name]) => name === 'mu-folded-content').length;

        myRE.setHeadingFoldState(folds);
        expect(myRE.getHeadingFoldState()).toEqual(folds);
        expect(myRE.domNode.querySelectorAll('.mu-folded-content')).toHaveLength(sections.length);
        expect(visibilityWrites()).toBe(1);
        toggle.mockClear();
        myRE.setHeadingFoldState([]);
        expect(isHiddenByFold(last)).toBe(false);
        expect(visibilityWrites()).toBe(1);

        myRE.setHeadingFoldState(folds);
        toggle.mockClear();
        const remove = vi.spyOn(page, 'removeChild');
        const removeClass = vi.spyOn(page.firstChild!.domNode!.classList, 'remove');
        myRE.setContent('# Other\n\nvisible\n');
        expect(remove).toHaveBeenCalledTimes(original.length);
        expect(remove.mock.calls.every(([node, source], i) => node === original[i] && source === ChangeSource.Api)).toBe(true);
        expect(original.every(node => !node.parent && !node.domNode?.isConnected)).toBe(true);
        expect(original.every(node => node.prev === null && node.next === null)).toBe(true);
        expect(removeClass).not.toHaveBeenCalledWith('mu-folded-content');
        expect(last.domNode!.classList.contains('mu-folded-content')).toBe(false);
        expect(visibilityWrites()).toBe(0);
        expect(myRE.getHeadingFoldState()).toEqual([]);
        expect(myRE.domNode.querySelectorAll('.mu-folded-content')).toHaveLength(0);

        myRE.setContent(markdown);
        const history = myRE.getHistory();
        const change = vi.fn();
        myRE.on('json-change', change);
        myRE.setHeadingFoldState(folds);
        expect(myRE.getHeadingFoldState()).toEqual(folds);
        expect(myRE.getHistory()).toEqual(history);
        expect(change).not.toHaveBeenCalled();
        expect(myRE.domNode.querySelectorAll('.mu-folded-content')).toHaveLength(sections.length);
    });

    it.each([false, true])('moves either endpoint of a cross-block selection out of a fold (backward: %s)', (backward) => {
        const myRE = bootMyRE('before\n\n# A\n\nhidden\n\n# B\n\nvisible\n');
        const page = myRE.editor.scrollPage!;
        const first = page.firstContentInDescendant()!;
        const heading = first.nextContentInContext()!;
        const hidden = heading.nextContentInContext()!;
        const before = { block: first, path: first.path, offset: 1 };
        const inside = { block: hidden, path: hidden.path, offset: 2 };
        myRE.setSelection(createTextSelectionState(backward ? inside : before, backward ? before : inside));

        myRE.setHeadingFoldState([{ path: [3], end: 4 }, { path: [1], end: 2 }]);

        expect(myRE.editor.selection.anchorBlock).toBe(heading);
        expect(myRE.editor.selection.focusBlock).toBe(heading);
        expect(isHiddenByFold(hidden)).toBe(true);
        expect(isHiddenByFold(heading)).toBe(false);
    });

    it('resolves visibility on demand when nested folds hide an active caret', () => {
        const myRE = bootMyRE('# Outer\n\n> ## Inner\n>\n> hidden\n');
        const page = myRE.editor.scrollPage!;
        const body = page.lastContentInDescendant()!;
        body.setCursor(1, 1, true);
        const inner = { path: [1, 'children', 0], end: 1 };
        const outer = { path: [0], end: 1 };
        myRE.setHeadingFoldState([inner, outer]);
        expect(myRE.editor.selection.anchorBlock).toBe(page.firstContentInDescendant());
        expect(isHiddenByFold(body)).toBe(true);
        expect(myRE.getHeadingFoldState()).toEqual([outer, inner]);

        body.setCursor(1, 1, true);
        expect(myRE.editor.selection.anchorBlock).toBe(body);
        expect(isHiddenByFold(body)).toBe(false);
        expect(myRE.getHeadingFoldState()).toEqual([]);
    });

    it('unlinks a discarded paragraph even if a hook throws just after detaching it', () => {
        const myRE = bootMyRE('one\n\ntwo\n\nthree\n');
        const page = myRE.editor.scrollPage!;
        const [first, second, third] = [...page.children.iterator()];
        const remove = page.removeChild.bind(page);
        vi.spyOn(page, 'removeChild').mockImplementationOnce((child, source) => {
            remove(child, source);
            throw new Error('after removal');
        });
        expect(() => page.updateState([])).toThrow('after removal');
        expect(first.next === null && first.parent === null).toBe(true);
        expect(page.firstChild).toBe(second);
        expect(second.prev).toBeNull();
        expect(second.next).toBe(third);
        expect(third.prev).toBe(second);
        expect(page.length()).toBe(2);
    });

    it('refreshes surviving sections even when a removal hook interrupts a rebuild', () => {
        const myRE = bootMyRE('# A\n\nalpha\n\n# B\n\nbeta\n');
        const page = myRE.editor.scrollPage!;
        myRE.setHeadingFoldState([{ path: [0], end: 1 }, { path: [2], end: 3 }]);
        const remove = page.removeChild.bind(page);
        const first = page.firstChild!;
        vi.spyOn(page, 'removeChild')
            .mockImplementationOnce(remove)
            .mockImplementationOnce(() => { throw new Error('interrupted'); });
        expect(() => page.updateState([])).toThrow('interrupted');
        expect(first.next === null && first.parent === null).toBe(true);
        expect(page.firstChild!.prev).toBeNull();
        expect(page.firstChild!.next).toBe(page.find(1));
        expect(page.firstChild!.domNode!.classList.contains('mu-folded-content')).toBe(false);
        expect(isHiddenByFold(page.lastChild!)).toBe(true);
        expect(myRE.getHeadingFoldState()).toEqual([{ path: [1], end: 2 }]);
        myRE.setHeadingFoldState([]);
        expect(isHiddenByFold(page.lastChild!)).toBe(false);
        page.updateState(myRE.getState());
        expect(page.length()).toBe(4);
    });
});
