import * as Predicate from "effect/Predicate";

// A page shown on the Board is content on a canvas, not a window: it has a fixed viewport height, so
// one as tall as its frame cannot grow with it, and it passes on the input a frame keeps to itself.
/** A page URL with this gets the script when served, so pages published before it existed do too. */
export const BOARD_FRAME_PARAM = "board-frame";
const METHOD = "board/frame";
/** The fixed viewport height, as shares of its width. */
const LOWEST = 0.5;
const TALLEST = 1.25;
/** A page with no more than this in flow, beyond its own padding, draws itself on the viewport. */
const EMPTY_PAGE = 8;
/** How often a page that keeps changing is looked at again. */
const RECHECK_MS = 250;
/** The longest name an element may have for comments to sit on it. */
const NAME_CHARS = 80;
/** How much of what an element reads a comment on it quotes. */
const TEXT_CHARS = 160;
/** How many comments' elements one page is asked about. */
const NAMES_WATCHED = 50;
/** Pixels a finger may wander and still tap. */
const TAP_SLOP = 6;

const SCRIPT = String.raw`(isPiece) => {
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
  const emptyHeight = () => {
    const { paddingTop, paddingBottom } = getComputedStyle(root);
    return (parseFloat(paddingTop) || 0) + (parseFloat(paddingBottom) || 0) + ${EMPTY_PAGE};
  };
  const rootHeight = () => root.getBoundingClientRect().height;
  const contentBottom = () => {
    const { overflowY } = getComputedStyle(document.body);
    if (/hidden|clip/.test(overflowY)) return 0;
    const box = document.body.getBoundingClientRect();
    return box.top - root.getBoundingClientRect().top + document.body.scrollHeight + 8;
  };
  /** Whether what it shows takes no room itself, such as a canvas laid over the whole page. */
  const drawsOnViewport = () =>
    [...document.body.querySelectorAll("*")].some((element) => /fixed|absolute/.test(getComputedStyle(element).position));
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
    empty = own <= emptyHeight() && (!isPiece || drawsOnViewport());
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
    // A page as wide as its viewport spills over by the padding it is published with.
    const { paddingLeft, paddingRight } = getComputedStyle(root);
    const gutter = (parseFloat(paddingLeft) || 0) + (parseFloat(paddingRight) || 0);
    if (needs <= width + gutter || needs <= told) return;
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
        // A piece is drawn only after its page has loaded, so how it takes its height shows later.
        if (empty ? contentBottom() > emptyHeight() : held > 0 ? contentBottom() > held + 1 : isPiece && !fills)
          settleHeight();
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

  // Any element with a name is a place comments can sit on: its id, or what the page's own library
  // knows it by. The page says where the ones asked for
  // are, whenever that may have changed, so a comment stays on its element however the page is
  // rearranged.
  const boxOf = (element) => {
    let box = element.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) {
      // One without a box of its own is where its contents are.
      const range = document.createRange();
      range.selectNodeContents(element);
      box = range.getBoundingClientRect();
    }
    const { x, y, width, height } = box;
    return { x, y, w: width, h: height };
  };
  /** What it reads, unless it only holds others: the pointer is then in a gap between them. */
  const readOf = (element) => {
    const own = [...element.childNodes].some((node) => node.nodeType === 3 && node.data.trim() !== "");
    const text = (element.innerText ?? element.textContent).trim();
    if (text !== "" && (own || text.length <= ${TEXT_CHARS})) return text.slice(0, ${TEXT_CHARS} + 1);
    for (const name of ["aria-label", "alt", "placeholder", "title"]) {
      const label = element.getAttribute(name)?.trim();
      if (label) return label.slice(0, ${TEXT_CHARS} + 1);
    }
    return "";
  };
  /** The named element at a point, and what it reads there: of the innermost thing that has text. */
  const elementAt = (x, y) => {
    let text = "";
    for (let node = document.elementFromPoint(x, y); node && node !== root && node !== document.body; node = node.parentElement) {
      text ||= readOf(node);
      const name = node.id || window.elementNames?.of(node);
      if (typeof name === "string" && name !== "" && name.length <= ${NAME_CHARS}) return { name, box: boxOf(node), text };
    }
    return { text };
  };
  let watched = [];
  let boxes = "";
  const tellBoxes = () => {
    if (watched.length === 0) return;
    const now = {};
    for (const name of watched) {
      const element = document.getElementById(name) ?? window.elementNames?.find(name);
      if (element) now[name] = boxOf(element);
    }
    const next = JSON.stringify(now);
    if (next !== boxes) send({ type: "boxes", boxes: now });
    boxes = next;
  };
  const watchBoxes = new MutationObserver(() => requestAnimationFrame(tellBoxes));
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || event.data?.method !== "${METHOD}") return;
    const point = event.data.params?.at;
    if (point) return send({ type: "element", id: point.id, ...elementAt(point.x, point.y) });
    const names = event.data.params?.watch;
    if (!Array.isArray(names)) return;
    watched = names.filter((name) => typeof name === "string").slice(0, ${NAMES_WATCHED});
    boxes = "";
    watchBoxes.disconnect();
    if (watched.length > 0) watchBoxes.observe(root, { childList: true, subtree: true, characterData: true, attributes: true });
    tellBoxes();
  });
  for (const type of ["resize", "transitionend", "animationend", "load"]) window.addEventListener(type, tellBoxes, true);
  let scrolled = false;
  const afterScroll = () => {
    scrolled = false;
    tellBoxes();
  };
  window.addEventListener("scroll", () => {
    if (scrolled || watched.length === 0) return;
    scrolled = true;
    requestAnimationFrame(afterScroll);
  }, { capture: true, passive: true });
  window.addEventListener("load", () => send({ type: "ready" }));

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
}`;

