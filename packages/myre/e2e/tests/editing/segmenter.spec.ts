import { expect, test } from '../fixtures/myre';
import { getMarkdown } from '../helpers/api';

for (const fallback of [false, true]) {
    const mode = fallback ? 'without a native Intl.Segmenter' : 'with the default segmenter';
    test(`search and undo preserve complete characters ${mode}`, async ({ page }) => {
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        if (fallback) {
            // Load the real bundled polyfill before MyRE first segments text.
            await page.addInitScript(() => {
                Object.defineProperty(Intl, 'Segmenter', { configurable: true, writable: true, value: undefined });
            });
            await page.reload();
            await page.waitForFunction(() => window.myRE?.editor.scrollPage != null);
        }

        const source = 'A\u0301中👩‍💻B\n';
        const result = await page.evaluate((source) => {
            const myRE = window.myRE!;
            myRE.setContent(source);
            myRE.search('👩');
            const partial = myRE.editor.searchModule.matches.length;
            myRE.search('👩|\u0301', { isRegexp: true });
            const matches = myRE.editor.searchModule.matches.map(item => item.match);
            myRE.replace('x', { isSingle: false, isRegexp: true });
            return { partial, matches };
        }, source);

        expect(result).toEqual({ partial: 0, matches: ['A\u0301', '👩‍💻'] });
        await expect.poll(() => getMarkdown(page)).toBe('x中xB\n');
        await page.evaluate(() => window.myRE!.undo());
        await expect.poll(() => getMarkdown(page)).toBe(source);
        expect(errors).toEqual([]);
    });
}
