/**
 * @jest-environment jsdom
 */

import { KeywordManager } from '../../src/content/ui/keyword-manager.js';

function installChrome(initial = {}) {
  const data = { ...initial };
  const listeners = [];
  global.chrome = {
    storage: {
      local: {
        get: jest.fn(async (keys) =>
          Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]]))
        ),
        set: jest.fn(async (items) => {
          const changes = {};
          for (const [k, v] of Object.entries(items)) {
            changes[k] = { oldValue: data[k], newValue: v };
            data[k] = v;
          }
          listeners.forEach((cb) => cb(changes, 'local'));
        }),
      },
      onChanged: {
        addListener: jest.fn((cb) => listeners.push(cb)),
        removeListener: jest.fn((cb) => listeners.splice(listeners.indexOf(cb), 1)),
      },
    },
  };
  return data;
}

const KEYWORDS = [
  { id: 'k1', text: '詐騙', enabled: true, createdAt: 1 },
  { id: 'k2', text: '加賴', enabled: true, createdAt: 2 },
  { id: 'k3', text: 'line', enabled: false, createdAt: 3 },
];
const STATS = {
  since: new Date('2026-11-06T00:00:00').getTime(),
  perKeyword: {
    k1: { hits: 143, blocked: 38 },
    k2: { hits: 96, blocked: 51 },
    k3: { hits: 6, blocked: 2 },
  },
  posts: {},
};

