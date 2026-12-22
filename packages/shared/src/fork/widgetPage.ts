import { injectHtmlRenderBootstrap } from "../htmlRender.ts";
import { SIZE_CHANGED_METHOD } from "../htmlRender/protocol.ts";
import { withBoardFrame } from "./boardFrame.ts";
import { WIDGET_COMPONENTS, WIDGET_TONES } from "./widgetComponents.ts";

const METHOD = "board/data";

// The page gets its data from the Board and nothing else: no network, no forms, no other pages. With
// the frame's sandbox, which gives it no origin of its own, it cannot reach the app or its session.
const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "font-src data:",
  "media-src data:",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

// A page's own policy cannot stop it from going elsewhere with its data in the address. The policy of
// the page around it can, so each widget sits in one that allows no frame but the widget it holds.
const WRAPPER_POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; frame-src 'none'; base-uri 'none'; form-action 'none'";
const WRAPPER_SCRIPT = `addEventListener("message", (event) => {
  const page = document.querySelector("iframe");
  if (event.source === page.contentWindow) {
    if (event.data?.method === "${SIZE_CHANGED_METHOD}") page.style.height = event.data.params.height + "px";
    parent.postMessage(event.data, "*");
  } else if (event.source === parent) page.contentWindow.postMessage(event.data, "*");
});`;

/** Ways out that no policy covers, closed before the view's own scripts run. */
const GUARD = `(() => {
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"])
    Object.defineProperty(window, name, { value: undefined, configurable: false, writable: false });
  // A frame inside would bring its own copies of them.
  const FRAMES = "iframe, frame, object, embed";
  new MutationObserver((records) => {
    for (const { addedNodes } of records)
      for (const node of addedNodes)
        if (node instanceof Element) for (const frame of [node, ...node.querySelectorAll("*")]) if (frame.matches(FRAMES)) frame.remove();
  }).observe(document, { childList: true, subtree: true });
  // The page has no address, so only full links lead anywhere; the rest stay in it.
  addEventListener("click", (event) => {
    const href = event.composedPath().find((node) => node.matches?.("a[href]"))?.getAttribute("href");
    if (href === undefined || /^https?:\\/\\//i.test(href)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (href.startsWith("#")) document.getElementById(href.slice(1))?.scrollIntoView();
  }, true);
})();`;

