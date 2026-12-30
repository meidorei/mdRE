// @vitest-environment happy-dom
import type Content from '../../block/base/content';
import type Parent from '../../block/base/parent';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isOsx } from '../../config';
import { MyRE } from '../../myre';
import { createTextSelectionState } from '../../selection/state';
import { MarkdownToState } from '../../state/markdownToState';
import { isAnyListState } from '../../state/types';
import { isIndentShortcut } from '../../utils/tab';

const editors: MyRE[] = [];

function boot(markdown: string, tabSize: number | 'tab' = 2) {
    window.MYRE_VERSION = 'test';
    const host = document.createElement('div');
    document.body.append(host);
    const myRE = new MyRE(host, { markdown, tabSize });
    myRE.init();
    editors.push(myRE);
    return myRE;
}

function content(myRE: MyRE, text: string): Content {
    let found: Content | undefined;
    const visit = (parent: Parent) => parent.forEach((child) => {
        if (child.isContent() && child.text === text)
            found = child;
        else if (child.isParent())
            visit(child);
    });
    visit(myRE.editor.scrollPage!);
    if (!found)
        throw new Error(`Missing content ${JSON.stringify(text)}`);
    return found;
}

function select(myRE: MyRE, a: Content, anchor: number, b = a, focus = anchor) {
    myRE.setSelection(createTextSelectionState(
        { block: a, path: a.path, offset: anchor },
        { block: b, path: b.path, offset: focus },
    ));
}

function tab(block: Content, shiftKey = false) {
    const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
    block.domNode!.dispatchEvent(event);
    return event;
}

function indentShortcut(block: Content, unindent = false, options: KeyboardEventInit = {}) {
    const event = new KeyboardEvent('keydown', {
        key: unindent ? '[' : ']',
        ctrlKey: !isOsx,
        metaKey: isOsx,
        bubbles: true,
        cancelable: true,
        ...options,
    });
    block.domNode!.dispatchEvent(event);
    return event;
}

