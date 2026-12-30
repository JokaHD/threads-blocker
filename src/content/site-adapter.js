/**
 * Site adapter for Threads.com
 * Centralizes all Threads-specific DOM knowledge.
 */

import { escapeRegex } from '../shared/utils.js';
import { COMMENT_ID_ATTR } from '../shared/constants.js';
import { hashText } from '../shared/keywords.js';

const USERNAME_PATTERN = /^\/@([a-zA-Z0-9_.]+)$/;

// Any link into a user's space (profile, post permalink).
const USERNAME_SELECTOR = 'a[href^="/@"]';

// Bare username text (no /@ prefix) — used for dialog user-list rows
// where the username exists only as a text node.
const USERNAME_TEXT_PATTERN = /^[a-zA-Z0-9_.]+$/;

// Post permalink, e.g. the timestamp link on quote rows. The username in a
// permalink is the post owner — for a quote row, the quoter.
const POST_PERMALINK_PATTERN = /^\/@([a-zA-Z0-9_.]+)\/post\/[^/]+$/;

// Whitelist of pathnames where extension UI (FAB / block mode) is shown.
// Anything not matching is treated as an unsupported page (e.g. /insights,
// /messages/*, /settings/*).
const SUPPORTED_PATH_PATTERNS = [
  /^\/$/, // home / feed
  /^\/@[^/]+(\/.*)?$/, // profile and post detail under a user
  /^\/saved\/?$/,
  /^\/following(\/.*)?$/,
  /^\/ghost_posts\/?$/,
  /^\/liked\/?$/,
  /^\/search(\/.*)?$/, // search page (with sub-tabs)
];

// Right context rail (see findRightRail). Layout root id observed on
// threads.com 2026-11-05; width bounds bracket the observed 320px column.
const PAGE_LAYOUT_ID = 'barcelona-page-layout';
const RAIL_MIN_WIDTH = 200;
const RAIL_MAX_WIDTH = 480;
const CONTENT_SAMPLE_LIMIT = 20;
const CONTENT_VISIT_LIMIT = 200;

// Media lightbox view — UI is hidden even though path is under /@*
const MEDIA_VIEW_PATTERN = /\/post\/[^/]+\/media/;

// Text that is never post body (semantic tier — no Threads class names):
// profile / permalink anchors (author, timestamp, @mentions), timestamps,
// action buttons (like / reply / translate) and their counts, and the
// post page's inline reply box (its placeholder sits in [role="none"]).
const NON_BODY_TEXT_SELECTOR = [
  'a[href^="/@"]',
  'time',
  'button',
  '[role="button"]',
  '[role="none"]',
  'svg',
  'script',
  'style',
].join(', ');

// Post body tier, measured with scripts/debug-keyword-dom.js (home feed and
// post page, 2026-11-06): body text sits in span[dir="auto"] > span, with no
// block element in between. Candidates, in fallback order:
//   1. span[dir="auto"] outside any link, no <div> between it and the text
//      (chosen; risk medium: an i18n attribute React keeps on every text run,
//      breaks only if Threads drops it). Leaves out topic chips and tags
//      (span inside a block link) and the "1 / 5" counter (divs inside).
//   2. Semantic tier only (NON_BODY_TEXT_SELECTOR), used when a post has no own
//      span[dir="auto"] at all, i.e. the structure changed (risk: lets topic
//      chips, tags and the counter in).
//   3. Obfuscated class names (rejected: they change with every deploy).
const BODY_SPAN_SELECTOR = 'span[dir="auto"]';

// Which tier getBodyTextNodes used, per call (window.__TB_DEBUG__()).
// measuredEmpty: measured tier found no body where the semantic tier saw text
const bodyTierCounts = { measured: 0, semantic: 0, measuredEmpty: 0 };

/** Tier 1: the text node is a body text run (see BODY_SPAN_SELECTOR) */
function isInBodySpan(node, container) {
  // One walk up to the container: no <div> below the nearest span[dir=auto],
  // no link above it (hot path: every body node of every post, each tick)
  let span = null;
  for (let el = node.parentElement; el && el !== container; el = el.parentElement) {
    if (!span) {
      if (el.matches(BODY_SPAN_SELECTOR)) {
        // Body runs are always wrapped once more (span[dir=auto] > span);
        // text set straight on it is a label, e.g. the "作者" reply badge
        if (el === node.parentElement) return false;
        span = el;
      } else if (el.tagName === 'DIV') {
        return false;
      }
    } else if (el.tagName === 'A') {
      return false;
    }
  }
  return !!span;
}

