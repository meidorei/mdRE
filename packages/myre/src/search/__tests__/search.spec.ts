// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../myre';

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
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

function placeCursorOnFirstBlock(myRE: MyRE): Content {
    const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
    myRE.editor.activeContentBlock = first;
    return first;
}

function highlightCount(myRE: MyRE): number {
    return myRE.domNode.querySelectorAll('span.mu-highlight').length;
}

function selectionCount(myRE: MyRE): number {
    return myRE.domNode.querySelectorAll('span.mu-selection').length;
}

describe('search.search()', () => {
    it('collects a dense single-block result without exceeding the argument limit', () => {
        const editor = bootMyRE('a'.repeat(150_000));
        try {
            editor.setSearchVisible(false);
            const { matches } = editor.search('a');
            expect(matches).toHaveLength(150_000);
            expect(matches.at(-1)).toMatchObject({ start: 149_999, end: 150_000 });
        }
        finally {
            editor.destroy();
        }
    });

    it('collects every match and highlights the first (one mu-highlight, rest mu-selection)', () => {
        const myRE = bootMyRE('apple banana apple cherry\n');
        placeCursorOnFirstBlock(myRE);

        const search = myRE.editor.searchModule;
        search.search('apple');

        expect(search.matches.length).toBe(2);
        expect(search.index).toBe(0);
        expect(search.matches[0].start).toBe(0);
        expect(search.matches[1].start).toBe(13);

        expect(highlightCount(myRE)).toBe(1);
        expect(selectionCount(myRE)).toBe(search.matches.length - 1);
        expect(selectionCount(myRE)).toBe(1);
    });

    it('clears highlights when searching for an empty value', () => {
        const myRE = bootMyRE('apple banana apple cherry\n');
        placeCursorOnFirstBlock(myRE);

        const search = myRE.editor.searchModule;
        search.search('apple');
        expect(highlightCount(myRE)).toBe(1);

        search.search('');
        expect(search.matches.length).toBe(0);
        expect(search.index).toBe(-1);
        expect(highlightCount(myRE)).toBe(0);
        expect(selectionCount(myRE)).toBe(0);
    });
});

describe('search.search() — regexp \\n matches on line breaks', () => {
    it('bands every soft line break and keeps the lines split', () => {
        const myRE = bootMyRE('line one\nline two\nline three\n');
        placeCursorOnFirstBlock(myRE);

        const search = myRE.editor.searchModule;
        search.search('\\n', { isRegexp: true });

        expect(search.matches.length).toBe(2);
        expect(highlightCount(myRE)).toBe(1);
        expect(selectionCount(myRE)).toBe(1);

        const breaks = myRE.domNode.querySelectorAll('span.mu-soft-line-break');
        expect(breaks.length).toBe(2);
        expect(Array.from(breaks).every(el => el.textContent === '\n')).toBe(true);
        expect((myRE.domNode.textContent ?? '').split('\n').length).toBe(3);
    });

    it('bands every hard line break', () => {
        const myRE = bootMyRE('line one  \nline two  \nline three\n');
        placeCursorOnFirstBlock(myRE);

        const search = myRE.editor.searchModule;
        search.search('\\n', { isRegexp: true });

        expect(search.matches.length).toBe(2);
        expect(highlightCount(myRE)).toBe(1);
        expect(selectionCount(myRE)).toBe(1);
        expect(myRE.domNode.querySelectorAll('span.mu-hard-line-break').length).toBe(2);
    });
});

describe('search.search() — selectHighlight restores the editor cursor', () => {
    it('places the cursor on the last active match when closing the search bar (empty value + selectHighlight)', () => {
        const myRE = bootMyRE('apple banana apple cherry\n');
        const block = placeCursorOnFirstBlock(myRE);

        const search = myRE.editor.searchModule;
        search.search('apple', { selectHighlight: true });
        search.find('next');
        expect(search.index).toBe(1);

        search.search('', { selectHighlight: true });

        expect(highlightCount(myRE)).toBe(0);
        expect(myRE.editor.activeContentBlock).toBe(block);
        expect(myRE.editor.selection.anchorBlock).toBe(block);
        expect(myRE.editor.selection.focusBlock).toBe(block);
        expect(myRE.editor.selection.anchor!.offset).toBe(13);
        expect(myRE.editor.selection.focus!.offset).toBe(18);
    });
});

describe('search.find() — cursor navigation across matches', () => {
    it('wraps forward 0 -> 1 -> 2 -> 0 and backward 0 -> 2, moving the active mu-highlight', () => {
        const myRE = bootMyRE('x and x and x\n');
        placeCursorOnFirstBlock(myRE);

        const search = myRE.editor.searchModule;
        search.search('x', { selectHighlight: true });
        expect(search.matches.length).toBe(3);
        expect(search.index).toBe(0);
        expect(highlightCount(myRE)).toBe(1);
        expect(selectionCount(myRE)).toBe(2);

        search.find('next');
        expect(search.index).toBe(1);
        search.find('next');
        expect(search.index).toBe(2);
        search.find('next');
        expect(search.index).toBe(0);

        expect(highlightCount(myRE)).toBe(1);
        expect(selectionCount(myRE)).toBe(2);

        search.find('previous');
        expect(search.index).toBe(2);
        expect(highlightCount(myRE)).toBe(1);
        expect(selectionCount(myRE)).toBe(2);
    });
});

