// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type TreeNode from '../../block/base/treeNode';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../myre';

// find('next'|'previous') only moves the active match, so it must re-render
// the blocks holding the old and the new active match, not every block with a
// match. Re-rendering all of them made each step O(matches) in large files.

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
    vi.restoreAllMocks();
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function contentBlocks(myRE: MyRE): Content[] {
    const blocks: Content[] = [];
    myRE.editor.scrollPage!.depthFirstTraverse((node: TreeNode) => {
        if (node.isContent())
            blocks.push(node as Content);
    });
    return blocks;
}

function spyUpdates(myRE: MyRE) {
    const blocks = contentBlocks(myRE);
    const spies = blocks.map(block => vi.spyOn(block, 'update'));
    return () => blocks.filter((_, i) => spies[i].mock.calls.length > 0);
}

function activeTexts(myRE: MyRE): string[] {
    return [...myRE.domNode.querySelectorAll('span.mu-highlight')].map(el => el.textContent ?? '');
}

describe('search.find() re-renders only the blocks whose active state changes', () => {
    const markdown = Array.from({ length: 20 }, (_, i) => `para ${i} needle`).join('\n\n');

    it('touches just the old and the new active block when moving between blocks', () => {
        const myRE = bootMyRE(markdown);
        const search = myRE.editor.searchModule;
        search.search('needle', { selectHighlight: true });
        expect(search.matches.length).toBe(20);

        const touched = spyUpdates(myRE);
        search.find('next');

        expect(search.index).toBe(1);
        expect(touched().map(block => block.text)).toEqual(['para 0 needle', 'para 1 needle']);
        expect(myRE.domNode.querySelectorAll('span.mu-highlight').length).toBe(1);
        expect(myRE.domNode.querySelectorAll('span.mu-selection').length).toBe(19);
    });

    it('touches one block when both matches are in the same block', () => {
        const myRE = bootMyRE('needle needle needle\n\nother needle\n');
        const search = myRE.editor.searchModule;
        search.search('needle', { selectHighlight: true });

        const touched = spyUpdates(myRE);
        search.find('next');

        expect(touched().map(block => block.text)).toEqual(['needle needle needle']);
        expect(myRE.domNode.querySelectorAll('span.mu-highlight').length).toBe(1);
        expect(myRE.domNode.querySelectorAll('span.mu-selection').length).toBe(3);
    });

    it('keeps highlights right when wrapping from the last match to the first', () => {
        const myRE = bootMyRE(markdown);
        const search = myRE.editor.searchModule;
        search.search('needle', { selectHighlight: true });
        search.find('previous');
        expect(search.index).toBe(19);

        const touched = spyUpdates(myRE);
        search.find('next');

        expect(search.index).toBe(0);
        expect(touched().map(block => block.text)).toEqual(['para 0 needle', 'para 19 needle']);
        expect(activeTexts(myRE)).toEqual(['needle']);
        const active = myRE.domNode.querySelector('span.mu-highlight')!;
        expect(active.closest('.mu-paragraph-content')!.textContent).toBe('para 0 needle');
    });

    it.each([false, true])('bounds path lookups near the document end (manual caret: %s)', (manual) => {
        const myRE = bootMyRE(Array.from({ length: 200 }, (_, i) => `para ${i} needle`).join('\n\n'));
        const search = myRE.editor.searchModule;
        search.search('needle', { highlightIndex: 198, selectHighlight: true });
        if (manual)
            contentBlocks(myRE)[198].setCursor(0, 0);
        const page = myRE.editor.scrollPage!;
        const offsets = vi.spyOn(page, 'offset');
        const lookups = vi.spyOn(page, 'find');
        search.find('next');
        expect(search.index).toBe(manual ? 198 : 199);
        expect(offsets.mock.calls.length).toBeLessThan(100);
        expect(lookups.mock.calls.length).toBeLessThan(100);
    });

    it.each([false, true])('does not repaint unrelated matches after an edit (visible: %s)', (visible) => {
        const myRE = bootMyRE(`${markdown}\n\nordinary text`);
        const search = myRE.editor.searchModule;
        search.search('needle', { selectHighlight: true });
        search.setVisible(visible);
        const blocks = contentBlocks(myRE);
        const last = blocks.at(-1)!;
        last.setCursor(0, 0);
        myRE.flush();
        const touched = spyUpdates(myRE);
        const scan = vi.spyOn(myRE.editor.scrollPage!, 'depthFirstTraverse');
        last.text = 'edited ordinary text';
        myRE.flush();
        expect(touched().filter(block => block !== last)).toEqual([]);
        if (!visible)
            expect(scan).not.toHaveBeenCalled();
    });

    it('repaints only an edited match block and clears marks when its last match is removed', () => {
        const myRE = bootMyRE(markdown);
        const search = myRE.editor.searchModule;
        search.search('needle', { selectHighlight: true });
        const edited = contentBlocks(myRE)[10];
        edited.setCursor(0, 0);
        myRE.flush();
        const touched = spyUpdates(myRE);
        edited.text = 'two needle needle';
        myRE.flush();
        expect(search.matches).toHaveLength(21);
        expect(touched()).toEqual([edited]);
        expect(edited.domNode?.querySelectorAll('.mu-highlight, .mu-selection')).toHaveLength(2);
        edited.text = 'no matches';
        myRE.flush();
        expect(search.matches).toHaveLength(19);
        expect(touched()).toEqual([edited]);
        expect(edited.domNode?.querySelectorAll('.mu-highlight, .mu-selection')).toHaveLength(0);
    });

    it.each(['reopen', 'navigate'])('refreshes stale hidden results before %s', (action) => {
        const myRE = bootMyRE('needle\n\nordinary text');
        const search = myRE.editor.searchModule;
        search.search('needle', { selectHighlight: true });
        search.setVisible(false);
        const [first, last] = contentBlocks(myRE);
        last.setCursor(0, 0);
        first.text = 'removed';
        last.text = 'new needle';
        myRE.flush();
        const scan = vi.spyOn(myRE.editor.scrollPage!, 'depthFirstTraverse');
        if (action === 'reopen')
            search.setVisible(true);
        else
            search.find('next');
        expect(scan).toHaveBeenCalled();
        expect(search.matches).toHaveLength(1);
        expect(search.matches[search.index].block).toBe(last);
        if (action === 'navigate')
            expect(myRE.getSelectionState()).toMatchObject({ anchor: { offset: 4 }, focus: { offset: 10 } });
    });
});