/** Tier 2: text nodes of the container's own post, minus the non-body ones */
function semanticBodyTextNodes(container) {
  const nodes = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || !node.data.trim()) return NodeFilter.FILTER_REJECT;
      if (parent.closest(`[${COMMENT_ID_ATTR}]`) !== container) return NodeFilter.FILTER_REJECT;
      const excluded = parent.closest(NON_BODY_TEXT_SELECTOR);
      if (excluded && container.contains(excluded)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node);
  return nodes;
}

export const threadsSiteRule = {
  id: 'threads',
  match: /^https:\/\/www\.threads\.com\//,

  // Username link selector
  usernameSelector: USERNAME_SELECTOR,
  usernamePattern: USERNAME_PATTERN,

  /**
   * Check if a link is an avatar link (should be ignored).
   * Avatar links: text is "個人檔案" (profile in Chinese), or large square (60x60).
   * Text links: text is the actual username.
   */
  isAvatarLink(link) {
    const text = link.textContent?.trim();
    if (text === '個人檔案') return true;

    // Image-only links (no text, just <img>) are always avatars
    if (link.querySelector('img') && !text) return true;

    const rect = link.getBoundingClientRect();
    if (rect.width > 40 && rect.height > 40) return true;

    return false;
  },

  /**
   * Check if a link is inside a navigation container (sidebar, nav bar).
   * These should never be treated as comment authors.
   */
  isNavigationLink(link) {
    return !!link.closest('nav, [role="navigation"]');
  },

  /**
   * Find the right-hand context rail (added 2026-11): a sticky ~320px
   * column showing the focused user's profile, quotes and follow
   * suggestions. Present on every supported page; collapsed (not rendered
   * or zero-size) on narrow windows. It carries no semantic marker, so every
   * candidate must also pass _isRightRailShaped().
   *
   * Candidates, most to least stable (verified 2026-11-05 debug, vw 1745):
   *   1. `aside, [role="complementary"]` — semantic; absent today, kept so a
   *      future ARIA landmark is picked up first
   *   2. `#barcelona-page-layout > *`   — Meta's layout root id; the rail is
   *      its direct sticky child (fragile if the id is renamed). The id can
   *      repeat: a hidden copy per previous SPA route, so all are checked
   *   3. elementsFromPoint probe near the right viewport edge — layout-only,
   *      survives id/structure changes but depends on hit-testing
   * Uncached layout probe — read it through RailTracker (rail-tracker.js),
   * which shares one result between scanning, block mode and placement.
   * Failure mode: null → links are scanned as before and the extension
   * stack stays at its default position. Never a wrong exclusion of the
   * center column, because the shape check requires the right ~45% of the
   * viewport.
   *
   * @returns {Element|null}
   */
  findRightRail() {
    for (const el of document.querySelectorAll('aside, [role="complementary"]')) {
      if (this._isRightRailShaped(el)) return el;
    }

    // Every match, not getElementById: after SPA navigation the previous
    // route's layout stays in the DOM, hidden, with the same id (2026-11-06)
    for (const layout of document.querySelectorAll(`[id="${PAGE_LAYOUT_ID}"]`)) {
      for (const el of layout.children) {
        if (this._isRightRailShaped(el)) return el;
      }
    }

    if (typeof document.elementsFromPoint === 'function') {
      const hits = document.elementsFromPoint(window.innerWidth - 40, window.innerHeight / 2);
      for (const hit of hits) {
        for (let el = hit; el && el !== document.body; el = el.parentElement) {
          if (this._isRightRailShaped(el)) return el;
        }
      }
    }

    return null;
  },

  /**
   * Rail shape: sticky/fixed, column-sized, tall, and on the right side.
   * Rect-based, so it is always false in rect-less test environments.
   */
  _isRightRailShaped(el) {
    const rect = el.getBoundingClientRect();
    if (rect.width < RAIL_MIN_WIDTH || rect.width > RAIL_MAX_WIDTH) return false;
    if (rect.height < window.innerHeight * 0.5) return false;
    if (rect.left < window.innerWidth * 0.55) return false;
    const position = getComputedStyle(el).position;
    return position === 'sticky' || position === 'fixed';
  },

  /**
   * Right edge of the center (feed) column, for placing UI beside the rail.
   * Measured from post containers outside the rail and nav —
   * `[data-pressable-container]`, the same Meta attribute findContainer
   * trusts — bounded to the first CONTENT_SAMPLE_LIMIT laid-out ones (posts
   * share one right edge; the max absorbs narrower quoted embeds), and to
   * CONTENT_VISIT_LIMIT candidates overall.
   *
   * @param {Element|null} rail
   * @param {{left: number}} [railRect] - the rail's rect, if already read
   * @returns {number|null} null when no post is laid out yet
   */
  getContentRight(rail, railRect = rail?.getBoundingClientRect()) {
    const railLeft = railRect?.left ?? Infinity;
    let max = null;
    let sampled = 0;
    let visited = 0;
    for (const el of document.querySelectorAll('[data-pressable-container]')) {
      if (++visited > CONTENT_VISIT_LIMIT) break;
      if (rail?.contains(el) || this.isNavigationLink(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.right > railLeft) continue;
      if (max === null || rect.right > max) max = Math.round(rect.right);
      if (++sampled >= CONTENT_SAMPLE_LIMIT) break;
    }
    return max;
  },

  /**
   * Check if a link is inside a compose/post area (contains editable elements).
   */
  isComposeAreaLink(link) {
    return !!link.closest('[role="textbox"], [contenteditable="true"], textarea, [data-composer]');
  },

  /**
   * Single gate: should this link be excluded from comment scanning?
   */
  shouldExcludeLink(link) {
    return this.isAvatarLink(link) || this.isNavigationLink(link) || this.isComposeAreaLink(link);
  },

  /**
   * Elements Threads turns into in-app navigation when clicked: user /
   * permalink anchors, and pressable containers (whole-comment click opens
   * the post). Block mode swallows clicks on these when they sit outside a
   * marked comment — navigating would exit block mode and drop the
   * selection. Candidates, most to least stable:
   *   1. USERNAME_SELECTOR            — URL contract (a[href^="/@"])
   *   2. [data-pressable-container]   — Meta's own attribute (findContainer p1)
   *   3. [role="link"]                — ARIA fallback for JS-only navigation
   */
  navigationTriggerSelector: `${USERNAME_SELECTOR}, [data-pressable-container], [role="link"]`,

  /**
   * Should a block-mode click on `target` be swallowed so it cannot navigate?
   * Intentional navigation (sidebar / nav bar) and dialog tab switches stay
   * clickable. (The right rail is let through before this, at the block
   * mode handler's entry — see InlineControls.)
   */
  isBlockModeNavigationTrigger(target) {
    const trigger = target.closest?.(this.navigationTriggerSelector);
    if (!trigger) return false;
    if (this.isNavigationLink(trigger)) return false;
    if (trigger.closest('[role="tablist"], [role="tab"]')) return false;
    return true;
  },

  /**
   * Extract username from href.
   * Returns null if not a valid username link.
   */
  extractUsername(href) {
    const match = href?.match(USERNAME_PATTERN);
    return match ? match[1] : null;
  },

  /**
   * Find the comment container from a username link.
   * Priority: data-pressable-container > heuristic (children >= 3, width 300-900)
   */
  findContainer(usernameLink) {
    let el = usernameLink.parentElement;
    let depth = 0;
    let fallbackCandidate = null;
    let childCountCandidate = null;
    let hasLayout = false;

    while (el && depth < 10) {
      if (el === document.body) break;

      // Priority 1: data-pressable-container (Meta's own attribute)
      if (el.hasAttribute('data-pressable-container')) {
        return el;
      }

      // Track fallback by child count (for test environments where rect is 0)
      if (!childCountCandidate && el.children.length >= 3) {
        childCountCandidate = el;
      }

      // Track fallback by dimensions (for real browser)
      const rect = el.getBoundingClientRect();
      if (rect.width > 0) hasLayout = true;
      if (!fallbackCandidate && el.children.length >= 3 && rect.width > 300 && rect.width < 900) {
        fallbackCandidate = el;
      }

      el = el.parentElement;
      depth++;
    }

    // Child count alone only without layout (tests, hidden nodes). On a laid
    // out page it matches any size: a link near the page root once got the
    // whole page marked as one comment (2026-12-31).
    return fallbackCandidate || (hasLayout ? null : childCountCandidate);
  },

  /**
   * Is `container`, found nested inside another marked post, an embedded
   * post of its own (a quoted post B inside quote post A) rather than a
   * fragment of the outer post's body (e.g. the block around an @mention)?
   * Only embeds become separate block-mode targets; a fragment must never
   * be marked, or clicking the outer post's text would select the mention.
   *
   * Candidates, most to least stable:
   *   1. [data-pressable-container] — Meta's own attribute (findContainer p1);
   *      the quoted card navigates to B on click, so it is pressable
   *   2. [role="link"]              — ARIA fallback for a JS-only clickable card
   * A heuristic (child-count / width) container matches neither: rather
   * leave B unselectable than mis-mark a body fragment.
   */
  isEmbeddedPost(container) {
    return container.matches('[data-pressable-container], [role="link"]');
  },

  /**
   * Does `container` wrap other people's comments, i.e. is it a list (or a
   * bigger page block) rather than one comment? findContainer's heuristic
   * climbs up to such a wrapper from a profile link that sits outside every
   * pressable. Marking it would swallow every click between the comments
   * ("show replies" included) and select an unrelated user.
   *
   * Only pressables with a profile link count (media and link cards have
   * none), and an embed counts with its quoting post, not on its own:
   *   - two or more side by side → a list; a quote post embeds just one
   *   - one, sitting before `link` → a list too: a post's author link
   *     always comes before the post it quotes
   * Known gap: one comment with the stray link before it looks exactly like
   * a quote post, so it passes until a second comment renders.
   * A pressable container is a post by Meta's own marking, never a list.
   *
   * @param {Element} container
   * @param {Element|null} [link] - the link that led to the container
   */
  isCommentList(container, link = null) {
    if (container.hasAttribute('data-pressable-container')) return false;
    let first = null;
    for (const el of container.querySelectorAll('[data-pressable-container]')) {
      if (first?.contains(el)) continue;
      const authored = [...el.querySelectorAll(this.usernameSelector)].some((a) =>
        this.extractUsername(a.getAttribute('href'))
      );
      if (!authored) continue;
      if (first) return true;
      first = el;
    }
    if (!first || !link) return false;
    return !!(first.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING);
  },

  /**
   * Find user rows in dialog-based user lists. Verified on the post insights
   * likes list (2026-09-06 debug); any dialog list with the same row shape
   * (avatar img[alt] + anchor-less pressable content) is picked up too.
   *
   * These rows have NO profile <a href="/@user">: the username exists only
   * as a text node inside a data-pressable-container, plus verbatim inside
   * the avatar img alt (e.g. "user123的大頭貼照"). We cross-validate text
   * candidates against the alt with a character-boundary check, so display
   * names and locale-specific alt suffixes never produce a false username.
   *
   * Quote rows (引用, verified 2026-09-06 debug round 4) additionally carry
   * a timestamp post-permalink anchor (/@quoter/post/x). The permalink owner
   * is the quoter, and becomes the only username candidate for the same alt
   * cross-validation — see _permalinkOverride.
   *
   * Threads keeps a hidden 0x0 duplicate of the list in the dialog; zero-rect
   * rows are dropped whenever a visible row exists, or when the dialog
   * already contains processed rows (a mid-session rescan). They are kept
   * only in rect-less test environments, where neither signal is available.
   *
   * Selector strategy (candidates + risk):
   * 1. `[role="dialog"]` — semantic ARIA, stable; native `dialog` element
   *    covered as fallback in the same query.
   * 2. `[data-pressable-container]` — Meta's own attribute, the same anchor
   *    findContainer() trusts as priority 1; observed on every liker row.
   * 3. `img[alt]` × username-text cross-validation — locale-independent,
   *    since the alt always contains the username verbatim.
   * Failure mode is graceful: any selector breaking means rows are skipped
   * and the likes list degrades to pre-fix behavior — never a false
   * positive, so never a wrong block.
   *
   * @param {Element} root
   * @param {(row: Element) => boolean} isProcessed - rows for which this
   *   returns true are skipped before the (expensive) username extraction;
   *   the scan runs on every mutation batch, so this matters.
   * @returns {Array<{username: string, container: Element, link: null}>}
   */
  findUserListRows(root = document.body, isProcessed = () => false) {
    const candidates = [];
    let sawProcessed = false;

    for (const dialog of root.querySelectorAll('[role="dialog"], dialog')) {
      for (const pressable of dialog.querySelectorAll('[data-pressable-container]')) {
        const override = this._permalinkOverride(pressable);
        if (override === false) continue;

        const match = this._matchUserRow(pressable, dialog, isProcessed, override);
        if (!match) continue;
        if (match.processed) {
          sawProcessed = true;
          continue;
        }

        const rect = match.row.getBoundingClientRect();
        candidates.push({
          username: match.username,
          container: match.row,
          visible: rect.width > 0 && rect.height > 0,
        });
      }
    }

    const dropZeroRect = candidates.some((c) => c.visible) || sawProcessed;
    const seen = new Set();
    const results = [];
    for (const c of candidates) {
      if (dropZeroRect && !c.visible) continue;
      if (seen.has(c.username)) continue;
      seen.add(c.username);
      results.push({ username: c.username, container: c.container, link: null });
    }
    return results;
  },

  /**
   * Classify the /@ anchors inside a row and decide how the row's username
   * may be extracted (verified on the quotes list, 2026-09-06 debug):
   *
   * - Profile link (`/@user`) → the regular comment flow owns this row.
   * - Post permalink (`/@user/post/x`, the quote rows' timestamp link) →
   *   the permalink authoritatively names the row's owner: a quote post
   *   belongs to the quoter. Its username becomes the ONLY candidate for
   *   the alt cross-validation, so text/avatars embedded from the quoted
   *   post can never validate a wrong user.
   * - Anything else → unknown row shape; skip, same as the old
   *   any-anchor-skips behavior. Rather miss a row than mis-mark it.
   *
   * @returns {string[]|null|false} candidate override for _matchUserRow:
   *   an array to restrict candidates, null to use the row's own text
   *   nodes (anchor-less likes/repost rows), false to skip the row.
   */
  _permalinkOverride(pressable) {
    const owners = new Set();
    for (const anchor of pressable.querySelectorAll(this.usernameSelector)) {
      const href = anchor.getAttribute('href');
      if (USERNAME_PATTERN.test(href)) return false;
      const owner = href?.match(POST_PERMALINK_PATTERN)?.[1];
      if (!owner) return false;
      owners.add(owner);
    }
    if (owners.size === 0) return null;
    if (owners.size > 1) return false; // two owners = ambiguous, never guess
    return [...owners];
  },

  /**
   * Walk up from a pressable content block to its row element. A level is
   * accepted as the row only when one of its img alts cross-validates a
   * username-shaped text from the pressable — validation IS the row-boundary
   * criterion, so a non-avatar img (media thumbnail) can never stop the walk
   * early, and an ancestor spanning foreign rows can never validate (their
   * alts belong to other users). Marked rows short-circuit as `processed`
   * before any text extraction. Stops at the dialog boundary.
   *
   * @param {string[]|null} overrideTexts - when given (quote rows), replaces
   *   the row's own text-node candidates entirely — see _permalinkOverride.
   * @returns {{row: Element, username: string}|{processed: true}|null}
   */
  _matchUserRow(pressable, dialog, isProcessed, overrideTexts = null) {
    let texts = null;
    let el = pressable;
    for (let depth = 0; el && depth < 5; depth++) {
      if (el === dialog || el === document.body) return null;
      if (isProcessed(el)) return { processed: true };

      for (const img of el.querySelectorAll('img[alt]')) {
        const alt = img.getAttribute('alt');
        if (!alt) continue;
        texts ??= overrideTexts ?? this._usernameTextCandidates(pressable);
        const username = this._matchTextsAgainstAlt(texts, alt);
        if (username) return { row: el, username };
      }
      el = el.parentElement;
    }
    return null;
  },

  /**
   * Username-shaped text nodes inside the pressable. Candidates only —
   * display names may match the shape too; the alt cross-check decides.
   */
  _usernameTextCandidates(pressable) {
    const walker = document.createTreeWalker(pressable, NodeFilter.SHOW_TEXT);
    const texts = [];
    let node;
    while ((node = walker.nextNode())) {
      const text = node.textContent.trim();
      if (text && USERNAME_TEXT_PATTERN.test(text)) texts.push(text);
    }
    return texts;
  },

  /**
   * Pick the username among candidate texts: it must appear verbatim in the
   * avatar alt with character boundaries. Longest match wins, so a display
   * name that is a substring of the username never shadows it.
   */
  _matchTextsAgainstAlt(texts, alt) {
    let best = null;
    for (const text of texts) {
      const boundary = new RegExp(`(^|[^a-zA-Z0-9_.])${escapeRegex(text)}([^a-zA-Z0-9_.]|$)`);
      if (!boundary.test(alt)) continue;
      if (!best || text.length > best.length) best = text;
    }
    return best;
  },

  /**
   * Get the element to observe for mutations.
   */
  getObserveTarget() {
    return document.body;
  },

  /**
   * MutationObserver config.
   */
  observeConfig: {
    childList: true,
    subtree: true,
  },

  /**
   * Check if the given pathname is in the supported (whitelisted) page set.
   * Pages outside this list (e.g. /insights, /messages, /settings)
   * should hide all extension UI.
   */
  isSupportedPath(pathname) {
    return SUPPORTED_PATH_PATTERNS.some((re) => re.test(pathname));
  },

  /**
   * Check if the given pathname is the media lightbox view.
   * On media view we hide UI to avoid covering the image.
   */
  isMediaPath(pathname) {
    return MEDIA_VIEW_PATTERN.test(pathname);
  },

  /**
   * Should extension UI (FAB / block mode card) be visible on this URL?
   * True only when path is in the whitelist AND not a media lightbox.
   */
  isUIVisibleOnUrl(url = location.href) {
    const pathname = new URL(url, location.origin).pathname;
    return this.isSupportedPath(pathname) && !this.isMediaPath(pathname);
  },

  /**
   * The opaque background color behind `el` — the first ancestor (from its
   * parent up) whose computed background is not transparent, falling back
   * to body. Read at runtime, never hardcoded: block mode paints a nested
   * post with it to cut the post out of its outer post's selection tint.
   *
   * @param {Element|null} el
   * @returns {string|null} a CSS color, or null if nothing opaque was found
   */
  getHostBackground(el) {
    for (let node = el?.parentElement ?? document.body; node; node = node.parentElement) {
      const bg = getComputedStyle(node).backgroundColor;
      if (bg && bg !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(bg)) return bg;
    }
    return null;
  },

  /**
   * Post body text nodes of a marked container, in document order. A nested
   * marked post (quoted post) is its own unit and is skipped here.
   *
   * Measured tier (isInBodySpan) on top of the semantic exclusions; the
   * semantic tier alone only when the post has no span[dir="auto"] at all.
   *
   * @param {Element} container - a [data-tb-comment-id] element
   * @returns {Text[]}
   */
  getBodyTextNodes(container) {
    const nodes = semanticBodyTextNodes(container);
    const body = nodes.filter((node) => isInBodySpan(node, container));
    if (body.length > 0) {
      bodyTierCounts.measured += 1;
      return body;
    }
    // Nothing measured: the tier still applies if the post has its own
    // span[dir=auto] (checked only here, off the common path)
    const ownSpan = [...container.querySelectorAll(BODY_SPAN_SELECTOR)].some(
      (span) => span.closest(`[${COMMENT_ID_ATTR}]`) === container
    );
    if (!ownSpan) {
      bodyTierCounts.semantic += 1;
      return nodes;
    }
    bodyTierCounts.measured += 1;
    // Not a fallback: most of these are image-only posts whose topic tags or
    // counter the semantic tier would wrongly take as body. A rising share
    // of them is the drift signal (the body changed, the header didn't)
    if (nodes.length > 0) bodyTierCounts.measuredEmpty += 1;
    return body;
  },

  /** @returns {{measured: number, semantic: number, measuredEmpty: number}} calls per tier */
  getBodyTierCounts() {
    return { ...bodyTierCounts };
  },

  /**
   * Stable key for a post: its own permalink (/@user/post/x), or
   * "username:hash(body text)" when none is found.
   *
   * @param {Element} container
   * @param {string} username - the container's author
   * @param {string} bodyText - concatenated body text, for the fallback
   * @returns {string}
   */
  getPostKey(container, username, bodyText) {
    for (const link of container.querySelectorAll('a[href*="/post/"]')) {
      // A quoted post's permalink belongs to the nested container
      if (link.closest(`[${COMMENT_ID_ATTR}]`) !== container) continue;
      const href = link.getAttribute('href');
      if (href?.match(POST_PERMALINK_PATTERN)?.[1] === username) return href;
    }
    return `${username}:${hashText(bodyText)}`;
  },

  /**
   * Detect current theme.
   */
  getTheme() {
    const bgColor = getComputedStyle(document.body).backgroundColor;
    const rgb = bgColor.match(/\d+/g)?.map(Number) || [0, 0, 0];
    const luminance = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
    return luminance < 0.5 ? 'dark' : 'light';
  },
};

/**
 * Get the site rule for the current page.
 * Returns null if no matching rule found.
 */
export function getSiteRule() {
  if (threadsSiteRule.match.test(location.href)) {
    return threadsSiteRule;
  }
  return null;
}
