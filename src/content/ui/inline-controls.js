/**
 * Inline Controls - FAB and Block Mode.
 * Block mode uses CSS pointer-events + document click handler.
 * No overlay, no DOM modification on comments.
 */

import { MessageType } from '../../shared/messages.js';
import { KeywordStorageKey } from '../../shared/keywords.js';
import { Icons } from './icons.js';
import { getUIContainer, getStackContainer } from './shadow-host.js';
import { KeywordOverlay } from './keyword-overlay.js';
import { KeywordQuickAdd } from './keyword-quick-add.js';
import { COMMENT_ID_ATTR } from '../../shared/constants.js';
import { threadsSiteRule } from '../site-adapter.js';
import { railTracker } from '../rail-tracker.js';

// Pointer travel that makes a press a drag rather than a click
const DRAG_THRESHOLD_PX = 5;

export class InlineControls {
  constructor(selectionManager, idResolver, container = null) {
    this._selection = selectionManager;
    this._idResolver = idResolver;
    this._container = container;
    this._blockMode = false;
    this._fab = null;
    this._card = null;
    this._cardCount = null;
    this._cardActions = null;
    this._clickHandler = null;
    this._hoverHandler = null;
    this._routeChangeHandler = null;
    this._lastHovered = null;
    this._confirmDialog = null;
    // Queue pause mirrored from the SW's queueNotify broadcast (content.js)
    this._queuePaused = false;
    this._resumeWaiters = [];
    // Keyword highlight switch, mirrored from storage by content.js
    this._keywordHighlightOn = true;
    this._keywordRow = null;
    this._keywordToggle = null;
    this._keywordOverlay = null;
    this._quickAdd = null;
    // The mouse press in progress, and whether the last one dragged over text
    this._press = null;
    this._textDragged = false;
    // Whether the clicks in progress started on our own UI
    this._uiPressed = false;
    this._pressHandler = null;
    this._releaseHandler = null;
  }

