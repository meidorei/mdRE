// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Muya } from '../../muya';
import { resolveEndpoint } from '../dom';

// Regression (#5239): a browser reports a child index, not a character offset,
// when the caret is anchored to an element.

const hosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MUYA_VERSION' in window;
    originalVersion = window.MUYA_VERSION;
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (hosts.length)
        hosts.pop()!.remove();
    document.getSelection()?.removeAllRanges();
    if (hadVersion)
        window.MUYA_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    hosts.push(muya.domNode);
    return muya;
}

function firstContent(muya: Muya): Content {
    return muya.editor.scrollPage!.firstContentInDescendant()!;
}

describe('resolveEndpoint — element-anchored caret', () => {
    it('measures long formatted prefixes in UTF-16 and rereads live composition text at the line end', () => {
        const prefix = '文😀'.repeat(48);
        const muya = bootMuya('seed\n');
        muya.setContent([{ name: 'paragraph', text: `${prefix}\n` }]);
        const content = firstContent(muya);
        const paragraph = content.domNode!;
        paragraph.innerHTML = `${'<b><i>文😀</i></b>'.repeat(48)}<!--ignore--><br><span class="mu-line-end">\n</span>`;
        const end = paragraph.lastElementChild!.firstChild as Text;
        expect(resolveEndpoint(paragraph, 36)?.offset).toBe('文😀'.length * 36);
        expect(resolveEndpoint(paragraph, paragraph.childNodes.length - 1)?.offset).toBe(prefix.length);
        expect(resolveEndpoint(end, 0)?.offset).toBe(content.text.length);

        // Chromium replaces the final newline with the composing text (#5279).
        end.data = '第二行';
        expect(resolveEndpoint(end, 2)?.offset).toBe(prefix.length + 2);
        paragraph.firstElementChild!.textContent = '文字';
        expect(resolveEndpoint(end, 3)?.offset).toBe(prefix.length - 1 + 3);
    });

    it('excludes nested math and ruby previews and counts the raw image as its DOM changes', () => {
        const content = firstContent(bootMuya('seed\n'));
        const paragraph = content.domNode!;
        const raw = '![alt](x)';
        paragraph.innerHTML = [
            '<b>ab</b>'.repeat(32),
            '<i><span class="mu-math-render">math</span><span class="mu-ruby-render">ruby</span></i>',
            `<i class="mu-inline-image" data-raw="${raw}">`,
            '<span class="mu-image-container">前<img>后</span></i><b>尾</b>',
        ].join('');
        const end = paragraph.lastElementChild!.firstChild!;
        const expected = 64 + raw.length;
        expect(resolveEndpoint(end, 1)?.offset).toBe(expected + 3);
        expect(resolveEndpoint(paragraph, paragraph.childNodes.length - 1)?.offset).toBe(expected + 2);
        paragraph.querySelector('img')!.remove();
        expect(resolveEndpoint(end, 1)?.offset).toBe(expected + 1);
    });

    it('maps a child index to a text offset after a trailing `<br>`', () => {
        const content = firstContent(bootMuya('foo\n'));
        content.domNode!.innerHTML = 'foo\n<br>';

        const resolved = resolveEndpoint(content.domNode!, 1);

        expect(resolved?.offset).toBe(4);
        expect(resolved?.block).toBe(content);
    });

    it('still reads a text-node endpoint as a character offset', () => {
        const content = firstContent(bootMuya('foo\n'));
        content.domNode!.innerHTML = '<span class="mu-plain-text">foo</span>';
        const textNode = content.domNode!.firstChild!.firstChild!;

        const resolved = resolveEndpoint(textNode, 2);

        expect(resolved?.offset).toBe(2);
    });
});
