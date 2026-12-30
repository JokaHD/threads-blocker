import { threadsSiteRule, getSiteRule } from '../../src/content/site-adapter.js';
import { hashText } from '../../src/shared/keywords.js';
import { OBSERVED, setViewport, stubRect, mountThreadsLayout } from './helpers/rail-fixture.js';

describe('threadsSiteRule', () => {
  describe('match', () => {
    it('matches threads.com URLs', () => {
      expect(threadsSiteRule.match.test('https://www.threads.com/')).toBe(true);
      expect(threadsSiteRule.match.test('https://www.threads.com/@user')).toBe(true);
      expect(threadsSiteRule.match.test('https://www.threads.com/post/123')).toBe(true);
    });

    it('does not match other URLs', () => {
      expect(threadsSiteRule.match.test('https://threads.com/')).toBe(false);
      expect(threadsSiteRule.match.test('https://www.instagram.com/')).toBe(false);
    });
  });

  describe('extractUsername', () => {
    it('extracts username from valid href', () => {
      expect(threadsSiteRule.extractUsername('/@johndoe')).toBe('johndoe');
      expect(threadsSiteRule.extractUsername('/@user_123')).toBe('user_123');
      expect(threadsSiteRule.extractUsername('/@user.name')).toBe('user.name');
    });

    it('returns null for invalid href', () => {
      expect(threadsSiteRule.extractUsername('/johndoe')).toBeNull();
      expect(threadsSiteRule.extractUsername('/@')).toBeNull();
      expect(threadsSiteRule.extractUsername(null)).toBeNull();
      expect(threadsSiteRule.extractUsername('/post/123')).toBeNull();
    });
  });

  describe('post body', () => {
    let root;

    beforeEach(() => {
      root = document.createElement('div');
      root.innerHTML = `
        <div data-tb-comment-id="fake_user" id="post">
          <a href="/@fake_user">fake_user</a>
          <a href="/@fake_user/post/ABC"><time datetime="2026-11-06">2小時</time></a>
          <div><span>這是詐騙</span> <a href="/@other_user">@other_user</a>
            <a href="/search?q=%23stock">#飆股</a></div>
          <div role="button"><span>讚</span> 12</div>
          <button>翻譯</button>
          <div data-tb-comment-id="quoted_user">
            <a href="/@quoted_user/post/QQQ">1天</a>
            <span>被引用的內文</span>
          </div>
        </div>`;
      document.body.appendChild(root);
    });

    afterEach(() => root.remove());

    const post = () => root.querySelector('#post');
    const quoted = () => root.querySelector('[data-tb-comment-id="quoted_user"]');

    test('getBodyTextNodes keeps body text only', () => {
      const texts = threadsSiteRule.getBodyTextNodes(post()).map((n) => n.data.trim());
      expect(texts).toEqual(['這是詐騙', '#飆股']);
    });

    test('getBodyTextNodes treats a nested post as its own unit', () => {
      const texts = threadsSiteRule.getBodyTextNodes(quoted()).map((n) => n.data.trim());
      expect(texts).toEqual(['被引用的內文']);
    });

    test("getPostKey uses the post's own permalink", () => {
      expect(threadsSiteRule.getPostKey(post(), 'fake_user', 'x')).toBe('/@fake_user/post/ABC');
      expect(threadsSiteRule.getPostKey(quoted(), 'quoted_user', 'x')).toBe(
        '/@quoted_user/post/QQQ'
      );
    });

    test('getPostKey falls back to username + text hash', () => {
      post().querySelector('a[href="/@fake_user/post/ABC"]').remove();
      expect(threadsSiteRule.getPostKey(post(), 'fake_user', '這是詐騙')).toBe(
        `fake_user:${hashText('這是詐騙')}`
      );
    });
  });

  // Structure rebuilt from the debug probe reports (home feed + post page,
  // 2026-11-06); obfuscated classes dropped, handles faked
  describe('post body (measured Threads structure)', () => {
    let root;

    beforeEach(() => {
      root = document.createElement('div');
      root.innerHTML = `
        <div data-tb-comment-id="fake_user" id="post">
          <div><a role="link" href="/search?q=a&amp;serp_type=timely_topics"><div><div>
            <span><svg><title>精選</title></svg></span>
            <div><span dir="auto">超夯：<span>股市</span></span></div>
          </div></div></a></div>
          <div><span><div><a role="link" href="/@fake_user"><span dir="auto"><span>fake_user</span></span></a></div></span></div>
          <div><a role="link" href="/search?q=b&amp;serp_type=tags"><div><span dir="auto"><span>某話題</span></span></div></a></div>
          <div><span dir="auto"><a role="link" href="/@fake_user/post/ABC"><time><span><abbr><span>2小時</span></abbr></span></time></a></span></div>
          <div><div role="button"><svg><title>更多</title></svg></div></div>
          <div><div><div><span dir="auto">作者</span></div></div></div>
          <div><div><span dir="auto"><span>明天股市會大跌</span></span></div></div>
          <div><div><span dir="auto"><span>第二段</span></span></div></div>
          <div><span dir="auto"><div><div><span>1</span><div><span>/</span></div><span>5</span></div></div></span></div>
          <div role="button"><span dir="auto">翻譯</span></div>
          <div role="button"><div><span dir="auto"><div><span>98</span></div></span></div></div>
          <div role="none"><div><span dir="auto"><span>回覆 fake_user……</span></span></div></div>
          <div data-tb-comment-id="quoted_user" id="quoted">
            <div><a role="link" href="/@quoted_user"><span dir="auto"><span>quoted_user</span></span></a></div>
            <div><span dir="auto"><span>被引用的內文</span></span></div>
          </div>
        </div>
        <div data-tb-comment-id="fake_user" id="image-only">
          <div><a role="link" href="/@fake_user"><span dir="auto"><span>fake_user</span></span></a></div>
          <div><a role="link" href="/search?q=c&amp;serp_type=tags"><div><span dir="auto"><span>某話題</span></span></div></a></div>
          <div><span dir="auto"><div><div><span>1</span><div><span>/</span></div><span>3</span></div></div></span></div>
        </div>`;
      document.body.appendChild(root);
    });

    afterEach(() => root.remove());

    const texts = (id) =>
      threadsSiteRule.getBodyTextNodes(root.querySelector(`#${id}`)).map((n) => n.data.trim());

    test('keeps only the body: no topic chips, tags, header, counter or reply box', () => {
      expect(texts('post')).toEqual(['明天股市會大跌', '第二段']);
    });

    test('a quoted post keeps its own body', () => {
      expect(texts('quoted')).toEqual(['被引用的內文']);
    });

    test('a post without body text has no body, even with tags and a counter', () => {
      expect(texts('image-only')).toEqual([]);
    });

    test('counts which tier read each body', () => {
      const before = threadsSiteRule.getBodyTierCounts();
      texts('post');
      const plain = document.createElement('div');
      plain.setAttribute('data-tb-comment-id', 'fake_user');
      plain.innerHTML = '<span>沒有 dir 屬性的結構</span>';
      threadsSiteRule.getBodyTextNodes(plain);

      const after = threadsSiteRule.getBodyTierCounts();
      expect(after.measured - before.measured).toBe(1);
      expect(after.semantic - before.semantic).toBe(1);
    });

    test('counts posts where the measured tier finds nothing the semantic tier would', () => {
      // Drift: the body lost its span[dir=auto] wrapper, the header kept it
      const drifted = document.createElement('div');
      drifted.setAttribute('data-tb-comment-id', 'fake_user');
      drifted.innerHTML = `
        <div><a role="link" href="/@fake_user"><span dir="auto"><span>fake_user</span></span></a></div>
        <div><p>改版後的內文</p></div>`;
      const before = threadsSiteRule.getBodyTierCounts();

      expect(threadsSiteRule.getBodyTextNodes(drifted)).toEqual([]);
      expect(threadsSiteRule.getBodyTierCounts().measuredEmpty - before.measuredEmpty).toBe(1);
    });

    test("a quoted post's structure doesn't pick the outer post's tier", () => {
      const outer = document.createElement('div');
      outer.setAttribute('data-tb-comment-id', 'fake_user');
      outer.innerHTML = `
        <p>外層的內文</p>
        <div data-tb-comment-id="quoted_user"><span dir="auto"><span>被引用</span></span></div>`;
      expect(threadsSiteRule.getBodyTextNodes(outer).map((n) => n.data.trim())).toEqual([
        '外層的內文',
      ]);
    });
  });

  describe('isSupportedPath', () => {
    it('allows whitelisted paths', () => {
      expect(threadsSiteRule.isSupportedPath('/')).toBe(true);
      expect(threadsSiteRule.isSupportedPath('/@johndoe')).toBe(true);
      expect(threadsSiteRule.isSupportedPath('/@johndoe/post/ABC123')).toBe(true);
      expect(threadsSiteRule.isSupportedPath('/saved')).toBe(true);
      expect(threadsSiteRule.isSupportedPath('/following')).toBe(true);
      expect(threadsSiteRule.isSupportedPath('/ghost_posts')).toBe(true);
      expect(threadsSiteRule.isSupportedPath('/liked')).toBe(true);
    });

    it('blocks non-whitelisted paths', () => {
      expect(threadsSiteRule.isSupportedPath('/insights')).toBe(false);
      expect(threadsSiteRule.isSupportedPath('/messages')).toBe(false);
      expect(threadsSiteRule.isSupportedPath('/messages/123')).toBe(false);
      expect(threadsSiteRule.isSupportedPath('/settings/privacy')).toBe(false);
      expect(threadsSiteRule.isSupportedPath('/settings')).toBe(false);
      expect(threadsSiteRule.isSupportedPath('/activity')).toBe(false);
      expect(threadsSiteRule.isSupportedPath('/activity/replies')).toBe(false);
    });

    it('supports search page', () => {
      expect(threadsSiteRule.isSupportedPath('/search')).toBe(true);
      expect(threadsSiteRule.isSupportedPath('/search/recent')).toBe(true);
    });
  });

  describe('isMediaPath', () => {
    it('detects media lightbox paths', () => {
      expect(threadsSiteRule.isMediaPath('/@user/post/ABC/media')).toBe(true);
      expect(threadsSiteRule.isMediaPath('/post/ABC/media')).toBe(true);
    });

    it('returns false for non-media paths', () => {
      expect(threadsSiteRule.isMediaPath('/@user/post/ABC')).toBe(false);
      expect(threadsSiteRule.isMediaPath('/')).toBe(false);
    });
  });

  describe('isUIVisibleOnUrl', () => {
    it('shows UI on whitelisted paths', () => {
      expect(threadsSiteRule.isUIVisibleOnUrl('https://www.threads.com/')).toBe(true);
      expect(threadsSiteRule.isUIVisibleOnUrl('https://www.threads.com/@user')).toBe(true);
      expect(threadsSiteRule.isUIVisibleOnUrl('https://www.threads.com/@user/post/ABC')).toBe(true);
      expect(threadsSiteRule.isUIVisibleOnUrl('https://www.threads.com/liked')).toBe(true);
    });

    it('hides UI on non-whitelisted paths', () => {
      expect(threadsSiteRule.isUIVisibleOnUrl('https://www.threads.com/insights')).toBe(false);
      expect(threadsSiteRule.isUIVisibleOnUrl('https://www.threads.com/messages/abc')).toBe(false);
      expect(threadsSiteRule.isUIVisibleOnUrl('https://www.threads.com/settings/privacy')).toBe(
        false
      );
    });

    it('shows UI on search page', () => {
      expect(threadsSiteRule.isUIVisibleOnUrl('https://www.threads.com/search')).toBe(true);
      expect(threadsSiteRule.isUIVisibleOnUrl('https://www.threads.com/search/recent')).toBe(true);
    });

    it('hides UI on media lightbox even when path is whitelisted', () => {
      expect(threadsSiteRule.isUIVisibleOnUrl('https://www.threads.com/@user/post/ABC/media')).toBe(
        false
      );
    });
  });

  describe('isAvatarLink', () => {
    it('detects avatar link by Chinese text', () => {
      const link = {
        textContent: '個人檔案',
        getBoundingClientRect: () => ({ width: 60, height: 60 }),
      };
      expect(threadsSiteRule.isAvatarLink(link)).toBe(true);
    });

    it('detects avatar link by dimensions', () => {
      const link = {
        textContent: '',
        querySelector: () => null,
        getBoundingClientRect: () => ({ width: 60, height: 60 }),
      };
      expect(threadsSiteRule.isAvatarLink(link)).toBe(true);
    });

    it('detects image-only link as avatar', () => {
      const link = document.createElement('a');
      link.appendChild(document.createElement('img'));
      link.getBoundingClientRect = () => ({ width: 32, height: 32 });
      expect(threadsSiteRule.isAvatarLink(link)).toBe(true);
    });

    it('returns false for text link', () => {
      const link = {
        textContent: 'username',
        querySelector: () => null,
        getBoundingClientRect: () => ({ width: 80, height: 20 }),
      };
      expect(threadsSiteRule.isAvatarLink(link)).toBe(false);
    });
  });

  describe('isNavigationLink', () => {
    it('detects link inside nav element', () => {
      const nav = document.createElement('nav');
      const link = document.createElement('a');
      nav.appendChild(link);
      document.body.appendChild(nav);
      expect(threadsSiteRule.isNavigationLink(link)).toBe(true);
      document.body.removeChild(nav);
    });

    it('detects link inside role=navigation', () => {
      const div = document.createElement('div');
      div.setAttribute('role', 'navigation');
      const link = document.createElement('a');
      div.appendChild(link);
      document.body.appendChild(div);
      expect(threadsSiteRule.isNavigationLink(link)).toBe(true);
      document.body.removeChild(div);
    });

    it('returns false for link outside navigation', () => {
      const div = document.createElement('div');
      const link = document.createElement('a');
      div.appendChild(link);
      document.body.appendChild(div);
      expect(threadsSiteRule.isNavigationLink(link)).toBe(false);
      document.body.removeChild(div);
    });
  });

  describe('isComposeAreaLink', () => {
    it('detects link inside a textbox', () => {
      const textbox = document.createElement('div');
      textbox.setAttribute('role', 'textbox');
      const link = document.createElement('a');
      textbox.appendChild(link);
      document.body.appendChild(textbox);
      expect(threadsSiteRule.isComposeAreaLink(link)).toBe(true);
      document.body.removeChild(textbox);
    });

    it('detects link inside contenteditable', () => {
      const editable = document.createElement('div');
      editable.setAttribute('contenteditable', 'true');
      const link = document.createElement('a');
      editable.appendChild(link);
      document.body.appendChild(editable);
      expect(threadsSiteRule.isComposeAreaLink(link)).toBe(true);
      document.body.removeChild(editable);
    });

    it('returns false for link that is a sibling of a textbox', () => {
      const container = document.createElement('div');
      const link = document.createElement('a');
      const textbox = document.createElement('div');
      textbox.setAttribute('role', 'textbox');
      container.appendChild(link);
      container.appendChild(textbox);
      document.body.appendChild(container);
      expect(threadsSiteRule.isComposeAreaLink(link)).toBe(false);
      document.body.removeChild(container);
    });

    it('returns false for link in a regular comment', () => {
      const container = document.createElement('div');
      const link = document.createElement('a');
      container.appendChild(link);
      document.body.appendChild(container);
      expect(threadsSiteRule.isComposeAreaLink(link)).toBe(false);
      document.body.removeChild(container);
    });
  });

  describe('findContainer', () => {
    it('returns element with data-pressable-container', () => {
      const container = document.createElement('div');
      container.setAttribute('data-pressable-container', '');

      const parent = document.createElement('div');
      parent.appendChild(container);

      const link = document.createElement('a');
      container.appendChild(link);

      expect(threadsSiteRule.findContainer(link)).toBe(container);
    });

    it('returns element with 3+ children as fallback', () => {
      const container = document.createElement('div');
      container.appendChild(document.createElement('span'));
      container.appendChild(document.createElement('span'));
      container.appendChild(document.createElement('span'));

      const link = document.createElement('a');
      container.appendChild(link);

      expect(threadsSiteRule.findContainer(link)).toBe(container);
    });

    it('returns null if no suitable container', () => {
      const link = document.createElement('a');
      document.body.appendChild(link);

      expect(threadsSiteRule.findContainer(link)).toBeNull();

      document.body.removeChild(link);
    });

    it('never falls back to a page-wide wrapper when layout is available', () => {
      // Shape from a real report: a link close to the page root, whose only
      // ancestor with 3+ children is the 1732px page wrapper
      document.body.innerHTML = `
        <div id="page"><div>feed</div><div>rail</div>
          <div id="layer"><a href="/@carol">carol</a></div>
        </div>
      `;
      const size = (id, width) => {
        document.getElementById(id).getBoundingClientRect = () => ({ width, height: 100 });
      };
      size('page', 1732);
      size('layer', 280);
      expect(threadsSiteRule.findContainer(document.querySelector('a'))).toBeNull();
    });
  });

  // ── findUserListRows(按讚/轉發等 dialog 名單:row 沒有 <a>,username 只在文字節點) ──

  describe('isEmbeddedPost', () => {
    it('accepts a pressable or role=link card', () => {
      document.body.innerHTML = `
        <div data-pressable-container id="p"></div>
        <div role="link" id="l"></div>
      `;
      expect(threadsSiteRule.isEmbeddedPost(document.getElementById('p'))).toBe(true);
      expect(threadsSiteRule.isEmbeddedPost(document.getElementById('l'))).toBe(true);
    });

    it('rejects a heuristic (plain div) container', () => {
      document.body.innerHTML = `<div id="d"><span></span><span></span><span></span></div>`;
      expect(threadsSiteRule.isEmbeddedPost(document.getElementById('d'))).toBe(false);
    });
  });

  describe('getHostBackground', () => {
    afterEach(() => {
      document.body.style.backgroundColor = '';
    });

    it('returns the first opaque ancestor background, skipping transparent ones', () => {
      document.body.innerHTML = `
        <div style="background-color: rgb(24, 24, 24)">
          <div style="background-color: rgba(0, 0, 0, 0)"><div id="post"></div></div>
        </div>
      `;
      const post = document.getElementById('post');
      expect(threadsSiteRule.getHostBackground(post)).toBe('rgb(24, 24, 24)');
    });

    it('ignores the element’s own background', () => {
      document.body.style.backgroundColor = 'rgb(10, 10, 10)';
      document.body.innerHTML = `<div id="post" style="background-color: red"></div>`;
      const post = document.getElementById('post');
      expect(threadsSiteRule.getHostBackground(post)).toBe('rgb(10, 10, 10)');
    });

    it('returns null when nothing is opaque', () => {
      document.body.innerHTML = `<div id="post"></div>`;
      expect(threadsSiteRule.getHostBackground(document.getElementById('post'))).toBeNull();
    });
  });

  describe('findUserListRows', () => {
    // 結構照 2026-09-06 debug 實測:row = 頭像 img 區 + data-pressable-container 內容區,
    // username 是純文字 span,頭像 alt 一定包含 username 原文
    function likerRow(username, alt, displayName = 'Display Name') {
      return `
        <div class="row">
          <div><div><img alt="${alt}"></div></div>
          <div><div data-pressable-container>
            <div>
              <span><div><div><span>${username}</span></div></div></span>
              <span><time aria-label="3分鐘前"><span>3分鐘</span></time></span>
            </div>
            <span><span>${displayName}</span></span>
            <div><div role="button" tabindex="0"><div>追蹤</div></div></div>
          </div></div>
        </div>`;
    }

    function likesDialog(rowsHtml) {
      return `
        <div role="dialog">
          <div class="list">
            <div class="post-header">
              <a href="/@author"><img alt="author的大頭貼照"></a>
              <a href="/@author">author</a>
              <span>貼文內容</span>
            </div>
            ${rowsHtml}
          </div>
        </div>`;
    }

    afterEach(() => {
      document.body.innerHTML = '';
    });

    it('extracts liker usernames from a likes dialog', () => {
      document.body.innerHTML = likesDialog(
        likerRow('zq___x.y', 'zq___x.y的大頭貼照') +
          likerRow('liker_5678', 'liker_5678的大頭貼照', 'ラムネビー玉コロコロ')
      );

      const rows = threadsSiteRule.findUserListRows(document.body);
      expect(rows.map((r) => r.username)).toEqual(['zq___x.y', 'liker_5678']);
    });

    it('returns the row element (contains both avatar img and pressable) as container', () => {
      document.body.innerHTML = likesDialog(likerRow('alice_1', 'alice_1的大頭貼照'));

      const [row] = threadsSiteRule.findUserListRows(document.body);
      expect(row.container.querySelector('img[alt]')).not.toBeNull();
      expect(row.container.querySelector('[data-pressable-container]')).not.toBeNull();
      expect(row.container.className).toBe('row');
    });

    it('skips pressable rows that contain username anchors (regular comment flow)', () => {
      document.body.innerHTML = `
        <div role="dialog">
          <div data-pressable-container>
            <img alt="bob的大頭貼照">
            <a href="/@bob">bob</a>
          </div>
        </div>`;

      expect(threadsSiteRule.findUserListRows(document.body)).toEqual([]);
    });

    it('does not mistake a display name for the username (avatar alt boundary check)', () => {
      // display name "cold" 是 username "liker_5678" 的 substring,
      // 單純 alt.includes(text) 會誤中 — 必須做字元邊界檢查
      document.body.innerHTML = likesDialog(likerRow('liker_5678', 'liker_5678的大頭貼照', 'cold'));

      const rows = threadsSiteRule.findUserListRows(document.body);
      expect(rows).toHaveLength(1);
      expect(rows[0].username).toBe('liker_5678');
    });

    it('walks past a non-avatar img (e.g. media thumbnail) to the real avatar', () => {
      // pressable 內有帶 alt 的媒體縮圖:比對失敗不該讓整列被跳過,
      // 要繼續往上找到真正能驗證 username 的頭像那層
      document.body.innerHTML = likesDialog(`
        <div class="row">
          <div><div><img alt="alice_1的大頭貼照"></div></div>
          <div><div data-pressable-container>
            <span>alice_1</span>
            <img alt="媒體縮圖">
            <div role="button"><div>追蹤</div></div>
          </div></div>
        </div>`);

      const rows = threadsSiteRule.findUserListRows(document.body);
      expect(rows.map((r) => r.username)).toEqual(['alice_1']);
    });

    it('skips rows whose texts never match the avatar alt', () => {
      document.body.innerHTML = likesDialog(likerRow('someone_else', 'realuser的大頭貼照'));

      expect(threadsSiteRule.findUserListRows(document.body)).toEqual([]);
    });

    it('returns empty array when there is no dialog', () => {
      document.body.innerHTML = `<div>${likerRow('alice_1', 'alice_1的大頭貼照')}</div>`;

      expect(threadsSiteRule.findUserListRows(document.body)).toEqual([]);
    });

    it('dedups the same username within a dialog', () => {
      document.body.innerHTML = likesDialog(
        likerRow('alice_1', 'alice_1的大頭貼照') + likerRow('alice_1', 'alice_1的大頭貼照')
      );

      const rows = threadsSiteRule.findUserListRows(document.body);
      expect(rows).toHaveLength(1);
    });

    it('prefers visible rows over a hidden duplicate list (0x0 rects)', () => {
      // Threads dialog 內有一份隱藏的名單複本(rect 全 0),必須取可見那份
      document.body.innerHTML = `
        <div role="dialog">
          <div class="hidden-copy">${likerRow('alice_1', 'alice_1的大頭貼照')}</div>
          <div class="visible-copy">${likerRow('alice_1', 'alice_1的大頭貼照')}${likerRow('bob_2', 'bob_2的大頭貼照')}</div>
        </div>`;

      // jsdom rect 預設全 0 — 手動給 visible-copy 的 rows 尺寸
      document.querySelectorAll('.visible-copy .row').forEach((el) => {
        el.getBoundingClientRect = () => ({ width: 520, height: 67, top: 0, left: 0 });
      });

      const rows = threadsSiteRule.findUserListRows(document.body);
      expect(rows.map((r) => r.username).sort()).toEqual(['alice_1', 'bob_2']);
      expect(rows.every((r) => r.container.closest('.visible-copy'))).toBe(true);
    });

    it('keeps all rows when every rect is zero (test environments)', () => {
      document.body.innerHTML = likesDialog(likerRow('alice_1', 'alice_1的大頭貼照'));

      expect(threadsSiteRule.findUserListRows(document.body)).toHaveLength(1);
    });

    // ── 引用列(quote rows,2026-09-06 debug 第四輪實測) ──
    // 結構:row = 頭像欄 + pressable;pressable 內有時間戳 permalink
    // <a href="/@quoter/post/ID">,username 一樣是純文字節點;
    // 內嵌的被引用貼文(頭像 img + username 文字)也在 pressable 裡面
    function quoteRow({
      quoter,
      permalink,
      quotedAlt = null,
      quotedName = null,
      extraAnchor = null,
    }) {
      return `
        <div class="row">
          <div><div><img alt="${quoter}的大頭貼照"></div></div>
          <div data-pressable-container>
            <div>
              <span>${quoter}</span>
              <a href="${permalink}"><span>53分鐘</span></a>
              ${extraAnchor ? `<a href="${extraAnchor}"><span>2小時</span></a>` : ''}
            </div>
            <span>Display Name</span>
            <span>引用時寫的內容</span>
            ${
              quotedAlt
                ? `<div class="quote-embed">
                     <img alt="${quotedAlt}">
                     ${quotedName ? `<span>${quotedName}</span>` : ''}
                     <span>被引用的內容</span>
                   </div>`
                : ''
            }
          </div>
        </div>`;
    }

    it('extracts the quoter from a quote row via the post permalink', () => {
      document.body.innerHTML = likesDialog(
        quoteRow({ quoter: 'quoter_1234', permalink: '/@quoter_1234/post/AbCdEfGhIjK' })
      );

      const rows = threadsSiteRule.findUserListRows(document.body);
      expect(rows.map((r) => r.username)).toEqual(['quoter_1234']);
      expect(rows[0].container.className).toBe('row');
      expect(rows[0].container.querySelector('img[alt]')).not.toBeNull();
    });

    it('never extracts the quoted author embedded inside a quote row', () => {
      document.body.innerHTML = likesDialog(
        quoteRow({
          quoter: 'quoter_1234',
          permalink: '/@quoter_1234/post/AbCdEfGhIjK',
          quotedAlt: 'quoted_2000的大頭貼照',
          quotedName: 'quoted_2000',
        })
      );

      const rows = threadsSiteRule.findUserListRows(document.body);
      expect(rows.map((r) => r.username)).toEqual(['quoter_1234']);
    });

    it('mixes quote rows and anchor-less liker rows in the same dialog', () => {
      document.body.innerHTML = likesDialog(
        likerRow('alice_1', 'alice_1的大頭貼照') +
          quoteRow({ quoter: 'quoter_1234', permalink: '/@quoter_1234/post/AbCdEfGhIjK' })
      );

      const rows = threadsSiteRule.findUserListRows(document.body);
      expect(rows.map((r) => r.username).sort()).toEqual(['alice_1', 'quoter_1234']);
    });

    it('skips a row whose permalinks name two different users (ambiguous)', () => {
      document.body.innerHTML = likesDialog(
        quoteRow({
          quoter: 'quoter_1234',
          permalink: '/@quoter_1234/post/AbCdEfGhIjK',
          extraAnchor: '/@quoted_2000/post/XyZ_abc1234',
        })
      );

      expect(threadsSiteRule.findUserListRows(document.body)).toEqual([]);
    });

    it('skips a row containing an unrecognized /@ anchor shape', () => {
      document.body.innerHTML = likesDialog(
        quoteRow({ quoter: 'quoter_1234', permalink: '/@quoter_1234/followers' })
      );

      expect(threadsSiteRule.findUserListRows(document.body)).toEqual([]);
    });

    it('skips a quote row when the avatar alt does not validate the permalink owner', () => {
      // permalink 指向的人跟列上頭像對不起來 → 寧可漏標
      document.body.innerHTML = likesDialog(
        quoteRow({ quoter: 'someone_else', permalink: '/@quoter_1234/post/AbCdEfGhIjK' })
      );

      expect(threadsSiteRule.findUserListRows(document.body)).toEqual([]);
    });

    it('skips rows the isProcessed predicate claims, before extraction', () => {
      document.body.innerHTML = likesDialog(
        likerRow('alice_1', 'alice_1的大頭貼照') + likerRow('bob_2', 'bob_2的大頭貼照')
      );
      document.querySelectorAll('.row')[0].classList.add('marked');

      const rows = threadsSiteRule.findUserListRows(document.body, (row) =>
        row.classList.contains('marked')
      );
      // alice_1 被 predicate 跳過;sawProcessed 讓 0x0 的 bob_2 被當成隱藏複本丟棄
      // (真實瀏覽器中已處理過的 dialog 不該再收 0x0 rows)
      expect(rows).toEqual([]);
    });

    it('drops zero-rect rows on rescan when processed rows exist, keeps visible ones', () => {
      document.body.innerHTML = `
        <div role="dialog">
          <div class="hidden-copy">${likerRow('bob_2', 'bob_2的大頭貼照')}</div>
          <div class="visible-copy">${likerRow('alice_1', 'alice_1的大頭貼照')}${likerRow('carol_3', 'carol_3的大頭貼照')}</div>
        </div>`;
      document.querySelectorAll('.visible-copy .row').forEach((el) => {
        el.getBoundingClientRect = () => ({ width: 520, height: 67, top: 0, left: 0 });
      });
      // 模擬第二次 scan:可見的 alice_1 已標記
      document.querySelector('.visible-copy .row').classList.add('marked');

      const rows = threadsSiteRule.findUserListRows(document.body, (row) =>
        row.classList.contains('marked')
      );
      expect(rows.map((r) => r.username)).toEqual(['carol_3']);
    });
  });
});

