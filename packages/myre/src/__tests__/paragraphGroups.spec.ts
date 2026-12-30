// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest';
import { MyRE } from '../myre';
import { SelectionType } from '../selection/types';

const lines = Array.from({ length: 1050 }, (_, i) => `Line ${i} 中文📝`);
const source = lines.join('\n\n');
const engines: MyRE[] = [];

function open(markdown = source, groupParagraphs = true) {
    const host = document.body.appendChild(document.createElement('div'));
    const myRE = new MyRE(host, { markdown, groupParagraphs });
    engines.push(myRE);
    myRE.init();
    return myRE;
}

function select(myRE: MyRE, index: number, offset = 2, end = index) {
    const selection = {
        kind: SelectionType.TEXT,
        anchor: { path: [index, 'text'], offset },
        focus: { path: [end, 'text'], offset },
    } as const;
    expect(myRE.setSelection(selection)).toBe(true);
    return selection;
}

function checkOrder(myRE: MyRE) {
    const page = myRE.editor.scrollPage!;
    const nodes = Array.from(page.domNode!.querySelectorAll('p, h2'));
    const state = myRE.getState();
    expect(nodes).toHaveLength(state.length);
    expect(nodes.every((node, i) => page.find(i)?.domNode === node)).toBe(true);
    expect(page.children.map(block => block.isParent() && block.getState())).toEqual(state);
    expect(page.domNode!.querySelector('.mu-paragraph-group:empty')).toBeNull();
}

afterEach(() => {
    for (const myRE of engines.splice(0)) {
        myRE.destroy();
        myRE.domNode.remove();
    }
});

