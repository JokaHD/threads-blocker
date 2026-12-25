/**
 * @jest-environment jsdom
 */

import {
  KeywordQuickAdd,
  readKeywordText,
  placeNear,
} from '../../src/content/ui/keyword-quick-add.js';
import { threadsSiteRule } from '../../src/content/site-adapter.js';
import { KeywordLimits } from '../../src/shared/keywords.js';

const post = (user, body) => `
  <div data-tb-comment-id="${user}">
    <a href="/@${user}"><span>${user}</span></a>
    <div><span dir="auto">${body}</span></div>
  </div>`;

/** Select from `from` (offset a) to `to` (offset b) */
function select(from, a, to, b) {
  const range = document.createRange();
  range.setStart(from, a);
  range.setEnd(to, b);
  const selection = document.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  return selection;
}

const bodyText = (user, n = 0) =>
  document.querySelectorAll(`[data-tb-comment-id="${user}"] span[dir] > span`)[n].firstChild;

describe('readKeywordText', () => {
  const read = (...args) => readKeywordText(select(...args), threadsSiteRule);

  beforeEach(() => {
    document.body.innerHTML =
      post('alice', '<span>這是詐騙集團</span>') +
      post('bob', '<span>第一行</span><br><span>第二行</span>') +
      post('carol', '<span>找 </span><a href="/@dave"><span>@dave</span></a><span> 加賴</span>') +
      post('erin', `<span>${'長'.repeat(KeywordLimits.MAX_LENGTH + 1)}</span>`);
  });

  test('returns the trimmed selected body text', () => {
    const node = bodyText('alice');
    expect(read(node, 2, node, 4)).toBe('詐騙');
  });

  test('ignores a neighbour the range only touches', () => {
    const node = bodyText('bob');
    expect(read(node, 1, bodyText('bob', 1), 0)).toBe('一行');
  });

  test('rejects a selection across a line break', () => {
    expect(read(bodyText('bob'), 1, bodyText('bob', 1), 2)).toBeNull();
  });

  test('rejects a username, and body text with a mention in it', () => {
    const name = document.querySelector('a[href="/@alice"] span').firstChild;
    expect(read(name, 0, name, 3)).toBeNull();
    const spans = document.querySelectorAll('[data-tb-comment-id="carol"] span[dir] > span');
    expect(read(spans[0].firstChild, 0, spans[1].firstChild, 3)).toBeNull();
  });

  test('rejects a selection across posts', () => {
    expect(read(bodyText('alice'), 2, bodyText('bob'), 2)).toBeNull();
  });

  test('rejects too long, blank and collapsed selections', () => {
    const long = bodyText('erin');
    expect(read(long, 0, long, KeywordLimits.MAX_LENGTH + 1)).toBeNull();
    expect(read(long, 0, long, KeywordLimits.MAX_LENGTH)).toHaveLength(KeywordLimits.MAX_LENGTH);
    expect(read(long, 1, long, 1)).toBeNull();
    const spaced = document.querySelector('[data-tb-comment-id="carol"] span[dir] > span');
    expect(read(spaced.firstChild, 1, spaced.firstChild, 2)).toBeNull();
  });
});

describe('placeNear', () => {
  const size = { width: 100, height: 30 };
  const viewport = { width: 800, height: 600 };
  const line = (left, top) => ({ left, top, right: left + 40, bottom: top + 20 });

  test('sits below the end of the selection', () => {
    expect(placeNear(line(100, 100), line(100, 100), size, viewport)).toEqual({
      left: 140,
      top: 126,
    });
  });

  test('shifts left at the right edge', () => {
    expect(placeNear(line(750, 100), line(750, 100), size, viewport).left).toBe(692);
  });

  test('flips above the whole selection at the bottom edge', () => {
    expect(placeNear(line(100, 540), line(100, 565), size, viewport).top).toBe(504);
  });
});

