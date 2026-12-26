/** Two posts, their authors' user ids, and the tokens TokenProvider looks for */

const post = (username) => `
  <div data-pressable-container="true">
    <div><a href="/@${username}"><span>${username}</span></a></div>
    <div><a href="/@${username}/post/1"><time>1h</time></a></div>
    <div><span dir="auto"><span>post text</span></span></div>
  </div>`;

const STUB_PAGE = `<!doctype html><html><head>
<script type="application/json">"DTSGInitialData",[],{"token":"test-dtsg-token"} "LSD",[],{"token":"test-lsd-token"}</script>
<script type="application/json">[{"username":"fake_a","id":"111"},{"username":"fake_b","id":"222"}]</script>
</head><body><div id="barcelona-page-layout">${post('fake_a')}${post('fake_b')}</div></body></html>`;

/** Serve threads.com offline. Call before setupApiMocks, which must win. */
export async function serveStubPage(page) {
  await page.route('https://www.threads.com/**', (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: STUB_PAGE })
  );
}