  init() {
    const stackContainer = this._container ?? getStackContainer();
    const uiContainer = this._container ?? getUIContainer();
    if (!stackContainer || !uiContainer) {
      console.error('[ThreadBlocker] Failed to get UI container');
      return;
    }

    // Create FAB (shown when not in block mode)
    this._fab = document.createElement('button');
    this._fab.className = 'tb-fab';
    this._fab.innerHTML = `${Icons.shield}<span class="tb-fab-label">Block</span>`;
    this._fab.title = 'Enter block mode: click comments to select';
    this._fab.setAttribute('aria-label', 'Enter block mode');

    // Queue progress, shown on the FAB while the queue is non-empty
    this._fabBadge = document.createElement('span');
    this._fabBadge.className = 'tb-fab-badge';
    this._fabBadge.hidden = true;
    this._fab.appendChild(this._fabBadge);
    this._fab.addEventListener('click', () => this._enterBlockMode());
    stackContainer.appendChild(this._fab);

    // Create Card (shown when in block mode)
    this._createCard(stackContainer);

    // Document-level click handler (always active, checks block mode)
    this._clickHandler = (e) => {
      if (!this._blockMode) return;

      // The rest of a double click on our own UI: once the button is gone it
      // lands on whatever is underneath, the rail included
      if (this._leftOwnUI(e)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // The right rail is native Threads UI, never a target: its clicks
      // always navigate, like the left nav, even if that drops a selection.
      if (railTracker.contains(e.target)) return;

      // The browser still sends a click after a drag, to the common ancestor
      // of both ends — so this comes before looking for a comment. Swallowed,
      // or Threads would open the post. Keyboard clicks (detail 0) aren't it.
      if (this._textDragged && e.detail > 0) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      const comment = e.target.closest(`[${COMMENT_ID_ATTR}]`);
      if (!comment) {
        // Unmarked comment (heuristic miss): don't let it navigate away —
        // the route change would exit block mode and drop the selection.
        if (threadsSiteRule.isBlockModeNavigationTrigger(e.target)) {
          e.preventDefault();
          e.stopPropagation();
          console.debug('[ThreadBlocker] Block mode: swallowed navigation click on', e.target);
        }
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      const username = comment.getAttribute(COMMENT_ID_ATTR);
      if (!username) return;

      if (e.shiftKey) {
        this._selection.onClick(username, true);
      } else {
        this._selection.toggle(username);
        this._selection.setAnchor(username);
      }
      this._updateHighlights();
    };

    // Click selects an account, drag selects text: tell them apart on release
    this._pressHandler = (e) => {
      if (this._quickAdd.isOwnUI(e)) this._uiPressed = true;
      else if (e.detail <= 1) this._uiPressed = false;
      // Would select the word under the vanished button
      if (this._blockMode && this._leftOwnUI(e)) e.preventDefault();

      // The second press of a double click belongs to the first: its click
      // has to undo that one's toggle even if the pointer drags. After a drag
      // there is nothing to undo.
      const continuesClick = e.detail > 1 && !this._textDragged;
      this._textDragged = false;
      this._press = null;
      if (!this._blockMode || e.button !== 0 || continuesClick) return;
      // Shift+click extends the browser's selection as well; it stays a range
      // select however far the pointer slips
      if (e.shiftKey || this._quickAdd.isOwnUI(e)) return;
      this._press = { x: e.clientX, y: e.clientY };
      // Start clean: pressing on selected text would drag that text (no
      // mouseup, no click), and pressing where text can't be selected would
      // leave the old selection for the release to find
      document.getSelection()?.removeAllRanges();
    };
    this._releaseHandler = (e) => {
      const press = this._press;
      if (!press || e.button !== 0) return;
      this._press = null;
      const distance = Math.hypot(e.clientX - press.x, e.clientY - press.y);
      if (distance < DRAG_THRESHOLD_PX) return;
      const selection = document.getSelection();
      if (!selection?.toString().trim()) return;
      this._textDragged = true;
      this._quickAdd.show(selection);
    };

    // Document-level hover handler
    this._hoverHandler = (e) => {
      if (!this._blockMode) return;

      // Rail content is never marked (scan exclusion + unmark on rail change)
      const comment = e.target.closest(`[${COMMENT_ID_ATTR}]`);

      // Remove hover from previous
      if (this._lastHovered && this._lastHovered !== comment) {
        this._lastHovered.classList.remove('tb-hover');
      }

      if (comment) {
        comment.classList.add('tb-hover');
        this._lastHovered = comment;
      }
    };

    // Attach at capture phase to intercept before Threads
    document.addEventListener('mousedown', this._pressHandler, true);
    document.addEventListener('mouseup', this._releaseHandler, true);
    document.addEventListener('click', this._clickHandler, true);
    document.addEventListener('mouseover', this._hoverHandler, true);

    // Listen for route changes to hide UI on media view
    this._routeChangeHandler = () => this._handleRouteChange();
    window.addEventListener('tb-route-change', this._routeChangeHandler);

    // Listen for selection changes to update card
    this._selection.onChange(() => {
      this._updateCard();
      this._updateHighlights();
    });

    // Create confirmation dialog (in UI container, not stack)
    this._createConfirmDialog(uiContainer);
    this._keywordOverlay = new KeywordOverlay(uiContainer);
    this._quickAdd = new KeywordQuickAdd(uiContainer, { siteRule: threadsSiteRule });

    // Check initial URL
    this._handleRouteChange();
  }

  /**
   * Check if current URL is a media lightbox view.
   */
  _isMediaView() {
    return threadsSiteRule.isMediaPath(window.location.pathname);
  }

  /**
   * Handle route change - hide UI on media view or on pages outside the
   * whitelist (e.g. /insights, /messages, /settings).
   */
  _handleRouteChange() {
    const visible = threadsSiteRule.isUIVisibleOnUrl(window.location.href);
    const hidden = !visible;

    if (this._fab) {
      this._fab.classList.toggle('tb-fab-route-hidden', hidden);
    }
    if (this._card) {
      this._card.classList.toggle('tb-card-route-hidden', hidden);
    }

    // 選取不跨越導航:route change 一律退出 block mode(並清空選取),
    // 否則導航後高亮全滅、選取集合殘留,Block 會打到看不見的帳號
    if (this._blockMode) {
      this._exitBlockMode();
    }
  }

  /** A later click of a series that started on our own UI, now on the page */
  _leftOwnUI(e) {
    return this._uiPressed && e.detail > 1 && !this._quickAdd.isOwnUI(e);
  }

  _createCard(container) {
    const card = document.createElement('div');
    card.className = 'tb-card';
    card.setAttribute('role', 'region');
    card.setAttribute('aria-label', 'Block mode controls');

    // Count display (big number)
    const countArea = document.createElement('div');
    countArea.className = 'tb-card-count-area';

    const countNum = document.createElement('span');
    countNum.className = 'tb-card-count-num';
    countNum.textContent = '0';

    const countLabel = document.createElement('span');
    countLabel.className = 'tb-card-count-label';
    countLabel.textContent = 'selected';

    countArea.appendChild(countNum);
    countArea.appendChild(countLabel);

    // Actions area (Block button + links)
    const actions = document.createElement('div');
    actions.className = 'tb-card-actions';

    const blockBtn = document.createElement('button');
    blockBtn.className = 'tb-card-block-btn';
    blockBtn.textContent = 'Block';
    blockBtn.addEventListener('click', () => this._handleBlockAll());

    const links = document.createElement('div');
    links.className = 'tb-card-links';

    const clearLink = document.createElement('button');
    clearLink.className = 'tb-card-link';
    clearLink.textContent = 'Clear';
    clearLink.addEventListener('click', () => this._selection.clearSelection());

    const exitLink = document.createElement('button');
    exitLink.className = 'tb-card-link';
    exitLink.textContent = 'Exit →';
    exitLink.addEventListener('click', () => this._tryExit());

    links.appendChild(clearLink);
    links.appendChild(exitLink);

    actions.appendChild(blockBtn);
    actions.appendChild(links);

    // Exit-only link (shown when 0 selected)
    const exitOnly = document.createElement('button');
    exitOnly.className = 'tb-card-exit-only';
    exitOnly.textContent = 'Exit →';
    exitOnly.addEventListener('click', () => this._exitBlockMode());

    // Queue progress (Panel) mounts here — see getQueueSlot()
    const queueSlot = document.createElement('div');
    queueSlot.className = 'tb-card-queue';

    card.appendChild(countArea);
    card.appendChild(actions);
    card.appendChild(exitOnly);
    card.appendChild(this._createKeywordRow());
    card.appendChild(queueSlot);

    container.appendChild(card);

    this._card = card;
    this._cardCountNum = countNum;
    this._cardActions = actions;
    this._cardExitOnly = exitOnly;
    this._queueSlot = queueSlot;
  }

  /**
   * Keyword highlight row: one pill holding the switch (its label is part of
   * the button, so clicking the text toggles too) and the manage button.
   * Sits after the block actions, above the queue section.
   */
  _createKeywordRow() {
    const row = document.createElement('div');
    row.className = 'tb-card-keywords';

    const group = document.createElement('div');
    group.className = 'tb-kw-group';

    const label = document.createElement('span');
    label.className = 'tb-kw-label';
    label.textContent = '標示關鍵字';

    const track = document.createElement('span');
    track.className = 'tb-kw-track';
    track.setAttribute('aria-hidden', 'true');

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'tb-kw-switch';
    toggle.setAttribute('role', 'switch');
    toggle.appendChild(label);
    toggle.appendChild(track);
    toggle.addEventListener('click', () => {
      const next = !this._keywordHighlightOn;
      this.setKeywordHighlightState(next);
      chrome.storage.local
        .set({ [KeywordStorageKey.ENABLED]: next })
        .catch((e) => console.warn('[ThreadBlocker] Keyword highlight toggle failed:', e.message));
    });

    const manage = document.createElement('button');
    manage.type = 'button';
    manage.className = 'tb-kw-manage';
    manage.innerHTML = Icons.sliders;
    manage.title = '管理關鍵字';
    manage.setAttribute('aria-label', '管理關鍵字');
    manage.addEventListener('click', () => this._keywordOverlay?.open({ returnFocusTo: manage }));

    group.appendChild(toggle);
    group.appendChild(manage);
    row.appendChild(group);

    this._keywordRow = row;
    this._keywordToggle = toggle;
    this._renderKeywordState();
    return row;
  }

  /**
   * Reflect the global keyword highlight switch (storage is the source of
   * truth; content.js forwards every change here).
   * @param {boolean} on
   */
  setKeywordHighlightState(on) {
    this._keywordHighlightOn = on;
    this._renderKeywordState();
  }

  _renderKeywordState() {
    if (!this._keywordToggle) return;
    this._keywordToggle.setAttribute('aria-checked', String(this._keywordHighlightOn));
    this._keywordRow.classList.toggle('tb-card-keywords--off', !this._keywordHighlightOn);
  }

  /**
   * Container inside the block mode card where the queue Panel lives, so
   * the collapsed UI is a single button.
   */
  getQueueSlot() {
    return this._queueSlot ?? null;
  }

  /**
   * Mirror queue progress onto the FAB badge (fed by Panel via content.js).
   * @param {{done: number, total: number, failed: number, paused: boolean}} summary
   */
  setQueueSummary({ done, total, failed, paused }) {
    if (!this._fabBadge) return;
    this._fabBadge.hidden = total === 0;
    this._fabBadge.textContent = `${done}/${total}`;
    this._fabBadge.classList.toggle('tb-fab-badge--failed', failed > 0);
    this._fabBadge.classList.toggle('tb-fab-badge--paused', paused && failed === 0);
    const label = total === 0 ? 'Enter block mode' : `Enter block mode (${done}/${total} blocked)`;
    this._fab.setAttribute('aria-label', label);
  }

  /** StackPlacement re-places the stack when the card opens or closes. */
  _notifyBlockModeChange() {
    window.dispatchEvent(
      new CustomEvent('tb-blockmode-change', { detail: { active: this._blockMode } })
    );
  }

  _updateCard() {
    if (!this._card) return;

    const count = this._selection.count();
    this._cardCountNum.textContent = String(count);

    // Toggle between actions and exit-only based on selection count
    if (count > 0) {
      this._cardActions.classList.add('tb-card-actions-visible');
      this._cardExitOnly.classList.remove('tb-card-exit-only-visible');
    } else {
      this._cardActions.classList.remove('tb-card-actions-visible');
      this._cardExitOnly.classList.add('tb-card-exit-only-visible');
    }
  }

  _tryExit() {
    if (this._selection.count() > 0) {
      this._showConfirmDialog();
    } else {
      this._exitBlockMode();
    }
  }

  /**
   * Handle block all selected users.
   */
  _handleBlockAll() {
    const selected = this._selection.getSelected();
    if (selected.length === 0) return;

    console.log(`[ThreadBlocker] Enqueueing ${selected.length} users (resolving IDs async)...`);

    const entries = selected.map((username) => ({ username, userId: null }));

    chrome.runtime
      .sendMessage({
        type: MessageType.ENQUEUE_BLOCK_BATCH,
        entries,
      })
      .catch((e) => console.error('[ThreadBlocker] Enqueue batch failed:', e.message));

    // Stay in block mode: the card's queue section shows the progress, and
    // the user keeps selecting or collapses via Exit when done
    this._selection.clearSelection();

    this.resolveUsers(selected);
  }

  /**
   * Resolve userIds for a list of usernames and update the queue.
   *
   * Transient failures (network offline / 5xx / 429) retry with exponential
   * backoff. Permanent failures (404 / pattern not found) fall through and
   * the item is deleted via `UPDATE_RESOLVED_USER: null`. If retries are
   * exhausted while still transient, the item is left in RESOLVING: the
   * next page load picks it up again (content.js), or the user cancels it
   * in the panel — beats silently losing the selection during an offline blip.
   */
  async resolveUsers(usernames) {
    for (const username of usernames) {
      await this._waitWhileQueuePaused();

      let result = { userId: null, transient: true };
      for (let attempt = 0; attempt < 5; attempt++) {
        result = await this._idResolver.resolve(username);
        if (result.userId || !result.transient) break;
        const delay = Math.min(1000 * Math.pow(2, attempt), 16000);
        console.log(
          `[ThreadBlocker] Transient resolve failure for @${username}, retry in ${delay}ms (${attempt + 1}/5)`
        );
        await new Promise((r) => setTimeout(r, delay));
      }

      if (result.userId) {
        console.log(`[ThreadBlocker] Resolved @${username} -> ${result.userId}`);
      } else if (result.transient) {
        // 用光 retry 預算後仍 transient 失敗 — 不發 UPDATE_RESOLVED_USER,
        // item 留在 RESOLVING (Panel 可手動 cancel)
        console.warn(`[ThreadBlocker] Giving up on @${username} after retries (still transient)`);
        continue;
      } else {
        console.warn(`[ThreadBlocker] Failed to resolve @${username} (permanent)`);
      }

      chrome.runtime
        .sendMessage({
          type: MessageType.UPDATE_RESOLVED_USER,
          username,
          userId: result.userId,
        })
        .catch((e) => console.warn('[ThreadBlocker] Update resolved user failed:', e.message));
    }
  }

  /**
   * Pause (and rate-limit cooldown, which pauses the queue) also holds back
   * resolving: each resolve fetches a profile page, which shouldn't keep
   * hitting threads.com while the user — or Meta — wants the queue to stop.
   * Checked between users, so the one in flight still finishes.
   */
  _waitWhileQueuePaused() {
    if (!this._queuePaused) return Promise.resolve();
    return new Promise((resolve) => this._resumeWaiters.push(resolve));
  }

  /**
   * Fed by content.js from every queueNotify broadcast (resume and cooldown
   * end both send one), so waiting costs no SW round trip or extra listener.
   */
  setQueuePaused(paused) {
    this._queuePaused = paused === true;
    if (this._queuePaused) return;
    const waiters = this._resumeWaiters;
    this._resumeWaiters = [];
    for (const resolve of waiters) resolve();
  }

  _createConfirmDialog(container) {
    const backdrop = document.createElement('div');
    backdrop.className = 'tb-confirm-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'tb-confirm-title');

    const dialog = document.createElement('div');
    dialog.className = 'tb-confirm-dialog';

    const title = document.createElement('div');
    title.className = 'tb-confirm-title';
    title.id = 'tb-confirm-title';
    title.textContent = '確定要離開？';

    const message = document.createElement('div');
    message.className = 'tb-confirm-message';
    message.textContent = '你有已選取的項目尚未處理，離開後選取將被清除。';

    const actions = document.createElement('div');
    actions.className = 'tb-confirm-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.className = 'tb-confirm-btn tb-confirm-btn-cancel';
    cancelBtn.textContent = '取消';
    cancelBtn.addEventListener('click', () => this._hideConfirmDialog());

    const confirmBtn = document.createElement('button');
    confirmBtn.className = 'tb-confirm-btn tb-confirm-btn-confirm';
    confirmBtn.textContent = '離開';
    confirmBtn.addEventListener('click', () => {
      this._hideConfirmDialog();
      this._exitBlockMode();
    });

    actions.appendChild(cancelBtn);
    actions.appendChild(confirmBtn);
    dialog.appendChild(title);
    dialog.appendChild(message);
    dialog.appendChild(actions);
    backdrop.appendChild(dialog);

    // Close on backdrop click
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        this._hideConfirmDialog();
      }
    });

