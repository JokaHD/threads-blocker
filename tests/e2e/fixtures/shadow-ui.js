/**
 * Reads and clicks our UI from the outside. The shadow root is closed, so
 * neither page scripts nor Playwright locators can see into it; DevTools can.
 */

export async function openShadowUI(page) {
  const cdp = await page.context().newCDPSession(page);

  /** Runs `fn` on the first match, or returns null without one */
  async function evaluate(selector, fn) {
    const { result: host } = await cdp.send('Runtime.evaluate', {
      expression: "document.getElementById('tb-shadow-host')",
    });
    if (!host.objectId) return null;
    const { node } = await cdp.send('DOM.describeNode', { objectId: host.objectId });
    const { object: shadowRoot } = await cdp.send('DOM.resolveNode', {
      backendNodeId: node.shadowRoots[0].backendNodeId,
    });
    const { result } = await cdp.send('Runtime.callFunctionOn', {
      objectId: shadowRoot.objectId,
      functionDeclaration: `function (selector) {
        const el = this.querySelector(selector);
        return el ? (${fn})(el) : null;
      }`,
      arguments: [{ value: selector }],
      returnByValue: true,
    });
    return result.value;
  }

  return {
    /** false when the element is missing too */
    isVisible: async (selector) =>
      (await evaluate(selector, (el) => el.checkVisibility())) ?? false,

    text: (selector) => evaluate(selector, (el) => el.textContent),

    /** A real mouse click, so anything covering the element would get it */
    click: async (selector) => {
      const point = await evaluate(selector, (el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      });
      if (!point) throw new Error(`Not in the extension UI: ${selector}`);
      await page.mouse.click(point.x, point.y);
    },
  };
}
