// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../../myre';
import { resolveEndpoint } from '../dom';

// Regression (#5239): a browser reports a child index, not a character offset,
// when the caret is anchored to an element.

const hosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (hosts.length)
        hosts.pop()!.remove();
    document.getSelection()?.removeAllRanges();
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    hosts.push(myRE.domNode);
    return myRE;
}

function firstContent(myRE: MyRE): Content {
    return myRE.editor.scrollPage!.firstContentInDescendant()!;
}

describe('resolveEndpoint — element-anchored caret', () => {
    it('measures long formatted prefixes in UTF-16 and rereads live composition text at the line end', () => {
        const prefix = '文😀'.repeat(48);
        const myRE = bootMyRE('seed\n');
        myRE.setContent([{ name: 'paragraph', text: `${prefix}\n` }]);
        const content = firstContent(myRE);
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
        const content = firstContent(bootMyRE('seed\n'));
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
        const content = firstContent(bootMyRE('foo\n'));
        content.domNode!.innerHTML = 'foo\n<br>';

        const resolved = resolveEndpoint(content.domNode!, 1);

        expect(resolved?.offset).toBe(4);
        expect(resolved?.block).toBe(content);
    });

    it('still reads a text-node endpoint as a character offset', () => {
        const content = firstContent(bootMyRE('foo\n'));
        content.domNode!.innerHTML = '<span class="mu-plain-text">foo</span>';
        const textNode = content.domNode!.firstChild!.firstChild!;

        const resolved = resolveEndpoint(textNode, 2);

        expect(resolved?.offset).toBe(2);
    });
});
