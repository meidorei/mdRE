// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLASS_NAMES } from '../../config';
import { MyRE } from '../../myre';

const bootedMyREs: MyRE[] = [];

beforeEach(() => {
    (window as unknown as { MYRE_VERSION?: string }).MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedMyREs.length)
        bootedMyREs.pop()!.destroy();
    delete (window as unknown as { MYRE_VERSION?: string }).MYRE_VERSION;
});

function boot(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedMyREs.push(myRE);
    return myRE;
}

function rawHtmlElement(myRE: MyRE): HTMLElement {
    const el = myRE.domNode.querySelector<HTMLElement>(`.${CLASS_NAMES.MU_RAW_HTML}`);
    expect(el).not.toBeNull();
    return el!;
}

describe('inline raw HTML id (#5419)', () => {
    it.each(['v1.2', 'api/usage', 'a#b', 'note 1'])('keeps the id %j verbatim', (id) => {
        const myRE = boot(`text <a id="${id}">anchor</a> text`);
        const el = rawHtmlElement(myRE);

        expect(el.id).toBe(id);
        expect(document.getElementById(id)).toBe(el);
    });

    it('does not turn part of the id into a class', () => {
        const myRE = boot('text <a id="v1.2" class="note">anchor</a> text');
        const el = rawHtmlElement(myRE);

        expect(el.classList.contains('2')).toBe(false);
        expect(el.classList.contains('note')).toBe(true);
        expect(el.classList.contains(CLASS_NAMES.MU_INLINE_RULE)).toBe(true);
    });

    it('escapes quotes in the id instead of breaking the markup', () => {
        const myRE = boot('text <span id="a&quot;b">x</span> text');
        const el = rawHtmlElement(myRE);

        expect(el.id).toBe('a"b');
        expect(el.textContent).toBe('x');
    });
});
