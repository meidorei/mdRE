// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest';
import { bootMuya, useMuyaHarness } from '../../__tests__/muyaHarness';
import { getBlock } from '../../utils/dom';
import { tokenizer } from '../lexer';

useMuyaHarness();

describe('building a document with repeated inline text', () => {
    it.each([false, true])('keeps independent text nodes with the same markup as the renderer (readOnly: %j)', (readOnly) => {
        const muya = bootMuya('');
        muya.setReadOnly(readOnly);
        const { renderer } = muya.editor.inlineEngine;
        const output = vi.spyOn(renderer, 'output');
        const text = '中📝 5 < 6 & 7 > 2 \'single\' "double"';
        muya.setContent(`${text}\n\n${text}`);
        const [a, b] = muya.domNode.querySelectorAll<HTMLElement>('.mu-paragraph-content');
        expect(output.mock.calls.some(([, block]) => block.text === text)).toBe(false);
        expect(a.firstElementChild?.className).toBe('mu-plain-text');
        expect(a.firstElementChild?.firstChild?.nodeType).toBe(Node.TEXT_NODE);
        expect(a.textContent).toBe(text);
        expect(a.innerHTML).toBe(b.innerHTML);
        expect(a.firstChild).not.toBe(b.firstChild);
        const block = getBlock(a);
        if (!block?.isContent())
            throw new Error('Missing paragraph content');
        const reference = document.createElement('span');
        reference.innerHTML = renderer.output(tokenizer(text), block, {});
        expect(a.innerHTML).toBe(reference.innerHTML);
        const before = muya.getMarkdown();
        muya.search('📝');
        expect(muya.domNode.querySelectorAll('.mu-highlight, .mu-selection')).toHaveLength(2);
        expect(muya.getMarkdown()).toBe(before);
    });

    it('keeps syntax and trailing whitespace on the normal render path after a plain text repaint', () => {
        const muya = bootMuya('start');
        const node = muya.domNode.querySelector<HTMLElement>('.mu-paragraph-content')!;
        const block = getBlock(node);
        if (!block?.isContent())
            throw new Error('Missing paragraph content');
        for (const text of ['**bold**', 'plain', 'spaces\t  ', '回到正文', 'a\rb', 'a\0b', '']) {
            block.text = text;
            block.update();
            const reference = document.createElement('span');
            reference.innerHTML = muya.editor.inlineEngine.renderer.output(tokenizer(text), block, {});
            expect(node.innerHTML).toBe(reference.innerHTML);
        }
    });

    it('shares static markup during construction but edits each occurrence independently', () => {
        const muya = bootMuya('');
        const output = vi.spyOn(muya.editor.inlineEngine.renderer, 'output');
        const cell = 'Hello **world**';
        const markdown = ['| A | B |', '| --- | --- |', ...Array.from({ length: 8 }).fill(`| ${cell} | ${cell} |`)].join('\n');
        muya.setContent(markdown);
        const all = [...muya.domNode.querySelectorAll<HTMLElement>('td .mu-table-cell-content')];
        expect(all).toHaveLength(18);
        expect(all.slice(0, 2).map(node => node.textContent)).toEqual(['A', 'B']);
        const cells = all.slice(2);
        expect(cells).toHaveLength(16);
        expect(output.mock.calls.filter(([, block]) => block.text === cell)).toHaveLength(1);
        expect(cells[0].innerHTML).toBe(cells[15].innerHTML);
        expect(cells[0].querySelector('strong')).not.toBe(cells[15].querySelector('strong'));
        const before = muya.getMarkdown();
        muya.search('world');
        expect(cells[0].querySelector('strong')?.textContent).toBe('world');
        expect(muya.domNode.querySelectorAll('td .mu-highlight,td .mu-selection')).toHaveLength(16);
        expect(muya.getMarkdown()).toBe(before);
        muya.setContent(markdown);
        expect(muya.domNode.querySelectorAll('td .mu-highlight,td .mu-selection')).toHaveLength(0);
        expect(muya.getMarkdown()).toBe(before);
    });

    it('does not share nested link rendering or carry references to the next document', () => {
        const muya = bootMuya('');
        const output = vi.spyOn(muya.editor.inlineEngine.renderer, 'output');
        const link = '**[see][ref]**';
        const doc = (url: string) => `${link}\n\n${link}\n\n[ref]: ${url}\n`;
        muya.setContent(doc('old.md'));
        expect(output.mock.calls.filter(([, block]) => block.text === link)).toHaveLength(2);
        expect(muya.domNode.querySelectorAll('[href="old.md"]')).toHaveLength(2);
        muya.setContent(doc('new.md'));
        expect(muya.domNode.querySelectorAll('[href="new.md"]')).toHaveLength(2);
        expect(muya.domNode.querySelector('[href="old.md"]')).toBeNull();
    });
});
