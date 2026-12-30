// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as projection from '../inline/projection';
import { MyRE } from '../myre';

// Regression coverage for PR-15: re-introduces marktext's TOC API as a
// public myRE method (`myRE.getTOC()`). Mirrors marktext's `tocCtrl.js`
// behaviour and the 9cb2cbe8 regex fix (`/^\s*#{1,6}\s{1,}/` to handle
// non-breaking spaces and tab-prefixed atx markers).
//
//  - Only top-level heading blocks are surfaced (matches marktext
//    iterating `this.blocks`).
//  - Heading text is the rendered plain text: inline markdown markers,
//    link/image URLs and tags are stripped to what a reader sees (#4811),
//    and `githubSlug` is derived from that same plain text so it matches
//    the anchor id the HTML export injects from `heading.textContent`.
//  - Slug is a stable per-block identifier (so `getTOC()` returns the
//    same slug across multiple invocations on the same document); duplicate
//    headings keep distinct slugs but share `githubSlug`. The marktext
//    fix didn't dedupe and we don't either — that is the caller's call.
//  - `generateGithubSlug` keeps Unicode letters, marks and numbers the way
//    GitHub does, so `[jump](#中文标题)` resolves (#5292); emoji and
//    punctuation are stripped.

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    vi.restoreAllMocks();
    while (bootedHosts.length) {
        const host = bootedHosts.pop()!;
        host.remove();
    }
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
    bootedHosts.push(myRE.domNode);
    return myRE;
}

