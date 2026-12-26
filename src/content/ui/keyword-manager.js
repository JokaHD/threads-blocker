/**
 * Keyword manager (in-page overlay, see keyword-overlay.js): add, toggle and
 * delete keywords, the global switch, per-keyword stats, and list
 * export/import (format and merge rules in shared/keyword-transfer.js).
 *
 * Reads and writes `keywords` / `keywordHighlightEnabled` directly; stats are
 * read-only here (the service worker owns `keywordStats`). Every change made
 * elsewhere (another tab, the card switch) arrives through storage.onChanged.
 */

import {
  KeywordStorageKey,
  KeywordLimits,
  appendKeyword,
  formatBlockRate,
} from '../../shared/keywords.js';
import {
  exportFileName,
  mergeKeywords,
  parseKeywordFile,
  serializeKeywords,
} from '../../shared/keyword-transfer.js';

const DELETE_CONFIRM_MS = 3000;
// A full list is far below this; don't read a file picked by mistake
const MAX_FILE_BYTES = 1_000_000;
const NOT_A_KEYWORD_FILE = '這不是 Threads Blocker 匯出的關鍵字檔';

function refusalMessage(status, raw) {
  if (status === 'empty') return '請輸入關鍵字';
  if (status === 'too-long') return `關鍵字最多 ${KeywordLimits.MAX_LENGTH} 字`;
  if (status === 'full') return `最多 ${KeywordLimits.MAX_COUNT} 個關鍵字`;
  return `「${raw.trim()}」已在清單中`;
}

function importSummary(added, skipped) {
  const reasons = [
    ['重複', skipped.duplicate],
    ['過長', skipped.tooLong],
    ['已滿', skipped.full],
    ['格式錯誤', skipped.invalid],
  ].filter(([, count]) => count > 0);
  const total = reasons.reduce((sum, [, count]) => sum + count, 0);
  if (added === 0 && total === 0) return '檔案裡沒有關鍵字';
  const head = added > 0 ? `新增 ${added} 個` : '沒有新增';
  if (total === 0) return head;
  return `${head}，略過 ${total} 個（${reasons.map((r) => r.join(' ')).join('、')}）`;
}

export class KeywordManager {
  /**
   * @param {HTMLElement} root
   * @param {{newId?: () => string}} [options]
   */
  constructor(root, { newId = () => crypto.randomUUID() } = {}) {
    this._root = root;
    this._newId = newId;
    this._keywords = [];
    this._enabled = true;
    this._stats = null;
    // Keywords added while the overlay is open stay on top until it closes
    this._pinned = new Set();
    this._pendingDelete = null; // { id, timer }
    this._destroyed = false;
    // Until the stored list is read, an edit would save over it (the overlay
    // focuses the input at once, so a submit can beat storage)
    this._loaded = false;
    this._onStorageChange = (changes, area) => this._handleStorageChange(changes, area);
  }

  async init() {
    this._build();
    const data = await chrome.storage.local.get([
      KeywordStorageKey.ENABLED,
      KeywordStorageKey.KEYWORDS,
      KeywordStorageKey.STATS,
    ]);
    this._enabled = data[KeywordStorageKey.ENABLED] !== false;
    this._keywords = data[KeywordStorageKey.KEYWORDS] ?? [];
    this._stats = data[KeywordStorageKey.STATS] ?? null;
    // Closed while storage was still answering: don't leave a listener behind
    if (this._destroyed) return;
    this._loaded = true;
    chrome.storage.onChanged.addListener(this._onStorageChange);
    this._render();
  }

  destroy() {
    this._destroyed = true;
    chrome.storage.onChanged.removeListener(this._onStorageChange);
    clearTimeout(this._pendingDelete?.timer);
    this._pendingDelete = null;
  }

