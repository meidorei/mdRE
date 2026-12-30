// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../myre';

let myRE: MyRE;

beforeEach(() => {
    window.MYRE_VERSION = 'test';
    vi.useFakeTimers();
    const host = document.createElement('div');
    document.body.appendChild(host);
    myRE = new MyRE(host, { markdown: 'hello\n' });
    myRE.init();
});

afterEach(() => {
    myRE.destroy();
    myRE.domNode.remove();
    vi.clearAllTimers();
    vi.useRealTimers();
    document.getSelection()?.removeAllRanges();
});

function edit(text: string) {
    const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
    myRE.editor.activeContentBlock = first;
    first.setCursor(0, 0, true);
    first.text = text;
}

describe('history with pending edits', () => {
    it('records and undoes a first edit before its animation frame', () => {
        edit('hello!');
        myRE.undo();
        expect(myRE.getMarkdown().trim()).toBe('hello');
        myRE.redo();
        expect(myRE.getMarkdown().trim()).toBe('hello!');
    });

    it('rechecks redo after a pending edit invalidates it', () => {
        edit('hello!');
        myRE.flush();
        vi.advanceTimersByTime(2000);
        myRE.undo();
        expect(myRE.getHistory().stack.redo).toHaveLength(1);
        edit('new text');
        expect(() => myRE.redo()).not.toThrow();
        expect(myRE.getHistory().stack.redo).toHaveLength(0);
        expect(myRE.getMarkdown().trim()).toBe('new text');
    });
});
