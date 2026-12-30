// @vitest-environment happy-dom
import type Content from '../../block/base/content';
import type Parent from '../../block/base/parent';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../myre';
import { createTextSelectionState } from '../../selection/state';

const editors: MyRE[] = [];

function boot(markdown: string, tabSize: number | 'tab' = 'tab') {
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

afterEach(() => {
    vi.restoreAllMocks();
    for (const editor of editors.splice(0)) {
        editor.destroy();
        editor.domNode.remove();
    }
    document.getSelection()?.removeAllRanges();
});
describe('real tab input', () => {
    it('preserves existing Makefile recipe tabs and inserts real tabs (#2114)', () => {
        const markdown = '```makefile\nall: test.c\n\tgcc -Wall test.c\n```\n';
        const myRE = boot(markdown);
        const block = content(myRE, 'all: test.c\n\tgcc -Wall test.c');
        expect(myRE.getMarkdown()).toBe(markdown);
        select(myRE, block, block.text.length);
        tab(block);
        expect(block.text).toBe('all: test.c\n\tgcc -Wall test.c\t');
        expect(myRE.getMarkdown()).toBe('```makefile\nall: test.c\n\tgcc -Wall test.c\t\n```\n');
        myRE.undo();
        expect(myRE.getMarkdown()).toBe(markdown);
    });

    it('inserts one real tab, preserves it on save and undoes in one step', () => {
        const myRE = boot('hello\n');
        const block = content(myRE, 'hello');
        select(myRE, block, 5);
        tab(block);
        expect(myRE.getMarkdown()).toBe('hello\t\n');
        expect(block.getCursor()!.start.offset).toBe(6);
        myRE.undo();
        expect(myRE.getMarkdown()).toBe('hello\n');
        myRE.redo();
        expect(myRE.getMarkdown()).toBe('hello\t\n');
    });

    it('retains the numeric space behavior and changes options without a content event', () => {
        const myRE = boot('hello\n', 2);
        const changed = vi.fn();
        myRE.on('json-change', changed);
        myRE.setOptions({ tabSize: 'tab' });
        expect(changed).not.toHaveBeenCalled();
        const block = content(myRE, 'hello');
        select(myRE, block, 5);
        tab(block);
        expect(myRE.getMarkdown()).toBe('hello\t\n');
    });

    it('uses a real tab for the extra indentation inside an auto-indent pair', () => {
        const myRE = boot('```text\n\t{}\n```\n');
        const block = content(myRE, '\t{}');
        select(myRE, block, 2);
        block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        expect(myRE.getMarkdown()).toBe('```text\n\t{\n\t\t\n\t}\n```\n');
    });

    it('does not insert whitespace at the start of the first list item', () => {
        const myRE = boot('- a\n- b\n');
        const block = content(myRE, 'a');
        select(myRE, block, 0);
        tab(block);
        expect(myRE.getMarkdown()).toBe('- a\n- b\n');
    });
});
