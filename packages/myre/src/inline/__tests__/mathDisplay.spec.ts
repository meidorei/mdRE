// @vitest-environment happy-dom

import type { IMyREOptions } from '../../types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE } from '../../myre';
import { getHighlightHtml } from '../../utils/marked/getHighlightHtml';

const dollarCases: Array<[markdown: string, display: boolean[]]> = [
    ['$$a \\ne b$$', [true]],
    ['   $$a$$   ', [true]],
    ['$$a$$ $$b$$', [true, true]],
    ['$$a$$\n$$b$$', [true, true]],
    ['> $$a$$', [true]],
    ['> > $$a$$', [true]],
    ['- $$c$$', [true]],
    ['- item\n\n  $$c$$', [true]],
    ['1. $$d$$', [true]],
    ['- [ ] $$t$$', [true]],
    ['- > $$x$$', [true]],
    ['> - $$y$$', [true]],
    ['text $$a$$ text', [false]],
    ['$$a$$ text', [false]],
    ['text $$a$$', [false]],
    ['line one\n$$a$$\nline three', [false]],
    ['$x$ and $$x$$', [false, false]],
    ['**$$a$$**', [false]],
    ['- see $$c$$', [false]],
    ['# $$a$$', [false]],
    ['| h |\n| --- |\n| $$d$$ |', [false]],
    ['$$a$$  \n$$b$$', [true, true]],
    ['- a\n  - $$n$$', [true]],
];

const backslashCases: Array<[markdown: string, display: boolean[]]> = [
    ['\\[a\\]', [true]],
    ['\\[\nx\n\\]', [true]],
    ['   \\[a\\]   ', [true]],
    ['\\[a\\] \\[b\\]', [true, true]],
    ['> \\[a\\]', [true]],
    ['- \\[a\\]', [true]],
    ['\\(a\\)', [false]],
    ['See \\[x\\] here', [false]],
    ['\\[a\\] text', [false]],
    ['# \\[a\\]', [false]],
    ['| h |\n| --- |\n| \\[d\\] |', [false]],
    ['\\[a \\ne b\\]', [true]],
    ['\\[\na\n\\]', [true]],
    ['- \\[c\\]', [true]],
    ['text \\[a\\] text', [false]],
    ['$$a$$ \\[b\\]', [true, true]],
];

const instances: MyRE[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    for (const myRE of instances.splice(0)) {
        myRE.destroy();
        myRE.domNode.remove();
    }
    document.getSelection()?.removeAllRanges();
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MYRE_VERSION;
});

function boot(markdown: string, options: Partial<IMyREOptions>): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown, ...options });
    myRE.init();
    instances.push(myRE);
    return myRE;
}

// Centered display math requires a paragraph containing only formulas (#4904).
for (const { name, options, cases, source } of [
    { name: 'dollar', options: {}, cases: dollarCases, source: '$$x$$' },
    { name: 'single-backslash', options: { texMathSingleBackslash: true }, cases: backslashCases, source: '\\[x\\]' },
]) {
    describe(`${name} math display in editor and export`, () => {
        it.each(cases)('%s', (markdown, display) => {
            const myRE = boot(`${markdown}\n`, options);
            const wrappers = [...myRE.domNode.querySelectorAll('.mu-math')];
            expect(wrappers.map(wrapper => wrapper.classList.contains('mu-display-math'))).toEqual(display);
            expect(wrappers.map(wrapper => wrapper.querySelector('.katex-display') !== null)).toEqual(display);
            const html = getHighlightHtml(markdown, options);
            expect(html.match(/class="katex"/g)?.length ?? 0).toBe(display.length);
            expect(html.match(/class="katex-display"/g)?.length ?? 0).toBe(display.filter(Boolean).length);
        });

        it('maps the preview offsets across the two-character markers', () => {
            const myRE = boot(`${source}\n`, options);
            const preview = myRE.domNode.querySelector<HTMLElement>('.mu-math-render');
            expect(preview?.dataset.start).toBe('2');
            expect(preview?.dataset.end).toBe('3');
        });
    });
}

it('preserves authored same-line dollar syntax when serializing Markdown', () => {
    const source = '$$ E=MC^2 $$\n';
    expect(boot(source, {}).getMarkdown()).toBe(source);
});

// The export dollar grammar excludes soft line breaks; this covers the editor's wider grammar.
it('renders soft line breaks inside dollar math in the editor', () => {
    const myRE = boot('$$e\nf$$\n', {});
    expect(myRE.domNode.querySelector('.mu-display-math .katex-display')).not.toBeNull();
});
