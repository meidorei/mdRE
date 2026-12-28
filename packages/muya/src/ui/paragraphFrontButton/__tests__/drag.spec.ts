// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../../../muya';
import { ParagraphFrontButton } from '../index';

const original = 'first\n\nsecond\n\nlast\n';
const changed = 'updated\n\nsecond\n\nlast\n';
let muya: Muya;
let button: ParagraphFrontButton;

beforeEach(() => {
    vi.useFakeTimers();
    document.body.style.cursor = 'text';
    const host = document.createElement('div');
    document.body.append(host);
    muya = new Muya(host, { markdown: original });
    muya.init({ focus: false });
    button = new ParagraphFrontButton(muya);
});

afterEach(() => {
    button.destroy();
    muya.destroy();
    document.body.style.cursor = '';
    Reflect.deleteProperty(document, 'elementsFromPoint');
    vi.useRealTimers();
});

function pressHandle() {
    const first = muya.editor.scrollPage!.firstChild;
    if (!first?.isParent())
        throw new Error('Missing first paragraph');
    button.show(first);
    document.querySelector('.mu-front-button')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    return first;
}

function dragToEnd() {
    const { eventCenter } = muya;
    const prior = new Set(eventCenter.events.map(e => e.eventId));
    const selectionListeners = eventCenter.listeners['selection-change'].length;
    const first = pressHandle();
    vi.advanceTimersByTime(300);
    const listeners = eventCenter.events.filter(e => !prior.has(e.eventId));
    expect(listeners.map(e => e.event)).toEqual(['mousemove', 'mouseup']);
    const last = muya.editor.scrollPage!.lastChild!.domNode!;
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
    muya.flush();
}

describe('paragraph handle drag', () => {
    it.each(['replace', 'undo', 'redo', 'reload', 'rebuild'])('cancels a pending move on %s before mouseup', (action) => {
        if (action === 'undo' || action === 'redo')
            muya.replaceContent(changed);
        if (action === 'redo')
            muya.undo();
        const { first, expectReleased } = dragToEnd();
        if (action === 'undo')
            muya.undo();
        else if (action === 'redo')
            muya.redo();
        else if (action === 'reload')
            muya.setContent(changed);
        else if (action === 'rebuild')
            muya.replaceContent('# Title\n\nnew\n');
        else
            muya.replaceContent(changed);
        const reused = action !== 'reload' && action !== 'rebuild';
        expect(muya.editor.scrollPage!.firstChild === first).toBe(reused);
        expectReleased();
        releaseMouse();
        const expected = action === 'undo' ? original : action === 'rebuild' ? '# Title\n\nnew\n' : changed;
        expect(muya.getMarkdown()).toBe(expected);
    });

    it('rejects a mouseup during the replacement before selection-change is published', () => {
        const { expectReleased } = dragToEnd();
        muya.once('json-change', () => document.dispatchEvent(new MouseEvent('mouseup')));
        muya.replaceContent(changed);
        expectReleased();
        expect(muya.getMarkdown()).toBe(changed);
    });

    it('does not start a delayed drag on a newly shown handle after replacement', () => {
        const first = pressHandle();
        vi.advanceTimersByTime(150);
        muya.replaceContent(changed);
        expect(muya.editor.scrollPage!.firstChild).toBe(first);
        button.show(first);
        vi.advanceTimersByTime(300);
        expect(document.querySelector('.mu-shadow')).toBeNull();
        expect(document.body.style.cursor).toBe('text');
        releaseMouse();
        expect(muya.getMarkdown()).toBe(changed);
    });

    it('still moves a paragraph after the last block in the same document', () => {
        const { expectReleased } = dragToEnd();
        releaseMouse();
        expectReleased();
        expect(muya.getMarkdown()).toBe('second\n\nlast\n\nfirst\n');
        muya.undo();
        expect(muya.getMarkdown()).toBe(original);
    });
});
