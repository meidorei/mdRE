// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MyRE } from '../../../myre';
import { ParagraphFrontMenu } from '../index';

const bootedHosts: HTMLElement[] = [];

beforeEach(() => {
    window.MYRE_VERSION = 'test';
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
});

function turnFirstBlockInto(markdown: string, label: string): string {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, { markdown, fancyLists: true } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);

    const menu = new ParagraphFrontMenu(myRE);
    const block = myRE.editor.scrollPage!.firstChild;
    myRE.eventCenter.emit('myre-front-menu', { reference: myRE.domNode, block });
    const event = new Event('click');
    menu.selectItem(event, { label });
    myRE.flush();

    return myRE.getMarkdown();
}

describe('paragraph front menu: turning an ordered list into another list', () => {
    it('keeps the fancy-list style and delimiter', () => {
        expect(turnFirstBlockInto('(a) [ ] x\n(b) [x] y\n', 'order-list')).toBe('(a) x\n(b) y\n');
    });
});
