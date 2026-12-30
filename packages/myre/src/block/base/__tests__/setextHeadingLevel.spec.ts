// @vitest-environment happy-dom

import type { MyRE } from '../../../myre';
import type SetextHeading from '../../commonMark/setextHeading';
import type Format from '../format';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE as MyREClass } from '../../../myre';

// Typing a setext underline must produce the CommonMark level: `===` → level 1
// (h1), `---` → level 2 (h2). Regression: `_convertToSetextHeading` inverted
// the test (`/=/ ? 2 : 1`), so `===` rendered as an h2 until a source-mode
// round-trip re-parsed it.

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
    delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyREClass(host, { markdown } as ConstructorParameters<typeof MyREClass>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function convertViaUnderline(underline: string): SetextHeading {
    const myRE = bootMyRE('hello world\n');
    const content = myRE.editor.scrollPage!.firstContentInDescendant() as Format;
    content.text = `hello world\n${underline}`;
    content.checkInlineUpdate();

    return myRE.editor.scrollPage!.firstChild as unknown as SetextHeading;
}

describe('setext heading conversion uses the CommonMark level', () => {
    it('`===` underline creates a level-1 heading (h1)', () => {
        const heading = convertViaUnderline('===');

        expect(heading.blockName).toBe('setext-heading');
        expect(heading.meta.level).toBe(1);
        expect(heading.tagName).toBe('h1');
    });

    it('`---` underline creates a level-2 heading (h2)', () => {
        const heading = convertViaUnderline('---');

        expect(heading.blockName).toBe('setext-heading');
        expect(heading.meta.level).toBe(2);
        expect(heading.tagName).toBe('h2');
    });
});
