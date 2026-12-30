// @vitest-environment happy-dom

import type { TState } from '../../../state/types';
import type Format from '../format';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../../myre';

vi.mock('../../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => Promise.resolve([]),
    search: () => [],
}));

const bootedHosts: HTMLElement[] = [];

beforeEach(() => {
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
});

function bootMyRE(markdown: string, fancyLists: boolean): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown, fancyLists } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

// The block names along the last branch of the document, then its markdown,
// after typing `text` into the last paragraph of `markdown`.
function type(text: string, { fancyLists = true, markdown = 'seed\n' } = {}): [string, string] {
    const myRE = bootMyRE(markdown, fancyLists);
    const content = myRE.editor.scrollPage!.lastContentInDescendant() as Format;
    myRE.transact(() => {
        content.text = text;
        content.update();
        content.setCursor(text.length, text.length, true);
        content.checkInlineUpdate();
    });

    const names: string[] = [];
    let states: TState[] = myRE.getState();
    while (states.length) {
        const last = states[states.length - 1];
        names.push(last.name);
        states = 'children' in last && Array.isArray(last.children) ? last.children as TState[] : [];
    }

    return [names.join(' > '), myRE.getMarkdown()];
}

describe('typing a fancy-list marker', () => {
    it.each([
        ['I.  x', 'I.  x\n'],
        ['A.  x', 'A.  x\n'],
        ['a. x', 'a. x\n'],
        ['p.  5 items', 'p.  5 items\n'],
        ['i. x', 'i. x\n'],
        ['III. x', 'III. x\n'],
        ['(1) x', '(1) x\n'],
        ['(a) x', '(a) x\n'],
        ['c) x', 'c) x\n'],
        ['1) x', '1) x\n'],
        ['#. x', '#. x\n'],
        ['#) x', '#) x\n'],
        ['(#) x', '(#) x\n'],
    ])('turns `%s` into a list', (text, markdown) => {
        expect(type(text)).toEqual(['order-list > list-item > paragraph', markdown]);
    });

    it.each(['B. Russell won', 'C. elegans worms', 'V. Five', 'I. x', 'p. 5 items', 'para\n(a) x', '#.x'])('keeps `%s` as text', (text) => {
        expect(type(text)).toEqual(['paragraph', `${text}\n`]);
    });

    it('opens the list once the second space after `I.` is typed', () => {
        expect(type('I. ')[0]).toBe('paragraph');
        expect(type('I.  ')[0]).toBe('order-list > list-item > paragraph');
    });

    it('undoes the typed marker and the conversion in one step', () => {
        const myRE = bootMyRE('seed\n', true);
        const content = myRE.editor.scrollPage!.lastContentInDescendant() as Format;
        myRE.transact(() => {
            content.text = 'a. x';
            content.update();
            content.setCursor(4, 4, true);
            content.checkInlineUpdate();
        });
        expect(myRE.getMarkdown()).toBe('a. x\n');
        myRE.undo();
        expect(myRE.getMarkdown()).toBe('seed\n');
        myRE.redo();
        expect(myRE.getMarkdown()).toBe('a. x\n');
    });

    it('keeps the style for a task item', () => {
        expect(type('(b) [ ] foo')).toEqual(['task-list > task-list-item > paragraph', '(b) [ ] foo\n']);
    });

    it('nests only a list that starts at one inside a list item', () => {
        const markdown = '- one\n\n  two\n';
        expect(type('a. y', { markdown })).toEqual([
            'bullet-list > list-item > order-list > list-item > paragraph',
            '- one\n\n  a. y\n',
        ]);
        expect(type('b. y', { markdown })).toEqual(['bullet-list > list-item > paragraph', '- one\n\n  b. y\n']);
    });

    it('keeps fancy markers as text with the option off', () => {
        expect(type('I.  x', { fancyLists: false })).toEqual(['paragraph', 'I.  x\n']);
        expect(type('(a) x', { fancyLists: false })).toEqual(['paragraph', '(a) x\n']);
        expect(type('a. x', { fancyLists: false })).toEqual(['paragraph', 'a. x\n']);
        expect(type('#. x', { fancyLists: false })).toEqual(['paragraph', '#. x\n']);
        expect(type('1) x', { fancyLists: false })).toEqual(['order-list > list-item > paragraph', '1) x\n']);
    });
});
