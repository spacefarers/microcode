import * as Predicate from "effect/Predicate";

// A page shown on the Board is content on a canvas, not a window: it has a fixed viewport height, so
// one as tall as its frame cannot grow with it, and it passes on the input a frame keeps to itself.
/** A page URL with this gets the script when served, so pages published before it existed do too. */
export const BOARD_FRAME_PARAM = "board-frame";
const METHOD = "board/frame";
/** The fixed viewport height, as shares of its width. */
const LOWEST = 0.5;
const TALLEST = 1.25;
/** A page with nothing but its own padding in flow draws itself on the viewport. */
const EMPTY_PAGE = 24;

const SCRIPT = String.raw`(() => {
  if (window.parent === window) return;
  const send = (params) => window.parent.postMessage({ jsonrpc: "2.0", method: "${METHOD}", params }, "*");
  const root = document.documentElement;
  const asked = Number(new URLSearchParams(location.search).get("${BOARD_FRAME_PARAM}")) || 0;
  let width = window.innerWidth;
  const height = () => Math.round(Math.min(${TALLEST} * width, Math.max(${LOWEST} * width, asked)));
  Object.defineProperty(window, "innerHeight", { configurable: true, get: height });

  const unit = /(-?[\d.]+)[sld]?v[hb]\b/gi;
  const fixUnits = (style) => {
    for (const name of [...style]) {
      const value = style.getPropertyValue(name);
      // Base64 can spell a unit by chance.
      if (unit.test(value) && !value.includes("url("))
        style.setProperty(name, value.replace(unit, "calc($1 * var(--board-vh))"), style.getPropertyPriority(name));
      unit.lastIndex = 0;
    }
  };
  const fixRules = (rules) => {
    for (const rule of rules) {
      if (rule.style) fixUnits(rule.style);
      if (rule.cssRules) fixRules(rule.cssRules);
    }
  };
  let follows = false;
  const fixStyles = () => {
    root.style.setProperty("--board-vh", height() / 100 + "px");
    for (const sheet of document.styleSheets) {
      try {
        fixRules(sheet.cssRules);
      } catch {
        // A sheet from another site cannot be read; it keeps its own units.
      }
    }
    for (const element of document.querySelectorAll('[style*="v"]')) fixUnits(element.style);
  };
  // Runs ahead of each script the parser reaches, so a page that measures itself at once is right.
  const parsing = new MutationObserver(fixStyles);
  parsing.observe(document, { childList: true, subtree: true });
  const fix = () => {
    fixStyles();
    if (!follows && document.body) {
      const shown = root.getBoundingClientRect().height;
      root.style.setProperty("height", "auto", "important");
      root.style.setProperty("min-height", "0", "important");
      const own = root.getBoundingClientRect().height;
      root.style.removeProperty("height");
      root.style.removeProperty("min-height");
      follows = own <= ${EMPTY_PAGE} || Math.abs(shown - own) > 1;
    }
    if (follows) root.style.setProperty("height", "calc(100 * var(--board-vh))", "important");
    if (root.scrollWidth > width + 1) send({ type: "width", width: root.scrollWidth });
  };
  let settling = false;
  document.addEventListener("DOMContentLoaded", fix);
  window.addEventListener("load", () => {
    parsing.disconnect();
    fix();
    // The page may have measured itself before its viewport had this height.
    settling = true;
    window.dispatchEvent(new Event("resize"));
    settling = false;
  });
  window.addEventListener(
    "resize",
    (event) => {
      // Only the frame grew to fit the page; to the page nothing changed.
      if (settling) return;
      if (window.innerWidth === width) return event.stopImmediatePropagation();
      width = window.innerWidth;
      fix();
    },
    true,
  );

  const scrolls = (event) => {
    for (const node of event.composedPath()) {
      if (!(node instanceof Element) || node === root || node === document.body) continue;
      const style = getComputedStyle(node);
      const can = (overflow, at, room, delta) =>
        delta !== 0 && /auto|scroll/.test(overflow) && (delta < 0 ? at > 0 : at < room - 1);
      if (
        can(style.overflowY, node.scrollTop, node.scrollHeight - node.clientHeight, event.deltaY) ||
        can(style.overflowX, node.scrollLeft, node.scrollWidth - node.clientWidth, event.deltaX)
      )
        return true;
    }
    return false;
  };
  const pass = (event) => {
    const zoom = event.ctrlKey || event.metaKey;
    event.preventDefault();
    event.stopImmediatePropagation();
    send({ type: "wheel", dx: event.deltaX, dy: event.deltaY, zoom, x: event.clientX, y: event.clientY });
  };
  // Until the person clicks into the page the wheel is the canvas's; then the page has first claim.
  window.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey || event.metaKey || !document.hasFocus()) pass(event);
    },
    { capture: true, passive: false },
  );
  window.addEventListener(
    "wheel",
    (event) => {
      if (!event.defaultPrevented && !scrolls(event)) pass(event);
    },
    { passive: false },
  );

  let at = null;
  let queued = false;
  window.addEventListener(
    "pointermove",
    (event) => {
      at = { x: event.clientX, y: event.clientY };
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        send({ type: "pointer", ...at });
      });
    },
    true,
  );
  // Hands the press over: the Board then lets the pointer through its visuals and follows it itself.
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 1) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      send({ type: "press", x: event.clientX, y: event.clientY });
    },
    true,
  );
  window.addEventListener("mousedown", (event) => event.button === 1 && event.preventDefault(), true);
  const space = (event) => {
    if (event.key !== " " || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
    if (event.target instanceof Element && event.target.closest("input, textarea, select, button, a, [contenteditable]")) return;
    event.preventDefault();
    send({ type: "space", down: event.type === "keydown", repeat: event.repeat });
  };
  window.addEventListener("keydown", space);
  window.addEventListener("keyup", space);
})();`;

