// @vitest-environment happy-dom

import type Content from '../block/base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as locales from '../locales';
import { MyRE } from '../myre';

const { en, zhCN } = locales;

// REGRESSION GUARD — #4424 / #4427 (Phase-G migration crash).
//
// Typing `#` (then a space) to create an ATX heading converts the paragraph to
// an AtxHeading block, which appends a `HeadingCopyLink` attachment. That
// attachment's constructor calls
// `myRE.i18n.t('Copy anchor link to this heading')`.
//
// Two independent migration bugs converged on that single call:
//   1. `I18n.t` fell through to `resources.en[key]`, but the constructor only
//      stores `{ [name]: resource }`. Under a NON-`en` locale `resources.en`
//      is `undefined`, so a missing key threw `Cannot read properties of
//      undefined` instead of falling back to the raw key.
//   2. The `'Copy anchor link to this heading'` key was never added to the
//      locale resources, so every locale (en included) hit that fall-through —
//      crashing under a non-en locale and showing the raw key under en.
//
// Both were fixed in #4424 (optional-chain the fallback + add the key to all
// locales) but NO automated test booted MyRE under a non-en locale and hit the
// HeadingCopyLink `i18n.t` path. These tests pin both halves: (a) creating a
// heading under zh-CN via the real input path must not throw and must render
// the affordance with the translated label, and (b) `I18n.t` must stay
// crash-safe for a key missing from a non-en locale — guarding the
// optional-chaining fix directly, so a regression there is caught even if the
// locale key were re-supplied.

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
    // Drop any document-global Selection so a stale Range can't point into a
    // removed host node and break a later test's setCursor.
    window.getSelection()?.removeAllRanges();
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string, locale: typeof en): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, {
        markdown,
        locale,
    } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

const COPY_LINK_SELECTOR
    = '.ag-copy-header-link, .mu-copy-header-link, [class*="copy-header-link"]';

// Drive the real "type `# x`" input path: write the text into the active
// content block's contenteditable node, place the caret, and run the block's
// `inputHandler` the way a keystroke does. `inputHandler` reads the DOM text
// and runs `_convertIfNeeded`, which converts the paragraph to an ATX heading —
// the exact path that builds HeadingCopyLink and calls `i18n.t`. (We invoke
// `inputHandler` directly because happy-dom does not deliver a dispatched
// `input` event to the engine's listener.) The conversion's state flush lands
// on the next animation frame, so callers await `flush()` before asserting on
// `getState()`.
function typeHeading(myRE: MyRE, raw: string): void {
    const content = myRE.editor.scrollPage!.firstContentInDescendant() as Content;
    myRE.editor.activeContentBlock = content;
    content.domNode!.textContent = raw;
    content.setCursor(raw.length, raw.length);
    content.inputHandler(
        new InputEvent('input', { bubbles: true, inputType: 'insertText' }),
    );
}

function flush(): Promise<void> {
    return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

function copyLinkAffordance(myRE: MyRE): HTMLElement | null {
    return myRE.domNode.querySelector<HTMLElement>(COPY_LINK_SELECTOR);
}

describe('typing `#` to create a heading under a non-en locale (#4424 / #4427)', () => {
    it('does not throw when converting a paragraph to an ATX heading under zh-CN', async () => {
        const myRE = bootMyRE('\n', zhCN);

        expect(() => typeHeading(myRE, '# Heading')).not.toThrow();

        // The conversion actually happened — otherwise the i18n path that used
        // to crash would never have run.
        await flush();
        expect(myRE.getState()[0].name).toBe('atx-heading');
    });

    it('renders the copy-anchor affordance with the zh-CN translated label', async () => {
        const myRE = bootMyRE('\n', zhCN);
        typeHeading(myRE, '# Heading');
        // The conversion (and its HeadingCopyLink attachment render) flushes on
        // the next animation frame; await it before querying the affordance.
        await flush();

        const affordance = copyLinkAffordance(myRE);
        expect(affordance).toBeTruthy();

        const expected = zhCN.resource['Copy anchor link to this heading'];
        // The label is a real translation — not the raw-key fall-through that
        // the pre-#4424 missing locale key would have produced.
        expect(expected).not.toBe('Copy anchor link to this heading');
        expect(affordance!.getAttribute('aria-label')).toBe(expected);
        expect(affordance!.getAttribute('title')).toBe(expected);
    });

    it('resolves the affordance label per-locale (en vs zh-CN) for the same heading', async () => {
        const enMyRE = bootMyRE('\n', en);
        typeHeading(enMyRE, '# Heading');
        await flush();
        const enLabel = copyLinkAffordance(enMyRE)!.getAttribute('aria-label');

        const zhMyRE = bootMyRE('\n', zhCN);
        typeHeading(zhMyRE, '# Heading');
        await flush();
        const zhLabel = copyLinkAffordance(zhMyRE)!.getAttribute('aria-label');

        expect(enLabel).toBe(en.resource['Copy anchor link to this heading']);
        expect(zhLabel).toBe(zhCN.resource['Copy anchor link to this heading']);
        expect(enLabel).not.toBe(zhLabel);
    });

    it('still emits heading-copy-link when the zh-CN affordance is activated', async () => {
        const myRE = bootMyRE('\n', zhCN);
        typeHeading(myRE, '# Heading');
        // The affordance only exists after the conversion flush; await it before
        // dispatching the click.
        await flush();

        const handler = vi.fn();
        myRE.on('heading-copy-link', handler);
        copyLinkAffordance(myRE)!.dispatchEvent(
            new MouseEvent('click', { bubbles: true, cancelable: true }),
        );

        expect(handler).toHaveBeenCalledTimes(1);
        expect(handler.mock.calls[0]?.[0]?.key).toBeTruthy();
    });

    it('i18n.t stays crash-safe and falls back to the raw key for a key missing from a non-en locale', () => {
        // Guards the optional-chaining fix in I18n.t directly: under a non-en
        // locale `resources.en` is undefined, so a missing key must fall back
        // to the raw key instead of throwing.
        const myRE = bootMyRE('\n', zhCN);
        const missingKey = '__definitely_not_a_real_i18n_key__';
        expect(() => myRE.i18n.t(missingKey)).not.toThrow();
        expect(myRE.i18n.t(missingKey)).toBe(missingKey);
    });

    it('every shipped locale defines the heading copy-anchor key (no raw-key fall-through)', async () => {
        // The crash's second half was the missing locale key. Lock it in for
        // every shipped locale so a future locale addition can't silently
        // reintroduce the raw-key fall-through (and, under a non-en locale, the
        // crash before the optional-chaining guard). This is the whole point of
        // the guard — typing `#` must not crash under ANY shipped locale — so
        // exercise the real conversion path for every one of them.
        for (const locale of Object.values(locales)) {
            const myRE = bootMyRE('\n', locale);
            typeHeading(myRE, '# Heading');
            // The HeadingCopyLink attachment renders on the next frame.
            await flush();
            const label = copyLinkAffordance(myRE)!.getAttribute('aria-label');
            expect(label).toBe(locale.resource['Copy anchor link to this heading']);
        }
    });
});
