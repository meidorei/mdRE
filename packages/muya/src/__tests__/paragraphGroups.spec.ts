// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest';
import { Muya } from '../muya';
import { SelectionType } from '../selection/types';

const lines = Array.from({ length: 1050 }, (_, i) => `Line ${i} 中文📝`);
const source = lines.join('\n\n');
const engines: Muya[] = [];

function open(markdown = source, groupParagraphs = true) {
    const host = document.body.appendChild(document.createElement('div'));
    const muya = new Muya(host, { markdown, groupParagraphs });
    engines.push(muya);
    muya.init();
    return muya;
}

function select(muya: Muya, index: number, offset = 2, end = index) {
    const selection = {
        kind: SelectionType.TEXT,
        anchor: { path: [index, 'text'], offset },
        focus: { path: [end, 'text'], offset },
    } as const;
    expect(muya.setSelection(selection)).toBe(true);
    return selection;
}

function checkOrder(muya: Muya) {
    const page = muya.editor.scrollPage!;
    const nodes = Array.from(page.domNode!.querySelectorAll('p, h2'));
    const state = muya.getState();
    expect(nodes).toHaveLength(state.length);
    expect(nodes.every((node, i) => page.find(i)?.domNode === node)).toBe(true);
    expect(page.children.map(block => block.isParent() && block.getState())).toEqual(state);
    expect(page.domNode!.querySelector('.mu-paragraph-group:empty')).toBeNull();
}

afterEach(() => {
    for (const muya of engines.splice(0)) {
        muya.destroy();
        muya.domNode.remove();
    }
});

