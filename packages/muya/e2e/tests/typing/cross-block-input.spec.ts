import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/muya';
import { getMarkdown } from '../helpers/api';
import { loadMarkdown } from '../helpers/keyboard';
import { editor } from '../helpers/selectors';
import { expectTreeMatchesJson } from '../helpers/tree';

const source = 'Hello world\n\nmiddle\n\nFoo bar\n';

async function selectRange(page: Page, backwards: boolean) {
    await loadMarkdown(page, source);
    await page.locator(editor.paragraph).first().click();
    const selection = await page.evaluate(({ selector, backwards }) => {
        const paragraphs = document.querySelectorAll(selector);
        const first = document.createTreeWalker(paragraphs[0], NodeFilter.SHOW_TEXT).nextNode()!;
        const last = document.createTreeWalker(paragraphs[2], NodeFilter.SHOW_TEXT).nextNode()!;
        const range = document.getSelection()!;
        if (backwards)
            range.setBaseAndExtent(last, 3, first, 6);
        else
            range.setBaseAndExtent(first, 6, last, 3);
        document.dispatchEvent(new Event('selectionchange'));
        return window.muya!.getSelectionState();
    }, { selector: editor.paragraphContent, backwards });
    expect(selection).not.toBeNull();
    expect(await page.evaluate(() => window.getSelection()?.toString())).toContain('middle');
    return selection;
}

async function checkHistory(
    page: Page,
    selection: Awaited<ReturnType<typeof selectRange>>,
    before: string,
    result: string,
) {
    expect(await getMarkdown(page)).toBe(result);
    await expectTreeMatchesJson(page);
    await page.evaluate(() => window.muya!.undo());
    expect(await getMarkdown(page)).toBe(before);
    expect(await page.evaluate(() => window.muya!.getSelectionState())).toEqual(selection);
    await expectTreeMatchesJson(page);
    await page.evaluate(() => window.muya!.redo());
    expect(await getMarkdown(page)).toBe(result);
    await expectTreeMatchesJson(page);
}

for (const backwards of [false, true]) {
    test.describe(`typing across blocks (${backwards ? 'backward' : 'forward'})`, () => {
        test('replaces the range in one undo step when a key produces text', async ({ page }) => {
            const selection = await selectRange(page, backwards);
            await page.keyboard.press('x');
            await checkHistory(page, selection, source, 'Hello x bar\n');
        });

        for (const commit of [true, false]) {
            test(`keeps the original range until IME ${commit ? 'commit' : 'cancellation'}`, async ({ page, browserName }) => {
                test.skip(browserName !== 'chromium', 'Requires native composition through CDP');
                const selection = await selectRange(page, backwards);
                const cdp = await page.context().newCDPSession(page);
                for (const text of ['ni', 'nihao']) {
                    await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
                    expect(await getMarkdown(page)).toBe(source);
                    await expect(page.locator(editor.paragraphContent).first()).toContainText(text);
                }
                if (commit) {
                    await cdp.send('Input.insertText', { text: '你好' });
                    await checkHistory(page, selection, source, 'Hello 你好 bar\n');
                }
                else {
                    await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
                    expect(await getMarkdown(page)).toBe(source);
                    expect(await page.evaluate(() => window.muya!.getSelectionState())).toEqual(selection);
                    await expect(page.locator(editor.paragraphContent).first()).toHaveText('Hello world');
                    await expectTreeMatchesJson(page);
                }
                await cdp.detach();
            });
        }
    });
}

for (const [name, markdown, expected] of [
    ['all paragraphs', 'one\n\ntwo\n', '你好\n'],
    ['two list items', '- one\n- two\n- rest\n', '- o你好o\n- rest\n'],
    ['a quote and a paragraph', '> one\n\ntwo\n\nrest\n', '> o你好o\n\nrest\n'],
    // The two CJK characters each occupy two columns in exported tables.
    ['two table cells', '| A | B |\n| --- | --- |\n| one | two |\n', '| A      | B   |\n| ------ | --- |\n| o你好o |     |\n'],
    ['a formatted paragraph', '**one**\n\n**two**\n', '**o你好o**\n'],
] as const) {
    test(`commits a composition across ${name} with one history entry`, async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'Requires native composition through CDP');
        await loadMarkdown(page, markdown);
        const before = await getMarkdown(page);
        const selection = await page.evaluate((all) => {
            const muya = window.muya!;
            muya.focus();
            const walker = document.createTreeWalker(muya.domNode, NodeFilter.SHOW_TEXT);
            let start: Node | undefined;
            let end: Node | undefined;
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                if (node.nodeValue === 'one')
                    start = node;
                if (node.nodeValue === 'two')
                    end = node;
            }
            if (!start || !end)
                throw new Error('Missing test text');
            document.getSelection()!.setBaseAndExtent(start, all ? 0 : 1, end, all ? 3 : 2);
            document.dispatchEvent(new Event('selectionchange'));
            return muya.getSelectionState();
        }, name === 'all paragraphs');
        expect(selection).not.toBeNull();
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Input.imeSetComposition', { text: 'nihao', selectionStart: 5, selectionEnd: 5 });
        expect(await getMarkdown(page)).toBe(before);
        await cdp.send('Input.insertText', { text: '你好' });
        await cdp.detach();
        await checkHistory(page, selection, before, expected);
    });
}

for (const action of ['open', 'replace', 'render', 'read-only'] as const) {
    test(`abandons a pending cross-block composition on ${action} even without compositionend`, async ({ page }) => {
        await selectRange(page, false);
        const result = await page.evaluate((action) => {
            const muya = window.muya!;
            const root = muya.domNode;
            // A host can discard the composing DOM before Chromium sends its
            // final event. No editing commands should be trapped afterwards.
            root.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
            const composing = muya.editor.isComposing;
            if (action === 'open')
                muya.setContent('other');
            else if (action === 'replace')
                muya.replaceContent('other');
            else if (action === 'render')
                muya.setOptions({}, true);
            else {
                muya.setReadOnly(true);
                muya.setReadOnly(false);
            }
            return [composing, muya.editor.isComposing];
        }, action);
        expect(result).toEqual([true, false]);
        await page.locator(editor.paragraph).first().click();
        await page.keyboard.press('Home');
        await page.keyboard.press('x');
        expect(await getMarkdown(page)).toBe('x' + (action === 'open' || action === 'replace' ? 'other\n' : source));
        await expectTreeMatchesJson(page);
    });
}
