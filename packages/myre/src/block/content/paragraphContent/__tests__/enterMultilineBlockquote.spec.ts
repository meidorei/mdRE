// @vitest-environment happy-dom

import type { MyRE as MyREType } from '../../../../myre';
import type Content from '../../../base/content';
import type Format from '../../../base/format';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../../../myre';

// Typing `>>>` alone on a line and pressing Enter opens a GitLab fenced
// blockquote, but only while the `multilineBlockquote` option is on.

const bootedHosts: HTMLElement[] = [];

beforeEach(() => {
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    document.getSelection()?.removeAllRanges();
});

function bootMyRE(markdown: string, multilineBlockquote: boolean): MyREType {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown, multilineBlockquote } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

function firstContent(myRE: MyREType): Content {
    return myRE.editor.scrollPage!.firstContentInDescendant() as Content;
}

function typeAndEnter(myRE: MyREType, content: Content, text: string): void {
    myRE.editor.activeContentBlock = content;
    content.text = text;
    content.update();
    content.setCursor(text.length, text.length, true);
    content.enterHandler({
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        shiftKey: false,
        key: 'Enter',
    } as unknown as KeyboardEvent);
}

function typeInto(myRE: MyREType, content: Content, text: string): void {
    myRE.editor.activeContentBlock = content;
    content.text = text;
    content.update();
    (content as unknown as Format).checkInlineUpdate();
}

function flush(): Promise<void> {
    return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

describe('enter on `>>>` — opens a fenced blockquote', () => {
    it('converts the paragraph when multilineBlockquote is on', async () => {
        const myRE = bootMyRE('', true);
        typeAndEnter(myRE, firstContent(myRE), '>>>');
        await flush();

        const states = myRE.getState();
        expect(states[0].name).toBe('block-quote');
        expect(states[0]).toMatchObject({ meta: { style: 'fenced' } });
        expect(myRE.getMarkdown()).toBe('>>>\n\n>>>\n');
    });

    it('leaves `>>>` as a plain paragraph when the option is off', async () => {
        const myRE = bootMyRE('', false);
        typeAndEnter(myRE, firstContent(myRE), '>>>');
        await flush();

        expect(myRE.getState()[0].name).toBe('paragraph');
    });
});

describe('typing a `>` run — a GitLab fence is not stolen by the blockquote rule', () => {
    it('stays a paragraph while multilineBlockquote is on', async () => {
        const myRE = bootMyRE('', true);
        typeInto(myRE, firstContent(myRE), '>>>');
        await flush();

        expect(myRE.getState()[0].name).toBe('paragraph');
    });

    it('still promotes a normal `> text` quote while the option is on', async () => {
        const myRE = bootMyRE('', true);
        typeInto(myRE, firstContent(myRE), '> quoted');
        await flush();

        expect(myRE.getState()[0].name).toBe('block-quote');
    });

    it('promotes `>>` to a nested quote while the option is off', async () => {
        const myRE = bootMyRE('', false);
        typeInto(myRE, firstContent(myRE), '>>');
        await flush();

        expect(myRE.getState()[0].name).toBe('block-quote');
    });
});
