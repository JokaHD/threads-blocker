import { test, expect } from './fixtures/extension.js';
import { openShadowUI } from './fixtures/shadow-ui.js';
import { setupApiMocks, injectFakeTokens, injectFakeScripts } from './mocks/threads-api.js';
import { serveStubPage } from './mocks/stub-page.js';

test.describe('Extension Loading', () => {
  test('loads on threads.com and injects Shadow DOM', async ({ context, extensionPage: page }) => {
    await injectFakeTokens(context);
    await injectFakeScripts(page);
    await setupApiMocks(page);

    await page.goto('https://www.threads.com/');

    // Wait for extension to inject Shadow DOM host
    const shadowHost = await page.waitForSelector('#tb-shadow-host', {
      timeout: 10000,
      state: 'attached',
    });

    expect(shadowHost).toBeTruthy();
  });

  test('shows FAB and Card in Shadow DOM', async ({ extensionPage: page }) => {
    await serveStubPage(page);
    await page.goto('https://www.threads.com/');
    await page.waitForSelector('#tb-shadow-host', { state: 'attached' });
    const ui = await openShadowUI(page);

    await expect.poll(() => ui.isVisible('.tb-fab')).toBe(true);
    expect(await ui.isVisible('.tb-card')).toBe(false);

    await ui.click('.tb-fab');
    await expect.poll(() => ui.isVisible('.tb-card')).toBe(true);
    await expect.poll(() => ui.isVisible('.tb-fab')).toBe(false);
  });

  test('does not load on non-threads sites', async ({ context }) => {
    const page = await context.newPage();
    await page.goto('https://www.example.com/');

    // Wait a bit for any potential injection
    await page.waitForTimeout(2000);

    const shadowHost = await page.$('#tb-shadow-host');
    expect(shadowHost).toBeNull();
  });
});