/** The page's URL for the Board; `height` is what its author asked for. */
export function boardFrameUrl(url: string, height: number, base: string) {
  const framed = new URL(url, base);
  framed.searchParams.set(BOARD_FRAME_PARAM, String(Math.round(height)));
  return framed.href;
}

/** The page with the script ahead of its own, right where publishing put its theme. */
export function withBoardFrame(html: string) {
  const script = `<script>${SCRIPT}</script>`;
  const at = html.indexOf('<style id="t3-theme">');
  return at === -1 ? html + script : html.slice(0, at) + script + html.slice(at);
}

export type BoardFrameMessage =
  | {
      readonly type: "wheel";
      readonly dx: number;
      readonly dy: number;
      readonly zoom: boolean;
      readonly x: number;
      readonly y: number;
    }
  /** Where the pointer is over the page, and the middle button going down there. */
  | { readonly type: "pointer" | "press"; readonly x: number; readonly y: number }
  | { readonly type: "space"; readonly down: boolean; readonly repeat: boolean }
  | { readonly type: "width"; readonly width: number };

/** Reads a message from the page, which its own scripts can forge; none does more than move the view. */
export function readBoardFrameMessage(data: unknown): BoardFrameMessage | null {
  if (!Predicate.isObject(data) || data.method !== METHOD || !Predicate.isObject(data.params))
    return null;
  const { params } = data;
  const number = (key: string) => {
    const value = params[key];
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  };
  switch (params.type) {
    case "wheel":
      return {
        type: "wheel",
        dx: number("dx"),
        dy: number("dy"),
        zoom: params.zoom === true,
        x: number("x"),
        y: number("y"),
      };
    case "pointer":
    case "press":
      return { type: params.type, x: number("x"), y: number("y") };
    case "space":
      return { type: "space", down: params.down === true, repeat: params.repeat === true };
    case "width":
      return { type: "width", width: number("width") };
    default:
      return null;
  }
}
