/**
 * Keyword quick-add — a small button next to text the user selected by
 * dragging in block mode. It adds that text to the keyword list; the
 * highlighter picks the change up from storage like any other.
 *
 * Built on show and removed on hide, so nothing keeps listening while no
 * button is on screen.
 */

import {
  KeywordStorageKey,
  KeywordLimits,
  appendKeyword,
  normalizeKeyword,
} from '../../shared/keywords.js';
import { COMMENT_ID_ATTR } from '../../shared/constants.js';
import { breaksBetween } from '../keyword-highlighter.js';

const GAP_PX = 6;
const VIEWPORT_MARGIN_PX = 8;
const ADDED_MS = 1200;
const REFUSED_MS = 2500;

/**
 * The selected text, if it could match as a keyword: inside one post's body
 * text and on one line — the same text the highlighter reads.
 *
 * @param {Selection|null} selection
 * @param {{getBodyTextNodes: (container: Element) => Text[]}} siteRule
 * @returns {string|null}
 */
export function readKeywordText(selection, siteRule) {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const parts = selectedTextParts(selection.getRangeAt(0));
  const container = parts[0]?.node.parentElement?.closest(`[${COMMENT_ID_ATTR}]`);
  if (!container) return null;

  const body = new Set(siteRule.getBodyTextNodes(container));
  let text = '';
  let prev = null;
  for (const { node, data } of parts) {
    if (!body.has(node)) return null;
    if (prev && breaksBetween(container, prev, node)) return null;
    text += data;
    prev = node;
  }
  const keyword = normalizeKeyword(text);
  return keyword && !/[\r\n]/.test(keyword) ? keyword : null;
}

/** Non-blank pieces of text the range covers, one per text node */
function selectedTextParts(range) {
  const root = range.commonAncestorContainer;
  const parts = [];
  const add = (node) => {
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : node.data.length;
    const data = node.data.slice(start, end);
    if (data.trim()) parts.push({ node, data });
  };
  if (root.nodeType === Node.TEXT_NODE) {
    add(root);
    return parts;
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (range.intersectsNode(node)) add(node);
  }
  return parts;
}

/**
 * Below the end of the selection; above all of it when there is no room.
 * @param {{top: number}} first - rect of the first selected line
 * @param {{right: number, bottom: number}} last - rect of the last one
 * @param {{width: number, height: number}} size
 * @param {{width: number, height: number}} viewport
 */
export function placeNear(first, last, size, viewport) {
  const maxLeft = viewport.width - size.width - VIEWPORT_MARGIN_PX;
  const left = Math.max(VIEWPORT_MARGIN_PX, Math.min(last.right, maxLeft));
  const below = last.bottom + GAP_PX;
  const fits = below + size.height + VIEWPORT_MARGIN_PX <= viewport.height;
  const top = fits ? below : Math.max(VIEWPORT_MARGIN_PX, first.top - GAP_PX - size.height);
  return { left, top };
}