describe('search.replace() — replace all across multiple blocks', () => {
    it('replaces every occurrence of the needle in every block (replace-all flush)', async () => {
        const myRE = bootMyRE('x foo x foo end\n\n# foo here\n\n- foo\n');
        placeCursorOnFirstBlock(myRE);

        const search = myRE.editor.searchModule;
        search.search('foo');
        expect(search.matches.length).toBe(4);

        search.replace('BAR', { isSingle: false, isRegexp: false });

        // block.text writes are batched into the json state on the next rAF, so
        // wait for getMarkdown (which serializes the json state) to settle.
        await vi.waitFor(() => {
            const md = myRE.getMarkdown();
            expect(md).not.toContain('foo');
        });

        const md = myRE.getMarkdown();
        expect(md).toContain('x BAR x BAR end');
        expect(md).toContain('# BAR here');
        expect(md).toContain('- BAR');

        search.search('foo');
        expect(search.matches.length).toBe(0);
    });
});

describe('search.replace() — regexp matches keep emoji whole', () => {
    it('replaces a whole emoji matched by a negated class', async () => {
        const myRE = bootMyRE('abc\u{1F642}\n');
        placeCursorOnFirstBlock(myRE);

        const search = myRE.editor.searchModule;
        search.search('[^a-z]', { isRegexp: true });
        expect(search.matches.map(m => m.match)).toEqual(['\u{1F642}']);

        search.replace('x', { isSingle: true, isRegexp: true });

        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toBe('abcx\n');
        });
    });

    it('replaces a ZWJ sequence as one character', async () => {
        const family = '\u{1F9D1}\u200D\u{1F9D1}\u200D\u{1F9D2}\u200D\u{1F9D2}';
        const myRE = bootMyRE(`${family}z\n`);
        placeCursorOnFirstBlock(myRE);

        const search = myRE.editor.searchModule;
        search.search('.', { isRegexp: true });
        expect(search.matches.map(m => m.match)).toEqual([family, 'z']);

        search.replace('x', { isSingle: false, isRegexp: true });

        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toBe('xx\n');
        });
    });

    it('does not find a code point inside a ZWJ sequence with a literal search', () => {
        const myRE = bootMyRE('\u{1F9D1}\u200D\u{1F9D1}\u200D\u{1F9D2}\u200D\u{1F9D2}\n');
        placeCursorOnFirstBlock(myRE);

        const search = myRE.editor.searchModule;
        search.search('\u{1F9D1}');
        expect(search.matches).toHaveLength(0);
    });
});

describe('search.replace() — a capture holding a dollar sign', () => {
    it('writes back a `$$` capture unchanged', async () => {
        const myRE = bootMyRE('The shell variable $$ holds the pid.\n');
        placeCursorOnFirstBlock(myRE);

        const search = myRE.editor.searchModule;
        search.search('(\\$\\$)', { isRegexp: true });
        expect(search.matches.map(m => m.match)).toEqual(['$$']);

        search.replace('`$1`', { isSingle: true, isRegexp: true });

        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toBe('The shell variable `$$` holds the pid.\n');
        });
    });
});

describe('search.replace() — regexp capture groups', () => {
    it('expands every match with its own groups when replacing all', async () => {
        const myRE = bootMyRE('a1 b2\n\nc3\n');
        placeCursorOnFirstBlock(myRE);

        const search = myRE.editor.searchModule;
        search.search('([a-z])(\\d)', { isRegexp: true, selectHighlight: true });
        search.find('next');

        search.replace('$2$1', { isSingle: false, isRegexp: true });

        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toBe('1a 2b\n\n3c\n');
        });
    });

    it('expands only the active match when replacing one', async () => {
        const myRE = bootMyRE('a1 b2 c3\n');
        placeCursorOnFirstBlock(myRE);

        const search = myRE.editor.searchModule;
        search.search('([a-z])(\\d)', { isRegexp: true, selectHighlight: true });
        search.find('next');

        search.replace('$2$1', { isSingle: true, isRegexp: true });

        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toBe('a1 2b c3\n');
        });
    });

    it('writes nothing for a group that did not take part in the match', async () => {
        const myRE = bootMyRE('color colour\n');
        placeCursorOnFirstBlock(myRE);

        const search = myRE.editor.searchModule;
        search.search('colo(u)?r', { isRegexp: true });

        search.replace('colo$1$1r', { isSingle: false, isRegexp: true });

        await vi.waitFor(() => {
            expect(myRE.getMarkdown()).toBe('color colouur\n');
        });
    });
});
