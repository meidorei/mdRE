// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../../myre';
import { SelectionType } from '../../../selection/types';
import { ParagraphFrontButton } from '../index';

const original = 'first\n\nsecond\n\nlast\n';
const changed = 'updated\n\nsecond\n\nlast\n';
let myRE: MyRE;
let button: ParagraphFrontButton;

beforeEach(() => {
    vi.useFakeTimers();
    document.body.style.cursor = 'text';
    const host = document.createElement('div');
    document.body.append(host);
    myRE = new MyRE(host, { markdown: original });
    myRE.init({ focus: false });
    button = new ParagraphFrontButton(myRE);
});

afterEach(() => {
    button.destroy();
    myRE.destroy();
    document.body.style.cursor = '';
    Reflect.deleteProperty(document, 'elementsFromPoint');
    vi.useRealTimers();
});

function pressHandle() {
    const first = myRE.editor.scrollPage!.firstChild;
    if (!first?.isParent())
        throw new Error('Missing first paragraph');
    button.show(first);
    document.querySelector('.mu-front-button')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    return first;
}

function dragToEnd() {
    const { eventCenter } = myRE;
    const prior = new Set(eventCenter.events.map(e => e.eventId));
    const selectionListeners = eventCenter.listeners['selection-change'].length;
    const first = pressHandle();
    vi.advanceTimersByTime(300);
    const listeners = eventCenter.events.filter(e => !prior.has(e.eventId));
    expect(listeners.map(e => e.event)).toEqual(['mousemove', 'mouseup']);
    const last = myRE.editor.scrollPage!.lastChild!.domNode!;
    // happy-dom has no layout engine. Hit test on the lower half of the last paragraph.
    Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => [last] });
    const move = new MouseEvent('mousemove', { clientY: 10 });
    Object.defineProperties(move, { x: { value: move.clientX }, y: { value: move.clientY } });
    document.dispatchEvent(move);
    expect(document.querySelector('.mu-shadow')).not.toBeNull();
    expect(document.querySelector('.mu-line-ghost')).not.toBeNull();
    expect(document.body.style.cursor).toBe('grabbing');
    const expectReleased = () => {
        expect(document.querySelector('.mu-shadow, .mu-line-ghost')).toBeNull();
        expect(document.body.style.cursor).toBe('text');
        for (const listener of listeners)
            expect(eventCenter.events).not.toContain(listener);
        expect(eventCenter.listeners['selection-change']).toHaveLength(selectionListeners);
    };
    return { first, expectReleased };
}

function releaseMouse() {
    document.dispatchEvent(new MouseEvent('mouseup'));
    myRE.flush();
}

describe('paragraph handle drag', () => {
    it.each(['replace', 'undo', 'redo', 'reload', 'rebuild'])('cancels a pending move on %s before mouseup', (action) => {
        if (action === 'undo' || action === 'redo')
            myRE.replaceContent(changed);
        if (action === 'redo')
            myRE.undo();
        const { first, expectReleased } = dragToEnd();
        if (action === 'undo')
            myRE.undo();
        else if (action === 'redo')
            myRE.redo();
        else if (action === 'reload')
            myRE.setContent(changed);
        else if (action === 'rebuild')
            myRE.replaceContent('# Title\n\nnew\n');
        else
            myRE.replaceContent(changed);
        const reused = action !== 'reload' && action !== 'rebuild';
        expect(myRE.editor.scrollPage!.firstChild === first).toBe(reused);
        expectReleased();
        releaseMouse();
        const expected = action === 'undo' ? original : action === 'rebuild' ? '# Title\n\nnew\n' : changed;
        expect(myRE.getMarkdown()).toBe(expected);
    });

    it('rejects a mouseup during the replacement before selection-change is published', () => {
        const { expectReleased } = dragToEnd();
        myRE.once('json-change', () => document.dispatchEvent(new MouseEvent('mouseup')));
        myRE.replaceContent(changed);
        expectReleased();
        expect(myRE.getMarkdown()).toBe(changed);
    });

    it('does not start a delayed drag on a newly shown handle after replacement', () => {
        const first = pressHandle();
        vi.advanceTimersByTime(150);
        myRE.replaceContent(changed);
        expect(myRE.editor.scrollPage!.firstChild).toBe(first);
        button.show(first);
        vi.advanceTimersByTime(300);
        expect(document.querySelector('.mu-shadow')).toBeNull();
        expect(document.body.style.cursor).toBe('text');
        releaseMouse();
        expect(myRE.getMarkdown()).toBe(changed);
    });

    it.each([SelectionType.IMAGE, SelectionType.TABLE] as const)('keeps a shifted %s selection through undo and redo', (kind) => {
        const image = '![alt](image.png)';
        myRE.setContent(`first\n\n${image}\n\n| a | b |\n| --- | --- |\n| c | d |\n`);
        const at = (start: number) => kind === SelectionType.IMAGE
            ? { kind, path: [start, 'text'], raw: image, range: { start: 0, end: image.length } } as const
            : { kind, tablePath: [start + 1], anchor: { row: 1, column: 1 }, focus: { row: 0, column: 0 } } as const;
        expect(myRE.setSelection(at(1))).toBe(true);
        const { expectReleased } = dragToEnd();
        releaseMouse();
        expectReleased();
        expect(myRE.getSelectionState()).toEqual(at(0));
        myRE.undo();
        expect(myRE.getSelectionState()).toEqual(at(1));
        myRE.redo();
        expect(myRE.getSelectionState()).toEqual(at(0));
    });

    it.each([
        { anchor: 0, focus: 0, toAnchor: 2, toFocus: 2 },
        { anchor: 0, focus: 1, toAnchor: 2, toFocus: 0 },
        { anchor: 2, focus: 0, toAnchor: 1, toFocus: 2 },
    ])('moves one block and preserves both endpoints ($anchor → $focus)', ({ anchor, focus, toAnchor, toFocus }) => {
        const range = (a: number, f: number) => ({
            kind: SelectionType.TEXT,
            anchor: { path: [a, 'text'], offset: 4 },
            focus: { path: [f, 'text'], offset: 1 },
        } as const);
        expect(myRE.setSelection(range(anchor, focus))).toBe(true);
        const changes = vi.fn();
        myRE.on('json-change', changes);
        const before = myRE.editor.jsonState.rawState;
        const { first, expectReleased } = dragToEnd();
        releaseMouse();
        expectReleased();
        expect(changes).toHaveBeenCalledTimes(1);
        expect(changes.mock.calls[0][0].op).toEqual([[0, { p: 0 }], [2, { d: 0 }]]);
        expect(myRE.editor.scrollPage!.lastChild).toBe(first);
        expect(myRE.editor.jsonState.rawState[2]).toBe(before[0]);
        expect(myRE.getSelectionState()).toEqual(range(toAnchor, toFocus));
        expect(myRE.getMarkdown()).toBe('second\n\nlast\n\nfirst\n');
        myRE.undo();
        expect(myRE.getMarkdown()).toBe(original);
        expect(myRE.getSelectionState()).toEqual(range(anchor, focus));
        myRE.redo();
        expect(myRE.getMarkdown()).toBe('second\n\nlast\n\nfirst\n');
        expect(myRE.getSelectionState()).toEqual(range(toAnchor, toFocus));
    });
});
