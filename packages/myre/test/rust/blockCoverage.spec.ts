import type { ISpecExample } from '../spec/runner';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error commonmark-spec is plain CommonJS without declarations
import cms from 'commonmark-spec';
import { expect, it } from 'vitest';
import { stateFromBlockSpans } from '../../src/state/blockSpans';
import { MarkdownToState } from '../../src/state/markdownToState';
import ExportMarkdown from '../../src/state/stateToMarkdown';
import { rustBlockSpans } from '../../src/utils/rustText';
import gfmExamples from '../spec/fixtures/gfm-spec-0.29-gfm.json';
import { bothSaves, checkRoundTrip, extensionOptions, original } from './reference';

const suites: Record<string, ISpecExample[]> = { commonmark: cms.tests, gfm: gfmExamples };
const fixtures = Object.entries(suites).flatMap(([suite, examples]) => examples.map(({ section, number, markdown }) => ({
    suite,
    section,
    number,
    // The vendored spec text can contain a visible arrow for a tab.
    markdown: markdown.replace(/→/g, '\t'),
})));

const extensions = [
    ['frontMatter', '---\ntitle: 📝\n---\n\n# 标题'],
    ['texMathDollars', '$$\n x \n$$'],
    ['texMathGfm', '~~~math\nx\n~~~'],
    ['githubAlerts', '> [!TIP]\n> **good**'],
    ['multilineBlockquote', '>>>\nline\nmore\n>>>'],
    ['footnote', 'note[^b]\n\n[^b]: one\n    two'],
    ['fancyLists', 'ii. one\niii. two'],
    ['reference', '[文档][Foo Bar]\n\n[Foo   Bar]: ./note.md "示例"'],
    ['reference', '[C++]: ../guide.md\n[v1.2]: #page'],
    ['reference', '[a]: ../guide.md\n[b]: ../note.md "open'],
    ['list', '- a\n\n  > 引用\n\n  tail\n- b'],
    ['fence', '~~~js\nx\n~~~~'],
];
fixtures.push(...extensions.map(([section, markdown], number) => ({ suite: 'myre', section, number: number + 1, markdown })));

// One code per first rejected construct in rust/src/blocks.rs. Record
// fixture IDs only. Keep an older, otherwise compatible WASM comparable.
const reasons = [
    'unspecified',
    'normalization',
    'front-matter',
    'block-limit',
    'footnote',
    'reference',
    'isolated-section',
    'list',
    'quote',
    'table',
    'math',
    'fence-opener',
    'fence-closer',
    'separator',
    'block-start',
    'tab',
    'empty',
    'encoding',
];

it('clears the diagnostic across successful, oversized and unavailable calls', () => {
    const trace: { fallback?: number } = {};
    for (const [text, reason] of [
        ['[foo]: ./file.md "open', 'reference'],
        ['~~~\nopen', 'fence-closer'],
        ['an isolated \uD800', 'encoding'],
    ]) {
        expect(rustBlockSpans(text, {}, trace)).toBeUndefined();
        expect(reasons[trace.fallback ?? -1]).toBe(reason);
        expect(rustBlockSpans('ok', {}, trace)).toBeDefined();
        expect(trace.fallback).toBeUndefined();
    }
    const tooLarge = `${'a'.repeat(8 * 1024 * 1024)}\n\n[Foo   Bar]\n\n[foo bar]: ./file.md\n`;
    expect(rustBlockSpans('a\tb', {}, trace)).toBeUndefined();
    expect(rustBlockSpans(tooLarge, {}, trace)).toBeUndefined();
    expect(trace.fallback).toBeUndefined();
    const full = new MarkdownToState().generate(tooLarge);
    expect(full).toHaveLength(3);
    expect(new ExportMarkdown().generate(full)).toBe(tooLarge);
    expect(rustBlockSpans('a\tb', {}, trace)).toBeUndefined();
    expect(original(() => rustBlockSpans('text', {}, trace))).toBeUndefined();
    expect(trace.fallback).toBeUndefined();
    expect(rustBlockSpans('next', {}, trace)).toBeDefined();
});

interface ISection {
    suite: string;
    section: string;
    extensions: boolean;
    accepted: number[];
    fallback: Record<string, number[]>;
}

// Normalizing a marker can move the next paragraph or an indented code
// block across a list boundary. Compare with the original tree even if
// the input needs the full parser and Rust accepts the first save.
const containers = fixtures.filter(({ section }) =>
    ['List items', 'Lists', 'Block quotes', 'Task list items (extension)'].includes(section));