/** Fills `{{path}}` in text and attributes, draws components, and calls `onData` listeners. */
const RUNTIME = String.raw`(() => {
  const SVG = new Set(["svg", "polyline", "rect"]);
  const BOUND = /\{\{\s*([\w.$-]*)\s*\}\}/g;
  const ONLY = /^\s*\{\{\s*([\w.$-]*)\s*\}\}\s*$/;
  // A moment, shown in the reader's own time.
  const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/;
  const tones = ${JSON.stringify(WIDGET_TONES)};
  const text = (value) =>
    value == null ? "–"
      : typeof value === "string" && TIME.test(value) && !Number.isNaN(Date.parse(value))
        ? new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
      : typeof value === "number" ? value.toLocaleString(undefined, { maximumFractionDigits: 2 })
      : typeof value === "object" ? JSON.stringify(value) : String(value);
  const at = (data, path) => path.split(".").filter(Boolean).reduce((value, key) => (value != null && Object.hasOwn(value, key) ? value[key] : undefined), data);
  const make = (tag) => (SVG.has(tag) ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag));
  const ui = {
    text,
    tone: (name, otherwise) => "var(" + (Object.hasOwn(tones, name ?? "") ? tones[name] : otherwise) + ")",
    set: (el, values) => { for (const [name, value] of Object.entries(values)) el.setAttribute(name, value); },
    link: (el, label, url) => {
      el.textContent = label;
      if (/^https?:\/\//.test(url ?? "")) el.setAttribute("href", url); else el.removeAttribute("href");
    },
    part: (el, tag, name) => {
      for (const child of el.children) if (child.getAttribute("data-w") === name) return child;
      const child = make(tag);
      child.setAttribute("data-w", name);
      return el.appendChild(child);
    },
    rows: (el, tag, count, name) => {
      const kept = [...el.children].filter((child) => child.localName === tag);
      for (const child of [...el.children]) if (child.localName !== tag) child.remove();
      while (kept.length > count) kept.pop().remove();
      while (kept.length < count) {
        const child = make(tag);
        if (name) child.setAttribute("data-w", name);
        kept.push(el.appendChild(child));
      }
      return kept;
    },
  };
  const components = {
    ${WIDGET_COMPONENTS.map(({ tag, draw }) => `${JSON.stringify(tag)}: (el, props, ui) => {${draw}\n}`).join(",\n    ")}
  };

  // A list written straight into an attribute, as JSON or the way JavaScript writes it.
  const read = (value) => {
    if (typeof value !== "string" || !/^\s*[[{]/.test(value)) return value;
    const json = value.replace(/'((?:[^'\\]|\\.)*)'/g, (_, inner) => JSON.stringify(inner))
      .replace(/([{,]\s*)([A-Za-z_][\w-]*)\s*:/g, '$1"$2":').replace(/,\s*([\]}])/g, "$1");
    for (const candidate of [value, json]) try { return JSON.parse(candidate); } catch {}
    return value;
  };

  let bindings = null;
  const bind = () => {
    const found = [];
    // Components hold no content of their own, so whatever an unclosed one swallowed goes after it.
    for (const el of document.body.querySelectorAll(Object.keys(components).join(",")))
      if (!el.hasAttribute("data-w")) el.after(...el.childNodes);
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) {
        const template = node.data;
        if (template.includes("{{") && !node.parentElement.closest("script, style"))
          found.push((data) => fill(template, data, (value) => { if (node.data !== value) node.data = value; }));
        continue;
      }
      const attributes = [...node.attributes].map(({ name, value }) => [name, value]);
      const draw = components[node.localName];
      if (draw) {
        const el = node;
        found.push((data) => draw(el, Object.fromEntries(attributes.map(([name, value]) => {
          const only = ONLY.exec(value);
          return [name, only ? at(data, only[1]) : read(value.replace(BOUND, (_, path) => text(at(data, path))))];
        }).filter(([, value]) => value !== "")), ui));
        continue;
      }
      for (const [name, template] of attributes) {
        if (!template.includes("{{")) continue;
        const el = node;
        found.push((data) => fill(template, data, (value) => { if (el.getAttribute(name) !== value) el.setAttribute(name, value); }));
      }
    }
    return found;
  };
  const fill = (template, data, write) => write(template.replace(BOUND, (_, path) => text(at(data, path))));

  let data;
  let known = false;
  const listeners = new Set();
  const update = () => {
    bindings ??= bind();
    for (const apply of bindings) apply(data);
    if (!known) return;
    for (const listener of listeners) listener(data);
    // A page may define onData as its handler instead of calling it.
    if (window.onData !== listen) window.onData?.(data);
  };
  const listen = (listener) => {
    listeners.add(listener);
    if (known) listener(data);
  };
  window.onData = listen;
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || event.data?.method !== "${METHOD}") return;
    data = event.data.params.data;
    known = data != null;
    if (document.readyState !== "loading") update();
  });
  document.addEventListener("DOMContentLoaded", update);
})();`;

const STYLE = `body{display:grid;gap:12px}${WIDGET_COMPONENTS.map(({ css }) => css).join("")}`;

const attribute = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
const policy = (content: string) =>
  `<meta http-equiv="Content-Security-Policy" content="${content}">`;

/** A widget's whole page, for a frame's `srcdoc`. It changes only when the bot rewrites the view. */
export function widgetPage(view: string) {
  const page = withBoardFrame(
    injectHtmlRenderBootstrap(
      `<!doctype html><html><head><style>${STYLE}</style><script>${RUNTIME}</script></head><body>${view}</body></html>`,
    ),
  ).replace("<head>", () => `<head>${policy(POLICY)}<script>${GUARD}</script>`);
  return `<!doctype html><html><head>${policy(WRAPPER_POLICY)}<style>html,body{margin:0;overflow:hidden}iframe{display:block;width:100%;border:0}</style><script>${WRAPPER_SCRIPT}</script></head><body><iframe sandbox="allow-scripts" srcdoc="${attribute(page)}"></iframe></body></html>`;
}

export const widgetDataMessage = (data: unknown) =>
  ({ jsonrpc: "2.0", method: METHOD, params: { data } }) as const;