describe('getSiteRule', () => {
  // URL is set to https://www.threads.com/@test via testEnvironmentOptions
  it('returns threadsSiteRule for threads.com (current environment)', () => {
    expect(getSiteRule()).toBe(threadsSiteRule);
  });

  // Test match regex directly for other URL scenarios
  it('match regex returns true for threads.com URLs', () => {
    expect(threadsSiteRule.match.test('https://www.threads.com/')).toBe(true);
    expect(threadsSiteRule.match.test('https://www.threads.com/@user')).toBe(true);
  });

  it('match regex returns false for other URLs', () => {
    expect(threadsSiteRule.match.test('https://www.example.com/')).toBe(false);
    expect(threadsSiteRule.match.test('https://threads.net/')).toBe(false);
  });
});

describe('threadsSiteRule right context rail', () => {
  const { VW, VH } = OBSERVED;

  beforeEach(() => setViewport());

  afterEach(() => {
    document.body.innerHTML = '';
  });

  const railRect = (el, opts = {}) =>
    stubRect(el, { left: OBSERVED.RAIL_LEFT, width: OBSERVED.RAIL_WIDTH, ...opts });

  const mountLayout = (railStyle) =>
    mountThreadsLayout({
      centerHtml: '<a class="post-link" href="/@author">author</a>',
      railHtml: `<a class="rail-link" href="/@suggested">suggested</a>
        <div data-pressable-container="true"><span class="rail-text">x</span></div>`,
      railStyle,
    }).rail;

  describe('findRightRail', () => {
    it('finds the sticky rail under #barcelona-page-layout', () => {
      const rail = mountLayout();
      expect(threadsSiteRule.findRightRail()).toBe(rail);
    });

    it("skips a previous route's hidden layout kept in the DOM", () => {
      // Inserted first and first in tree order: getElementById returns it
      const stale = document.createElement('div');
      stale.id = 'barcelona-page-layout';
      stale.innerHTML = '<div style="position: sticky"></div>';
      document.body.innerHTML = '';
      document.body.appendChild(stale);
      const { rail } = mountThreadsLayout({ append: true });
      expect(threadsSiteRule.findRightRail()).toBe(rail);
    });

    it('prefers a semantic aside / complementary landmark', () => {
      mountLayout();
      const aside = document.createElement('div');
      aside.setAttribute('role', 'complementary');
      aside.style.position = 'fixed';
      railRect(aside, { left: 1400 });
      document.body.appendChild(aside);
      expect(threadsSiteRule.findRightRail()).toBe(aside);
    });

    it('falls back to an elementsFromPoint probe when the layout id is gone', () => {
      document.body.innerHTML = `
        <div class="renamed">
          <div class="rail" style="position: sticky"><span class="hit">x</span></div>
        </div>`;
      const rail = document.querySelector('.rail');
      railRect(rail);
      document.elementsFromPoint = jest.fn(() => [document.querySelector('.hit')]);
      try {
        expect(threadsSiteRule.findRightRail()).toBe(rail);
        expect(document.elementsFromPoint).toHaveBeenCalledWith(VW - 40, VH / 2);
      } finally {
        delete document.elementsFromPoint;
      }
    });

    it('rejects a non-sticky column', () => {
      mountLayout('position: relative');
      expect(threadsSiteRule.findRightRail()).toBeNull();
    });

    it('rejects a column left of the right side of the viewport', () => {
      const rail = mountLayout();
      railRect(rail, { left: 500 });
      expect(threadsSiteRule.findRightRail()).toBeNull();
    });

    it('rejects a collapsed rail', () => {
      const rail = mountLayout();
      railRect(rail, { width: 0 });
      expect(threadsSiteRule.findRightRail()).toBeNull();
    });

    it('returns null in rect-less environments', () => {
      document.body.innerHTML =
        '<div id="barcelona-page-layout"><div style="position: sticky"></div></div>';
      expect(threadsSiteRule.findRightRail()).toBeNull();
    });
  });

  describe('getContentRight', () => {
    function pressable(parent, { left, width }) {
      const el = document.createElement('div');
      el.setAttribute('data-pressable-container', 'true');
      parent.appendChild(el);
      return stubRect(el, { left, width, height: 100 });
    }

    it('takes the widest post right edge outside the rail and nav', () => {
      const rail = mountLayout();
      const center = document.querySelector('.center');
      pressable(center, { left: 519, width: 638 }); // post → 1157
      pressable(center, { left: 560, width: 500 }); // quoted embed → 1060
      pressable(rail, { left: 1430, width: 280 }); // rail item, ignored
      const nav = document.createElement('nav');
      document.body.appendChild(nav);
      pressable(nav, { left: 0, width: 1300 }); // nav item, ignored

      expect(threadsSiteRule.getContentRight(rail)).toBe(1157);
    });

    it('returns null before any post is laid out', () => {
      const rail = mountLayout();
      pressable(document.querySelector('.center'), { left: 0, width: 0 });
      expect(threadsSiteRule.getContentRight(rail)).toBeNull();
    });
  });
});
