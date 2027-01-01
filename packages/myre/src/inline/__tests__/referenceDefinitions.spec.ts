// @vitest-environment happy-dom

import type { MyRE } from '../../myre';
import type { TState } from '../../state/types';
import * as json1 from 'ot-json1';
import { afterEach, describe, expect, it, vi } from 'vitest';
import InlineEngine from '..';
import { EditTransactions } from '../../editor/transactions';
import JSONState from '../../state';
import { MarkdownToState } from '../../state/markdownToState';
import ExportMarkdown from '../../state/stateToMarkdown';
import { getClipBoardHtml } from '../../utils/marked/getClipboardHtml';
import { getHighlightHtml } from '../../utils/marked/getHighlightHtml';
import { tokenizer } from '../lexer';

function makeRenderer(blocks: TState[]) {
    const myRE = {
        options: {
            footnote: false,
            trimUnnecessaryCodeBlockEmptyLines: false,
            frontMatter: false,
            texMathDollars: false,
            listIndentation: 1,
        },
        eventCenter: { emit: () => {} },
    } as unknown as MyRE;
    const jsonState = new JSONState(myRE, blocks);
    const transactions = new EditTransactions(jsonState, () => myRE.options, () => {}, () => {}, () => {});
    Object.assign(myRE, { editor: { jsonState, transactions } });
    const renderer = new InlineEngine(myRE);

    return { jsonState, renderer };
}

afterEach(() => vi.restoreAllMocks());