/** The page's URL for the Board; `height` is what its author asked for. */
export function boardFrameUrl(url: string, height: number, base: string) {
  const framed = new URL(url, base);
  framed.searchParams.set(BOARD_FRAME_PARAM, String(Math.round(height)));
  return framed.href;
}

/**
 * The page with the script ahead of its own, right where publishing put its theme. The page of a
 * section's piece is as tall as its content, however little that is.
 */
export function withBoardFrame(html: string, isPiece = false) {
  const script = `<script>(${SCRIPT})(${isPiece});</script>`;
  const at = html.indexOf('<style id="t3-theme">');
  return at === -1 ? html + script : html.slice(0, at) + script + html.slice(at);
}

/** Asks the page to say where the elements of these names are, now and as they move. */
export const watchElements = (names: readonly string[]) =>
  ({ jsonrpc: "2.0", method: METHOD, params: { watch: names } }) as const;

/** Asks the page what is at a point of it, in its own pixels; the answer carries `id`. */
export const askElement = (id: number, x: number, y: number) =>
  ({ jsonrpc: "2.0", method: METHOD, params: { at: { id, x, y } } }) as const;

/** An element's place in its page, in the page's own pixels. */
export interface ElementBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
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
  | { readonly type: "pointer"; readonly x: number; readonly y: number }
  /** What is at a point asked for: the named element there, if any, and what it reads. */
  | {
      readonly type: "element";
      readonly id: number;
      readonly on: { readonly name: string; readonly box: ElementBox } | null;
      readonly text: string;
    }
  /** The middle button going down there. */
  | { readonly type: "press"; readonly x: number; readonly y: number }
  /** Where the elements asked for are; one that is not there is left out. */
  | { readonly type: "boxes"; readonly boxes: ReadonlyMap<string, ElementBox> }
  /** The page is there, and can be asked. */
  | { readonly type: "ready" }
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
  const boxFrom = (value: unknown): ElementBox | null => {
    if (!Predicate.isObject(value)) return null;
    const { x, y, w, h } = value;
    return [x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n))
      ? ({ x, y, w, h } as ElementBox)
      : null;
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
      return { type: "pointer", x: number("x"), y: number("y") };
    case "element": {
      const box = boxFrom(params.box);
      const { name, text } = params;
      // Both end up in what the bot is told of a comment: a name that is no text, and one short line.
      const isName =
        typeof name === "string" &&
        name.length <= NAME_CHARS &&
        !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}"]/u.test(name);
      const line = typeof text === "string" ? text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim() : "";
      return {
        type: "element",
        id: number("id"),
        on: isName && name !== "" && box ? { name, box } : null,
        text: line.length > TEXT_CHARS ? `${line.slice(0, TEXT_CHARS)}…` : line,
      };
    }
    case "press":
      return { type: "press", x: number("x"), y: number("y") };
    case "ready":
      return { type: "ready" };
    case "boxes": {
      const boxes = Predicate.isObject(params.boxes) ? Object.entries(params.boxes) : [];
      return {
        type: "boxes",
        boxes: new Map(
          boxes.slice(0, NAMES_WATCHED).flatMap(([name, value]) => {
            const box = boxFrom(value);
            return box ? [[name, box] as const] : [];
          }),
        ),
      };
    }
    case "space":
      return { type: "space", down: params.down === true, repeat: params.repeat === true };
    case "width":
      return { type: "width", width: number("width") };
    default:
      return null;
  }
}
