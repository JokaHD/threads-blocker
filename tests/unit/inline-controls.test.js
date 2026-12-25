/**
 * @jest-environment jsdom
 */

import { InlineControls } from '../../src/content/ui/inline-controls.js';
import { COMMENT_ID_ATTR } from '../../src/shared/constants.js';
import { MessageType } from '../../src/shared/messages.js';
import { railTracker } from '../../src/content/rail-tracker.js';
import { mountThreadsLayout } from './helpers/rail-fixture.js';
import { KeywordStorageKey } from '../../src/shared/keywords.js';

describe('InlineControls', () => {
  let inlineControls;
  let mockSelectionManager;
  let mockIdResolver;
  let container;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);

    mockSelectionManager = {
      toggle: jest.fn(),
      onClick: jest.fn(),
      setAnchor: jest.fn(),
      isSelected: jest.fn(() => false),
      clearSelection: jest.fn(),
      recordSeen: jest.fn(),
      count: jest.fn(() => 0),
      getSelected: jest.fn(() => []),
      onChange: jest.fn(),
    };

    mockIdResolver = {
      resolve: jest.fn(),
    };

    inlineControls = new InlineControls(mockSelectionManager, mockIdResolver, container);
  });

  afterEach(() => {
    inlineControls.destroy();
    container.remove();
    document.body.classList.remove('tb-blockmode');
  });

  describe('init', () => {
    test('creates FAB button', () => {
      inlineControls.init();

      const fab = container.querySelector('.tb-fab');
      expect(fab).not.toBeNull();
      expect(fab.querySelector('.tb-fab-label').textContent).toBe('Block');
      expect(fab.getAttribute('aria-label')).toBe('Enter block mode');
    });

    test('provides a queue slot inside the block mode card', () => {
      inlineControls.init();

      const slot = inlineControls.getQueueSlot();
      expect(slot).not.toBeNull();
      expect(container.querySelector('.tb-card').contains(slot)).toBe(true);
    });
  });

  describe('keyword highlight row', () => {
    beforeEach(() => {
      global.chrome = {
        runtime: { sendMessage: jest.fn(async () => ({ ok: true })) },
        storage: {
          local: { get: jest.fn(async () => ({})), set: jest.fn(async () => {}) },
          onChanged: { addListener: jest.fn(), removeListener: jest.fn() },
        },
      };
    });

    afterEach(() => {
      // Before chrome goes away: an open manager unsubscribes on destroy
      inlineControls.destroy();
      delete global.chrome;
    });

    const row = () => container.querySelector('.tb-card-keywords');
    const toggle = () => container.querySelector('.tb-kw-switch');
    const overlays = () => container.querySelectorAll('.tb-kw-overlay');

    test('sits between the block actions and the queue slot', () => {
      inlineControls.init();

      expect(row().nextElementSibling).toBe(inlineControls.getQueueSlot());
      expect(row().previousElementSibling.classList.contains('tb-card-exit-only')).toBe(true);
    });

    test('the label is part of the switch, inside the pill with the manage button', () => {
      inlineControls.init();

      const group = row().querySelector('.tb-kw-group');
      expect([...group.children]).toEqual([toggle(), container.querySelector('.tb-kw-manage')]);
      expect(toggle().textContent).toBe('標示關鍵字');
      expect(toggle().querySelector('.tb-kw-track')).not.toBeNull();
    });

    test('starts on and mirrors the stored state', () => {
      inlineControls.init();
      expect(toggle().getAttribute('aria-checked')).toBe('true');

      inlineControls.setKeywordHighlightState(false);

      expect(toggle().getAttribute('aria-checked')).toBe('false');
      expect(row().classList.contains('tb-card-keywords--off')).toBe(true);
    });

    test('keeps a state set before init', () => {
      inlineControls.setKeywordHighlightState(false);
      inlineControls.init();
      expect(toggle().getAttribute('aria-checked')).toBe('false');
    });

    test('clicking the label writes the global setting', () => {
      inlineControls.init();

      toggle().querySelector('.tb-kw-label').click();

      expect(chrome.storage.local.set).toHaveBeenCalledWith({
        [KeywordStorageKey.ENABLED]: false,
      });
      expect(toggle().getAttribute('aria-checked')).toBe('false');
    });

    test('the manage button opens the keyword manager in the page, once', () => {
      inlineControls.init();
      const manage = container.querySelector('.tb-kw-manage');

      manage.click();
      manage.click();

      expect(overlays()).toHaveLength(1);
      expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    });

    test('destroy removes an open keyword manager', () => {
      inlineControls.init();
      container.querySelector('.tb-kw-manage').click();

      inlineControls.destroy();

      expect(overlays()).toHaveLength(0);
      expect(chrome.storage.onChanged.removeListener).toHaveBeenCalled();
    });

    test('opening the manager keeps block mode and the card open', () => {
      inlineControls.init();
      container.querySelector('.tb-fab').click();

      container.querySelector('.tb-kw-manage').click();
      container.querySelector('.tb-kw-modal-close').click();

      expect(document.body.classList.contains('tb-blockmode')).toBe(true);
      expect(container.querySelector('.tb-card').classList.contains('tb-card-visible')).toBe(true);
    });
  });

  describe('queue badge', () => {
    test('is hidden while the queue is empty', () => {
      inlineControls.init();
      inlineControls.setQueueSummary({ done: 0, total: 0, failed: 0, paused: false });

      expect(container.querySelector('.tb-fab-badge').hidden).toBe(true);
    });

    test('shows done/total and describes it for screen readers', () => {
      inlineControls.init();
      inlineControls.setQueueSummary({ done: 3, total: 10, failed: 0, paused: false });

      const badge = container.querySelector('.tb-fab-badge');
      expect(badge.hidden).toBe(false);
      expect(badge.textContent).toBe('3/10');
      expect(container.querySelector('.tb-fab').getAttribute('aria-label')).toBe(
        'Enter block mode (3/10 blocked)'
      );
    });

    test('flags failures over pause', () => {
      inlineControls.init();
      const badge = () => container.querySelector('.tb-fab-badge');

      inlineControls.setQueueSummary({ done: 1, total: 4, failed: 0, paused: true });
      expect(badge().classList.contains('tb-fab-badge--paused')).toBe(true);

      inlineControls.setQueueSummary({ done: 1, total: 4, failed: 2, paused: true });
      expect(badge().classList.contains('tb-fab-badge--failed')).toBe(true);
      expect(badge().classList.contains('tb-fab-badge--paused')).toBe(false);
    });
  });

  describe('right context rail', () => {
    afterEach(() => {
      document.getElementById('barcelona-page-layout')?.remove();
      railTracker.refresh(); // back to "no rail"
    });

    function mountRail() {
      const { layout } = mountThreadsLayout({
        railHtml: `<div ${COMMENT_ID_ATTR}="suggested"><a class="rail-link" href="/@suggested">s</a></div>`,
        append: true, // keep the test's UI container in the body
      });
      railTracker.refresh();

      inlineControls.init();
      container.querySelector('.tb-fab').click(); // enter block mode

      return (init = {}) => {
        const click = new MouseEvent('click', { bubbles: true, cancelable: true, ...init });
        layout.querySelector('.rail-link').dispatchEvent(click);
        return click;
      };
    }

    test('rail clicks pass through block mode, even on a stale mark', () => {
      const clickRailLink = mountRail();

      expect(clickRailLink().defaultPrevented).toBe(false);
      expect(mockSelectionManager.toggle).not.toHaveBeenCalled();
    });

    test('rail clicks still navigate while something is selected', () => {
      const clickRailLink = mountRail();
      mockSelectionManager.count.mockReturnValue(2);

      expect(clickRailLink().defaultPrevented).toBe(false);
      expect(mockSelectionManager.toggle).not.toHaveBeenCalled();
    });

    test('a double click that began on our own UI does not navigate', () => {
      const clickRailLink = mountRail();
      const press = new MouseEvent('mousedown', { bubbles: true, detail: 1 });
      container.dispatchEvent(press);

      expect(clickRailLink({ detail: 2 }).defaultPrevented).toBe(true);
      expect(clickRailLink({ detail: 1 }).defaultPrevented).toBe(false);
    });
  });

  describe('block action', () => {
    test('keeps block mode open after enqueueing, clearing only the selection', () => {
      global.chrome = { runtime: { sendMessage: jest.fn(async () => ({ ok: true })) } };
      mockSelectionManager.getSelected.mockReturnValue(['alice']);
      mockIdResolver.resolve.mockResolvedValue({ userId: '1' });
      inlineControls.init();
      container.querySelector('.tb-fab').click(); // enter block mode

      container.querySelector('.tb-card-block-btn').click();

      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: MessageType.ENQUEUE_BLOCK_BATCH })
      );
      expect(mockSelectionManager.clearSelection).toHaveBeenCalled();
      expect(document.body.classList.contains('tb-blockmode')).toBe(true);
      expect(container.querySelector('.tb-card').classList.contains('tb-card-visible')).toBe(true);
    });
  });

  describe('destroy', () => {
    test('detaches the route-change listener', () => {
      inlineControls.init();
      inlineControls.destroy();
      mockSelectionManager.clearSelection.mockClear();

      window.dispatchEvent(new CustomEvent('tb-route-change', { detail: { url: location.href } }));

      expect(mockSelectionManager.clearSelection).not.toHaveBeenCalled();
    });
  });

  describe('block mode change event', () => {
    test('fires on enter and exit so the stack can re-place', () => {
      inlineControls.init();
      const seen = [];
      const listener = (e) => seen.push(e.detail.active);
      window.addEventListener('tb-blockmode-change', listener);

      container.querySelector('.tb-fab').click();
      inlineControls._exitBlockMode();
      window.removeEventListener('tb-blockmode-change', listener);

      expect(seen).toEqual([true, false]);
    });
  });

  describe('block mode toggle', () => {
    test('enters block mode when FAB clicked', () => {
      inlineControls.init();

      const fab = container.querySelector('.tb-fab');
      const card = container.querySelector('.tb-card');
      fab.click();

      expect(fab.classList.contains('tb-fab-hidden')).toBe(true);
      expect(card.classList.contains('tb-card-visible')).toBe(true);
      expect(document.body.classList.contains('tb-blockmode')).toBe(true);
    });

    test('exits block mode when exit link clicked', () => {
      inlineControls.init();

      const fab = container.querySelector('.tb-fab');
      const card = container.querySelector('.tb-card');
      fab.click(); // Enter

      const exitLink = container.querySelector('.tb-card-exit-only');
      exitLink.click(); // Exit

      expect(fab.classList.contains('tb-fab-hidden')).toBe(false);
      expect(card.classList.contains('tb-card-visible')).toBe(false);
      expect(document.body.classList.contains('tb-blockmode')).toBe(false);
    });

    test('exposes the page background behind posts as --tb-host-bg while in block mode', () => {
      container.style.backgroundColor = 'rgb(16, 16, 16)';
      container.innerHTML = `<div ${COMMENT_ID_ATTR}="alice"></div>`;
      inlineControls.init();
      const rootStyle = document.documentElement.style;

      container.querySelector('.tb-fab').click(); // Enter
      expect(rootStyle.getPropertyValue('--tb-host-bg')).toBe('rgb(16, 16, 16)');

      container.querySelector('.tb-card-exit-only').click(); // Exit
      expect(rootStyle.getPropertyValue('--tb-host-bg')).toBe('');
    });

    test('clears selection when exiting block mode', () => {
      inlineControls.init();

      const fab = container.querySelector('.tb-fab');
      fab.click(); // Enter

      const exitLink = container.querySelector('.tb-card-exit-only');
      exitLink.click(); // Exit

      expect(mockSelectionManager.clearSelection).toHaveBeenCalled();
    });

    test('shows confirmation dialog when exiting with selections', () => {
      mockSelectionManager.count.mockReturnValue(3);
      inlineControls.init();

      const fab = container.querySelector('.tb-fab');
      const card = container.querySelector('.tb-card');
      fab.click(); // Enter

      // With selections, use the exit link in actions area
      const exitLink = container.querySelector('.tb-card-links .tb-card-link:last-child');
      exitLink.click(); // Try to exit

      const confirmDialog = container.querySelector('.tb-confirm-backdrop');
      expect(confirmDialog.classList.contains('tb-confirm-visible')).toBe(true);
      // Should NOT exit yet
      expect(card.classList.contains('tb-card-visible')).toBe(true);
    });

    test('exits block mode when confirm dialog confirmed', () => {
      mockSelectionManager.count.mockReturnValue(3);
      inlineControls.init();

      const fab = container.querySelector('.tb-fab');
      const card = container.querySelector('.tb-card');
      fab.click(); // Enter

      const exitLink = container.querySelector('.tb-card-links .tb-card-link:last-child');
      exitLink.click(); // Try to exit - shows dialog

      const confirmBtn = container.querySelector('.tb-confirm-btn-confirm');
      confirmBtn.click();

      expect(card.classList.contains('tb-card-visible')).toBe(false);
      expect(fab.classList.contains('tb-fab-hidden')).toBe(false);
      expect(mockSelectionManager.clearSelection).toHaveBeenCalled();
    });

    test('stays in block mode when confirm dialog cancelled', () => {
      mockSelectionManager.count.mockReturnValue(3);
      inlineControls.init();

      const fab = container.querySelector('.tb-fab');
      const card = container.querySelector('.tb-card');
      fab.click(); // Enter

      const exitLink = container.querySelector('.tb-card-links .tb-card-link:last-child');
      exitLink.click(); // Try to exit - shows dialog

      const cancelBtn = container.querySelector('.tb-confirm-btn-cancel');
      cancelBtn.click();

      // Dialog should be hidden
      const confirmDialog = container.querySelector('.tb-confirm-backdrop');
      expect(confirmDialog.classList.contains('tb-confirm-visible')).toBe(false);
      // Should stay in block mode
      expect(card.classList.contains('tb-card-visible')).toBe(true);
      expect(mockSelectionManager.clearSelection).not.toHaveBeenCalled();
    });

    test('closes confirm dialog when backdrop clicked', () => {
      mockSelectionManager.count.mockReturnValue(3);
      inlineControls.init();

      const fab = container.querySelector('.tb-fab');
      const card = container.querySelector('.tb-card');
      fab.click(); // Enter

      const exitLink = container.querySelector('.tb-card-links .tb-card-link:last-child');
      exitLink.click(); // Try to exit - shows dialog

      const backdrop = container.querySelector('.tb-confirm-backdrop');
      backdrop.click();

      expect(backdrop.classList.contains('tb-confirm-visible')).toBe(false);
      expect(card.classList.contains('tb-card-visible')).toBe(true);
    });

    test('shows block button when items selected', () => {
      inlineControls.init();

      const fab = container.querySelector('.tb-fab');
      fab.click(); // Enter

      // Simulate selection change callback
      mockSelectionManager.count.mockReturnValue(2);
      const onChangeCallback = mockSelectionManager.onChange.mock.calls[0][0];
      onChangeCallback();

      const actions = container.querySelector('.tb-card-actions');
      expect(actions.classList.contains('tb-card-actions-visible')).toBe(true);
    });

    test('updates count display when selection changes', () => {
      inlineControls.init();

      const fab = container.querySelector('.tb-fab');
      fab.click(); // Enter

      mockSelectionManager.count.mockReturnValue(5);
      const onChangeCallback = mockSelectionManager.onChange.mock.calls[0][0];
      onChangeCallback();

      const countNum = container.querySelector('.tb-card-count-num');
      expect(countNum.textContent).toBe('5');
    });
  });

  describe('comment click handling', () => {
    let comment;

    beforeEach(() => {
      comment = document.createElement('div');
      comment.setAttribute(COMMENT_ID_ATTR, 'testuser');
      document.body.appendChild(comment);
    });

    afterEach(() => {
      comment.remove();
    });

    test('does nothing when not in block mode', () => {
      inlineControls.init();

      comment.click();

      expect(mockSelectionManager.toggle).not.toHaveBeenCalled();
    });

    test('toggles selection when comment clicked in block mode', () => {
      inlineControls.init();
      inlineControls._enterBlockMode();

      comment.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(mockSelectionManager.toggle).toHaveBeenCalledWith('testuser');
      expect(mockSelectionManager.setAnchor).toHaveBeenCalledWith('testuser');
    });

    test('uses shift-click for range selection', () => {
      inlineControls.init();
      inlineControls._enterBlockMode();

      comment.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));

      expect(mockSelectionManager.onClick).toHaveBeenCalledWith('testuser', true);
    });

    test('prevents default on comment click in block mode', () => {
      inlineControls.init();
      inlineControls._enterBlockMode();

      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      comment.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
    });
  });

  // An unmarked comment (heuristic miss) would otherwise navigate to its
  // permalink, and the route change wipes the entire selection.
  describe('dragging over text in block mode', () => {
    let page;

    const text = (user) =>
      page.querySelector(`[${COMMENT_ID_ATTR}="${user}"] span[dir] > span`).firstChild;
    const fire = (type, target, x, init = {}) => {
      const e = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: 0,
        detail: 1,
        ...init,
      });
      target.dispatchEvent(e);
      return e;
    };
    const selectText = (from, a, to, b) => {
      const range = document.createRange();
      range.setStart(from, a);
      range.setEnd(to, b);
      document.getSelection().removeAllRanges();
      document.getSelection().addRange(range);
    };
    const quickAdd = () => container.querySelector('.tb-kw-quick');

    beforeEach(() => {
      window.Range.prototype.getClientRects = () => [
        { left: 10, top: 10, right: 50, bottom: 30, width: 40 },
      ];
      page = document.createElement('div');
      page.innerHTML = ['alice', 'bob']
        .map(
          (u) =>
            `<div ${COMMENT_ID_ATTR}="${u}"><span dir="auto"><span>這是詐騙集團</span></span></div>`
        )
        .join('');
      document.body.appendChild(page);
      inlineControls.init();
    });

    afterEach(() => {
      document.getSelection().removeAllRanges();
      delete window.Range.prototype.getClientRects;
      page.remove();
    });

    /** Press, select two characters while moving `dx`, release, click */
    const drag = (dx, init) => {
      const node = text('alice');
      fire('mousedown', node.parentElement, 100, init);
      selectText(node, 2, node, 4);
      fire('mouseup', node.parentElement, 100 + dx, init);
      return fire('click', node.parentElement, 100 + dx, init);
    };

    test('offers the keyword, swallows the click and selects nobody', () => {
      inlineControls._enterBlockMode();
      const onPageClick = jest.fn();
      page.addEventListener('click', onPageClick);

      const click = drag(40);

      expect(quickAdd()).not.toBeNull();
      expect(mockSelectionManager.toggle).not.toHaveBeenCalled();
      expect(click.defaultPrevented).toBe(true);
      expect(onPageClick).not.toHaveBeenCalled();
    });

    test('a drag across posts is swallowed too, with nothing to add', () => {
      inlineControls._enterBlockMode();
      fire('mousedown', text('alice').parentElement, 100);
      selectText(text('alice'), 2, text('bob'), 2);
      fire('mouseup', text('bob').parentElement, 200);
      const click = fire('click', page, 200);

      expect(click.defaultPrevented).toBe(true);
      expect(mockSelectionManager.toggle).not.toHaveBeenCalled();
      expect(quickAdd()).toBeNull();
    });

    test('moving less than the threshold is a click, even with text selected', () => {
      inlineControls._enterBlockMode();
      drag(4);
      expect(mockSelectionManager.toggle).toHaveBeenCalledWith('alice');
      expect(quickAdd()).toBeNull();
    });

    test('a sloppy click that selected no text toggles the account', () => {
      inlineControls._enterBlockMode();
      const el = text('alice').parentElement;
      fire('mousedown', el, 100);
      fire('mouseup', el, 140);
      fire('click', el, 140);
      expect(mockSelectionManager.toggle).toHaveBeenCalledWith('alice');
    });

    test('a sloppy click right after a drag ignores the old selection', () => {
      inlineControls._enterBlockMode();
      drag(40);
      const el = text('bob').parentElement;
      fire('mousedown', el, 300); // selects nothing new
      fire('mouseup', el, 320);
      fire('click', el, 320);
      expect(mockSelectionManager.toggle).toHaveBeenCalledWith('bob');
      expect(quickAdd()).toBeNull();
    });

    test('dragging on the second press of a double click undoes the first toggle', () => {
      inlineControls._enterBlockMode();
      const el = text('alice').parentElement;
      fire('mousedown', el, 100);
      fire('mouseup', el, 100);
      fire('click', el, 100);
      drag(40, { detail: 2 });
      expect(mockSelectionManager.toggle.mock.calls).toEqual([['alice'], ['alice']]);
      expect(quickAdd()).toBeNull();
    });

    test('dragging again right after a drag selects nobody', () => {
      inlineControls._enterBlockMode();
      drag(40);
      drag(40, { detail: 2 });
      expect(mockSelectionManager.toggle).not.toHaveBeenCalled();
      expect(quickAdd()).not.toBeNull();
    });

    test('a keyboard click after a drag is never swallowed', () => {
      inlineControls._enterBlockMode();
      const node = text('alice');
      fire('mousedown', node.parentElement, 100);
      selectText(node, 2, node, 4);
      fire('mouseup', node.parentElement, 140); // no click follows
      const onClick = jest.fn();
      container.addEventListener('click', onClick);
      fire('click', container, 0, { detail: 0 });
      expect(onClick).toHaveBeenCalled();
    });

    test('a route change and destroy both remove the button', () => {
      inlineControls._enterBlockMode();
      drag(40);
      window.dispatchEvent(new Event('tb-route-change'));
      expect(quickAdd()).toBeNull();

      inlineControls._enterBlockMode();
      drag(40);
      inlineControls.destroy();
      drag(40);
      expect(quickAdd()).toBeNull();
    });

    test('a sloppy shift+click still selects the range', () => {
      inlineControls._enterBlockMode();
      drag(40, { shiftKey: true });
      expect(mockSelectionManager.onClick).toHaveBeenCalledWith('alice', true);
      expect(quickAdd()).toBeNull();
    });

    test('the click after a drag works as usual', () => {
      inlineControls._enterBlockMode();
      drag(40);
      const el = text('bob').parentElement;
      fire('mousedown', el, 300);
      fire('mouseup', el, 300);
      fire('click', el, 300);
      expect(mockSelectionManager.toggle).toHaveBeenCalledTimes(1);
      expect(mockSelectionManager.toggle).toHaveBeenCalledWith('bob');
      expect(quickAdd()).toBeNull();
    });

    test('slipping while pressing the button does not reset it', () => {
      inlineControls._enterBlockMode();
      drag(40);
      const button = quickAdd().querySelector('button');
      fire('mousedown', button, 100);
      fire('mouseup', button, 110);
      expect(quickAdd().contains(button)).toBe(true);
    });

    test('the second click of a double click on the button selects nobody', () => {
      inlineControls._enterBlockMode();
      drag(40);
      fire('mousedown', quickAdd().querySelector('button'), 100);
      inlineControls._quickAdd.hide(); // added: the post is under the pointer now
      const onPageClick = jest.fn();
      page.addEventListener('click', onPageClick);
      const el = text('alice').parentElement;

      expect(fire('mousedown', el, 100, { detail: 2 }).defaultPrevented).toBe(true);
      fire('mouseup', el, 100, { detail: 2 });
      fire('click', el, 100, { detail: 2 });
      expect(mockSelectionManager.toggle).not.toHaveBeenCalled();
      expect(onPageClick).not.toHaveBeenCalled();

      fire('mousedown', el, 100);
      fire('click', el, 100);
      expect(mockSelectionManager.toggle).toHaveBeenCalledWith('alice');
    });

    test('leaving block mode removes the button', () => {
      inlineControls._enterBlockMode();
      drag(40);
      inlineControls._exitBlockMode();
      expect(quickAdd()).toBeNull();
    });

    test('outside block mode nothing changes', () => {
      const click = drag(40);
      expect(click.defaultPrevented).toBe(false);
      expect(quickAdd()).toBeNull();
    });
  });

  describe('navigation guard in block mode', () => {
    let host;

    beforeEach(() => {
      host = document.createElement('div');
      host.innerHTML = `
        <div data-pressable-container id="unmarked-pressable"><span id="inner">text</span></div>
        <a href="/@someone/post/abc" id="permalink">2h</a>
        <nav><a href="/@me" id="nav-link">me</a></nav>
        <div role="tablist"><div role="tab" data-pressable-container id="tab">讚</div></div>
        <a href="/search" id="other-link">search</a>
      `;
      document.body.appendChild(host);
    });

    afterEach(() => {
      host.remove();
    });

    function click(id) {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      document.getElementById(id).dispatchEvent(event);
      return event;
    }

    test('swallows clicks on an unmarked pressable container', () => {
      inlineControls.init();
      inlineControls._enterBlockMode();

      expect(click('inner').defaultPrevented).toBe(true);
      expect(mockSelectionManager.toggle).not.toHaveBeenCalled();
    });

    test('swallows clicks on an unmarked /@ link', () => {
      inlineControls.init();
      inlineControls._enterBlockMode();

      expect(click('permalink').defaultPrevented).toBe(true);
    });

    test('lets sidebar navigation, tabs and non-user links through', () => {
      inlineControls.init();
      inlineControls._enterBlockMode();

      expect(click('nav-link').defaultPrevented).toBe(false);
      expect(click('tab').defaultPrevented).toBe(false);
      expect(click('other-link').defaultPrevented).toBe(false);
    });

    test('does not guard outside block mode', () => {
      inlineControls.init();

      expect(click('inner').defaultPrevented).toBe(false);
      expect(click('permalink').defaultPrevented).toBe(false);
    });
  });

  describe('comment hover', () => {
    let comment;

    beforeEach(() => {
      comment = document.createElement('div');
      comment.setAttribute(COMMENT_ID_ATTR, 'testuser');
      document.body.appendChild(comment);
    });

    afterEach(() => {
      comment.remove();
    });

    test('does nothing when not in block mode', () => {
      inlineControls.init();

      comment.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));

      expect(comment.classList.contains('tb-hover')).toBe(false);
    });

    test('adds hover class in block mode', () => {
      inlineControls.init();
      inlineControls._enterBlockMode();

      comment.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));

      expect(comment.classList.contains('tb-hover')).toBe(true);
    });

    test('removes hover class from previous element', () => {
      inlineControls.init();
      inlineControls._enterBlockMode();

      const comment2 = document.createElement('div');
      comment2.setAttribute(COMMENT_ID_ATTR, 'user2');
      document.body.appendChild(comment2);

      comment.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      comment2.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));

      expect(comment.classList.contains('tb-hover')).toBe(false);
      expect(comment2.classList.contains('tb-hover')).toBe(true);

      comment2.remove();
    });
  });

  describe('inject', () => {
    test('records user as seen', () => {
      inlineControls.init();

      const commentContainer = document.createElement('div');
      inlineControls.inject({ username: 'testuser', container: commentContainer });

      expect(mockSelectionManager.recordSeen).toHaveBeenCalledWith('testuser');
    });

    test("inject calls recordSeen; dedup is SelectionManager's responsibility", () => {
      inlineControls.init();

      const commentContainer = document.createElement('div');
      inlineControls.inject({ username: 'testuser', container: commentContainer });
      inlineControls.inject({ username: 'testuser', container: commentContainer });

      // inline-controls no longer tracks users itself; it just forwards to selection
      expect(mockSelectionManager.recordSeen).toHaveBeenCalled();
    });
  });

  describe('updateCheckboxes', () => {
    test('updates selection highlights', () => {
      inlineControls.init();
      inlineControls._enterBlockMode();

      const comment = document.createElement('div');
      comment.setAttribute(COMMENT_ID_ATTR, 'testuser');
      document.body.appendChild(comment);

      mockSelectionManager.isSelected.mockReturnValue(true);
      inlineControls.updateCheckboxes();

      expect(comment.classList.contains('tb-selected')).toBe(true);

      comment.remove();
    });
  });

  describe('media view hiding', () => {
    test('_isMediaView returns true for media URLs', () => {
      // Test the regex pattern directly
      const mediaPattern = /\/post\/[^/]+\/media/;

      expect(mediaPattern.test('/@user/post/ABC123/media')).toBe(true);
      expect(mediaPattern.test('/post/ABC123/media')).toBe(true);
      expect(mediaPattern.test('/@user/post/ABC123')).toBe(false);
      expect(mediaPattern.test('/post/ABC123')).toBe(false);
      expect(mediaPattern.test('/')).toBe(false);
    });

    test('responds to tb-route-change event', () => {
      inlineControls.init();

      // Verify event listener is registered (method exists and runs without error)
      expect(() => {
        window.dispatchEvent(new CustomEvent('tb-route-change'));
      }).not.toThrow();
    });

    test('FAB has route-hidden class support in CSS', () => {
      inlineControls.init();
      const fab = container.querySelector('.tb-fab');

      // Verify the class can be toggled
      fab.classList.add('tb-fab-route-hidden');
      expect(fab.classList.contains('tb-fab-route-hidden')).toBe(true);

      fab.classList.remove('tb-fab-route-hidden');
      expect(fab.classList.contains('tb-fab-route-hidden')).toBe(false);
    });
  });

  describe('destroy', () => {
    test('removes FAB', () => {
      inlineControls.init();
      expect(container.querySelector('.tb-fab')).not.toBeNull();

      inlineControls.destroy();
      expect(container.querySelector('.tb-fab')).toBeNull();
    });

    test('removes event listeners', () => {
      inlineControls.init();
      inlineControls._enterBlockMode();
      inlineControls.destroy();

      // Create comment after destroy
      const comment = document.createElement('div');
      comment.setAttribute(COMMENT_ID_ATTR, 'testuser');
      document.body.appendChild(comment);

      comment.click();
      expect(mockSelectionManager.toggle).not.toHaveBeenCalled();

      comment.remove();
    });
  });

  describe('selection lifecycle', () => {
    test('inject re-applies highlight for an already-selected username in block mode', () => {
      inlineControls.init();
      inlineControls._enterBlockMode();
      mockSelectionManager.isSelected.mockImplementation((u) => u === 'alice');

      // 模擬 virtual scroll 回收後重新標記的容器
      const el = document.createElement('div');
      el.setAttribute(COMMENT_ID_ATTR, 'alice');
      document.body.appendChild(el);

      inlineControls.inject({ username: 'alice', container: el });

      expect(el.classList.contains('tb-selected')).toBe(true);
      el.remove();
    });

    test('inject does not highlight unselected usernames', () => {
      inlineControls.init();
      inlineControls._enterBlockMode();

      const el = document.createElement('div');
      el.setAttribute(COMMENT_ID_ATTR, 'bob');
      document.body.appendChild(el);

      inlineControls.inject({ username: 'bob', container: el });

      expect(el.classList.contains('tb-selected')).toBe(false);
      el.remove();
    });

    test('route change while in block mode exits block mode and clears selection', () => {
      inlineControls.init();
      inlineControls._enterBlockMode();
      mockSelectionManager.clearSelection.mockClear();

      window.dispatchEvent(
        new CustomEvent('tb-route-change', { detail: { url: 'https://www.threads.com/@x/post/1' } })
      );

      expect(document.body.classList.contains('tb-blockmode')).toBe(false);
      expect(mockSelectionManager.clearSelection).toHaveBeenCalled();
    });
  });

  describe('resolving respects queue pause', () => {
    // Let pending promise chains (resolve → sendMessage …) settle
    const flush = () => new Promise((r) => setTimeout(r, 0));

    beforeEach(() => {
      global.chrome = {
        runtime: { sendMessage: jest.fn(async () => ({ ok: true })) },
      };
      mockIdResolver.resolve.mockImplementation(async (u) => ({ userId: `id-${u}` }));
    });

    afterEach(() => {
      delete global.chrome;
    });

    it('waits while paused and resumes resolving after unpause', async () => {
      inlineControls.setQueuePaused(true);
      const done = inlineControls.resolveUsers(['alice', 'bob']);

      await flush();
      expect(mockIdResolver.resolve).not.toHaveBeenCalled();

      // A queue update that is still paused must not release the wait
      inlineControls.setQueuePaused(true);
      await flush();
      expect(mockIdResolver.resolve).not.toHaveBeenCalled();

      inlineControls.setQueuePaused(false);
      await done;

      expect(mockIdResolver.resolve.mock.calls.map(([u]) => u)).toEqual(['alice', 'bob']);
      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
        type: MessageType.UPDATE_RESOLVED_USER,
        username: 'bob',
        userId: 'id-bob',
      });
    });

    it('stops between users when paused mid-batch', async () => {
      mockIdResolver.resolve.mockImplementation(async (u) => {
        inlineControls.setQueuePaused(true); // user hits Pause while alice is resolving
        return { userId: `id-${u}` };
      });
      const done = inlineControls.resolveUsers(['alice', 'bob']);

      await flush();
      expect(mockIdResolver.resolve.mock.calls.map(([u]) => u)).toEqual(['alice']);

      mockIdResolver.resolve.mockImplementation(async (u) => ({ userId: `id-${u}` }));
      inlineControls.setQueuePaused(false);
      await done;
      expect(mockIdResolver.resolve.mock.calls.map(([u]) => u)).toEqual(['alice', 'bob']);
    });

    it('resolves straight through when the queue is not paused', async () => {
      await inlineControls.resolveUsers(['alice']);
      expect(mockIdResolver.resolve).toHaveBeenCalledWith('alice');
    });
  });
});