describe('myRE.getTOC()', () => {
    it('returns [] for an empty document', () => {
        const myRE = bootMyRE('');
        expect(myRE.getTOC()).toEqual([]);
    });

    it('only collects reference definitions for an outline with headings', () => {
        const myRE = bootMyRE('[label][ref]\n\n[ref]: /article');
        const collect = vi.spyOn(myRE.editor.inlineEngine, 'collectReferenceDefinitions');
        expect(myRE.getTOC()).toEqual([]);
        expect(collect).not.toHaveBeenCalled();

        myRE.setContent('# [label][ref]\n\n## [other][ref]\n\n[ref]: /other');
        collect.mockClear();
        expect(myRE.getTOC().map(item => item.content)).toEqual(['label', 'other']);
        expect(collect).toHaveBeenCalledTimes(1);
    });

    it('reuses unchanged headings across body edits but returns independent outline entries', () => {
        const myRE = bootMyRE('# **甲📝**\n\n第二节\n---\n\n正文');
        const original = myRE.getTOC();
        const expected = original.map(item => ({ ...item }));
        original[0].content = 'external';
        original[1].githubSlug = 'wrong';
        original.reverse();

        const page = myRE.editor.scrollPage!;
        myRE.transact(() => {
            page.lastContentInDescendant()!.text = '改写正文';
        });
        const render = vi.spyOn(projection, 'tokensToInlineHtml');
        const references = vi.spyOn(myRE.editor.inlineEngine, 'collectReferenceDefinitions');
        const current = myRE.getTOC();
        expect(current).toEqual(expected);
        expect(current[0]).not.toBe(original[1]);
        expect(render).not.toHaveBeenCalled();
        expect(references).not.toHaveBeenCalled();

        myRE.transact(() => {
            page.firstContentInDescendant()!.text = '# **新标题**';
        });
        render.mockClear();
        const updated = myRE.getTOC();
        expect(updated[0]).toMatchObject({
            content: '新标题',
            contentHtml: '<strong>新标题</strong>',
            githubSlug: '新标题',
            slug: expected[0].slug,
        });
        expect(updated[1]).toEqual(expected[1]);
        expect(render).toHaveBeenCalledTimes(1);
        myRE.undo();
        expect(myRE.getTOC()).toEqual(expected);
        myRE.redo();
        expect(myRE.getTOC()).toEqual(updated);
    });

    it('refreshes the same heading when inline options change without a rebuild', () => {
        const myRE = bootMyRE('## ==重点==');
        const [plain] = myRE.getTOC();
        expect(plain.contentHtml).toBe('==重点==');
        myRE.setOptions({ highlightSyntax: true });
        expect(myRE.getTOC()[0]).toMatchObject({
            content: '重点',
            contentHtml: '<mark>重点</mark>',
            githubSlug: '重点',
            slug: plain.slug,
        });
        myRE.setOptions({ highlightSyntax: false });
        expect(myRE.getTOC()).toEqual([plain]);
    });

    it('reads reference titles against pending, rolled back and committed definitions', () => {
        const myRE = bootMyRE('# [说明][ref]\n\n## ![图示][ref]\n\n[ref]: /guide');
        const original = myRE.getTOC();
        expect(original.map(item => item.content)).toEqual(['说明', '图示']);
        const removeDefinition = () => {
            myRE.editor.scrollPage!.lastContentInDescendant()!.text = '无定义';
        };
        const unresolved = ['[说明][ref]', '![图示][ref]'];
        expect(() => myRE.transact(() => {
            removeDefinition();
            expect(myRE.getTOC().map(item => item.content)).toEqual(unresolved);
            throw new Error('cancel edit');
        })).toThrow('cancel edit');
        expect(myRE.getTOC().map(item => item.content)).toEqual(['说明', '图示']);
        myRE.transact(removeDefinition);
        expect(myRE.getTOC().map(item => item.content)).toEqual(unresolved);
        myRE.undo();
        expect(myRE.getTOC().map(item => item.content)).toEqual(['说明', '图示']);
    });

    it('extracts a single atx h1', () => {
        const myRE = bootMyRE('# Hello world');
        const toc = myRE.getTOC();
        expect(toc).toHaveLength(1);
        expect(toc[0].lvl).toBe(1);
        expect(toc[0].content).toBe('Hello world');
        expect(typeof toc[0].slug).toBe('string');
        expect(toc[0].slug.length).toBeGreaterThan(0);
        expect(toc[0].githubSlug).toBe('hello-world');
    });

    it('extracts mixed h1 / h2 / h3 in document order with correct levels', () => {
        const md = `# Alpha\n\n## Beta\n\n### Gamma\n\n# Delta`;
        const myRE = bootMyRE(md);
        const toc = myRE.getTOC();
        expect(toc.map(item => [item.lvl, item.content])).toEqual([
            [1, 'Alpha'],
            [2, 'Beta'],
            [3, 'Gamma'],
            [1, 'Delta'],
        ]);
    });

    it('extracts setext h1 (===) and h2 (---) without the underline', () => {
        const md = `Title One\n=========\n\nTitle Two\n---------\n`;
        const myRE = bootMyRE(md);
        const toc = myRE.getTOC();
        expect(toc).toHaveLength(2);
        expect(toc[0]).toMatchObject({ lvl: 1, content: 'Title One' });
        expect(toc[1]).toMatchObject({ lvl: 2, content: 'Title Two' });
    });

    it('strips inline markdown to plain text in `content` (#4811)', () => {
        // Emphasis markers are dropped and a link renders as its label, not
        // its URL — matching the visible heading rather than the raw source.
        const md = `## **bold** and [link](https://example.com)`;
        const myRE = bootMyRE(md);
        const toc = myRE.getTOC();
        expect(toc).toHaveLength(1);
        expect(toc[0].content).toBe('bold and link');
    });

    it('renders inline markdown to HTML in `contentHtml` (#3110)', () => {
        const md = '## **bold** *italic* `code` ~~del~~ ^sup^ ~sub~ :ok:';
        const myRE = bootMyRE(md);
        const toc = myRE.getTOC();
        expect(toc).toHaveLength(1);
        expect(toc[0].contentHtml).toBe(
            '<strong>bold</strong> <em>italic</em> <code>code</code> <del>del</del> <sup>sup</sup> <sub>sub</sub> 🆗',
        );
    });

    it('renders ==highlight== in `contentHtml` when highlightSyntax is on', () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const myRE = new MyRE(host, {
            markdown: '## ==hi==',
            highlightSyntax: true,
        } as ConstructorParameters<typeof MyRE>[1]);
        myRE.init();
        bootedHosts.push(myRE.domNode);
        expect(myRE.getTOC()[0].contentHtml).toBe('<mark>hi</mark>');
    });

    it('keeps `contentHtml` textContent equal to `content`', () => {
        // The outline key and slug derive from `content`, so it must not diverge.
        const samples = [
            '## **bold** and [link](https://example.com)',
            '## ![Logo](https://example.com/logo.png) Title',
            '## a `code` and :ok: with ~~del~~',
            '## escaped \\* and bread & butter',
            '## <b>raw</b> tag',
        ];
        for (const md of samples) {
            const myRE = bootMyRE(md);
            const [item] = myRE.getTOC();
            const container = document.createElement('div');
            container.innerHTML = item.contentHtml;
            expect(container.textContent).toBe(item.content);
        }
    });

    it('renders an emoji shortcode as its glyph and slugs the rendered text (#3110)', () => {
        // The export slugs the same rendered text, so the TOC must show the
        // glyph rather than the shortcode to keep their anchor ids aligned.
        const myRE = bootMyRE('## :ok: Done');
        const toc = myRE.getTOC();
        expect(toc[0].content).toBe('🆗 Done');
        expect(toc[0].contentHtml).toBe('🆗 Done');
        // `generateGithubSlug` drops the emoji, leaving the space before "Done".
        expect(toc[0].githubSlug).toBe('-done');
    });

    it('flattens links and images to text in `contentHtml` (no anchors/images)', () => {
        const md = `## a [link](https://example.com) and ![alt](https://example.com/i.png)`;
        const myRE = bootMyRE(md);
        const toc = myRE.getTOC();
        expect(toc[0].contentHtml).toBe('a link and alt');
        expect(toc[0].contentHtml).not.toContain('<a');
        expect(toc[0].contentHtml).not.toContain('<img');
    });

    it('resolves reference-style links and images against the document definitions', () => {
        const md = [
            '## [Title][ref] and ![Alt][img]',
            '',
            '[ref]: https://example.com',
            '[img]: https://example.com/i.png',
        ].join('\n');
        const myRE = bootMyRE(md);
        const toc = myRE.getTOC();
        expect(toc[0].content).toBe('Title and Alt');
        expect(toc[0].contentHtml).toBe('Title and Alt');
    });

    it('escapes raw text in `contentHtml`', () => {
        const myRE = bootMyRE('## a < b & c');
        expect(myRE.getTOC()[0].contentHtml).toBe('a &lt; b &amp; c');
    });

    it('renders an image heading as its alt text, not the raw `![]()`', () => {
        const md = `## ![Logo](https://example.com/logo.png) Title`;
        const myRE = bootMyRE(md);
        const toc = myRE.getTOC();
        expect(toc).toHaveLength(1);
        expect(toc[0].content).toBe('Logo Title');
    });

    it('derives githubSlug from the stripped text so anchors match the export', () => {
        // The HTML export slugs `heading.textContent` (rendered plain text);
        // a raw-markdown slug (`linkhttpsexamplecom`) would never resolve.
        const md = `## a [link](https://example.com) here`;
        const myRE = bootMyRE(md);
        const toc = myRE.getTOC();
        expect(toc[0].content).toBe('a link here');
        expect(toc[0].githubSlug).toBe('a-link-here');
    });

    it('strips the leading hash run robustly (9cb2cbe8 \\s regex fix)', () => {
        // Pre-9cb2cbe8 marktext used `/^ *#{1,6} {1,}/` (plain ASCII
        // space). After the fix it accepts any whitespace before the
        // markers and between markers and text, so headings authored with
        // tabs / NBSPs / other unicode whitespace strip cleanly.
        // CommonMark only accepts ASCII space/tab around atx markers, but
        // the fix still matters because the underlying `text` is the
        // source line and we want defensive matching.
        const md = `#\tTabbed heading`;
        const myRE = bootMyRE(md);
        const toc = myRE.getTOC();
        expect(toc).toHaveLength(1);
        expect(toc[0].lvl).toBe(1);
        expect(toc[0].content).toBe('Tabbed heading');
    });

    it('githubSlug keeps non-ASCII letters, strips emoji and punctuation, collapses whitespace', () => {
        const md = `# 你好 World 🎉\n\n# API & Usage Examples!\n\n## 中文标题\n\n## Café Résumé`;
        const myRE = bootMyRE(md);
        const toc = myRE.getTOC();
        expect(toc[0].githubSlug).toBe('你好-world-');
        expect(toc[1].githubSlug).toBe('api-usage-examples');
        expect(toc[2].githubSlug).toBe('中文标题');
        expect(toc[3].githubSlug).toBe('café-résumé');
    });

    it('duplicate headings share githubSlug but get distinct stable slugs', () => {
        const md = `## Foo\n\n## Foo`;
        const myRE = bootMyRE(md);
        const toc = myRE.getTOC();
        expect(toc).toHaveLength(2);
        expect(toc[0].githubSlug).toBe('foo');
        expect(toc[1].githubSlug).toBe('foo');
        expect(toc[0].slug).not.toBe(toc[1].slug);
    });

    it('returns the same `slug` across repeated getTOC() calls on the same document', () => {
        const myRE = bootMyRE('# Stable');
        const first = myRE.getTOC()[0].slug;
        const second = myRE.getTOC()[0].slug;
        expect(first).toBe(second);
    });

    it('skips non-heading top-level blocks (paragraph, code, list)', () => {
        const md = [
            'a paragraph',
            '',
            '```js',
            'console.log(1)',
            '```',
            '',
            '- list item',
            '  ## Inside the first item',
            '- ### Second item',
            '',
            '## Only Heading',
        ].join('\n');
        const myRE = bootMyRE(md);
        expect(myRE.domNode.querySelectorAll('li h2, li h3')).toHaveLength(2);
        const toc = myRE.getTOC();
        expect(toc).toHaveLength(1);
        expect(toc[0].content).toBe('Only Heading');
        expect(toc[0].lvl).toBe(2);
    });
});