afterEach(() => {
    vi.restoreAllMocks();
    for (const editor of editors.splice(0)) {
        editor.destroy();
        editor.domNode.remove();
    }
    document.getSelection()?.removeAllRanges();
});
describe('selection indentation', () => {
    it.each([4, 'tab'] as const)('converts a backward multiline paragraph selection to indented code with %s input', (tabSize) => {
        const markdown = 'one\n**two**\n';
        const myRE = boot(markdown, tabSize);
        const block = content(myRE, 'one\n**two**');
        select(myRE, block, block.text.length, block, 0);
        tab(block);
        expect(myRE.getState()).toEqual([{
            name: 'code-block',
            meta: { type: 'indented', lang: '' },
            text: 'one\n**two**',
        }]);
        const selection = myRE.editor.selection.getTextSelection()!;
        expect(selection.anchor.block.text).toBe('one\n**two**');
        expect(selection.anchor.offset).toBe(11);
        expect(selection.focus.offset).toBe(0);
        expect(new MarkdownToState(myRE.options).generate(myRE.getMarkdown())).toEqual(myRE.getState());
        myRE.undo();
        expect(myRE.getMarkdown()).toBe(markdown);
        expect(myRE.editor.selection.getTextSelection()!.anchor.offset).toBe(11);
        myRE.redo();
        expect(myRE.getState()[0].name).toBe('code-block');
    });

    it('waits for four columns with two-space input', () => {
        const myRE = boot('one\ntwo\n');
        const block = content(myRE, 'one\ntwo');
        select(myRE, block, 0, block, block.text.length);
        tab(block);
        expect(myRE.getState()).toEqual([{ name: 'paragraph', text: '  one\n  two' }]);
        tab(block);
        expect(myRE.getState()).toEqual([{
            name: 'code-block',
            meta: { type: 'indented', lang: '' },
            text: 'one\ntwo',
        }]);
        myRE.undo();
        expect(myRE.getState()).toEqual([{ name: 'paragraph', text: '  one\n  two' }]);
    });

    it('joins indented paragraphs and preserves their blank line and code payload tabs', () => {
        const myRE = boot('before\n\none\t1\n\ntwo\t2\n\nafter\n', 'tab');
        const one = content(myRE, 'one\t1');
        const two = content(myRE, 'two\t2');
        select(myRE, one, 0, two, two.text.length);
        tab(one);
        expect(myRE.getState()).toEqual([
            { name: 'paragraph', text: 'before' },
            { name: 'code-block', meta: { type: 'indented', lang: '' }, text: 'one\t1\n\ntwo\t2' },
            { name: 'paragraph', text: 'after' },
        ]);
        expect(myRE.editor.selection.getTextSelection()!.focus.offset).toBe(12);
        expect(new MarkdownToState(myRE.options).generate(myRE.getMarkdown())).toEqual(myRE.getState());
    });

    it('keeps indented continuation lines in their existing paragraph', () => {
        const myRE = boot('one\ntwo\nthree\n', 4);
        const block = content(myRE, 'one\ntwo\nthree');
        select(myRE, block, 4, block, block.text.length);
        tab(block);
        expect(myRE.getState()).toEqual([{ name: 'paragraph', text: 'one\n    two\n    three' }]);
        expect(new MarkdownToState(myRE.options).generate(myRE.getMarkdown())).toEqual(myRE.getState());
    });

    it('splits a code prefix from an unindented tail and maps the excluded endpoint', () => {
        const myRE = boot('one\ntwo\nthree\n', 4);
        const block = content(myRE, 'one\ntwo\nthree');
        select(myRE, block, 0, block, 8);
        tab(block);
        expect(myRE.getState()).toEqual([
            { name: 'code-block', meta: { type: 'indented', lang: '' }, text: 'one\ntwo' },
            { name: 'paragraph', text: 'three' },
        ]);
        const selection = myRE.editor.selection.getTextSelection()!;
        expect(selection.anchor.block.text).toBe('one\ntwo');
        expect(selection.anchor.offset).toBe(0);
        expect(selection.focus.block.text).toBe('three');
        expect(selection.focus.offset).toBe(0);
        expect(new MarkdownToState(myRE.options).generate(myRE.getMarkdown())).toEqual(myRE.getState());
    });

    it('preserves an excluded final paragraph and its endpoint', () => {
        const myRE = boot('one\n\ntwo\n\nthree\n', 4);
        const one = content(myRE, 'one');
        const three = content(myRE, 'three');
        select(myRE, one, 0, three, 0);
        tab(one);
        expect(myRE.getState()).toEqual([
            { name: 'code-block', meta: { type: 'indented', lang: '' }, text: 'one\n\ntwo' },
            { name: 'paragraph', text: 'three' },
        ]);
        expect(myRE.editor.selection.getTextSelection()!.focus.block.text).toBe('three');
        expect(myRE.editor.selection.getTextSelection()!.focus.offset).toBe(0);
    });

    it('recognizes a non-interrupting ordered marker exposed after a code prefix', () => {
        const myRE = boot('one\n2. two\nthree\n', 4);
        const block = content(myRE, 'one\n2. two\nthree');
        select(myRE, block, 0, block, 4);
        tab(block);
        expect(myRE.getState().map(state => state.name)).toEqual(['code-block', 'order-list']);
        const selection = myRE.editor.selection.getTextSelection()!;
        expect(selection.focus.block.text).toBe('two\nthree');
        expect(selection.focus.offset).toBe(0);
        expect(new MarkdownToState(myRE.options).generate(myRE.getMarkdown())).toEqual(myRE.getState());
        myRE.undo();
        expect(myRE.getState()).toEqual([{ name: 'paragraph', text: 'one\n2. two\nthree' }]);
    });

    it('keeps an endpoint at the end of a paragraph before the converted code', () => {
        const myRE = boot('one\ntwo\n\nthree\n', 4);
        const first = content(myRE, 'one\ntwo');
        const last = content(myRE, 'three');
        select(myRE, first, first.text.length, last, last.text.length);
        tab(first);
        expect(myRE.getState().map(state => state.name)).toEqual(['paragraph', 'code-block']);
        const selection = myRE.editor.selection.getTextSelection()!;
        expect(selection.anchor.block.text).toBe('one\n    two');
        expect(selection.anchor.offset).toBe(11);
        expect(selection.focus.block.text).toBe('three');
        expect(selection.focus.offset).toBe(5);
    });

    it('preserves existing leading spaces and payload tabs beyond the structural four columns', () => {
        const myRE = boot('  one\t1\n two\t2\n', 'tab');
        const block = content(myRE, '  one\t1\n two\t2');
        select(myRE, block, 0, block, block.text.length);
        tab(block);
        expect(myRE.getState()).toEqual([{
            name: 'code-block',
            meta: { type: 'indented', lang: '' },
            text: '  one\t1\n two\t2',
        }]);
        expect(new MarkdownToState(myRE.options).generate(myRE.getMarkdown())).toEqual(myRE.getState());
    });

    it('converts inside a quote without moving the paragraphs outside the container', () => {
        const myRE = boot('> one\n>\n> two\n', 4);
        const one = content(myRE, 'one');
        const two = content(myRE, 'two');
        select(myRE, one, 0, two, 3);
        tab(one);
        expect(myRE.getState()).toEqual([{
            name: 'block-quote',
            children: [{
                name: 'code-block',
                meta: { type: 'indented', lang: '' },
                text: 'one\n\ntwo',
            }],
        }]);
        expect(new MarkdownToState(myRE.options).generate(myRE.getMarkdown())).toEqual(myRE.getState());
    });

    it.each([false, true])('inherits adjacent sublist looseness for a selected item: %s', (selected) => {
        const myRE = boot('- a\n  - [ ] b\n\n- c\n');
        const block = content(myRE, 'c');
        select(myRE, block, 0, block, selected ? 1 : 0);
        tab(block);
        const outer = myRE.getState()[0];
        if (!isAnyListState(outer))
            throw new Error('Expected a list');
        const sublists = outer.children[0].children.filter(isAnyListState);
        expect(sublists.map(list => list.meta.loose)).toEqual([false, false]);
    });

    it.each([false, true])('appends the remaining tail to an existing sublist for a selected item: %s', (selected) => {
        const markdown = '- a\n  - b\n    - c\n  - d\n';
        const myRE = boot(markdown);
        const block = content(myRE, 'b');
        select(myRE, block, selected ? 0 : 1, block, 1);
        tab(block, true);
        expect(myRE.getMarkdown()).toBe('- a\n- b\n  - c\n  - d\n');
        myRE.undo();
        expect(myRE.getMarkdown()).toBe(markdown);
    });

    it('keeps caret outdent to a paragraph when the nested list begins the item', () => {
        const myRE = boot('- - b\n');
        const block = content(myRE, 'b');
        select(myRE, block, 1);
        tab(block, true);
        expect(myRE.getMarkdown()).toBe('- b\n');
    });

    it('replaces a backward single-line selection with the input indentation', () => {
        const myRE = boot('hello world\n');
        const block = content(myRE, 'hello world');
        select(myRE, block, 11, block, 6);
        tab(block);
        expect(block.text).toBe('hello   ');
        expect(block.getCursor()!.start.offset).toBe(8);
    });

    it('collapses selected indentation even when replacement leaves the text unchanged', () => {
        const myRE = boot('a  b\n');
        const block = content(myRE, 'a  b');
        select(myRE, block, 1, block, 3);
        tab(block);
        expect(block.text).toBe('a  b');
        expect(block.getCursor()!.isCollapsed).toBe(true);
        expect(block.getCursor()!.start.offset).toBe(3);
    });

    it('indents selected code lines and preserves backward selection', () => {
        const myRE = boot('```text\none\ntwo\nthree\n```\n');
        const block = content(myRE, 'one\ntwo\nthree');
        select(myRE, block, 8, block, 0);
        tab(block);
        expect(block.text).toBe('  one\n  two\nthree');
        expect(block.getCursor()!.anchor.offset).toBe(12);
        expect(block.getCursor()!.focus.offset).toBe(2);
        tab(block, true);
        expect(block.text).toBe('one\ntwo\nthree');
    });

    it('does not expand a code abbreviation on Shift Tab', () => {
        const myRE = boot('```html\n\tdiv\n```\n');
        const block = content(myRE, '\tdiv');
        select(myRE, block, 4);
        tab(block, true);
        expect(block.text).toBe('div');
    });

    it('outdents Python past the previous line indentation (#2371)', () => {
        const myRE = boot('```python\ndef foo(x):\n    if x > 1:\n        return x\n```\n', 4);
        const block = content(myRE, 'def foo(x):\n    if x > 1:\n        return x');
        select(myRE, block, block.text.length);
        tab(block, true);
        expect(block.text).toBe('def foo(x):\n    if x > 1:\n    return x');
        tab(block, true);
        expect(block.text).toBe('def foo(x):\n    if x > 1:\nreturn x');
    });

    it.each([2, 4, 'tab'] as const)('uses %s input for multiline code indent and outdent (#2371, #3205)', (tabSize) => {
        const myRE = boot('```text\none\ntwo\n```\n', tabSize);
        const block = content(myRE, 'one\ntwo');
        select(myRE, block, 0, block, block.text.length);
        tab(block);
        const unit = tabSize === 'tab' ? '\t' : ' '.repeat(tabSize);
        expect(block.text).toBe(`${unit}one\n${unit}two`);
        tab(block, true);
        expect(block.text).toBe('one\ntwo');
    });

    it.each([
        { text: '\tone\n\ttwo', offset: 4, expected: 'one\n\ttwo' },
        { text: '\n\ttwo', offset: 0, expected: '\n\ttwo' },
    ])('outdents only the caret line at offset $offset in $text', ({ text, offset, expected }) => {
        const myRE = boot(`\`\`\`text\n${text}\n\`\`\`\n`);
        const block = content(myRE, text);
        select(myRE, block, offset);
        tab(block, true);
        expect(block.text).toBe(expected);
    });

    it('indents and outdents contiguous list items as a group', () => {
        const myRE = boot('- a\n- b\n- c\n- d\n');
        select(myRE, content(myRE, 'b'), 0, content(myRE, 'c'), 1);
        tab(content(myRE, 'b'));
        expect(myRE.getMarkdown()).toBe('- a\n  - b\n  - c\n- d\n');
        content(myRE, 'b').domNode!.dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab', bubbles: true }));
        expect(myRE.getMarkdown()).toBe('- a\n  - b\n  - c\n- d\n');
        tab(content(myRE, 'b'), true);
        expect(myRE.getMarkdown()).toBe('- a\n- b\n- c\n- d\n');
        myRE.undo();
        expect(myRE.getMarkdown()).toBe('- a\n  - b\n  - c\n- d\n');
    });

    it('keeps a selection within one list item structural', () => {
        const myRE = boot('- a\n- bravo\n');
        select(myRE, content(myRE, 'bravo'), 1, content(myRE, 'bravo'), 4);
        tab(content(myRE, 'bravo'));
        expect(myRE.getMarkdown()).toBe('- a\n  - bravo\n');
        tab(content(myRE, 'bravo'), true);
        expect(myRE.getMarkdown()).toBe('- a\n- bravo\n');
    });

    it('lifts selected task items out of a plain list without losing later outer items', () => {
        const myRE = boot('- a\n  - [ ] b\n  - [x] c\n- d\n');
        select(myRE, content(myRE, 'b'), 0, content(myRE, 'c'), 1);
        tab(content(myRE, 'b'), true);
        expect(myRE.getMarkdown()).toBe('- a\n- [ ] b\n- [x] c\n- d\n');
        myRE.undo();
        expect(myRE.getMarkdown()).toBe('- a\n  - [ ] b\n  - [x] c\n- d\n');
    });

    it('retains the start number of the remaining ordered tail when outdenting', () => {
        const markdown = '- a\n\n  5. b\n  6. c\n  7. d\n';
        const myRE = boot(markdown);
        select(myRE, content(myRE, 'b'), 0, content(myRE, 'd'), 0);
        tab(content(myRE, 'b'), true);
        expect(myRE.getMarkdown()).toBe('- a\n\n- b\n\n- c\n\n  7. d\n');
        myRE.undo();
        expect(myRE.getMarkdown()).toBe(markdown);
        myRE.redo();
        expect(myRE.getMarkdown()).toBe('- a\n\n- b\n\n- c\n\n  7. d\n');
    });

    it('starts a lifted ordered task run at the selected item number', () => {
        const markdown = '- a\n\n  5. [ ] b\n  6. [x] c\n  7. [ ] d\n';
        const myRE = boot(markdown);
        select(myRE, content(myRE, 'c'), 0, content(myRE, 'd'), 0);
        tab(content(myRE, 'c'), true);
        expect(myRE.getMarkdown()).toBe('- a\n\n  5. [ ] b\n6. [x] c\n\n   7. [ ] d\n');
        myRE.undo();
        expect(myRE.getMarkdown()).toBe(markdown);
    });

    it('suppresses Tab for mixed blocks without deleting the selection', () => {
        const myRE = boot('hello\n\n# title\n');
        select(myRE, content(myRE, 'hello'), 0, content(myRE, '# title'), 7);
        expect(tab(content(myRE, 'hello')).defaultPrevented).toBe(true);
        expect(myRE.getMarkdown()).toBe('hello\n\n# title\n');
    });

    it.each([false, true])('outdents a selection ending at the start of an excluded tail item (backward: %j)', (backward) => {
        const markdown = '- a\n  - b\n  - c\n  - d\n';
        const myRE = boot(markdown);
        const b = content(myRE, 'b');
        const d = content(myRE, 'd');
        select(myRE, backward ? d : b, 0, backward ? b : d, 0);
        tab(b, true);
        expect(myRE.getMarkdown()).toBe('- a\n- b\n- c\n  - d\n');
        const selection = myRE.editor.selection.getTextSelection()!;
        expect(selection.anchor.block.text).toBe(backward ? 'd' : 'b');
        expect(selection.focus.block.text).toBe(backward ? 'b' : 'd');
        expect(selection.anchor.offset).toBe(0);
        expect(selection.focus.offset).toBe(0);
        myRE.undo();
        expect(myRE.getMarkdown()).toBe(markdown);
        myRE.redo();
        expect(myRE.getMarkdown()).toBe('- a\n- b\n- c\n  - d\n');
    });
});