describe('reference definition collection cache', () => {
    for (const separator of [' ', '    ', '\t', ' \t']) {
        for (const quote of ['"', '\'']) {
            for (const trailing of ['', '\t']) {
                it(`resolves links and images with separator ${JSON.stringify(separator)} and ${quote} titles, trailing=${JSON.stringify(trailing)} (#5968)`, () => {
                    const title = trailing ? 'a\ttitle' : 'alt text';
                    const definition = `[ref]: https://example.com/image.png${separator}${quote}${title}${quote}${trailing}`;
                    const markdown = `[link][ref] ![image][ref]\n\n${definition}\n`;
                    const parser = new MarkdownToState({ frontMatter: false, texMathDollars: false });
                    const states = parser.generate(markdown);
                    expect(states).toContainEqual({ name: 'paragraph', text: definition });
                    const output = new ExportMarkdown().generate(states);
                    expect(output).toContain(definition);

                    for (const blocks of [states, parser.generate(output)]) {
                        const { renderer } = makeRenderer(blocks);
                        const labels = renderer.collectReferenceDefinitions();
                        expect(labels.get('ref')).toEqual({ href: 'https://example.com/image.png', title });
                        const tokens = tokenizer('[link][ref] ![image][ref]', { labels, profile: 'inline' });
                        expect(tokens.filter(token => token.type === 'reference_link' || token.type === 'reference_image').map(token => token.type))
                            .toEqual(['reference_link', 'reference_image']);
                    }

                    for (const render of [getClipBoardHtml, getHighlightHtml]) {
                        const html = render(output);
                        expect(html).toContain(`<a href="https://example.com/image.png" title="${title}">link</a>`);
                        expect(html).toContain(`<img src="https://example.com/image.png" alt="image" title="${title}">`);
                    }
                });
            }
        }
    }

    it.each([
        ['[ref]:\n<my url>\n\'title\'', 'my url', 'title'],
        ['[ref]: /url \'\ntitle\nline1\nline2\n\'', '/url', '\ntitle\nline1\nline2\n'],
        ['[ref]:\n/url', '/url', ''],
        ['[ref]: <../my file.md> "Title (📝)"', '../my file.md', 'Title (📝)'],
    ])('uses raw UTF-16 positions for a definition with extended syntax in %j', (definition, href, title) => {
        const source = `[link][ref] ![image][ref]\n\n${definition}\n\n[REF]: ./later.md\n`;
        const states = new MarkdownToState().generate(source);
        const { renderer } = makeRenderer(states);
        const labels = renderer.collectReferenceDefinitions();
        expect(labels.get('ref')).toEqual({ href, title });
        const tokens = tokenizer(definition, { labels, profile: 'paragraph' });
        expect(tokens).toMatchObject([{
            raw: definition,
            range: { start: 0, end: definition.length },
            type: 'reference_definition',
            href,
            title,
        }]);
        for (const render of [getClipBoardHtml, getHighlightHtml]) {
            const node = document.createElement('div');
            node.innerHTML = render(source);
            expect(decodeURI(node.querySelector('a')?.getAttribute('href') ?? '')).toBe(href);
            expect(decodeURI(node.querySelector('img')?.getAttribute('src') ?? '')).toBe(href);
            expect(node.querySelector('a')?.title).toBe(title);
            expect(node.querySelector('img')?.title).toBe(title);
        }
    });

    it('preserves duplicate definitions through round-trips while resolving the first one', () => {
        const markdown = '[link][ref]\n\n[REF]: https://first.example "First"\n[ref]: https://second.example "Second"\n';
        const parser = new MarkdownToState({ frontMatter: false, texMathDollars: false });
        const states = parser.generate(markdown);
        const output = new ExportMarkdown().generate(states);

        expect(output).toContain('[REF]: https://first.example "First"');
        expect(output).toContain('[ref]: https://second.example "Second"');

        for (const blocks of [states, parser.generate(output)]) {
            const { renderer } = makeRenderer(blocks);
            expect(renderer.collectReferenceDefinitions().get('ref')).toEqual({
                href: 'https://first.example',
                title: 'First',
            });
        }

        for (const render of [getClipBoardHtml, getHighlightHtml]) {
            expect(render(output)).toContain('<a href="https://first.example" title="First">link</a>');
            expect(render(output)).not.toContain('https://second.example');
        }
    });

    it('scans each immutable document snapshot once', () => {
        const { renderer } = makeRenderer([
            { name: 'paragraph', text: '[ref]: https://first.example' },
            { name: 'paragraph', text: '[label][ref]' },
        ]);
        const scan = vi.spyOn(renderer, 'getLabelInfo');

        const labels = renderer.collectReferenceDefinitions();
        expect(renderer.collectReferenceDefinitions()).toBe(labels);
        expect(labels.get('ref')?.href).toBe('https://first.example');

        expect(scan).toHaveBeenCalledTimes(2);
        expect(renderer.labels.get('ref')?.href).toBe('https://first.example');
    });

    it('avoids parsing plain paragraphs but still collects indented definitions in document order', () => {
        const { renderer } = makeRenderer([
            { name: 'paragraph', text: '普通段落 📝' },
            { name: 'block-quote', children: [{ name: 'paragraph', text: '  [label]: /nested' }] },
            { name: 'paragraph', text: 'after the quote' },
            { name: 'paragraph', text: '[label]: /root' },
        ]);
        const scan = vi.spyOn(renderer, 'getLabelInfo');
        expect(renderer.labels.get('label')?.href).toBe('/nested');
        expect(scan).toHaveBeenCalledTimes(2);
    });

    it('reads current labels after a commit even without an intervening patch or outline', () => {
        const { renderer, jsonState } = makeRenderer([{ name: 'paragraph', text: '[ref]: /first' }]);
        expect(renderer.labels.get('ref')?.href).toBe('/first');
        jsonState.setContent([{ name: 'paragraph', text: '[ref]: /second' }]);
        expect(renderer.labels.get('ref')?.href).toBe('/second');
        jsonState.apply(json1.removeOp([0]));
        expect(renderer.labels.size).toBe(0);
    });

    it('recollects after document replacement and applied edits', () => {
        const { jsonState, renderer } = makeRenderer([
            { name: 'paragraph', text: '[ref]: https://first.example' },
        ]);
        const initialRevision = jsonState.revision;

        renderer.collectReferenceDefinitions();
        jsonState.setContent([
            { name: 'paragraph', text: '[ref]: https://second.example' },
        ]);
        expect(jsonState.revision).toBe(initialRevision + 1);

        const scan = vi.spyOn(renderer, 'getLabelInfo');
        renderer.collectReferenceDefinitions();
        renderer.collectReferenceDefinitions();
        expect(scan).toHaveBeenCalledTimes(1);
        expect(renderer.labels.get('ref')?.href).toBe('https://second.example');

        jsonState.apply(
            json1.replaceOp(
                [0, 'text'],
                '[ref]: https://second.example',
                '[ref]: https://third.example',
            ),
        );
        expect(jsonState.revision).toBe(initialRevision + 2);

        scan.mockClear();
        renderer.collectReferenceDefinitions();
        renderer.collectReferenceDefinitions();
        expect(scan).toHaveBeenCalledTimes(1);
        expect(renderer.labels.get('ref')?.href).toBe('https://third.example');
    });
    it('scans deeply nested definitions without cloning or recursing', () => {
        let state: TState = { name: 'paragraph', text: '[ref]: https://deep.example' };
        for (let i = 0; i < 10000; i++)
            state = { name: 'block-quote', children: [state] };
        const { jsonState, renderer } = makeRenderer([state]);
        const getState = vi.spyOn(jsonState, 'getState');
        renderer.collectReferenceDefinitions();
        expect(renderer.labels.get('ref')?.href).toBe('https://deep.example');
        expect(getState).not.toHaveBeenCalled();
    });

    it('keeps traversal order and invalidates deleted definitions but not null operations', () => {
        const { jsonState, renderer } = makeRenderer([
            { name: 'block-quote', children: [{ name: 'paragraph', text: '[ref]: https://nested.example' }] },
            { name: 'paragraph', text: '[ref]: https://last.example' },
        ]);
        renderer.collectReferenceDefinitions();
        expect(renderer.labels.get('ref')?.href).toBe('https://nested.example');
        const revision = jsonState.revision;
        const scan = vi.spyOn(renderer, 'getLabelInfo');
        jsonState.apply(null);
        renderer.collectReferenceDefinitions();
        expect(scan).not.toHaveBeenCalled();
        expect(jsonState.revision).toBe(revision);
        jsonState.apply(json1.removeOp([0]));
        renderer.collectReferenceDefinitions();
        expect(renderer.labels.get('ref')?.href).toBe('https://last.example');
        jsonState.apply(json1.removeOp([0]));
        renderer.collectReferenceDefinitions();
        expect(renderer.labels.size).toBe(0);
    });
});
