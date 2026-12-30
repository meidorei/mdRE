import { test as base, expect } from '@playwright/test';

/**
 * Auto-fixture: every spec gets a page that has already loaded the host,
 * waited for `myRE.init()` to finish, and confirmed window.myRE is ready.
 */
export const test = base.extend<{ myREReady: void }>({
    myREReady: [async ({ page }, use) => {
        await page.goto('/');
        await page.waitForFunction(
            () => window.myRE?.editor?.scrollPage != null,
            undefined,
            { timeout: 15_000 },
        );
        await use();
    }, { auto: true }],
});

export { expect };