export class KeywordQuickAdd {
  /**
   * @param {HTMLElement} container — inside the shadow root
   * @param {{siteRule: object, newId?: () => string}} options
   */
  constructor(container, { siteRule, newId = () => crypto.randomUUID() }) {
    this._container = container;
    this._siteRule = siteRule;
    this._newId = newId;
    this._el = null;
    this._rects = null;
    this._timer = null;

    this._onPagePress = (e) => {
      if (!this.isOwnUI(e)) this.hide();
    };
    this._onUIPress = (e) => {
      if (!this._el?.contains(e.target)) this.hide();
    };
    this._onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      // This Esc is for our button, not for Threads
      e.preventDefault();
      e.stopPropagation();
      this.hide();
    };
    this._onMove = () => this.hide();
  }

  get isVisible() {
    return this._el !== null;
  }

  /** Whether a document-level event came from the extension's own UI */
  isOwnUI(event) {
    // Past the closed shadow root, every target of ours is the host
    return (
      event.target === this._container.getRootNode().host || this._container.contains(event.target)
    );
  }

  /** Offer the selected text, or nothing if it can't be a keyword */
  show(selection) {
    this.hide();
    const text = readKeywordText(selection, this._siteRule);
    if (!text) return;
    const rects = [...selection.getRangeAt(0).getClientRects()].filter((r) => r.width > 0);
    if (rects.length === 0) return;
    this._rects = { first: rects[0], last: rects[rects.length - 1] };

    const el = document.createElement('div');
    el.className = 'tb-kw-quick';

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tb-kw-quick-btn';
    button.textContent = '＋ 加入關鍵字';
    // Keep the page's selection and focus while pressing
    button.addEventListener('mousedown', (e) => e.preventDefault());
    button.addEventListener('click', () => this._add(text), { once: true });

    const status = document.createElement('span');
    status.className = 'tb-kw-quick-status';
    status.setAttribute('role', 'status');

    el.append(button, status);
    this._container.appendChild(el);
    this._el = el;
    this._place();

    document.addEventListener('mousedown', this._onPagePress, true);
    this._container.addEventListener('mousedown', this._onUIPress, true);
    document.addEventListener('keydown', this._onKeyDown, true);
    window.addEventListener('scroll', this._onMove, true);
    window.addEventListener('resize', this._onMove);
  }

  hide() {
    if (!this._el) return;
    clearTimeout(this._timer);
    this._el.remove();
    this._el = null;
    document.removeEventListener('mousedown', this._onPagePress, true);
    this._container.removeEventListener('mousedown', this._onUIPress, true);
    document.removeEventListener('keydown', this._onKeyDown, true);
    window.removeEventListener('scroll', this._onMove, true);
    window.removeEventListener('resize', this._onMove);
  }

  async _add(text) {
    const el = this._el;
    const { status, message } = await this._store(text);
    // Hidden, or showing another selection by now: leave that one alone
    if (this._el !== el) return;

    // The browser's selection color would cover the new highlight
    if (status === 'added') document.getSelection()?.removeAllRanges();
    if (!message) {
      this.hide();
      return;
    }
    el.querySelector('.tb-kw-quick-btn').hidden = true;
    el.querySelector('.tb-kw-quick-status').textContent = message;
    this._place();
    this._timer = setTimeout(() => this.hide(), status === 'added' ? ADDED_MS : REFUSED_MS);
  }

  /** @returns {Promise<{status: string, message: string|null}>} null: the page itself shows it */
  async _store(text) {
    try {
      // Read again right before writing: the list may have changed in the
      // manager or another tab
      const data = await chrome.storage.local.get([
        KeywordStorageKey.KEYWORDS,
        KeywordStorageKey.ENABLED,
      ]);
      const current = data[KeywordStorageKey.KEYWORDS] ?? [];
      const { status, list, existing } = appendKeyword(current, text, {
        id: this._newId(),
        now: Date.now(),
      });
      if (status === 'added') {
        await chrome.storage.local.set({ [KeywordStorageKey.KEYWORDS]: list });
        // The new highlight is the confirmation; without it nothing on the
        // page would change
        const highlighted = data[KeywordStorageKey.ENABLED] !== false;
        return { status, message: highlighted ? null : '已加入' };
      }
      if (status === 'full') {
        return { status, message: `最多 ${KeywordLimits.MAX_COUNT} 個關鍵字` };
      }
      const off = existing?.enabled === false;
      return { status, message: off ? '已在清單中（停用中）' : '已在清單中' };
    } catch (e) {
      console.warn('[ThreadBlocker] Keyword quick-add failed:', e.message);
      return { status: 'failed', message: '加入失敗' };
    }
  }

  _place() {
    const { first, last } = this._rects;
    const size = { width: this._el.offsetWidth, height: this._el.offsetHeight };
    const viewport = {
      width: document.documentElement.clientWidth,
      height: window.innerHeight,
    };
    const { left, top } = placeNear(first, last, size, viewport);
    this._el.style.left = `${left}px`;
    this._el.style.top = `${top}px`;
  }
}
