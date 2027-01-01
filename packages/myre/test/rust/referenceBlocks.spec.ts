// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import { ReferenceDefinitionIndex } from '../../src/inline/referenceDefinitions';
import { MyRE } from '../../src/myre';
import { stateFromBlockSpans } from '../../src/state/blockSpans';
import { MarkdownToHtml } from '../../src/state/markdownToHtml';
import { MarkdownToState } from '../../src/state/markdownToState';
import { renderToStaticHTML } from '../../src/state/renderToStaticHTML';
import ExportMarkdown from '../../src/state/stateToMarkdown';
import { rustBlockSpans } from '../../src/utils/rustText';
import { checkRoundTrip, original } from './reference';

const options = { footnote: true, githubAlerts: true, fancyLists: true };

describe('isolated reference labels in the Rust block index', () => {
    it.each([
        ['[Foo bar]:\n<my url>\n\'title\'', 'foo bar', 'my url', 'title'],
        ['[foo]: /url \'\ntitle\nline1\nline2\n\'', 'foo', '/url', '\ntitle\nline1\nline2\n'],
        ['[foo]:\n/url', 'foo', '/url', ''],
        ['[Straße]:\n<../我的 笔记.md>\n"标题📝"', 'strasse', '../我的 笔记.md', '标题📝'],
    ])('keeps the raw multiline definition and resolves %j across two saves', (definition, label, href, title) => {
        const source = `${definition}\n\n[${label}]\n`;
        const spans = rustBlockSpans(source, options);
        const end = definition.length;
        expect(spans).toEqual(Uint32Array.of(0, end, 36, end + 2, source.length - 1, 0));
        const doc = stateFromBlockSpans(source, spans!)!;
        expect(doc[0]).toEqual({ name: 'paragraph', text: definition });
        expect(new ReferenceDefinitionIndex().collect(doc).get(label)).toEqual({ href, title });
        const parser = new MarkdownToState(options);
        const { saved } = checkRoundTrip(parser, new ExportMarkdown(), source, source);
        expect(saved).toBe(source);
        const node = document.createElement('div');
        node.innerHTML = renderToStaticHTML(saved, { sanitize: false });
        expect(node.querySelector('a')?.title).toBe(title);
        // DOMPurify trims leading and trailing whitespace from exported attributes.
        node.innerHTML = renderToStaticHTML(saved);
        const link = node.querySelector('a');
        expect(decodeURI(link?.getAttribute('href') ?? '')).toBe(href);
        expect(link?.title).toBe(title.trim());
    });

    it('does not keep the index if a continuation or title is no longer valid', () => {
        const source = '[guide]:\n<my url>\n"title"\n';
        const spans = rustBlockSpans(source)!.slice();
        for (const stale of [
            source.replace('title"', 'title!'),
            source.replace('url>', 'url '),
            source.replace('"title"', '"t\n\nle"'),
        ]) {
            expect(stale.length).toBe(source.length);
            expect(rustBlockSpans(stale)).toBeUndefined();
            expect(stateFromBlockSpans(stale, spans)).toBeUndefined();
        }
    });

    it.each([
        ['[link](   /uri\n  "title"  )\n', '<a href="/uri" title="title">link</a>'],
        ['[link] (/uri)\n', '[link] (/uri)'],
        ['[link [foo [bar]]](/uri)\n', '<a href="/uri">link [foo [bar]]</a>'],
    ])('defers inline link interpretation without losing the paragraph in %j', (source, html) => {
        expect(rustBlockSpans(source)).toEqual(Uint32Array.of(0, source.length - 1, 0));
        checkRoundTrip(new MarkdownToState(options), new ExportMarkdown(), source, source);
        expect(renderToStaticHTML(source)).toContain(`<p>${html}</p>`);
    });

    it('retains exact labels, titles, shortcuts and UTF-16 ranges across two saves', () => {
        const parser = new MarkdownToState(options);
        const writer = new ExportMarkdown();
        for (const label of ['Foo   Bar', 'C++', 'v1.2', '中文  𐐀', `${'𐐀'.repeat(499)}a`]) {
            for (const space of [' ', '   ']) {
                const shortcut = `[${label}]`;
                const heading = '# 📝';
                const definition = `${shortcut}:${space}../docs/笔记.md${space}"笔记 📝"`;
                const duplicate = `${shortcut}: #next`;
                const md = [heading, shortcut, `${definition}\n${duplicate}`].join('\n\n');
                const start = heading.length + 2;
                const end = start + shortcut.length;
                const spans = rustBlockSpans(md, options);
                expect(spans).toEqual(Uint32Array.of(0, heading.length, 1, start, end, 0, end + 2, md.length, 20));
                const state = stateFromBlockSpans(md, spans!);
                expect(state?.slice(1)).toEqual([shortcut, definition, duplicate].map(text => ({ name: 'paragraph', text })));
                const labels = new ReferenceDefinitionIndex().collect(state!);
                expect([...labels.values()]).toEqual([{ href: '../docs/笔记.md', title: '笔记 📝' }]);
                checkRoundTrip(parser, writer, md, label);
            }
        }
    });

    it('rejects stale definitions even when the edited label or path has the original length', () => {
        const parser = new MarkdownToState(options);
        const first = '[a]: ./a.md\n';
        const valid = `${first}[abc]: ./b.md`;
        const spans = rustBlockSpans(valid, options)!.slice();
        for (const last of [
            '[   ]: ./b.md',
            '[ ab]: ./b.md',
            '[ab ]: ./b.md',
            '[^ab]: ./b.md',
            '[!ab]: ./b.md',
            '[a[b]: ./b.md',
            '[a\\b]: ./b.md',
            '[a\tb]: ./b.md',
            '[a\nb]: ./b.md',
            '[abc]: bbbbmd',
            '[abc]: . bbmd',
            '[abc]: ./bb<>',
        ]) {
            const changed = first + last;
            expect(changed.length, changed).toBe(valid.length);
            expect(rustBlockSpans(changed, options), changed).toBeUndefined();
            expect(stateFromBlockSpans(changed, spans), changed).toBeUndefined();
            expect(parser.generate(changed)).toEqual(original(() => parser.generate(changed)));
        }
    });

    it('defers ambiguous boundaries, multiline labels, escapes, and unfinished edits as a unit', () => {
        const parser = new MarkdownToState(options);
        for (const middle of [
            '[a]\n[foo]: #x',
            '[a\nb]: ./x.md',
            '[^a]: ./x.md\nlazy',
            'text\n[foo]: ./file',
            '[Foo Bar]: ./doc.md\n  "title"',
            '[Foo Bar]: #h\n[b]: ./x "open',
            '[a\\]]: ./x.md',
            '[Foo]: ../has spaces.md',
            '[x]:   ',
            '[a]: b',
            `[${'𐐀'.repeat(500)}]: ./x.md`,
            `[${'a'.repeat(1000)}]`,
        ]) {
            const source = `# 📝\n\n${middle}\n\n尾`;
            expect(rustBlockSpans(source, options), middle).toBeUndefined();
            expect(parser.generate(source)).toEqual(original(() => parser.generate(source)));
        }
    });

    it('keeps each intermediate label, destination and title edit on the same parser boundaries', () => {
        const parser = new MarkdownToState(options);
        const writer = new ExportMarkdown();
        for (const target of [
            '[Foo   Bar]:   ./note.md  "条目 📝"',
            '[C++]: #local',
            '[v1.2]: ../docs/guide.md \'text\'',
            '[Foo Bar]: ./one.md\n[FOO  BAR]: ./two.md',
        ]) {
            for (let length = 0; length <= target.length; length++) {
                const source = `# 📝\n\n[Foo Bar]\n\n${target.slice(0, length)}\n\n结尾\n`;
                const reference = original(() => parser.generate(source));
                const spans = rustBlockSpans(source, options);
                if (spans)
                    expect(stateFromBlockSpans(source, spans), source).toEqual(reference);
                const tree = parser.generate(source);
                expect(tree, source).toEqual(reference);
                expect(writer.generate(tree), source).toBe(original(() => writer.generate(reference)));
            }
        }
    });

    it('uses the same first definition in the live document, static output and heading anchors', async () => {
        const input = [
            '## [API 计划][FOO Bar]',
            '[Foo   Bar]',
            '[Foo   Bar]:   ./docs/guide.md  "指南 📝"\n[foo bar]: #later',
        ].join('\n\n');
        const parser = new MarkdownToState(options);
        const doc = original(() => parser.generate(input));
        const saved = original(() => new ExportMarkdown().generate(doc));
        const reference = renderToStaticHTML(saved);
        expect(reference).toContain('<a href="./docs/guide.md" title="指南 📝">API 计划</a>');
        expect(stateFromBlockSpans(input, rustBlockSpans(input, options)!)).toEqual(doc);
        const host = document.body.appendChild(document.createElement('div'));
        const myRE = new MyRE(host, { ...options, markdown: input });
        try {
            myRE.init({ focus: false });
            myRE.flush();
            expect(myRE.getState()).toEqual(doc);
            expect(myRE.getMarkdown()).toBe(saved);
            const links = myRE.domNode.querySelectorAll('.mu-atxheading-content a, .mu-paragraph-content a');
            expect([...links].map(node => node.getAttribute('href'))).toEqual(['./docs/guide.md', './docs/guide.md']);
            const [heading] = myRE.getTOC();
            expect(heading.content).toBe('API 计划');
            expect(heading.githubSlug).toBe('api-计划');
            const { headings } = await new MarkdownToHtml(myRE.getMarkdown(), myRE).renderHtmlWithHeadings();
            expect(headings[0]).toMatchObject({ slug: heading.githubSlug, content: heading.content });
            expect(renderToStaticHTML(myRE.getMarkdown())).toBe(reference);
            checkRoundTrip(parser, new ExportMarkdown(), saved, 'resolved heading');
        }
        finally {
            myRE.destroy();
            host.remove();
        }
    });
});
