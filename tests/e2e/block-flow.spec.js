import { test, expect } from './fixtures/extension.js';
import { openShadowUI } from './fixtures/shadow-ui.js';
import { setupApiMocks, injectFakeTokens } from './mocks/threads-api.js';
import { serveStubPage } from './mocks/stub-page.js';

test.describe('Block Flow', () => {
  let ui;

  test.beforeEach(async ({ context, extensionPage: page }) => {
    await injectFakeTokens(context);
    await serveStubPage(page);
    await setupApiMocks(page, 'blockSuccess');
    await page.goto('https://www.threads.com/');
    await page.waitForSelector('[data-tb-comment-id="fake_a"]');
    ui = await openShadowUI(page);
  });

  async function selectFakeA(page) {
    await ui.click('.tb-fab');
    await expect.poll(() => ui.isVisible('.tb-card')).toBe(true);
    await page.getByText('post text').first().click();
    await expect.poll(() => ui.text('.tb-card-count-num')).toBe('1');
  }

  test('blocking a selected comment sends its author to the block API', async ({
    extensionPage: page,
  }) => {
    await selectFakeA(page);
    const request = page.waitForRequest('**/api/graphql');
    await ui.click('.tb-card-block-btn');

    const variables = new URLSearchParams((await request).postData()).get('variables');
    expect(JSON.parse(variables).user_id).toBe('111');
  });

  test('panel shows queue status', async ({ extensionPage: page }) => {
    // The panel is part of the card, so only an open card shows it is hidden
    await selectFakeA(page);
    expect(await ui.isVisible('.tb-panel')).toBe(false);

    await ui.click('.tb-card-block-btn');

    await expect.poll(() => ui.isVisible('.tb-panel')).toBe(true);
    await expect.poll(() => ui.text('.tb-panel-body')).toMatch(/@fake_a.*Blocked/);
  });
});
