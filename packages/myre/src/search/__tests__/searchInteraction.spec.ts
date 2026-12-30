// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../myre';
import { createTextSelectionState } from '../../selection/state';

let myRE: MyRE;

beforeEach(() => {
    window.MYRE_VERSION = 'test';
    const host = document.createElement('div');
    document.body.appendChild(host);
    myRE = new MyRE(host, { markdown: 'apple apricot apple\n\nbanana apple\n\nlast apple\n' });
    myRE.init();
});

afterEach(() => {
    myRE.destroy();
    myRE.domNode.remove();
    document.getSelection()?.removeAllRanges();
});

function blocks(): Content[] {
    const result: Content[] = [];
    myRE.editor.scrollPage!.depthFirstTraverse((node) => {
        if (node.isContent())
            result.push(node);
    });
    return result;
}

function activeMatch() {
    const search = myRE.editor.searchModule;
    const match = search.matches[search.index];
    return { text: match.block.text, start: match.start, end: match.end };
}

describe('find interaction', () => {
    it('keeps the original search start while the query and options change', () => {
        blocks()[0].setCursor(6, 6);
        myRE.search('ap', { selectHighlight: true });
        expect(activeMatch().start).toBe(6);

        myRE.search('apple', { selectHighlight: true });
        expect(activeMatch().start).toBe(14);
        myRE.search('ap', { selectHighlight: true, isCaseSensitive: true });
        expect(activeMatch().start).toBe(6);
    });

    it('updates the search start after an explicit editor selection change', () => {
        const [first, second] = blocks();
        first.setCursor(0, 0);
        myRE.search('apple', { selectHighlight: true });
        second.setCursor(0, 0);
        myRE.search('ap', { selectHighlight: true });
        expect(activeMatch()).toEqual({ text: 'banana apple', start: 7, end: 9 });
    });

    it('navigates from a manually moved caret and wraps in both directions', () => {
        const [first, second] = blocks();
        myRE.search('apple', { selectHighlight: true });
        second.setCursor(0, 0);
        myRE.find('next');
        expect(activeMatch().text).toBe('banana apple');
        first.setCursor(0, 0);
        myRE.find('previous');
        expect(activeMatch().text).toBe('last apple');
        myRE.find('next');
        expect(activeMatch()).toEqual({ text: 'apple apricot apple', start: 0, end: 5 });
    });

    it('uses document-order edges for a backward selection spanning blocks', () => {
        const [first, second] = blocks();
        myRE.search('apple', { selectHighlight: true });
        const selection = createTextSelectionState(
            { block: second, path: second.path, offset: 12 },
            { block: first, path: first.path, offset: 6 },
        );
        myRE.editor.selection.setSelection(selection);
        myRE.find('next');
        expect(activeMatch().text).toBe('last apple');
        myRE.editor.selection.setSelection(selection);
        myRE.find('previous');
        expect(activeMatch()).toEqual({ text: 'apple apricot apple', start: 0, end: 5 });
    });

    it('opening or hiding highlights leaves the editor selection unchanged', () => {
        const second = blocks()[1];
        second.setCursor(2, 2);
        const selection = myRE.editor.selection.getSelectionState();
        myRE.search('apple');
        expect(myRE.editor.selection.getSelectionState()).toEqual(selection);
        myRE.setSearchVisible(false);
        expect(myRE.editor.selection.getSelectionState()).toEqual(selection);
        expect(myRE.editor.searchModule.value).toBe('apple');
        expect(myRE.domNode.querySelectorAll('.mu-highlight, .mu-selection')).toHaveLength(0);
        myRE.setSearchVisible(true);
        expect(myRE.editor.selection.getSelectionState()).toEqual(selection);
    });

    it('continues the retained query while the find bar is hidden', () => {
        myRE.search('apple', { selectHighlight: true });
        myRE.setSearchVisible(false);
        blocks()[1].setCursor(0, 0);
        myRE.find('next');
        expect(activeMatch().text).toBe('banana apple');
        expect(myRE.editor.selection.getTextSelection()?.anchor.offset).toBe(7);
        expect(myRE.domNode.querySelectorAll('.mu-highlight, .mu-selection')).toHaveLength(0);
    });

    it('retains the find input focus when selecting a result', () => {
        const input = document.createElement('input');
        document.body.appendChild(input);
        input.focus();
        myRE.search('apple', { selectHighlight: true });
        expect(document.activeElement).toBe(input);
        myRE.find('next');
        expect(document.activeElement).toBe(input);
        input.remove();
    });

    it('keeps the logical match when moving between external inputs collapses the DOM range', () => {
        myRE.search('apple', { selectHighlight: true });
        const selected = myRE.getSelectionState();
        const input = document.createElement('input');
        document.body.appendChild(input);
        input.focus();
        const paragraph = blocks()[0].domNode;
        if (!paragraph)
            throw new Error('Expected a rendered paragraph');
        document.getSelection()?.collapse(paragraph, 0);
        expect(myRE.getSelectionState()).toEqual(selected);
        myRE.replace('pear', { isSingle: true, isRegexp: false, fromSelection: true });
        expect(blocks()[0].text).toBe('pear apricot apple');
        input.remove();
    });

    it('keeps external focus while refreshing retained highlights', () => {
        blocks()[0].setCursor(0, 0);
        const input = document.createElement('input');
        document.body.appendChild(input);
        input.focus();
        myRE.search('apple');
        expect(document.activeElement).toBe(input);
        myRE.editor.searchModule.refresh();
        expect(document.activeElement).toBe(input);
        input.remove();
    });

    it('a selection-aware replacement first selects a result from the moved caret', () => {
        myRE.search('apple', { selectHighlight: true });
        blocks()[1].setCursor(0, 0);
        myRE.replace('pear', { isSingle: true, isRegexp: false, fromSelection: true });
        expect(blocks()[1].text).toBe('banana apple');
        expect(activeMatch().text).toBe('banana apple');
        myRE.replace('pear', { isSingle: true, isRegexp: false, fromSelection: true });
        expect(blocks()[1].text).toBe('banana pear');
        expect(activeMatch().text).toBe('last apple');
    });

    it('a selection-aware replacement uses a manually selected match and wraps after the last', () => {
        myRE.search('apple', { selectHighlight: true });
        blocks()[2].setCursor(5, 10);
        myRE.replace('pear', { isSingle: true, isRegexp: false, fromSelection: true });
        expect(blocks()[2].text).toBe('last pear');
        expect(activeMatch()).toEqual({ text: 'apple apricot apple', start: 0, end: 5 });
    });

    it('continues after the inserted replacement instead of finding its own new matches', () => {
        myRE.search('apple', { selectHighlight: true });
        myRE.replace('apple apple', { isSingle: true, isRegexp: false, fromSelection: true });
        expect(activeMatch()).toEqual({ text: 'apple apple apricot apple', start: 20, end: 25 });
    });

    it('leaves a collapsed caret after replacing the only match', () => {
        myRE.setContent('apple');
        myRE.search('apple', { selectHighlight: true });
        myRE.replace('pear', { isSingle: true, isRegexp: false, fromSelection: true });
        expect(myRE.editor.searchModule.matches).toHaveLength(0);
        expect(myRE.getSelectionState()).toMatchObject({ anchor: { offset: 4 }, focus: { offset: 4 } });
    });

    it('refreshes matches after editing without moving the caret', async () => {
        myRE.search('apple', { selectHighlight: true });
        blocks()[1].text = 'banana pear';
        await vi.waitFor(() => expect(myRE.editor.searchModule.matches).toHaveLength(3));
    });
});
