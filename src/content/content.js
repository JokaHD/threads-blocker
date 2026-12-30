/**
 * Thread Blocker - Content Script Entry Point
 *
 * Architecture:
 * - Shadow DOM host contains all extension UI (FAB, card, panel)
 * - DOM observer detects comments using site adapter
 * - Block mode applies highlight classes to page DOM
 * - Communication with service worker via chrome.runtime.sendMessage
 */

import { DOMObserver } from './dom-observer.js';
import { IDResolver } from './id-resolver.js';
import { TokenProvider } from './token-provider.js';
import { APIExecutor } from './api-executor.js';
import { SelectionManager } from './selection-manager.js';
import { getShadowRoot, getStackContainer } from './ui/shadow-host.js';
import { InlineControls } from './ui/inline-controls.js';
import { Panel } from './ui/panel.js';
import { StackPlacement } from './ui/stack-placement.js';
import { railTracker } from './rail-tracker.js';
import { MessageType } from '../shared/messages.js';
import { BlockState } from '../shared/constants.js';
import { installDebugGlobal } from './debug.js';
import { blockUser, unblockUser } from './threads-api.js';
import { KeywordHighlighter } from './keyword-highlighter.js';
import { threadsSiteRule } from './site-adapter.js';

console.log('[ThreadBlocker] Content script loaded on', window.location.href);

// Initialize Shadow DOM first
getShadowRoot();

// Shared right-rail view (scan, block mode, stack placement)
railTracker.init();

// Keep the stack clear of the right context rail
const stackPlacement = new StackPlacement(getStackContainer());
stackPlacement.init();

// Initialize modules
const domObserver = new DOMObserver();
domObserver.init();

const idResolver = new IDResolver();
const tokenProvider = new TokenProvider();
const selectionManager = new SelectionManager();
const inlineControls = new InlineControls(selectionManager, idResolver);

// Keyword highlight: paints matches via CSS.highlights, reports hits to the SW
const keywordHighlighter = new KeywordHighlighter({ siteRule: threadsSiteRule });
keywordHighlighter.onEnabledChange((on) => inlineControls.setKeywordHighlightState(on));
keywordHighlighter
  .init()
  .catch((e) => console.warn('[ThreadBlocker] Keyword highlighter init failed:', e));

// Wrap API functions to use tokenProvider
async function blockUserWithTokens(userId) {
  const tokens = await tokenProvider.getTokens();
  return blockUser(userId, tokens);
}

async function unblockUserWithTokens(userId) {
  const tokens = await tokenProvider.getTokens();
  return unblockUser(userId, tokens);
}

const apiExecutor = new APIExecutor(tokenProvider, {
  blockUser: blockUserWithTokens,
  unblockUser: unblockUserWithTokens,
});

// Register with Service Worker
chrome.runtime
  .sendMessage({ type: MessageType.REGISTER_EXECUTOR })
  .catch((e) => console.warn('[ThreadBlocker] Register executor failed:', e.message));

// Listen for queue updates via storage.onChanged
function handleStorageChange(changes, area) {
  if (area !== 'local' || !changes.queueNotify) return;
  const { items, status } = changes.queueNotify.newValue || {};
  if (!items || !status) return;

  panel.update(items, status);
  inlineControls.setQueuePaused(status.paused);

  if (status.queued > 0 || status.unblocking > 0) {
    apiExecutor.startPolling();
  }
}
chrome.storage.onChanged.addListener(handleStorageChange);

// Process discovered comments
function processComments(comments) {
  for (const comment of comments) {
    domObserver.markProcessed(comment.container, comment.username);
    inlineControls.inject(comment);
    selectionManager.recordSeen(comment.username);
    keywordHighlighter.process(comment.container, comment.username);
  }
}

function processExistingComments() {
  const comments = domObserver.findComments(document.body);
  console.log('[ThreadBlocker] Found', comments.length, 'comments on page');
  processComments(comments);
  // Observer scan ticks do this after their batch; the first pass has no tick
  keywordHighlighter.refresh();
  stackPlacement.updateIfUnanchored();
}

// Start DOM observation
domObserver.startObserving(
  (newComments) => {
    console.log('[ThreadBlocker] MutationObserver found', newComments.length, 'new comments');
    processComments(newComments);
    // Posts just laid out: the stack hugs their right edge
    stackPlacement.updateIfUnanchored();
  },
  () => keywordHighlighter.refresh(),
  // Selected by a click on something that was no comment: never block them
  (username) => selectionManager.deselect(username)
);

// Initialize UI (all in Shadow DOM). The queue Panel lives inside the
// block mode card; the collapsed FAB mirrors its progress as a badge.
inlineControls.init();
const panel = new Panel(inlineControls.getQueueSlot(), {
  onSummary: (summary) => inlineControls.setQueueSummary(summary),
});
panel.init();

// Install debug global
installDebugGlobal({ stackPlacement, keywordHighlighter });

// Process existing comments after DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', processExistingComments);
} else {
  processExistingComments();
}

// Fetch initial states from service worker
(async () => {
  try {
    const response = await chrome.runtime.sendMessage({ type: MessageType.GET_ALL_STATES });
    const statusResponse = await chrome.runtime.sendMessage({ type: MessageType.GET_QUEUE_STATUS });
    const items = response?.items || [];
    if (statusResponse?.status) {
      panel.update(items, statusResponse.status);
      inlineControls.setQueuePaused(statusResponse.status.paused);
      if (statusResponse.status.queued > 0 || statusResponse.status.unblocking > 0) {
        apiExecutor.startPolling();
      }
    }
    // Pick up users left RESOLVING by a tab that was reloaded or closed
    // mid-resolve. If that tab is in fact still resolving them, the second
    // UPDATE_RESOLVED_USER is a harmless no-op.
    const pending = items.filter((i) => i.state === BlockState.RESOLVING).map((i) => i.username);
    if (pending.length > 0) inlineControls.resolveUsers(pending);
  } catch (e) {
    console.warn('[ThreadBlocker] Failed to fetch initial states:', e);
  }
})();