  _build() {
    this._root.innerHTML = `
      <div class="km-scroll">
        <header class="km-head">
          <h2 class="km-title" id="km-title">關鍵字</h2>
          <div class="km-global">
            <span id="km-global-label">標示關鍵字</span>
            <button type="button" class="km-global-switch" id="km-global-switch"
              role="switch" aria-labelledby="km-global-label"
              ><span class="tb-kw-track" aria-hidden="true"></span></button>
          </div>
        </header>
        <form class="km-add" id="km-add-form">
          <input class="km-input" id="km-input" type="text" autocomplete="off"
            placeholder="新增關鍵字" aria-label="新增關鍵字" />
          <button type="submit" class="km-btn">新增</button>
        </form>
        <p class="km-error" id="km-error" role="alert" hidden></p>
        <table class="km-table">
          <thead>
            <tr>
              <th class="km-col-on">啟用</th>
              <th>關鍵字</th>
              <th class="km-num">已看到</th>
              <th class="km-num">已封鎖</th>
              <th class="km-num">封鎖率</th>
              <th class="km-col-del km-num"><span class="km-sr">刪除</span></th>
            </tr>
          </thead>
          <tbody id="km-rows"></tbody>
        </table>
        <p class="km-empty" id="km-empty" hidden>還沒有關鍵字。在上方輸入後按 Enter 新增。</p>
        <p class="km-foot" id="km-foot"></p>
      </div>
      <div class="km-bar">
        <p class="km-transfer-status" id="km-transfer-status" role="status"></p>
        <button type="button" class="km-link" id="km-import">匯入</button>
        <button type="button" class="km-link" id="km-export" disabled>匯出</button>
        <input type="file" id="km-file" accept=".json,application/json" hidden />
      </div>
    `;

    this._globalSwitch = this._root.querySelector('#km-global-switch');
    this._input = this._root.querySelector('#km-input');
    this._errorEl = this._root.querySelector('#km-error');
    this._rowsEl = this._root.querySelector('#km-rows');
    this._emptyEl = this._root.querySelector('#km-empty');
    this._footEl = this._root.querySelector('#km-foot');
    this._transferStatusEl = this._root.querySelector('#km-transfer-status');
    this._exportBtn = this._root.querySelector('#km-export');
    this._fileInput = this._root.querySelector('#km-file');

    this._globalSwitch.addEventListener('click', () => this._setEnabled(!this._enabled));
    this._root.querySelector('#km-add-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this._add(this._input.value);
    });
    this._exportBtn.addEventListener('click', () => this._export());
    this._root.querySelector('#km-import').addEventListener('click', () => this._fileInput.click());
    this._fileInput.addEventListener('change', () => {
      const [file] = this._fileInput.files;
      if (file) this._import(file);
      // Picking the same file again must fire change again
      this._fileInput.value = '';
    });
    this._rowsEl.addEventListener('click', (e) => {
      const button = e.target.closest('button[data-action]');
      const id = button?.closest('tr')?.dataset.id;
      if (!id) return;
      if (button.dataset.action === 'toggle') this._toggleKeyword(id);
      else if (button.dataset.action === 'delete') this._requestDelete(id);
    });
  }

  _add(raw) {
    if (!this._loaded) return undefined;
    const id = this._newId();
    const { status, list } = appendKeyword(this._keywords, raw, { id, now: Date.now() });
    if (status !== 'added') return this._showError(refusalMessage(status, raw));

    this._pinned.add(id);
    this._input.value = '';
    this._showError(null);
    return this._saveKeywords(list);
  }

  _export() {
    this._showTransferStatus('');
    const blob = new Blob([serializeKeywords(this._keywords)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = exportFileName(new Date());
    link.click();
    // The download reads the URL after click() returns
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  /** @param {File} file */
  async _import(file) {
    this._showTransferStatus('');
    if (file.size > MAX_FILE_BYTES) return this._showTransferStatus(NOT_A_KEYWORD_FILE);
    let text;
    try {
      text = await file.text();
    } catch {
      return this._showTransferStatus('無法讀取檔案');
    }
    if (this._destroyed || !this._loaded) return undefined;

    const { status, items } = parseKeywordFile(text);
    if (status === 'newer') {
      return this._showTransferStatus('這個檔案來自較新的版本，請先更新 Threads Blocker');
    }
    if (status !== 'ok') return this._showTransferStatus(NOT_A_KEYWORD_FILE);

    // Merge into the list as it is now: it may have changed during the read
    const before = this._keywords;
    const { list, addedIds, skipped } = mergeKeywords(before, items, {
      newId: this._newId,
      now: Date.now(),
    });
    if (addedIds.length > 0) {
      addedIds.forEach((id) => this._pinned.add(id));
      try {
        await this._saveKeywords(list);
      } catch (e) {
        console.warn('[ThreadBlocker] Keyword import failed:', e.message);
        // Unless another tab's change has already replaced it
        if (this._keywords === list) this._keywords = before;
        this._render();
        return this._showTransferStatus('匯入失敗，清單沒有變更');
      }
    }
    return this._showTransferStatus(importSummary(addedIds.length, skipped));
  }

  _showTransferStatus(message) {
    this._transferStatusEl.textContent = message;
  }

  _toggleKeyword(id) {
    return this._saveKeywords(
      this._keywords.map((k) => (k.id === id ? { ...k, enabled: !k.enabled } : k))
    );
  }

  _requestDelete(id) {
    if (this._pendingDelete?.id === id) {
      clearTimeout(this._pendingDelete.timer);
      this._pendingDelete = null;
      this._pinned.delete(id);
      return this._saveKeywords(this._keywords.filter((k) => k.id !== id));
    }
    clearTimeout(this._pendingDelete?.timer);
    this._pendingDelete = {
      id,
      timer: setTimeout(() => {
        this._pendingDelete = null;
        this._render();
      }, DELETE_CONFIRM_MS),
    };
    this._render();
    return undefined;
  }

  _setEnabled(on) {
    if (!this._loaded) return undefined;
    this._enabled = on;
    this._render();
    return chrome.storage.local.set({ [KeywordStorageKey.ENABLED]: on });
  }

  _saveKeywords(next) {
    this._keywords = next;
    this._render();
    return chrome.storage.local.set({ [KeywordStorageKey.KEYWORDS]: next });
  }

  _showError(message) {
    this._errorEl.hidden = !message;
    this._errorEl.textContent = message ?? '';
  }

  _handleStorageChange(changes, area) {
    if (area !== 'local') return;
    const enabled = changes[KeywordStorageKey.ENABLED];
    const keywords = changes[KeywordStorageKey.KEYWORDS];
    const stats = changes[KeywordStorageKey.STATS];
    if (enabled) this._enabled = enabled.newValue !== false;
    if (keywords) this._keywords = keywords.newValue ?? [];
    if (stats) this._stats = stats.newValue ?? null;
    if (enabled || keywords || stats) this._render();
  }

  _counts(id) {
    return this._stats?.perKeyword?.[id] ?? { hits: 0, blocked: 0 };
  }

  _sorted() {
    return [...this._keywords].sort((a, b) => {
      const pinA = this._pinned.has(a.id);
      const pinB = this._pinned.has(b.id);
      if (pinA !== pinB) return pinA ? -1 : 1;
      if (pinA) return b.createdAt - a.createdAt;
      return this._counts(b.id).hits - this._counts(a.id).hits || a.createdAt - b.createdAt;
    });
  }

  _render() {
    this._globalSwitch.setAttribute('aria-checked', String(this._enabled));
    // Rows are rebuilt, so a focused row button would drop focus to <body>
    // (keys would then leak past the overlay to Threads): put it back
    const active = this._root.getRootNode().activeElement;
    const focused = this._rowsEl.contains(active)
      ? { id: active.closest('tr')?.dataset.id, action: active.dataset.action }
      : null;
    this._rowsEl.replaceChildren(...this._sorted().map((k) => this._renderRow(k)));
    if (focused) {
      const row = [...this._rowsEl.children].find((tr) => tr.dataset.id === focused.id);
      const again = row?.querySelector(`[data-action="${focused.action}"]`);
      (again ?? this._input).focus();
    }
    this._emptyEl.hidden = this._keywords.length > 0;
    this._exportBtn.disabled = this._keywords.length === 0;

    const since = this._stats?.since
      ? `統計自 ${new Date(this._stats.since).toLocaleDateString('zh-TW')} 起。`
      : '';
    this._footEl.textContent =
      `封鎖率在看到 ${KeywordLimits.MIN_HITS_FOR_RATE} 則以上才顯示。` +
      `標示關閉時仍會統計。為了計算封鎖率，會記錄命中貼文的作者帳號，` +
      `資料只存在這個瀏覽器。${since}`;
  }

  _renderRow(keyword) {
    const counts = this._counts(keyword.id);
    const confirming = this._pendingDelete?.id === keyword.id;

    const row = document.createElement('tr');
    row.dataset.id = keyword.id;
    row.classList.toggle('km-row--off', !keyword.enabled);

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'km-switch';
    toggle.dataset.action = 'toggle';
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-checked', String(keyword.enabled));
    toggle.setAttribute('aria-label', `標示「${keyword.text}」`);

    const text = document.createElement('span');
    text.className = 'km-kw';
    text.textContent = keyword.text;

    const del = document.createElement('button');
    del.type = 'button';
    del.className = confirming ? 'km-del km-del--confirm' : 'km-del';
    del.dataset.action = 'delete';
    del.textContent = confirming ? '刪除？' : '✕';
    del.setAttribute(
      'aria-label',
      confirming ? `確認刪除「${keyword.text}」及其統計` : `刪除「${keyword.text}」`
    );

    row.append(
      cell(toggle),
      cell(text),
      cell(String(counts.hits), 'km-num'),
      cell(String(counts.blocked), 'km-num'),
      cell(formatBlockRate(counts), 'km-num'),
      cell(del, 'km-num')
    );
    return row;
  }
}

function cell(content, className) {
  const td = document.createElement('td');
  if (className) td.className = className;
  if (typeof content === 'string') td.textContent = content;
  else td.appendChild(content);
  return td;
}
