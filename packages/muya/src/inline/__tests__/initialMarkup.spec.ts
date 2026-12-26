// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest';
import { bootMuya, useMuyaHarness } from '../../__tests__/muyaHarness';

useMuyaHarness();

describe('building a document with repeated inline text', () => {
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
