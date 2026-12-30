/* eslint-disable no-undef -- copy() is a DevTools console helper */
/**
 * Debug probe: marked containers that wrap other marked comments (dashed
 * frames everywhere, "show replies" selecting someone instead of expanding).
 *
 * Usage: when it happens, do NOT reload. Paste this file into the DevTools
 * console; the JSON report is printed and copied to the clipboard.
 */
(() => {
  const ATTR = 'data-tb-comment-id';
  const PRESS = 'data-pressable-container';
  const describe = (el) => {
    const r = el.getBoundingClientRect();
    return {
      tag: el.tagName.toLowerCase(),
      markedAs: el.getAttribute(ATTR),
      pressable: el.hasAttribute(PRESS),
      role: el.getAttribute('role'),
      tbClasses: [...el.classList].filter((c) => c.startsWith('tb-')),
      children: el.children.length,
      background: getComputedStyle(el).backgroundColor,
      rect: [r.x, r.y, r.width, r.height].map(Math.round),
    };
  };
  const marked = [...document.querySelectorAll(`[${ATTR}]`)];
  const outers = marked
    .filter((el) => el.querySelector(`[${ATTR}]`))
    .map((el) => ({
      ...describe(el),
      markedInside: el.querySelectorAll(`[${ATTR}]`).length,
      // The links that could have led to this container
      ownLinks: [...el.querySelectorAll('a[href^="/@"]')]
        .filter((a) => a.closest(`[${ATTR}]`) === el)
        .slice(0, 10)
        .map((a) => ({
          href: a.getAttribute('href'),
          text: a.textContent.trim().slice(0, 40),
          hasImg: !!a.querySelector('img'),
          pathUp: (() => {
            const path = [];
            for (let n = a.parentElement; n && path.length < 12; n = n.parentElement) {
              path.push(describe(n));
              if (n === el) break;
            }
            return path;
          })(),
        })),
    }));
  const report = {
    url: location.href,
    blockMode: document.body.classList.contains('tb-blockmode'),
    marked: marked.length,
    outers,
    verdict: outers.some((o) => o.markedInside > 1) ? 'LIST_MARKED_AS_COMMENT' : 'OK',
  };
  const json = JSON.stringify(report, null, 2);
  console.log(json);
  if (typeof copy === 'function') copy(json);
})();
