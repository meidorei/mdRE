// @vitest-environment happy-dom
import type Content from '../../block/base/content';
import type { MyRE } from '../../myre';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../myre';
import { createTextSelectionState } from '../../selection/state';
import { canDropText, dropText, getTextDragSource, TextDrag } from '../dragDropText';

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: async () => null,
    search: () => [],
}));

let myRE: MyRE;
beforeEach(() => {
    window.MYRE_VERSION = 'test';
    const host = document.createElement('div');
    document.body.append(host);
    myRE = new MyREClass(host, { markdown: 'ABCDE\n\nTarget' });
    myRE.init();
});
afterEach(() => myRE.destroy());

function leaves(): Content[] {
    const result: Content[] = [];
    let block: Content | null | undefined = myRE.editor.scrollPage!.firstContentInDescendant();
    while (block) {
        result.push(block);
        block = block.nextContentInContext() ?? null;
    }
    return result;
}
function source(block: Content, start = 1, end = 3) {
    block.setCursor(start, end, true);
    return getTextDragSource(myRE)!;
}
function target(block: Content, offset: number) {
    return { block, offset, path: block.path };
}

describe('single-content text moves', () => {
    it.each([[5, 'ADEBC'], [0, 'BCADE']])('maps a same-block target at %i', (offset, expected) => {
        const [block] = leaves();
        dropText(myRE, source(block), target(block, offset), false);
        expect(block.text).toBe(expected);
        expect(myRE.getSelectedText()).toBe('BC');
        myRE.undo();
        expect(leaves()[0].text).toBe('ABCDE');
        expect(myRE.getSelectedText()).toBe('BC');
        myRE.redo();
        expect(leaves()[0].text).toBe(expected);
        expect(myRE.getSelectedText()).toBe('BC');
    });

    it('moves between blocks and isolates typing on both sides', () => {
        const [a, b] = leaves();
        myRE.transact(() => {
            a.text += '!';
        });
        dropText(myRE, source(a), target(b, 0), false);
        expect(a.text).toBe('ADE!');
        expect(b.text).toBe('BCTarget');
        myRE.transact(() => {
            b.text += '?';
        });
        myRE.undo();
        expect(leaves()[1].text).toBe('BCTarget');
        myRE.undo();
        expect(leaves().map(b => b.text)).toEqual(['ABCDE!', 'Target']);
        myRE.undo();
        expect(leaves()[0].text).toBe('ABCDE');
    });

    it.each([1, 2, 3])('does not record a move into its range at %i', (offset) => {
        const [block] = leaves();
        dropText(myRE, source(block), target(block, offset), false);
        expect(block.text).toBe('ABCDE');
        expect(myRE.editor.history.getHistory().stack.undo).toHaveLength(0);
    });

    it.each([1, 3])('allows copying adjacent to the selection at %i', (offset) => {
        const [block] = leaves();
        dropText(myRE, source(block), target(block, offset), true);
        expect(block.text).toBe('ABCBCDE');
        myRE.undo();
        expect(leaves()[0].text).toBe('ABCDE');
    });

    it.each(['# Heading', '| A | B |\n| --- | --- |\n| Cell | Value |'])('converts logical newlines for %s', (markdown) => {
        myRE.setContent(`before\n\n${markdown}`);
        const [a, b] = leaves();
        myRE.transact(() => {
            a.text = '\r\n甲\n\n乙\r<br>\n';
        });
        const drag = source(a, 0, a.text.length);
        const offset = b.blockName === 'atxheading.content' ? 2 : 0;
        const original = b.text;
        dropText(myRE, drag, target(b, offset), true);
        expect(b.text).toBe(`${original.slice(0, offset)}<br>甲<br><br>乙<br><br><br>${original.slice(offset)}`);
        expect(a.text).toBe(drag.original);
        expect(myRE.getSelectedText()).toBe('<br>甲<br><br>乙<br><br><br>');
        myRE.undo();
        expect(leaves()[1].text).toBe(original);
        myRE.redo();
        expect(myRE.getSelectedText()).toBe('<br>甲<br><br>乙<br><br><br>');
    });

    it('preserves line breaks in paragraphs and deletes the full source without removing its container', () => {
        const [a, b] = leaves();
        myRE.transact(() => {
            a.text = '甲\n乙';
        });
        dropText(myRE, source(a, 0, a.text.length), target(b, 0), false);
        expect(leaves().map(b => b.text)).toEqual(['', '甲\n乙Target']);
    });

    it('rejects cross-block selections, metadata, heading markers and surrogate interiors', () => {
        const [a, b] = leaves();
        myRE.setSelection(createTextSelectionState(target(a, 1), target(b, 1)));
        expect(getTextDragSource(myRE)).toBeNull();
        myRE.setContent('A😀B\n\n# Title\n\n```js\nx\n```');
        const [text, heading, language] = leaves();
        const drag = source(text, 0, 1);
        expect(canDropText(myRE, drag, target(text, 2), true)).toBe(false);
        expect(canDropText(myRE, drag, target(heading, 0), false)).toBe(false);
        expect(canDropText(myRE, drag, target(language, 0), false)).toBe(false);
    });

    it.each(['- Target', '> Target', 'Target\n===', '```js\nTarget\n```'])(
        'retains target structure in %s',
        (markdown) => {
            myRE.setContent(`ABCDE\n\n${markdown}`);
            const a = leaves()[0];
            const b = leaves().find(block => block.text === 'Target')!;
            const before = b.blockName;
            dropText(myRE, source(a), target(b, b.text.length), false);
            expect(leaves().find(block => block.text === 'TargetBC')?.blockName).toBe(before);
            myRE.undo();
            expect(myRE.getMarkdown()).toBe(`ABCDE\n\n${markdown}\n`);
        },
    );

    it.each(['A# Heading', '# Heading'])(
        'normalizes a source heading after removing its prefix in %s',
        (markdown) => {
            myRE.setContent(`${markdown}\n\nTarget`);
            const [a, b] = leaves();
            const drag = source(a, 0, markdown === '# Heading' ? 2 : 1);
            dropText(myRE, drag, target(b, b.text.length), false);
            expect(myRE.getSelectedText()).toBe(drag.original.slice(drag.start, drag.end));
            expect(leaves()[1].text).toBe(`Target${drag.original.slice(drag.start, drag.end)}`);
            myRE.undo();
            expect(myRE.getMarkdown()).toBe(`${markdown}\n\nTarget\n`);
        },
    );

    it.each([
        ['- A[x] foo\n\n  Target', 0, 1],
        ['1. A[x] foo\n\n   Target', 0, 1],
        ['- Before\n- A[x] foo\n- Target', 1, 2],
        ['1. Before\n2. A[x] foo\n3. Target', 1, 2],
        ['- Target\n- A[x] foo\n- After', 1, 0],
        ['> - A[x] foo\n>\n>   Target', 0, 1],
        ['- A[x] foo\n\n  - Target', 0, 1],
        ['- Before\n- A[x] foo\n\n  ```js\n  code\n  ```\n\n  Target', 1, 4],
        ['- Before\n- A[x] foo\n- Target\n- Target', 1, 3],
        ['- Before\n- A[x] foo\n\n  # Heading\n\n  Target', 1, 3],
    ])('keeps the destination through source task conversion in %s', (markdown, sourceIndex, targetIndex) => {
        myRE.setContent(markdown);
        const before = myRE.getMarkdown();
        const contents = leaves();
        const drag = source(contents[sourceIndex], 0, 1);
        dropText(myRE, drag, target(contents[targetIndex], 0), false);
        expect(leaves().map(block => block.text)).toContain('ATarget');
        expect(leaves().map(block => block.text)).toContain('foo');
        expect(myRE.getSelectedText()).toBe('A');
        const after = myRE.getMarkdown();
        expect(myRE.editor.history.getHistory().stack.undo).toHaveLength(1);
        myRE.undo();
        expect(myRE.getMarkdown()).toBe(before);
        expect(myRE.getSelectedText()).toBe('A');
        myRE.redo();
        expect(myRE.getMarkdown()).toBe(after);
        expect(myRE.getSelectedText()).toBe('A');
    });

    it.each(['A# Heading\nbody', 'A> Quote\nbody', 'A- Item\nbody', 'A---\nbody', 'A    code\nbody'])('keeps a later target after splitting source %s', (text) => {
        const [a, b] = leaves();
        myRE.transact(() => {
            a.text = text;
        });
        const before = myRE.getMarkdown();
        dropText(myRE, source(a, 0, 1), target(b, 0), false);
        expect(leaves().at(-1)?.text).toBe('ATarget');
        expect(myRE.getSelectedText()).toBe('A');
        const after = myRE.getMarkdown();
        myRE.undo();
        expect(myRE.getMarkdown()).toBe(before);
        myRE.redo();
        expect(myRE.getMarkdown()).toBe(after);
        expect(myRE.getSelectedText()).toBe('A');
    });

    it('retains the edited source when target task conversion rebuilds its container', () => {
        myRE.setContent('- [x foo\n\n  ] Target');
        const before = myRE.getMarkdown();
        const [destination, origin] = leaves();
        dropText(myRE, source(origin, 0, 1), target(destination, 2), false);
        expect(leaves().map(block => block.text)).toEqual(['foo', ' Target']);
        const after = myRE.getMarkdown();
        expect(after).toContain('- [x] foo');
        myRE.undo();
        expect(myRE.getMarkdown()).toBe(before);
        expect(myRE.getSelectedText()).toBe(']');
        myRE.redo();
        expect(myRE.getMarkdown()).toBe(after);
    });

    it('ignores a drag sourced before replacement even when the source paragraph is reused', () => {
        const [a] = leaves();
        const drag = source(a);
        myRE.replaceContent('ABCDE\n\nChanged');
        const [origin, destination] = leaves();
        expect(origin).toBe(a);
        expect(canDropText(myRE, drag, target(destination, 0), false)).toBe(false);
        dropText(myRE, drag, target(destination, 0), true);
        expect(myRE.getMarkdown().trim()).toBe('ABCDE\n\nChanged');
    });

    it('rejects stale and read-only moves', () => {
        const [a, b] = leaves();
        const drag = source(a);
        myRE.transact(() => {
            a.text += '!';
        });
        expect(canDropText(myRE, drag, target(b, 0), false)).toBe(false);
        const fresh = source(a);
        myRE.setReadOnly(true);
        dropText(myRE, fresh, target(b, 0), false);
        expect(b.text).toBe('Target');
    });

    it('rolls back a failed target insertion and restores the source selection', () => {
        const [a, b] = leaves();
        const drag = source(a);
        vi.spyOn(b, 'update').mockImplementationOnce(() => {
            throw new Error('render failed');
        });
        expect(() => dropText(myRE, drag, target(b, 0), false)).toThrow('render failed');
        expect(leaves().map(b => b.text)).toEqual(['ABCDE', 'Target']);
        expect(myRE.getSelectedText()).toBe('BC');
        expect(myRE.editor.history.getHistory().stack.undo).toHaveLength(0);
    });
});

