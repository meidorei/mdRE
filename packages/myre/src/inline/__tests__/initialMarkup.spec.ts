// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest';
import { bootMyRE, useMyREHarness } from '../../__tests__/myreHarness';
import { en } from '../../locales/en';
import { zhCN } from '../../locales/zh-CN';
import { getBlock } from '../../utils/dom';
import { tokenizer } from '../lexer';

useMyREHarness();

describe('building a document with repeated inline text', () => {
    it('keeps fresh paragraph elements and block identities across documents and editors', () => {
        const first = bootMyRE('old');
        const second = bootMyRE('another');
        const old = first.domNode.querySelector<HTMLElement>('.mu-paragraph-content')!;
        const click = vi.fn();
        old.addEventListener('click', click);
        old.dataset.previous = 'yes';
        old.parentElement!.classList.add('previous');
        first.setContent('alpha\n\nbeta\n\n- gamma');
        const paragraphs = Array.from(first.domNode.querySelectorAll<HTMLElement>('.mu-paragraph'));
        expect(paragraphs).toHaveLength(3);
        expect(new Set(paragraphs.map(getBlock)).size).toBe(3);
        expect(paragraphs.map(node => node.textContent)).toEqual(['alpha', 'beta', 'gamma']);
        for (const paragraph of paragraphs) {
            const content = paragraph.querySelector<HTMLElement>('.mu-paragraph-content')!;
            expect(getBlock(paragraph)?.domNode).toBe(paragraph);
            expect(getBlock(content)?.domNode).toBe(content);
            expect(getBlock(content)?.parent).toBe(getBlock(paragraph));
            expect(getBlock(content)?.myRE).toBe(first);
            expect(paragraph.classList.contains('previous')).toBe(false);
            expect(content.dataset.previous).toBeUndefined();
            content.dispatchEvent(new MouseEvent('click'));
        }
        expect(click).not.toHaveBeenCalled();
        expect(second.domNode.querySelector('.mu-paragraph-content')?.textContent).toBe('another');
    });

    it('uses the active editability and translated hint on every rebuild', () => {
        const myRE = bootMyRE('first');
        const check = (editable: boolean, hint: string) => {
            const contents = myRE.domNode.querySelectorAll('.mu-paragraph-content');
            expect(contents).toHaveLength(2);
            for (const content of contents) {
                expect(content.getAttribute('contenteditable')).toBe(String(editable));
                expect(content.getAttribute('empty-hint')).toBe(hint);
            }
        };
        const key = 'Type / to insert...';
        myRE.setContent('one\n\ntwo');
        check(true, key);
        myRE.setReadOnly(true);
        myRE.setContent('read\n\nonly');
        check(false, key);
        myRE.locale(zhCN);
        check(false, zhCN.resource[key]);
        const hint = '输入 / 查看选项 <菜单> & 📝';
        myRE.locale({ ...zhCN, resource: { ...zhCN.resource, [key]: hint } });
        check(false, hint);
        myRE.setReadOnly(false);
        myRE.setContent('edit\n\nagain');
        check(true, hint);
        myRE.locale(en);
        check(true, key);
    });

    it.each([false, true])('keeps independent text nodes with the same markup as the renderer (readOnly: %j)', (readOnly) => {
        const myRE = bootMyRE('');
        myRE.setReadOnly(readOnly);
        const { renderer } = myRE.editor.inlineEngine;
        const output = vi.spyOn(renderer, 'output');
        const text = '中📝 5 < 6 & 7 > 2 \'single\' "double"';
        myRE.setContent(`${text}\n\n${text}`);
        const [a, b] = myRE.domNode.querySelectorAll<HTMLElement>('.mu-paragraph-content');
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
        const before = myRE.getMarkdown();
        myRE.search('📝');
        expect(myRE.domNode.querySelectorAll('.mu-highlight, .mu-selection')).toHaveLength(2);
        expect(myRE.getMarkdown()).toBe(before);
    });

    it('keeps syntax and trailing whitespace on the normal render path after a plain text repaint', () => {
        const myRE = bootMyRE('start');
        const node = myRE.domNode.querySelector<HTMLElement>('.mu-paragraph-content')!;
        const block = getBlock(node);
        if (!block?.isContent())
            throw new Error('Missing paragraph content');
        for (const text of ['**bold**', 'plain', 'spaces\t  ', '回到正文', 'a\rb', 'a\0b', '']) {
            block.text = text;
            block.update();
            const reference = document.createElement('span');
            reference.innerHTML = myRE.editor.inlineEngine.renderer.output(tokenizer(text), block, {});
            expect(node.innerHTML).toBe(reference.innerHTML);
        }
    });

    it('shares static markup during construction but edits each occurrence independently', () => {
        const myRE = bootMyRE('');
        const output = vi.spyOn(myRE.editor.inlineEngine.renderer, 'output');
        const cell = 'Hello **world**';
        const markdown = ['| A | B |', '| --- | --- |', ...Array.from({ length: 8 }).fill(`| ${cell} | ${cell} |`)].join('\n');
        myRE.setContent(markdown);
        const all = [...myRE.domNode.querySelectorAll<HTMLElement>('td .mu-table-cell-content')];
        expect(all).toHaveLength(18);
        expect(all.slice(0, 2).map(node => node.textContent)).toEqual(['A', 'B']);
        const cells = all.slice(2);
        expect(cells).toHaveLength(16);
        expect(output.mock.calls.filter(([, block]) => block.text === cell)).toHaveLength(1);
        expect(cells[0].innerHTML).toBe(cells[15].innerHTML);
        expect(cells[0].querySelector('strong')).not.toBe(cells[15].querySelector('strong'));
        const before = myRE.getMarkdown();
        myRE.search('world');
        expect(cells[0].querySelector('strong')?.textContent).toBe('world');
        expect(myRE.domNode.querySelectorAll('td .mu-highlight,td .mu-selection')).toHaveLength(16);
        expect(myRE.getMarkdown()).toBe(before);
        myRE.setContent(markdown);
        expect(myRE.domNode.querySelectorAll('td .mu-highlight,td .mu-selection')).toHaveLength(0);
        expect(myRE.getMarkdown()).toBe(before);
    });

    it('does not share nested link rendering or carry references to the next document', () => {
        const myRE = bootMyRE('');
        const output = vi.spyOn(myRE.editor.inlineEngine.renderer, 'output');
        const link = '**[see][ref]**';
        const doc = (url: string) => `${link}\n\n${link}\n\n[ref]: ${url}\n`;
        myRE.setContent(doc('old.md'));
        expect(output.mock.calls.filter(([, block]) => block.text === link)).toHaveLength(2);
        expect(myRE.domNode.querySelectorAll('[href="old.md"]')).toHaveLength(2);
        myRE.setContent(doc('new.md'));
        expect(myRE.domNode.querySelectorAll('[href="new.md"]')).toHaveLength(2);
        expect(myRE.domNode.querySelector('[href="old.md"]')).toBeNull();
    });
});
