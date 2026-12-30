// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en, zhCN } from '../locales';
import { MyRE } from '../myre';

// PARITY (Phase G — G8): switching the UI language mid-session must refresh the
// inline placeholder hints (quick-insert "Type / to insert…", code-block
// language, math, front matter). Those hints are DOM attributes baked once in
// each block's constructor, so `MyRE.locale()` re-renders the block tree to
// re-apply them. Legacy muyajs achieved this via CSS custom properties;
// `@myre/core` did nothing until this fix.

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
    const myRE = new MyRE(host, {
        markdown,
        locale: en,
    } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

describe('myRE.locale() refreshes rendered hints (Phase G — G8)', () => {
    it('updates an empty paragraph\'s quick-insert hint attribute', () => {
        const myRE = bootMyRE('\n');
        const para = myRE.editor.scrollPage!.firstContentInDescendant()!;
        const before = para.domNode!.getAttribute('empty-hint');
        expect(before).toBe(en.resource['Type / to insert...']);

        myRE.locale(zhCN);

        // The block was re-rendered, so query the fresh DOM node.
        const after = myRE.editor.scrollPage!
            .firstContentInDescendant()!
            .domNode!
            .getAttribute('empty-hint');
        expect(after).toBe(zhCN.resource['Type / to insert...']);
        expect(after).not.toBe(before);
    });

    it('updates the code-block language-input hint attribute', () => {
        const myRE = bootMyRE('```\n\n```\n');
        const findLangInput = (): Element | null =>
            myRE.domNode.querySelector('[hint]');
        expect(findLangInput()?.getAttribute('hint')).toBe(
            en.resource['Input Language Identifier...'],
        );

        myRE.locale(zhCN);

        expect(findLangInput()?.getAttribute('hint')).toBe(
            zhCN.resource['Input Language Identifier...'],
        );
    });

    it('preserves the undo history across the locale refresh', async () => {
        const myRE = bootMyRE('alpha\n');
        // Seed an undo entry. The text-setter op flushes to history on the next
        // frame (JSONState._emitStateChange), so wait for the stack to grow.
        const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
        first.setCursor(5, 5, true);
        myRE.editor.activeContentBlock = first;
        first.text = 'alpha beta';
        await vi.waitFor(() => {
            expect(myRE.getHistory().stack.undo.length).toBeGreaterThan(0);
        });
        const before = myRE.getHistory();

        myRE.locale(zhCN);

        const after = myRE.getHistory();
        expect(after.stack.undo.length).toBe(before.stack.undo.length);
        // Document content is untouched by a pure language switch.
        expect(myRE.getMarkdown().trim()).toBe('alpha beta');
    });

    it('restores the caret across the locale refresh', () => {
        const myRE = bootMyRE('hello world\n');
        const block = myRE.editor.scrollPage!.firstContentInDescendant()!;
        block.setCursor(5, 5, true);

        myRE.locale(zhCN);

        const sel = myRE.editor.selection.getTextSelection();
        expect(sel).not.toBeNull();
        expect(sel!.anchor.offset).toBe(5);
        expect(sel!.anchor.block.text).toBe('hello world');
    });

    it('is a no-op-safe re-render when the tree is not yet mounted', () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const myRE = new MyRE(host, {
            markdown: 'text\n',
            locale: en,
        } as ConstructorParameters<typeof MyRE>[1]);
        bootedHosts.push(host);
        // No init() yet — scrollPage is undefined. locale() must not throw.
        expect(() => myRE.locale(zhCN)).not.toThrow();
        expect(myRE.i18n.lang).toBe('zh-CN');
    });
});