describe('fixed indentation shortcuts and list body input', () => {
    it.each([
        '- alpha\n- bravo\n',
        '1. alpha\n2. bravo\n',
        '- [ ] alpha\n- [x] bravo\n',
    ])('inserts a real Tab in a list body without moving the item: %s', (markdown) => {
        const myRE = boot(markdown, 'tab');
        const block = content(myRE, 'bravo');
        select(myRE, block, 2);
        tab(block);
        expect(block.text).toBe('br\tavo');
        expect(myRE.getMarkdown()).toBe(markdown.replace('bravo', 'br\tavo'));
        expect(myRE.editor.selection.getTextSelection()!.anchor.offset).toBe(3);
        expect(new MarkdownToState(myRE.options).generate(myRE.getMarkdown())).toEqual(myRE.getState());
        myRE.undo();
        expect(myRE.getMarkdown()).toBe(markdown);
        myRE.redo();
        expect(myRE.getMarkdown()).toBe(markdown.replace('bravo', 'br\tavo'));
    });

    it.each([2, 4, 'tab'] as const)('inserts %s input at the end of the first list item', (tabSize) => {
        const myRE = boot('- alpha\n', tabSize);
        const block = content(myRE, 'alpha');
        select(myRE, block, 5);
        tab(block);
        expect(block.text).toBe(`alpha${tabSize === 'tab' ? '\t' : ' '.repeat(tabSize)}`);
        expect(myRE.getState()[0].name).toBe('bullet-list');
    });

    it('moves a list item from a body caret and restores the offset through outdent and undo', () => {
        const myRE = boot('- alpha\n- bravo\n');
        const block = content(myRE, 'bravo');
        select(myRE, block, 3);
        indentShortcut(block);
        expect(myRE.getMarkdown()).toBe('- alpha\n  - bravo\n');
        expect(myRE.editor.selection.getTextSelection()!.anchor.offset).toBe(3);
        indentShortcut(content(myRE, 'bravo'), true);
        expect(myRE.getMarkdown()).toBe('- alpha\n- bravo\n');
        expect(myRE.editor.selection.getTextSelection()!.anchor.offset).toBe(3);
        myRE.undo();
        expect(myRE.getMarkdown()).toBe('- alpha\n  - bravo\n');
        myRE.undo();
        expect(myRE.getMarkdown()).toBe('- alpha\n- bravo\n');
    });

    it('moves a collapsed item-start caret rather than excluding the item', () => {
        const myRE = boot('- alpha\n- bravo\n');
        const block = content(myRE, 'bravo');
        select(myRE, block, 0);
        indentShortcut(block);
        expect(myRE.getMarkdown()).toBe('- alpha\n  - bravo\n');
        expect(myRE.editor.selection.getTextSelection()!.anchor.offset).toBe(0);
    });

    it('moves a backward list selection while keeping the excluded final item', () => {
        const myRE = boot('- a\n- b\n- c\n- d\n');
        const b = content(myRE, 'b');
        const d = content(myRE, 'd');
        select(myRE, d, 0, b, 0);
        indentShortcut(b);
        expect(myRE.getMarkdown()).toBe('- a\n  - b\n  - c\n- d\n');
        const selection = myRE.editor.selection.getTextSelection()!;
        expect(selection.anchor.block.text).toBe('d');
        expect(selection.focus.block.text).toBe('b');
        indentShortcut(selection.focus.block, true);
        expect(myRE.getMarkdown()).toBe('- a\n- b\n- c\n- d\n');
    });

    it('indents a paragraph line instead of replacing its single-line selection', () => {
        const myRE = boot('hello world\n');
        const block = content(myRE, 'hello world');
        select(myRE, block, 11, block, 6);
        indentShortcut(block);
        expect(block.text).toBe('  hello world');
        expect(block.getCursor()!.anchor.offset).toBe(13);
        expect(block.getCursor()!.focus.offset).toBe(8);
        indentShortcut(block, true);
        expect(block.text).toBe('hello world');
    });

    it('indents a paragraph caret at zero and converts at four columns in separate undo steps', () => {
        const myRE = boot('hello\n');
        const block = content(myRE, 'hello');
        select(myRE, block, 0);
        indentShortcut(block);
        expect(myRE.getState()).toEqual([{ name: 'paragraph', text: '  hello' }]);
        indentShortcut(block);
        expect(myRE.getState()).toEqual([{
            name: 'code-block',
            meta: { type: 'indented', lang: '' },
            text: 'hello',
        }]);
        myRE.undo();
        expect(myRE.getState()).toEqual([{ name: 'paragraph', text: '  hello' }]);
        myRE.undo();
        expect(myRE.getState()).toEqual([{ name: 'paragraph', text: 'hello' }]);
    });

    it('indents code at a mid-line caret and skips HTML completion', () => {
        const myRE = boot('```html\ndiv\nspan\n```\n');
        const block = content(myRE, 'div\nspan');
        select(myRE, block, 3);
        indentShortcut(block);
        expect(block.text).toBe('  div\nspan');
        expect(block.getCursor()!.anchor.offset).toBe(5);
        indentShortcut(block, true);
        expect(block.text).toBe('div\nspan');
        expect(block.getCursor()!.anchor.offset).toBe(3);
    });

    it('indents code inside a list without changing the list hierarchy', () => {
        const myRE = boot('- a\n- b\n\n  ```text\n  one\n  ```\n');
        const block = content(myRE, 'one');
        select(myRE, block, 2);
        indentShortcut(block);
        expect(block.text).toBe('  one');
        const list = myRE.getState()[0];
        expect(isAnyListState(list) && list.children).toHaveLength(2);
        expect(block.getCursor()!.anchor.offset).toBe(4);
    });

    it.each(['', '```text\n\n```\n'])('indents an empty caret line in %j', (markdown) => {
        const myRE = boot(markdown);
        const block = myRE.editor.scrollPage!.lastContentInDescendant()!;
        select(myRE, block, 0);
        indentShortcut(block);
        expect(block.text).toBe('  ');
        indentShortcut(block, true);
        expect(block.text).toBe('');
    });

    it('leaves tables and mixed block selections unchanged', () => {
        const myRE = boot('| a | b |\n| --- | --- |\n| 1 | 2 |\n');
        const block = content(myRE, '1');
        select(myRE, block, 0);
        const before = myRE.getMarkdown();
        indentShortcut(block);
        expect(myRE.getMarkdown()).toBe(before);
        expect(myRE.editor.selection.getTextSelection()!.anchor.block.text).toBe('1');
        myRE.setContent('hello\n\n# title\n');
        const first = content(myRE, 'hello');
        select(myRE, first, 0, content(myRE, '# title'), 7);
        indentShortcut(first);
        expect(myRE.getMarkdown()).toBe('hello\n\n# title\n');
    });

    it('does not change text during composition', () => {
        const myRE = boot('hello\n');
        const block = content(myRE, 'hello');
        select(myRE, block, 0);
        indentShortcut(block, false, { isComposing: true });
        expect(block.text).toBe('hello');
    });

    it.each([false, true])('matches only the platform modifier without Shift or Alt (macOS: %s)', (osx) => {
        const chord = { ctrlKey: !osx, metaKey: osx };
        for (const key of ['[', ']']) {
            expect(isIndentShortcut(new KeyboardEvent('keydown', { key, ...chord }), osx)).toBe(true);
            for (const extra of [{ shiftKey: true }, { altKey: true }, { ctrlKey: true, metaKey: true }, { ctrlKey: osx, metaKey: !osx }])
                expect(isIndentShortcut(new KeyboardEvent('keydown', { key, ...chord, ...extra }), osx)).toBe(false);
            expect(isIndentShortcut(new KeyboardEvent('keyup', { key, ...chord }), osx)).toBe(false);
        }
    });
});