describe('KeywordManager', () => {
  let root;
  let manager;
  let ids;

  const rows = () => [...root.querySelectorAll('#km-rows tr')];
  const cells = (tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.trim());
  const submit = (text) => {
    root.querySelector('#km-input').value = text;
    root
      .querySelector('#km-add-form')
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  async function mount(initial) {
    const data = installChrome(initial);
    root = document.createElement('main');
    document.body.appendChild(root);
    let n = 0;
    ids = () => `new${++n}`;
    manager = new KeywordManager(root, { newId: () => ids() });
    await manager.init();
    return data;
  }

  afterEach(() => {
    manager.destroy();
    root.remove();
    jest.useRealTimers();
  });

  test('lists keywords by posts seen, with counts and block rate', async () => {
    await mount({ keywords: KEYWORDS, keywordStats: STATS });

    expect(rows().map(cells)).toEqual([
      ['', '詐騙', '143', '38', '27%', '✕'],
      ['', '加賴', '96', '51', '53%', '✕'],
      ['', 'line', '6', '2', '—', '✕'],
    ]);
    expect(rows()[2].classList.contains('km-row--off')).toBe(true);
    expect(root.querySelector('#km-foot').textContent).toContain('2026/11/6');
    // Users must be able to see in the product that authors are recorded
    expect(root.querySelector('#km-foot').textContent).toContain('會記錄命中貼文的作者帳號');
  });

  test('ignores edits until the stored list has loaded', async () => {
    const data = installChrome({ keywords: KEYWORDS });
    let answer;
    const realGet = chrome.storage.local.get;
    chrome.storage.local.get = jest.fn(
      (keys) => new Promise((r) => (answer = () => r(realGet(keys))))
    );
    root = document.createElement('main');
    document.body.appendChild(root);
    manager = new KeywordManager(root, { newId: () => 'early' });
    const loading = manager.init();

    // The overlay focuses the input at once: a submit can beat storage
    submit('太早');
    root.querySelector('#km-global-switch').click();
    expect(chrome.storage.local.set).not.toHaveBeenCalled();

    answer();
    await loading;
    expect(data.keywords).toEqual(KEYWORDS);
    submit('之後');
    await settle();
    expect(data.keywords.map((k) => k.text)).toEqual(['詐騙', '加賴', 'line', '之後']);
  });

  test('shows an empty state without keywords', async () => {
    await mount({});
    expect(root.querySelector('#km-empty').hidden).toBe(false);
    expect(rows()).toHaveLength(0);
  });

  test('adds a keyword on top and clears the input', async () => {
    const data = await mount({ keywords: KEYWORDS, keywordStats: STATS });

    submit('  飆股 ');
    await settle();

    expect(data.keywords.at(-1)).toMatchObject({ id: 'new1', text: '飆股', enabled: true });
    expect(cells(rows()[0])[1]).toBe('飆股');
    expect(root.querySelector('#km-input').value).toBe('');
    expect(root.querySelector('#km-error').hidden).toBe(true);
  });

  test('rejects a duplicate, case-insensitively', async () => {
    await mount({ keywords: KEYWORDS });

    submit('LINE');
    await settle();

    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    const error = root.querySelector('#km-error');
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe('「LINE」已在清單中');
  });

  test('rejects empty and too long input', async () => {
    await mount({});

    submit('   ');
    expect(root.querySelector('#km-error').textContent).toBe('請輸入關鍵字');

    submit('a'.repeat(31));
    expect(root.querySelector('#km-error').textContent).toBe('關鍵字最多 30 字');
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  test('toggles a single keyword', async () => {
    const data = await mount({ keywords: KEYWORDS });

    rows()[0].querySelector('[data-action="toggle"]').click();
    await settle();

    expect(data.keywords.find((k) => k.id === 'k1').enabled).toBe(false);
    const row = root.querySelector('tr[data-id="k1"]');
    expect(row.classList.contains('km-row--off')).toBe(true);
    expect(row.querySelector('[data-action="toggle"]').getAttribute('aria-checked')).toBe('false');
  });

  test('deletes only on the second click', async () => {
    const data = await mount({ keywords: KEYWORDS });
    const del = () => root.querySelector('tr[data-id="k2"] [data-action="delete"]');

    del().click();
    expect(del().textContent).toBe('刪除？');
    expect(chrome.storage.local.set).not.toHaveBeenCalled();

    del().click();
    await settle();

    expect(data.keywords.map((k) => k.id)).toEqual(['k1', 'k3']);
    expect(root.querySelector('tr[data-id="k2"]')).toBeNull();
  });

  test('keeps focus on the row button across re-renders', async () => {
    await mount({ keywords: KEYWORDS });
    const button = (id, action) =>
      root.querySelector(`tr[data-id="${id}"] [data-action="${action}"]`);

    button('k1', 'toggle').focus();
    button('k1', 'toggle').click();
    await settle();
    expect(document.activeElement).toBe(button('k1', 'toggle'));

    // Two-step delete works from the keyboard: the confirm button has focus
    button('k2', 'delete').focus();
    button('k2', 'delete').click();
    expect(document.activeElement).toBe(button('k2', 'delete'));
    button('k2', 'delete').click();
    await settle();
    // Its row is gone: focus falls back to the input, not <body>
    expect(document.activeElement).toBe(root.querySelector('#km-input'));
  });

  test('the delete confirmation reverts after 3 seconds', async () => {
    await mount({ keywords: KEYWORDS });
    jest.useFakeTimers();
    const del = () => root.querySelector('tr[data-id="k2"] [data-action="delete"]');

    del().click();
    jest.advanceTimersByTime(3000);

    expect(del().textContent).toBe('✕');
  });

  test('the global switch writes the setting', async () => {
    const data = await mount({ keywords: KEYWORDS });
    const sw = root.querySelector('#km-global-switch');
    expect(sw.getAttribute('aria-checked')).toBe('true');

    sw.click();
    await settle();

    expect(data.keywordHighlightEnabled).toBe(false);
    expect(sw.getAttribute('aria-checked')).toBe('false');
  });

  test('a destroy before storage answers leaves no listener behind', async () => {
    installChrome({});
    root = document.createElement('main');
    document.body.appendChild(root);
    manager = new KeywordManager(root);

    const pending = manager.init();
    manager.destroy();
    await pending;

    expect(chrome.storage.onChanged.addListener).not.toHaveBeenCalled();
  });

  test('re-renders on changes made elsewhere', async () => {
    await mount({ keywords: KEYWORDS, keywordStats: STATS });

    await chrome.storage.local.set({
      keywordStats: {
        ...STATS,
        perKeyword: { ...STATS.perKeyword, k3: { hits: 500, blocked: 100 } },
      },
    });

    expect(cells(rows()[0])).toEqual(['', 'line', '500', '100', '20%', '✕']);
  });

  describe('export and import', () => {
    const status = () => root.querySelector('#km-transfer-status').textContent;
    const exportBtn = () => root.querySelector('#km-export');
    const texts = () => rows().map((tr) => tr.querySelector('.km-kw').textContent);
    const fileOf = (keywords) =>
      JSON.stringify({ format: 'threads-blocker-keywords', version: 1, keywords });

    async function pick(file) {
      const input = root.querySelector('#km-file');
      Object.defineProperty(input, 'files', { configurable: true, value: file ? [file] : [] });
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
    }
    const pickText = (text) => pick({ size: text.length, text: async () => text });

    test('export downloads the list as a dated JSON file', async () => {
      await mount({ keywords: KEYWORDS });
      let blob;
      let link;
      URL.createObjectURL = jest.fn((b) => ((blob = b), 'blob:x'));
      URL.revokeObjectURL = jest.fn();
      const click = jest
        .spyOn(window.HTMLAnchorElement.prototype, 'click')
        .mockImplementation(function () {
          link = this;
        });
      jest.useFakeTimers();

      exportBtn().click();
      expect(link.download).toMatch(/^threads-blocker-keywords-\d{4}-\d{2}-\d{2}\.json$/);
      expect(blob.type).toBe('application/json');
      jest.runAllTimers();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x');

      click.mockRestore();
      delete URL.createObjectURL;
      delete URL.revokeObjectURL;
    });

    test('export is off while the list is empty, import is not', async () => {
      await mount({});
      expect(exportBtn().disabled).toBe(true);
      expect(root.querySelector('#km-import').disabled).toBe(false);
      submit('新的');
      expect(exportBtn().disabled).toBe(false);
    });

    test('import merges in one write, puts new keywords on top and reports', async () => {
      const data = await mount({ keywords: KEYWORDS, keywordStats: STATS });
      await pickText(
        fileOf([
          { text: '甲', enabled: false },
          { text: 'LINE', enabled: true },
          { text: '乙', enabled: true },
          { text: 'x'.repeat(31), enabled: true },
        ])
      );

      expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
      expect(data.keywords.slice(0, 3)).toEqual(KEYWORDS);
      expect(data.keywords[3]).toMatchObject({ text: '甲', enabled: false });
      expect(texts()).toEqual(['甲', '乙', '詐騙', '加賴', 'line']);
      expect(status()).toBe('新增 2 個，略過 2 個（重複 1、過長 1）');
    });

    test('nothing new leaves storage alone', async () => {
      await mount({ keywords: KEYWORDS });
      await pickText(fileOf([{ text: 'line', enabled: true }]));
      expect(status()).toBe('沒有新增，略過 1 個（重複 1）');
      await pickText(fileOf([]));
      expect(status()).toBe('檔案裡沒有關鍵字');
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });

    test('a bad, newer, oversized or unreadable file changes nothing', async () => {
      const data = await mount({ keywords: KEYWORDS });
      await pickText('nope');
      expect(status()).toContain('不是');
      await pickText('{"format":"threads-blocker-keywords","version":2,"keywords":[]}');
      expect(status()).toContain('較新');
      const text = jest.fn();
      await pick({ size: 5_000_000, text });
      expect(text).not.toHaveBeenCalled();
      expect(status()).toContain('不是');
      await pick({ size: 1, text: async () => Promise.reject(new Error('gone')) });
      expect(status()).toContain('無法讀取');
      await pick(null);

      expect(data.keywords).toBe(KEYWORDS);
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });

    test('a failed save is reported and the list goes back', async () => {
      await mount({ keywords: KEYWORDS });
      chrome.storage.local.set.mockRejectedValueOnce(new Error('quota'));
      await pickText(fileOf([{ text: '甲' }]));
      expect(status()).toContain('匯入失敗');
      expect(texts()).not.toContain('甲');
    });

    test('keeps a keyword another tab added while the file was read', async () => {
      const data = await mount({ keywords: KEYWORDS });
      let answer;
      await pick({ size: 1, text: () => new Promise((r) => (answer = r)) });
      const other = { id: 'o', text: '別頁', enabled: true, createdAt: 9 };
      await chrome.storage.local.set({ keywords: [...KEYWORDS, other] });
      answer(fileOf([{ text: '甲' }]));
      await settle();
      expect(data.keywords.map((k) => k.text)).toEqual(['詐騙', '加賴', 'line', '別頁', '甲']);
    });

    test('closing the manager while the file is read drops the import', async () => {
      await mount({ keywords: KEYWORDS });
      let answer;
      await pick({ size: 1, text: () => new Promise((r) => (answer = r)) });
      manager.destroy();
      answer(fileOf([{ text: '甲' }]));
      await settle();
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });
  });
});
