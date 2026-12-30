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
    document.body.innerHTML = '';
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

describe('inline <br> marker', () => {
    it('collapses the literal marker while keeping a real <br> line break', () => {
        const myRE = boot('Line 1<br/>Line 2');
        const wrapper = myRE.domNode.querySelector<HTMLElement>(
            `span.${CLASS_NAMES.MU_HTML_TAG}`,
        )!;
        const marker = wrapper.querySelector<HTMLElement>(
            `span.${CLASS_NAMES.MU_HIDE}`,
        )!;

        expect(marker.textContent).toBe('<br/>');
        expect(marker.classList.contains(CLASS_NAMES.MU_OUTPUT_REMOVE)).toBe(true);
        expect(marker.querySelector('br')).toBeNull();
        expect(wrapper.querySelector('br')).not.toBeNull();
    });

    it('reveals the marker once the caret sits inside the <br> token', () => {
        const myRE = boot('Line 1<br/>Line 2');
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(7, 7, true);

        const wrapper = myRE.domNode.querySelector<HTMLElement>(
            `span.${CLASS_NAMES.MU_HTML_TAG}`,
        )!;
        const marker = wrapper.querySelector<HTMLElement>(
            `span.${CLASS_NAMES.MU_HTML_TAG}.${CLASS_NAMES.MU_OUTPUT_REMOVE}`,
        )!;

        expect(marker.textContent).toBe('<br/>');
        expect(marker.classList.contains(CLASS_NAMES.MU_HIDE)).toBe(false);
    });
});