it.each([false, true])('preserves list and quote nesting across indentation settings with extensions=%s', (enabled) => {
    const options = extensionOptions(enabled);
    const parser = new MarkdownToState(options);
    expect(containers).toHaveLength(200);
    for (const listIndentation of [1, 2, 3, 4, 'dfm', 'tab']) {
        const writer = new ExportMarkdown({ listIndentation, fancyLists: enabled, frontMatter: enabled });
        for (const { suite, number, markdown } of containers) {
            const context = `${suite} #${number} indent=${listIndentation}`;
            const { saved, reopened } = checkRoundTrip(parser, writer, markdown, context);
            const spans = rustBlockSpans(saved, options);
            // Changing the indentation of an already indexed list or quote
            // must preserve both its structure and the direct reopen path.
            if (!spans && rustBlockSpans(markdown, options))
                expect.fail(`${context} lost its Rust index after save: ${JSON.stringify(saved)}`);
            if (spans)
                expect(stateFromBlockSpans(saved, spans, enabled), context).toEqual(reopened);
        }
    }
});

// Compare the next save with the same input on the full parser. Some
// conformance examples intentionally normalize on their first export.
// Keep this separate from the report so older archived modules can still
// regenerate their own baseline with -t "compares both saves".
it('directly indexes every new container and reference example in both extension modes', () => {
    const ids = {
        commonmark: [4, 9, 84, 86, 92, 93, 101, 108, 195, 196, 198, 232, 234, 257, 258, 292, 293, 295, 297, 310, 311, 312, 313, 510, 511, 512, 518, 519, 528, 532, 533],
        gfm: [4, 9, 54, 56, 62, 63, 71, 78, 164, 165, 167, 199, 201, 202, 204, 210, 212, 235, 236, 270, 271, 273, 275, 290, 291, 292, 293, 518, 519, 520, 526, 527, 536, 540, 541],
    };
    for (const [suite, numbers] of Object.entries(ids)) {
        const selected = fixtures.filter(sample => sample.suite === suite && numbers.includes(sample.number));
        expect(selected).toHaveLength(numbers.length);
        for (const { number, markdown } of selected) {
            for (const enabled of [false, true]) {
                const spans = rustBlockSpans(markdown, extensionOptions(enabled));
                expect(spans, `${suite} ${number} extensions=${enabled}`).toBeDefined();
            }
        }
    }
});

it('compares both saves and records whole-document fallback by syntax', () => {
    const report = new Map<string, ISection>();
    for (const enabled of [false, true]) {
        const options = extensionOptions(enabled);
        const parser = new MarkdownToState(options);
        const snapshot = (markdown: string) => bothSaves(parser, new ExportMarkdown(), markdown);
        for (const { suite, section, number, markdown } of fixtures) {
            const key = [suite, section, enabled].join('/');
            const context = `${key} #${number}`;
            const row: ISection = report.get(key) ?? { suite, section, extensions: enabled, accepted: [], fallback: {} };
            report.set(key, row);
            const reference = original(() => snapshot(markdown));
            const trace: { fallback?: number } = {};
            const spans = rustBlockSpans(markdown, options, trace);
            if (spans) {
                expect(stateFromBlockSpans(markdown, spans, enabled), context).toEqual(reference.tree);
                row.accepted.push(number);
            }
            else {
                const reason = reasons[trace.fallback ?? -1];
                expect(reason, context).toBeDefined();
                (row.fallback[reason] ??= []).push(number);
            }
            expect(snapshot(markdown), context).toEqual(reference);
        }
    }
    const rows = [...report.values()];
    const accepted = rows.reduce((sum, row) => sum + row.accepted.length, 0);
    // A drop in one grammar must not be masked by gains in another. The
    // pre-diagnostic build is still used to regenerate the original report.
    const legacy = rows.some(row => row.fallback.unspecified);
    const minimum = legacy
        ? { commonmark: [363, 363], gfm: [378, 378], myre: [1, 7] }
        : { commonmark: [393, 393], gfm: [407, 407], myre: [4, 10] };
    for (const [suite, limits] of Object.entries(minimum)) {
        for (const enabled of [false, true]) {
            const matching = rows.filter(row => row.suite === suite && row.extensions === enabled);
            const direct = matching.reduce((sum, row) => sum + row.accepted.length, 0);
            expect(direct, `${suite} extensions=${enabled}`).toBeGreaterThanOrEqual(limits[Number(enabled)]);
        }
    }
    const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../test-results');
    fs.mkdirSync(directory, { recursive: true });
    const results = { total: fixtures.length * 2, accepted, rows };
    fs.writeFileSync(path.join(directory, 'block-coverage.json'), `${JSON.stringify(results, null, 2)}\n`);
});