describe('long document paragraph layout', () => {
    it('keeps standalone defaults and short documents flat', () => {
        const host = document.body.appendChild(document.createElement('div'));
        const myRE = new MyRE(host, { markdown: source });
        engines.push(myRE);
        myRE.init();
        expect(myRE.domNode.querySelectorAll('.mu-container > p')).toHaveLength(lines.length);
        const short = open('one\n\ntwo');
        expect(short.domNode.querySelectorAll('.mu-container > p')).toHaveLength(2);
    });

    it.each([2047, 2048])('keeps short chapter paths stable across headings at %i top-level blocks', (size) => {
        const lengths = [7, 8, 9, 15, 16];
        const chapters = lengths.flatMap(count => [
            `## Chapter ${count}`,
            ...Array.from({ length: count }, (_, i) => `Line ${count}-${i}`),
        ]);
        const rest = Array.from({ length: size - chapters.length - 1 }, (_, i) => `Line ${i}`);
        const markdown = [...chapters, '## End', ...rest].join('\n\n');
        const myRE = open(markdown);
        const expected = `${markdown}\n`;
        expect(myRE.getMarkdown()).toBe(expected);
        expect(myRE.getState()).toHaveLength(size);
        const root = myRE.editor.scrollPage!.domNode!;
        const headings = root.querySelectorAll(':scope > h2');
        expect(headings).toHaveLength(lengths.length + 1);
        lengths.forEach((count, index) => {
            const next = headings[index].nextElementSibling!;
            if (count === 16 || (size === 2048 && count >= 8)) {
                expect(next.classList.contains('mu-paragraph-group')).toBe(true);
                expect(next.childElementCount).toBe(count);
            }
            else {
                expect(next.tagName).toBe('P');
            }
        });
        checkOrder(myRE);
        const selection = select(myRE, 9, 2, 7);
        myRE.setOptions({ groupParagraphs: false });
        expect(root.querySelector('.mu-paragraph-group')).toBeNull();
        expect(myRE.getSelectionState()).toEqual(selection);
        expect(myRE.getMarkdown()).toBe(expected);
        checkOrder(myRE);
    });

    it('keeps the same logical paths and history for edits on either side of a group boundary', () => {
        const myRE = open();
        const edge = myRE.domNode.querySelector('.mu-paragraph-group')!.childElementCount;
        expect(edge).toBeGreaterThan(1);
        const before = myRE.getMarkdown();
        select(myRE, edge - 1);
        myRE.insertParagraph('after', 'inserted');
        const after = myRE.getMarkdown();
        expect(after).toBe(before.replace(lines[edge], `inserted\n\n${lines[edge]}`));
        checkOrder(myRE);
        myRE.undo();
        expect(myRE.getMarkdown()).toBe(before);
        checkOrder(myRE);
        myRE.redo();
        expect(myRE.getMarkdown()).toBe(after);
        checkOrder(myRE);
        select(myRE, edge);
        myRE.deleteParagraph();
        expect(myRE.getMarkdown()).toBe(before);
        checkOrder(myRE);
    });

    it('leaves converted headings at the document root and folds the intended section', () => {
        const myRE = open();
        const before = myRE.getMarkdown();
        select(myRE, 35);
        myRE.updateParagraph('heading 2');
        const after = myRE.getMarkdown();
        expect(after).toBe(before.replace(lines[35], `## ${lines[35]}`));
        checkOrder(myRE);
        expect(myRE.domNode.querySelectorAll('.mu-container > h2')).toHaveLength(1);
        const fold = [{ path: [35], end: lines.length - 1 }];
        myRE.setHeadingFoldState(fold);
        expect(myRE.getHeadingFoldState()).toEqual(fold);
        expect(myRE.domNode.querySelectorAll('.mu-folded-content')).toHaveLength(lines.length - 36);
        myRE.setHeadingFoldState([]);
        myRE.undo();
        expect(myRE.getMarkdown()).toBe(before);
        checkOrder(myRE);
        myRE.redo();
        expect(myRE.getMarkdown()).toBe(after);
        expect(myRE.domNode.querySelectorAll('.mu-container > h2')).toHaveLength(1);
        checkOrder(myRE);
    });

    it('retains unaffected paragraphs across source-mode edits, rejecting stray DOM in subsequent groups', () => {
        const myRE = open();
        const first = myRE.domNode.querySelector('p');
        const before = myRE.getMarkdown();
        const after = before.replace(lines[515], 'changed 📝');
        const selection = select(myRE, 515);
        expect(myRE.replaceContent(after)).toBe(true);
        expect(myRE.domNode.querySelector('p')).toBe(first);
        expect(myRE.getSelectionState()).toEqual(selection);
        myRE.undo();
        expect(myRE.domNode.querySelector('p')).toBe(first);
        expect(myRE.getMarkdown()).toBe(before);
        myRE.domNode.querySelectorAll('.mu-paragraph-group')[7].append('stray browser text');
        myRE.redo();
        expect(myRE.domNode.querySelector('p')).not.toBe(first);
        expect(myRE.domNode.textContent).not.toContain('stray browser text');
        expect(myRE.getMarkdown()).toBe(after);
        checkOrder(myRE);

        const stale = myRE.domNode.querySelectorAll('.mu-paragraph-group')[5];
        stale.setAttribute('contenteditable', 'false');
        myRE.undo();
        expect(stale.isConnected).toBe(false);
        expect(myRE.getMarkdown()).toBe(before);
        checkOrder(myRE);
    });

    it.each([true, false])('keeps the composing DOM attached until the last grouping preference applies (%s)', (reenable) => {
        const myRE = open();
        const before = myRE.getMarkdown();
        const original = select(myRE, 96, 3, 95);
        const firstGroup = myRE.domNode.querySelector('.mu-paragraph-group')!;
        myRE.domNode.dispatchEvent(new Event('compositionstart', { bubbles: true }));
        expect(myRE.editor.isComposing).toBe(true);
        myRE.setOptions({ groupParagraphs: false });
        expect(firstGroup.isConnected).toBe(true);
        if (reenable)
            myRE.setOptions({ groupParagraphs: true });
        myRE.domNode.dispatchEvent(Object.assign(new Event('compositionend', { bubbles: true }), { data: '' }));
        expect(myRE.editor.isComposing).toBe(false);
        expect(firstGroup.isConnected).toBe(reenable);
        expect(myRE.getMarkdown()).toBe(before);
        expect(myRE.getSelectionState()).toEqual(original);
        checkOrder(myRE);
    });

    it('maps native selection boundaries on groups and the document itself when flattening', () => {
        const myRE = open();
        const root = myRE.editor.scrollPage!.domNode!;
        const group = root.children[1];
        const first = root.children[0].childNodes.length;
        const selection = document.getSelection()!;
        selection.setBaseAndExtent(root, 2, group, 4);
        const expected = first + group.childNodes.length;
        myRE.setOptions({ groupParagraphs: false });
        expect(selection.anchorNode).toBe(root);
        expect(selection.anchorOffset).toBe(expected);
        expect(selection.focusNode).toBe(root);
        expect(selection.focusOffset).toBe(first + 4);
        checkOrder(myRE);
    });

    it('restores direct children without replacing blocks or a backwards selection when custom styling starts', () => {
        const myRE = open();
        const first = myRE.domNode.querySelector('p');
        const selection = select(myRE, 201, 3, 55);
        myRE.setOptions({ groupParagraphs: false });
        expect(myRE.domNode.querySelectorAll('.mu-container > p')).toHaveLength(lines.length);
        expect(myRE.domNode.querySelector('p')).toBe(first);
        expect(myRE.getSelectionState()).toEqual(selection);
        checkOrder(myRE);
        myRE.setContent(source);
        expect(myRE.domNode.querySelector('.mu-paragraph-group')).toBeNull();
    });
});