    // Close on Escape key
    backdrop.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this._hideConfirmDialog();
      }
    });

    container.appendChild(backdrop);
    this._confirmDialog = backdrop;
  }

  _showConfirmDialog() {
    if (!this._confirmDialog) return;
    this._confirmDialog.classList.add('tb-confirm-visible');
    // Focus confirm button for keyboard users
    const confirmBtn = this._confirmDialog.querySelector('.tb-confirm-btn-confirm');
    if (confirmBtn) confirmBtn.focus();
  }

  _hideConfirmDialog() {
    if (!this._confirmDialog) return;
    this._confirmDialog.classList.remove('tb-confirm-visible');
    // Return focus to FAB
    if (this._fab) this._fab.focus();
  }

  inject(comment) {
    const { username, container } = comment;

    this._selection.recordSeen(username);

    // Virtual scroll 會回收 DOM 節點:容器每次被重新標記時,
    // 已選取的 username 必須重新套上高亮,否則選取變成不可見
    if (this._blockMode && this._selection.isSelected(username)) {
      container.classList.add('tb-selected');
    }
  }

  _enterBlockMode() {
    this._blockMode = true;

    // Hide FAB, show card
    if (this._fab) {
      this._fab.classList.add('tb-fab-hidden');
    }
    if (this._card) {
      this._card.classList.add('tb-card-visible');
      this._updateCard();
    }

    // Add body class - this triggers CSS that disables pointer-events on links
    document.body.classList.add('tb-blockmode');
    this._syncHostBackground();
    this._notifyBlockModeChange();
  }

  /**
   * Expose the page background behind posts as --tb-host-bg; content.css
   * paints nested posts (quoted post B inside quote post A) with it, so a
   * selected A's tint covers A minus B. Sampled from the first marked post,
   * which has no marked ancestor and so no tint of ours above it.
   */
  _syncHostBackground() {
    const sample = document.querySelector(`[${COMMENT_ID_ATTR}]`);
    const bg = threadsSiteRule.getHostBackground(sample);
    if (bg) document.documentElement.style.setProperty('--tb-host-bg', bg);
  }

  _exitBlockMode() {
    this._blockMode = false;
    this._press = null;
    this._quickAdd?.hide();

    // Show FAB, hide card
    if (this._fab) {
      this._fab.classList.remove('tb-fab-hidden');
    }
    if (this._card) {
      this._card.classList.remove('tb-card-visible');
    }

    // Remove body class
    document.body.classList.remove('tb-blockmode');
    document.documentElement.style.removeProperty('--tb-host-bg');

    // Remove all visual states
    document.querySelectorAll(`[${COMMENT_ID_ATTR}]`).forEach((el) => {
      el.classList.remove('tb-hover', 'tb-selected');
    });

    this._lastHovered = null;
    this._selection.clearSelection();
    this._notifyBlockModeChange();
  }

  _updateHighlights() {
    // Re-sample on every selection change: the theme may have flipped, or
    // the first sample may have run before any post was marked
    if (this._blockMode) this._syncHostBackground();
    document.querySelectorAll(`[${COMMENT_ID_ATTR}]`).forEach((el) => {
      const username = el.getAttribute(COMMENT_ID_ATTR);
      const isSelected = this._selection.isSelected(username);
      el.classList.toggle('tb-selected', isSelected);
    });
  }

  updateCheckboxes() {
    this._updateHighlights();
  }

  destroy() {
    if (this._pressHandler) {
      document.removeEventListener('mousedown', this._pressHandler, true);
      document.removeEventListener('mouseup', this._releaseHandler, true);
    }
    if (this._clickHandler) {
      document.removeEventListener('click', this._clickHandler, true);
    }
    if (this._hoverHandler) {
      document.removeEventListener('mouseover', this._hoverHandler, true);
    }
    if (this._routeChangeHandler) {
      window.removeEventListener('tb-route-change', this._routeChangeHandler);
    }
    if (this._fab) {
      this._fab.remove();
      this._fab = null;
    }
    if (this._card) {
      this._card.remove();
      this._card = null;
    }
    if (this._confirmDialog) {
      this._confirmDialog.remove();
      this._confirmDialog = null;
    }
    if (this._keywordOverlay) {
      this._keywordOverlay.close();
      this._keywordOverlay = null;
    }
    this._exitBlockMode();
  }
}
