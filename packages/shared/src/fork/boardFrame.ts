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
/** What a page as wide as its viewport spills over by, with the padding it is published with. */
const GUTTER = 16;
/** How often a page that keeps changing is looked at again. */
const RECHECK_MS = 250;
/** Pixels a finger may wander and still tap. */
const TAP_SLOP = 6;

const SCRIPT = String.raw`(() => {
  if (window.parent === window) return;
  const send = (params) => window.parent.postMessage({ jsonrpc: "2.0", method: "${METHOD}", params }, "*");
  const root = document.documentElement;
  const asked = Number(new URLSearchParams(location.search).get("${BOARD_FRAME_PARAM}")) || 0;
  // A frame not laid out yet is 0 wide; its first width arrives as a resize.
  let width = window.innerWidth;
  const height = () =>
    width === 0 ? asked : Math.round(Math.min(${TALLEST} * width, Math.max(${LOWEST} * width, asked)));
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
  /** Rules each sheet had when its units were last fixed. */
  const fixed = new WeakMap();
  const fixStyles = () => {
    root.style.setProperty("--board-vh", height() / 100 + "px");
    for (const sheet of document.styleSheets) {
      try {
        if (fixed.get(sheet) === sheet.cssRules.length) continue;
        fixRules(sheet.cssRules);
        fixed.set(sheet, sheet.cssRules.length);
      } catch {
        // A sheet from another site cannot be read; it keeps its own units.
      }
    }
    for (const element of document.querySelectorAll('[style*="v"]')) fixUnits(element.style);
  };

  /** The height a page that fills its frame is held to; 0 while the page has a height of its own. */
  let held = 0;
  let fills = false;
  let empty = false;
  const rootHeight = () => root.getBoundingClientRect().height;
  const contentBottom = () => {
    const { overflowY } = getComputedStyle(document.body);
    if (/hidden|clip/.test(overflowY)) return 0;
    const box = document.body.getBoundingClientRect();
    return box.top - root.getBoundingClientRect().top + document.body.scrollHeight + 8;
  };
  const setRoot = (values) => {
    for (const name of ["height", "min-height", "padding-bottom"]) {
      if (values[name] === undefined) root.style.removeProperty(name);
      else root.style.setProperty(name, values[name], "important");
    }
  };
  const settleHeight = () => {
    setRoot({});
    const shown = rootHeight();
    setRoot({ height: "auto", "min-height": "0" });
    const own = rootHeight();
    empty = own <= ${EMPTY_PAGE};
    fills = fills || Math.abs(shown - own) > 1;
    held = 0;
    if (!fills && !empty) return setRoot({});
    // More content than the viewport: the page is as tall as that, and stays "height: auto".
    if (own > height()) return;
    held = height();
    setRoot({ height: held + "px" });
    // What spills out of a page that fills its frame still shows; padding keeps percentages as they were.
    const spill = Math.ceil(contentBottom() - held);
    if (spill > 1) {
      const padding = parseFloat(getComputedStyle(root).paddingBottom) || 0;
      setRoot({ height: held + spill + "px", "padding-bottom": padding + spill + "px" });
      held += spill;
    }
  };
  let told = 0;
  const tellWidth = () => {
    const needs = root.scrollWidth;
    if (needs <= width + ${GUTTER} || needs <= told) return;
    told = needs;
    send({ type: "width", width: needs });
  };
  const fix = () => {
    fixStyles();
    if (width === 0 || document.readyState === "loading" || !document.body) return;
    settleHeight();
    tellWidth();
  };

  // Runs ahead of each script the parser reaches, so a page that measures itself at once is right.
  const parsing = new MutationObserver(fixStyles);
  parsing.observe(document, { childList: true, subtree: true });
  document.addEventListener("DOMContentLoaded", fix);
  // Afterwards a page may still draw itself, late or all the time, so it is looked at now and then.
  // The height is worked out again only when content came or outgrew it: doing so moves scrollers.
  let waiting = false;
  const changes = new MutationObserver(() => {
    if (waiting) return;
    waiting = true;
    setTimeout(() => {
      waiting = false;
      fixStyles();
      if (width > 0 && document.body) {
        if (empty ? contentBottom() > ${EMPTY_PAGE} : held > 0 && contentBottom() > held + 1) settleHeight();
        tellWidth();
      }
      changes.takeRecords();
    }, ${RECHECK_MS});
  });
  let settling = false;
  window.addEventListener("load", () => {
    parsing.disconnect();
    fix();
    // The page may have measured itself before its viewport had this height.
    settling = true;
    window.dispatchEvent(new Event("resize"));
    settling = false;
    changes.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["style", "class"],
    });
  });
  window.addEventListener(
    "resize",
    (event) => {
      if (window.innerWidth === width) {
        // Only the frame grew to fit the page; to the page nothing changed.
        if (!settling) event.stopImmediatePropagation();
        return;
      }
      width = window.innerWidth;
      told = 0;
      fix();
    },
    true,
  );

  const room = (at, space, delta) => delta !== 0 && (delta < 0 ? at > 0 : at < space - 1);
  const scrolls = (event) => {
    for (const node of event.composedPath()) {
      if (!(node instanceof Element) || node === document.body) continue;
      const down = room(node.scrollTop, node.scrollHeight - node.clientHeight, event.deltaY);
      const across = room(node.scrollLeft, node.scrollWidth - node.clientWidth, event.deltaX);
      // The page itself never scrolls down, but one wider than any card still scrolls across.
      if (node === root) return across && Math.abs(event.deltaX) > Math.abs(event.deltaY);
      const style = getComputedStyle(node);
      if ((down && /auto|scroll/.test(style.overflowY)) || (across && /auto|scroll/.test(style.overflowX)))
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
  /** A finger on the page: it pans the canvas once it has clearly moved, as anywhere else. */
  let finger = null;
  root.style.touchAction = "none";
  window.addEventListener(
    "pointermove",
    (event) => {
      if (finger?.id === event.pointerId) {
        const dx = event.screenX - finger.x;
        const dy = event.screenY - finger.y;
        if (!finger.pans && Math.hypot(dx, dy) < ${TAP_SLOP}) return;
        finger = { id: finger.id, x: event.screenX, y: event.screenY, pans: true };
        send({ type: "wheel", dx: -dx, dy: -dy, zoom: false, x: event.clientX, y: event.clientY });
        return;
      }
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
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (event.pointerType === "touch" && event.isPrimary && !event.target.closest?.("input, textarea, select"))
        finger = { id: event.pointerId, x: event.screenX, y: event.screenY, pans: false };
      if (event.button !== 1) return;
      // Hands the press over: the Board lets the pointer through its visuals and follows it itself.
      event.preventDefault();
      event.stopImmediatePropagation();
      send({ type: "press", x: event.clientX, y: event.clientY });
    },
    true,
  );
  for (const type of ["pointerup", "pointercancel"])
    window.addEventListener(type, (event) => finger?.id === event.pointerId && (finger = null), true);
  window.addEventListener("mousedown", (event) => event.button === 1 && event.preventDefault(), true);
  const OWN_SPACE = "input, textarea, select, button, a, summary, audio, video, [role=button], [contenteditable]";
  window.addEventListener("keydown", (event) => {
    if (event.key !== " " || !event.isTrusted || event.defaultPrevented) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target instanceof Element && event.target.closest(OWN_SPACE)) return;
    event.preventDefault();
    send({ type: "space", down: true, repeat: event.repeat });
  });
  // Whatever else is down by then, letting go of Space ends the hold.
  window.addEventListener("keyup", (event) => {
    if (event.key === " " && event.isTrusted) send({ type: "space", down: false, repeat: false });
  });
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

/** Reads a message from the page, which its own scripts can forge. */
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
