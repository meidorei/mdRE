import { expect, test } from '../fixtures/myre';
import { editor } from '../helpers/selectors';

test('list spacing follows a structural edit, undo, redo, and reopen (#5297)', async ({ page }) => {
    await page.evaluate(() => {
        const myRE = window.myRE!;
        myRE.setContent('- a\n- c\n');
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        myRE.insertParagraph('after', 'b');
        myRE.flush();
    });
    const list = page.locator(editor.bulletList).first();
    await expect(list).not.toHaveClass(/mu-tight-list/);
    const saved = await page.evaluate(() => window.myRE!.getMarkdown());
    expect(saved).toBe('- a\n\n  b\n\n- c\n');

    await page.evaluate(() => window.myRE!.undo());
    await expect(list).toHaveClass(/mu-tight-list/);
    expect(await page.evaluate(() => window.myRE!.getMarkdown())).toBe('- a\n- c\n');
    await page.evaluate(() => window.myRE!.redo());
    await expect(list).not.toHaveClass(/mu-tight-list/);
    await page.evaluate(markdown => window.myRE!.setContent(markdown), saved);
    await expect(list).not.toHaveClass(/mu-tight-list/);
    expect(await page.evaluate(() => window.myRE!.getMarkdown())).toBe(saved);
});

test('Enter stays tight and joining items updates the whole list (#5297)', async ({ page }) => {
    await page.evaluate(() => window.myRE!.setContent('- a\n- c\n'));
    await page.locator(editor.paragraphContent).first().click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    const list = page.locator(editor.bulletList).first();
    await expect(list).toHaveClass(/mu-tight-list/);
    await page.keyboard.press('Backspace');
    await page.keyboard.type('b');
    await expect(page.locator(editor.paragraphContent).filter({ hasText: 'b' })).toHaveCount(1);
    await page.evaluate(() => window.myRE!.flush());
    await expect(list).not.toHaveClass(/mu-tight-list/);
    expect(await page.evaluate(() => window.myRE!.getMarkdown())).toContain('  b');
});

test('typing into an empty final paragraph updates spacing in a later transaction (#5297)', async ({ page }) => {
    await page.evaluate(() => {
        const myRE = window.myRE!;
        myRE.setContent('- a\n- c\n');
        myRE.editor.scrollPage!.lastContentInDescendant()!.setCursor(1, 1, true);
        myRE.insertParagraph('after');
        myRE.flush();
    });
    const list = page.locator(editor.bulletList).first();
    await expect(list).toHaveClass(/mu-tight-list/);
    await page.keyboard.type('b');
    await expect(page.locator(editor.paragraphContent).filter({ hasText: 'b' })).toHaveCount(1);
    await page.evaluate(() => window.myRE!.flush());
    await expect(list).not.toHaveClass(/mu-tight-list/);
    expect(await page.evaluate(() => window.myRE!.getMarkdown())).toBe('- a\n\n- c\n\n  b\n');
});

test('nested paragraph commands commit one complete change and undo together', async ({ page }) => {
    const changes = await page.evaluate(() => {
        const myRE = window.myRE!;
        myRE.setContent('- a\n- c\n');
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        let count = 0;
        const listener = () => count++;
        myRE.on('json-change', listener);
        myRE.transact(() => {
            myRE.insertParagraph('after', 'b');
            myRE.transact(() => myRE.insertParagraph('after', 'd'));
        });
        myRE.off('json-change', listener);
        return count;
    });
    expect(changes).toBe(1);
    await expect(page.locator(editor.bulletList)).not.toHaveClass(/mu-tight-list/);
    await page.evaluate(() => window.myRE!.undo());
    await expect(page.locator(editor.bulletList)).toHaveClass(/mu-tight-list/);
    expect(await page.evaluate(() => window.myRE!.getMarkdown())).toBe('- a\n- c\n');
});

test('a failed command restores the document and leaves the caret usable', async ({ page }) => {
    await page.evaluate(() => {
        const myRE = window.myRE!;
        myRE.setContent('- a\n- c\n');
        myRE.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        try {
            myRE.transact(() => {
                myRE.insertParagraph('after', 'b');
                throw new Error('abort test command');
            });
        }
        catch {}
    });
    await expect(page.locator(editor.bulletList)).toHaveClass(/mu-tight-list/);
    expect(await page.evaluate(() => window.myRE!.getMarkdown())).toBe('- a\n- c\n');
    await page.keyboard.type('x');
    await expect(page.locator(editor.paragraphContent).first()).toHaveText('ax');
    await page.evaluate(() => window.myRE!.flush());
    expect(await page.evaluate(() => window.myRE!.getMarkdown())).toBe('- ax\n- c\n');
});
