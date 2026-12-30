// @vitest-environment happy-dom
import type Content from '../../block/base/content';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../../myre';

let myRE: MyRE;

beforeEach(() => {
    window.MYRE_VERSION = 'test';
    const host = document.createElement('div');
    document.body.appendChild(host);
    myRE = new MyRE(host, { markdown: 'first\n\nsecond\n' });
    myRE.init();
});

afterEach(() => {
    myRE.destroy();
    myRE.domNode.remove();
    document.getSelection()?.removeAllRanges();
    delete (window as Partial<Window>).MYRE_VERSION;
});

function nativeInput(block: Content, text: string, offset: number) {
    block.domNode!.dispatchEvent(new InputEvent('beforeinput', {
        bubbles: true,
        inputType: 'insertText',
        data: 'X',
    }));
    block.domNode!.textContent = text;
    document.getSelection()!.setBaseAndExtent(block.domNode!.firstChild!, offset, block.domNode!.firstChild!, offset);
    block.domNode!.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        inputType: 'insertText',
        data: 'X',
    }));
}

describe('live history positions', () => {
    it('revisits the first position of a typing group and distinguishes a new branch', () => {
        const original = myRE.getHistoryPosition();
        const block = myRE.editor.scrollPage!.lastContentInDescendant()!;
        block.setCursor(5, 5, true);
        nativeInput(block, 'seconXd', 6);
        myRE.flush();
        const first = myRE.getHistoryPosition();
        expect(first).not.toBe(original);
        nativeInput(block, 'seconXXd', 7);
        myRE.flush();
        const typed = myRE.getHistoryPosition();
        expect(typed).not.toBe(first);
        myRE.undo();
        expect(myRE.getHistoryPosition()).toBe(original);
        myRE.redo();
        expect(myRE.getHistoryPosition()).toBe(typed);
        myRE.undo();
        nativeInput(block, 'seconXd', 6);
        myRE.flush();
        expect(myRE.getHistoryPosition()).not.toBe(first);
        myRE.undo();
        expect(myRE.getHistoryPosition()).toBe(original);
    });

    it('keeps positions through rebuilds and in-memory tab transfers without serializing them', () => {
        const original = myRE.getHistoryPosition();
        const positions: object[] = [];
        myRE.on('json-change', () => positions.push(myRE.getHistoryPosition()));
        myRE.replaceContent('other');
        const other = myRE.getHistoryPosition();
        expect(other).not.toBe(original);
        myRE.undo();
        const saved = myRE.getHistory();
        myRE.setContent('first\n\nsecond\n');
        expect(myRE.getHistoryPosition()).not.toBe(original);
        myRE.setHistory(saved);
        expect(myRE.getHistoryPosition()).toBe(original);
        myRE.redo();
        myRE.undo();
        expect(positions).toHaveLength(4);
        expect(positions[0]).toBe(other);
        expect(positions[1]).toBe(original);
        expect(positions[2]).toBe(other);
        expect(positions[3]).toBe(original);
        myRE.setHistory(JSON.parse(JSON.stringify(saved)));
        expect(myRE.getHistoryPosition()).not.toBe(original);
        myRE.redo();
        expect(myRE.getHistoryPosition()).not.toBe(other);
        myRE.clearHistory();
        expect(myRE.getHistoryPosition()).not.toBe(positions.at(-1));
    });
});

describe('history captures the pre-edit selection', () => {
    it('restores the caret before the first native input after loading (#5258)', () => {
        const block = myRE.editor.scrollPage!.lastContentInDescendant()!;
        block.setCursor(5, 5, true);
        nativeInput(block, 'seconXd', 6);
        myRE.flush();

        expect((myRE.getHistory().stack.undo[0].selection as import('../../selection/types').ITextSelectionState).anchor.offset).toBe(5);
        myRE.undo();
        expect(myRE.getMarkdown()).toContain('second');
        expect(myRE.editor.selection.getTextSelection()?.anchor.offset).toBe(5);
        nativeInput(block, 'seconYd', 6);
        myRE.flush();
        expect(myRE.getMarkdown()).toContain('seconYd');
    });

    it('saves both endpoints before replacing a text range', () => {
        const block = myRE.editor.scrollPage!.lastContentInDescendant()!;
        block.setCursor(1, 5, true);
        const before = myRE.editor.selection.getSelectionState();
        nativeInput(block, 'sXd', 2);
        myRE.flush();

        expect(myRE.getHistory().stack.undo[0].selection).toEqual(before);
        myRE.undo();
        expect(myRE.getMarkdown()).toContain('second');
    });

    it('captures an unscoped Block edit before its text changes', () => {
        const block = myRE.editor.scrollPage!.lastContentInDescendant()!;
        block.setCursor(5, 5, true);
        block.text = 'seconXd';
        block.setCursor(6, 6, true);
        myRE.undo();

        expect(myRE.getMarkdown()).toContain('second');
        expect(myRE.editor.selection.getTextSelection()?.anchor.offset).toBe(5);
    });

    it('keeps the earliest caret when consecutive inputs merge', () => {
        const block = myRE.editor.scrollPage!.lastContentInDescendant()!;
        block.setCursor(5, 5, true);
        nativeInput(block, 'seconXd', 6);
        nativeInput(block, 'seconXXd', 7);
        myRE.flush();
        expect(myRE.getHistory().stack.undo).toHaveLength(1);
        expect((myRE.getHistory().stack.undo[0].selection as import('../../selection/types').ITextSelectionState).anchor.offset).toBe(5);
        myRE.undo();
        expect(myRE.getMarkdown()).toContain('second');
    });

    it('preserves the composition-start caret through intermediate beforeinput events', () => {
        const block = myRE.editor.scrollPage!.lastContentInDescendant()!;
        block.setCursor(5, 5, true);
        block.domNode!.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        nativeInput(block, 'secon中d', 6);
        nativeInput(block, 'secon中文d', 7);
        block.domNode!.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '中文' }));
        myRE.flush();
        expect(myRE.getMarkdown()).toContain('secon中文d');
        expect((myRE.getHistory().stack.undo[0].selection as import('../../selection/types').ITextSelectionState).anchor.offset).toBe(5);
        myRE.undo();
        expect(myRE.getMarkdown()).toContain('second');
    });

    it('separates a new edit after a caret move without adding selection-only history', () => {
        const block = myRE.editor.scrollPage!.lastContentInDescendant()!;
        block.setCursor(5, 5, true);
        nativeInput(block, 'seconXd', 6);
        myRE.flush();
        block.setCursor(0, 0, true);
        expect(myRE.getHistory().stack.undo).toHaveLength(1);
        nativeInput(block, 'XseconXd', 1);
        myRE.flush();
        expect(myRE.getHistory().stack.undo).toHaveLength(2);

        myRE.undo();
        expect(myRE.getMarkdown()).toContain('seconXd');
        expect(myRE.editor.selection.getTextSelection()?.anchor.offset).toBe(0);
        myRE.undo();
        expect(myRE.getMarkdown()).toContain('second');
        expect(myRE.editor.selection.getTextSelection()?.anchor.offset).toBe(5);
    });
});