describe('long document paragraph layout', () => {
    it('keeps standalone defaults and short documents flat', () => {
        const host = document.body.appendChild(document.createElement('div'));
        const muya = new Muya(host, { markdown: source });
        engines.push(muya);
        muya.init();
        expect(muya.domNode.querySelectorAll('.mu-container > p')).toHaveLength(lines.length);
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
        const muya = open(markdown);
        const expected = `${markdown}\n`;
        expect(muya.getMarkdown()).toBe(expected);
        expect(muya.getState()).toHaveLength(size);
        const root = muya.editor.scrollPage!.domNode!;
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
        checkOrder(muya);
        const selection = select(muya, 9, 2, 7);
        muya.setOptions({ groupParagraphs: false });
        expect(root.querySelector('.mu-paragraph-group')).toBeNull();
        expect(muya.getSelectionState()).toEqual(selection);
        expect(muya.getMarkdown()).toBe(expected);
        checkOrder(muya);
    });

    it('keeps the same logical paths and history for edits on either side of a group boundary', () => {
        const muya = open();
        const edge = muya.domNode.querySelector('.mu-paragraph-group')!.childElementCount;
        expect(edge).toBeGreaterThan(1);
        const before = muya.getMarkdown();
        select(muya, edge - 1);
        muya.insertParagraph('after', 'inserted');
        const after = muya.getMarkdown();
        expect(after).toBe(before.replace(lines[edge], `inserted\n\n${lines[edge]}`));
        checkOrder(muya);
        muya.undo();
        expect(muya.getMarkdown()).toBe(before);
        checkOrder(muya);
        muya.redo();
        expect(muya.getMarkdown()).toBe(after);
        checkOrder(muya);
        select(muya, edge);
        muya.deleteParagraph();
        expect(muya.getMarkdown()).toBe(before);
        checkOrder(muya);
    });

    it('leaves converted headings at the document root and folds the intended section', () => {
        const muya = open();
        const before = muya.getMarkdown();
        select(muya, 35);
        muya.updateParagraph('heading 2');
        const after = muya.getMarkdown();
        expect(after).toBe(before.replace(lines[35], `## ${lines[35]}`));
        checkOrder(muya);
        expect(muya.domNode.querySelectorAll('.mu-container > h2')).toHaveLength(1);
        const fold = [{ path: [35], end: lines.length - 1 }];
        muya.setHeadingFoldState(fold);
        expect(muya.getHeadingFoldState()).toEqual(fold);
        expect(muya.domNode.querySelectorAll('.mu-folded-content')).toHaveLength(lines.length - 36);
        muya.setHeadingFoldState([]);
        muya.undo();
        expect(muya.getMarkdown()).toBe(before);
        checkOrder(muya);
        muya.redo();
        expect(muya.getMarkdown()).toBe(after);
        expect(muya.domNode.querySelectorAll('.mu-container > h2')).toHaveLength(1);
        checkOrder(muya);
    });

    it('retains unaffected paragraphs across source-mode edits, rejecting stray DOM in subsequent groups', () => {
        const muya = open();
        const first = muya.domNode.querySelector('p');
        const before = muya.getMarkdown();
        const after = before.replace(lines[515], 'changed 📝');
        const selection = select(muya, 515);
        expect(muya.replaceContent(after)).toBe(true);
        expect(muya.domNode.querySelector('p')).toBe(first);
        expect(muya.getSelectionState()).toEqual(selection);
        muya.undo();
        expect(muya.domNode.querySelector('p')).toBe(first);
        expect(muya.getMarkdown()).toBe(before);
        muya.domNode.querySelectorAll('.mu-paragraph-group')[7].append('stray browser text');
        muya.redo();
        expect(muya.domNode.querySelector('p')).not.toBe(first);
        expect(muya.domNode.textContent).not.toContain('stray browser text');
        expect(muya.getMarkdown()).toBe(after);
        checkOrder(muya);

        const stale = muya.domNode.querySelectorAll('.mu-paragraph-group')[5];
        stale.setAttribute('contenteditable', 'false');
        muya.undo();
        expect(stale.isConnected).toBe(false);
        expect(muya.getMarkdown()).toBe(before);
        checkOrder(muya);
    });

    it.each([true, false])('keeps the composing DOM attached until the last grouping preference applies (%s)', (reenable) => {
        const muya = open();
        const before = muya.getMarkdown();
        const original = select(muya, 96, 3, 95);
        const firstGroup = muya.domNode.querySelector('.mu-paragraph-group')!;
        muya.domNode.dispatchEvent(new Event('compositionstart', { bubbles: true }));
        expect(muya.editor.isComposing).toBe(true);
        muya.setOptions({ groupParagraphs: false });
        expect(firstGroup.isConnected).toBe(true);
        if (reenable)
            muya.setOptions({ groupParagraphs: true });
        muya.domNode.dispatchEvent(Object.assign(new Event('compositionend', { bubbles: true }), { data: '' }));
        expect(muya.editor.isComposing).toBe(false);
        expect(firstGroup.isConnected).toBe(reenable);
        expect(muya.getMarkdown()).toBe(before);
        expect(muya.getSelectionState()).toEqual(original);
        checkOrder(muya);
    });

    it('maps native selection boundaries on groups and the document itself when flattening', () => {
        const muya = open();
        const root = muya.editor.scrollPage!.domNode!;
        const group = root.children[1];
        const first = root.children[0].childNodes.length;
        const selection = document.getSelection()!;
        selection.setBaseAndExtent(root, 2, group, 4);
        const expected = first + group.childNodes.length;
        muya.setOptions({ groupParagraphs: false });
        expect(selection.anchorNode).toBe(root);
        expect(selection.anchorOffset).toBe(expected);
        expect(selection.focusNode).toBe(root);
        expect(selection.focusOffset).toBe(first + 4);
        checkOrder(muya);
    });

    it('restores direct children without replacing blocks or a backwards selection when custom styling starts', () => {
        const muya = open();
        const first = muya.domNode.querySelector('p');
        const selection = select(muya, 201, 3, 55);
        muya.setOptions({ groupParagraphs: false });
        expect(muya.domNode.querySelectorAll('.mu-container > p')).toHaveLength(lines.length);
        expect(muya.domNode.querySelector('p')).toBe(first);
        expect(muya.getSelectionState()).toEqual(selection);
        checkOrder(muya);
        muya.setContent(source);
        expect(muya.domNode.querySelector('.mu-paragraph-group')).toBeNull();
    });
});