describe('text drag lifecycle', () => {
    it('independently detaches its listeners without removing other editor listeners', () => {
        myRE.editor.textDrag!.destroy();
        const { eventCenter, domNode } = myRE;
        const events = [...eventCenter.events];
        const subscriptions = Object.fromEntries(Object.entries(eventCenter.listeners)
            .map(([name, listeners]) => [name, [...listeners]]));
        const drag = new TextDrag(myRE);
        const ownedEvents = eventCenter.events.filter(event => !events.includes(event));
        const removeDocumentListener = vi.spyOn(document, 'removeEventListener');
        const removeRootListener = vi.spyOn(domNode, 'removeEventListener');
        const removeWindowListener = vi.spyOn(window, 'removeEventListener');
        const [block] = leaves();
        expect(block.domNode!.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }))).toBe(false);

        drag.destroy();
        expect(eventCenter.events).toEqual(events);
        expect(eventCenter.listeners).toEqual(subscriptions);
        for (const event of ownedEvents) {
            const remove = event.target === document ? removeDocumentListener : removeRootListener;
            expect(remove).toHaveBeenCalledWith(event.event, event.listener, event.capture);
        }
        expect(removeWindowListener).toHaveBeenCalledWith('blur', expect.any(Function));
        expect(block.domNode!.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }))).toBe(true);

        const cancel = vi.spyOn(drag, 'cancel');
        eventCenter.emit('read-only-changed', false);
        myRE.transact(() => {
            block.text += '!';
        });
        window.dispatchEvent(new Event('blur'));
        expect(cancel).not.toHaveBeenCalled();
        drag.destroy();
        expect(eventCenter.events).toEqual(events);
        expect(eventCenter.listeners).toEqual(subscriptions);
        vi.restoreAllMocks();
    });
});
