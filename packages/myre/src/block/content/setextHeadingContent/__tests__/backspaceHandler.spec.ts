// @vitest-environment jsdom

import type { MyRE } from '../../../../myre';
import type Content from '../../../base/content';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MyRE as MyREClass } from '../../../../myre';

// #5035: Backspace at the start of a setext heading turns it into a paragraph,
// but left the key's default action running. The browser then merged the new
// paragraph into the block above and removed its element, leaving a paragraph
// in the block tree whose DOM node was detached; Enter, Enter on a bullet list
// right above it threw "Failed to execute 'insertBefore' on 'Node'".

const bootedHosts: HTMLElement[] = [];
let hadVersion = false;
let originalVersion: string | undefined;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    document.getSelection()?.removeAllRanges();
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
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

function findContent(myRE: MyRE, blockName: string): Content {
    let block: Content | null = myRE.editor.scrollPage!.firstContentInDescendant();
    while (block && block.blockName !== blockName)
        block = block.nextContentInContext() ?? null;
    if (!block)
        throw new Error(`no ${blockName} in the document`);
    return block;
}

function pressBackspace(content: Content): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
    content.domNode!.dispatchEvent(event);
    return event;
}

describe('setextHeadingContent.backspaceHandler (#5035)', () => {
    it('turns the heading into a paragraph and cancels the key\'s default action', () => {
        const myRE = bootMyRE('- one\n- two\n\nHeading\n---\n');
        const heading = findContent(myRE, 'setextheading.content');
        heading.setCursor(0, 0, true);

        const event = pressBackspace(heading);

        expect(event.defaultPrevented).toBe(true);
        myRE.editor.transactions.flush();
        expect(myRE.getMarkdown()).toBe('- one\n- two\n\nHeading\n');
        expect(myRE.editor.scrollPage!.lastChild?.blockName).toBe('paragraph');
    });

    it('leaves Backspace inside the heading text to the input handler', () => {
        const myRE = bootMyRE('Heading\n---\n');
        const heading = findContent(myRE, 'setextheading.content');
        heading.setCursor(3, 3, true);

        const event = pressBackspace(heading);

        expect(event.defaultPrevented).toBe(false);
    });
});
