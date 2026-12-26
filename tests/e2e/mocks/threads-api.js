export const mockResponses = {
  blockSuccess: {
    data: {
      user_block: {
        user: { id: '12345' },
        success: true,
      },
    },
  },

  blockRateLimit: {
    errors: [
      {
        message: 'Rate limited',
        severity: 'ERROR',
        code: 1545012,
      },
    ],
  },

  // Real throttle response captured from threads.com (HTTP 200)
  blockGraphqlRateLimit: {
    errors: [{ message: 'Rate limit exceeded', severity: 'CRITICAL', code: 1675004 }],
    extensions: { is_final: true },
  },

  unblockSuccess: {
    data: {
      user_unblock: {
        user: { id: '12345' },
        success: true,
      },
    },
  },

  networkError: null,
};

// The patterns TokenProvider looks for in script text
export const FAKE_TOKENS =
  '"DTSGInitialData",[],{"token":"test-dtsg-token"} "LSD",[],{"token":"test-lsd-token"}';

export async function setupApiMocks(page, scenario = 'blockSuccess') {
  await page.route('**/api/graphql', async (route) => {
    const response = mockResponses[scenario];

    if (response === null) {
      await route.abort('failed');
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(response),
    });
  });
}

export async function injectFakeTokens(context) {
  await context.addCookies([
    {
      name: 'csrftoken',
      value: 'test-csrf-token',
      domain: '.threads.com',
      path: '/',
    },
  ]);
}

export async function injectFakeScripts(page) {
  await page.addInitScript((tokens) => {
    const script = document.createElement('script');
    script.textContent = tokens;
    script.setAttribute('data-testid', 'fake-tokens');
    document.head.appendChild(script);
  }, FAKE_TOKENS);
}