describe('KeywordQuickAdd', () => {
  let container;
  let quickAdd;
  let stored;

  const button = () => container.querySelector('.tb-kw-quick-btn');
  const status = () => container.querySelector('.tb-kw-quick-status');
  const press = (el) =>
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  const showScam = () => {
    const node = bodyText('alice');
    quickAdd.show(select(node, 2, node, 4));
  };

  beforeEach(() => {
    jest.useFakeTimers();
    // jsdom has no layout
    window.Range.prototype.getClientRects = () => [
      { left: 10, top: 10, right: 50, bottom: 30, width: 40 },
    ];
    document.body.innerHTML = `${post('alice', '<span>這是詐騙集團</span>')}<div id="ui"></div>`;
    container = document.getElementById('ui');
    stored = {};
    global.chrome = {
      storage: {
        local: {
          get: jest.fn(async () => ({ ...stored })),
          set: jest.fn(async (items) => Object.assign(stored, items)),
        },
      },
    };
    quickAdd = new KeywordQuickAdd(container, {
      siteRule: threadsSiteRule,
      newId: () => 'new',
    });
  });

  afterEach(() => {
    quickAdd.hide();
    delete window.Range.prototype.getClientRects;
    delete global.chrome;
    jest.useRealTimers();
  });

  test('shows one button, and none for a selection that cannot be a keyword', () => {
    showScam();
    showScam();
    expect(container.querySelectorAll('.tb-kw-quick')).toHaveLength(1);

    const name = document.querySelector('a[href="/@alice"] span').firstChild;
    quickAdd.show(select(name, 0, name, 3));
    expect(quickAdd.isVisible).toBe(false);
  });

  test('pressing the button keeps the selection and the button', () => {
    showScam();
    expect(press(button())).toBe(false); // default prevented
    expect(quickAdd.isVisible).toBe(true);
  });

  test('adds to the stored list and clears the selection, leaving only the highlight', async () => {
    stored.keywords = [{ id: 'k1', text: '加賴', enabled: true, createdAt: 1 }];
    showScam();
    button().click();
    await flush();

    expect(stored.keywords.map((k) => k.text)).toEqual(['加賴', '詐騙']);
    expect(document.getSelection().rangeCount).toBe(0);
    expect(quickAdd.isVisible).toBe(false);
  });

  test('says so when highlighting is off', async () => {
    stored.keywordHighlightEnabled = false;
    showScam();
    button().click();
    await flush();

    expect(stored.keywords.map((k) => k.text)).toEqual(['詐騙']);
    expect(status().textContent).toBe('已加入');
    expect(status().getAttribute('role')).toBe('status');
    expect(button().hidden).toBe(true);
    expect(document.getSelection().rangeCount).toBe(0);

    jest.advanceTimersByTime(1200);
    expect(quickAdd.isVisible).toBe(false);
  });

  test('a double click adds once', async () => {
    showScam();
    const el = button();
    el.click();
    el.click();
    await flush();
    expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
    expect(stored.keywords).toHaveLength(1);
  });

  test.each([
    ['已在清單中', () => [{ id: 'k1', text: '詐騙', enabled: true }]],
    ['已在清單中（停用中）', () => [{ id: 'k1', text: '詐騙', enabled: false }]],
    [
      `最多 ${KeywordLimits.MAX_COUNT} 個關鍵字`,
      () =>
        Array.from({ length: KeywordLimits.MAX_COUNT }, (_, i) => ({
          id: `k${i}`,
          text: `字${i}`,
        })),
    ],
  ])('refuses with "%s" and keeps the selection', async (message, keywords) => {
    stored.keywords = keywords();
    showScam();
    button().click();
    await flush();

    expect(status().textContent).toBe(message);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    expect(document.getSelection().isCollapsed).toBe(false);
    jest.advanceTimersByTime(2499);
    expect(quickAdd.isVisible).toBe(true);
    jest.advanceTimersByTime(1);
    expect(quickAdd.isVisible).toBe(false);
  });

  test('reports a failed write', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    chrome.storage.local.set.mockRejectedValue(new Error('gone'));
    showScam();
    button().click();
    await flush();
    expect(status().textContent).toBe('加入失敗');
    console.warn.mockRestore();
  });

  test('a slow write never touches the next selection or its button', async () => {
    let finish;
    chrome.storage.local.set.mockImplementation(() => new Promise((r) => (finish = r)));
    showScam();
    button().click();
    await flush();

    const node = bodyText('alice');
    quickAdd.show(select(node, 4, node, 6));
    finish();
    await flush();

    expect(button().hidden).toBe(false);
    expect(document.getSelection().toString()).toBe('集團');
  });

  test.each([
    ['a press on the page', () => press(document.querySelector('[data-tb-comment-id]'))],
    ['a press elsewhere in our own UI', () => press(container)],
    ['scrolling', () => document.body.dispatchEvent(new Event('scroll'))],
    ['resizing', () => window.dispatchEvent(new Event('resize'))],
    [
      'Esc',
      () =>
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    ],
  ])('goes away on %s', (_, act) => {
    showScam();
    expect(quickAdd.isVisible).toBe(true);
    act();
    expect(quickAdd.isVisible).toBe(false);
  });

  test('Esc reaches the page only while no button is shown', () => {
    const onKey = jest.fn();
    document.body.addEventListener('keydown', onKey);
    const esc = () =>
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    showScam();
    esc();
    expect(onKey).not.toHaveBeenCalled();
    esc();
    expect(onKey).toHaveBeenCalledTimes(1);
  });

  test('inside a closed shadow root: only a press outside the button hides it', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const inner = document.createElement('div');
    host.attachShadow({ mode: 'closed' }).appendChild(inner);
    const shadowed = new KeywordQuickAdd(inner, { siteRule: threadsSiteRule });
    const pressIn = (el) =>
      el.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true })
      );

    const node = bodyText('alice');
    shadowed.show(select(node, 2, node, 4));
    pressIn(inner.querySelector('.tb-kw-quick-btn'));
    expect(shadowed.isVisible).toBe(true);
    pressIn(inner);
    expect(shadowed.isVisible).toBe(false);
  });
});
