/**
 * Reads and clicks our UI from the outside. The shadow root is closed, so
 * neither page scripts nor Playwright locators can see into it; DevTools can.
 */

export async function openShadowUI(page) {
  const cdp = await page.context().newCDPSession(page);

  /** Runs `fn` in the page on the first match, or returns null without one */
  async function evaluate(selector, fn) {
    // Fetched every time: node ids go stale when the document changes
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const host = findNode(root, (n) => attribute(n, 'id') === 'tb-shadow-host');
    const shadowRoot = host?.shadowRoots?.[0];
    if (!shadowRoot) return null;
    const { nodeId } = await cdp.send('DOM.querySelector', {
      nodeId: shadowRoot.nodeId,
      selector,
    });
    if (!nodeId) return null;
    const { object } = await cdp.send('DOM.resolveNode', { nodeId });
    const { result } = await cdp.send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: fn.toString(),
      returnByValue: true,
    });
    return result.value;
  }

  return {
    /** false when the element is missing too */
    isVisible: async (selector) =>
      (await evaluate(selector, function () {
        return this.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      })) ?? false,

    text: (selector) =>
      evaluate(selector, function () {
        return this.textContent;
      }),

    /** A real mouse click, so anything covering the element would get it */
    click: async (selector) => {
      const box = await evaluate(selector, function () {
        const { x, y, width, height } = this.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      });
      if (!box) throw new Error(`Not in the extension UI: ${selector}`);
      await page.mouse.click(box.x, box.y);
    },
  };
}

function attribute(node, name) {
  const attributes = node.attributes ?? [];
  const i = attributes.findIndex((value, index) => index % 2 === 0 && value === name);
  return i === -1 ? undefined : attributes[i + 1];
}

function findNode(node, matches) {
  if (matches(node)) return node;
  for (const child of node.children ?? []) {
    const hit = findNode(child, matches);
    if (hit) return hit;
  }
  return null;
}
