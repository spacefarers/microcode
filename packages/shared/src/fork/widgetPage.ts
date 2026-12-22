import { injectHtmlRenderBootstrap } from "../htmlRender.ts";
import { withBoardFrame } from "./boardFrame.ts";
import { WIDGET_COMPONENTS, WIDGET_TONES } from "./widgetComponents.ts";

const METHOD = "board/data";

/**
 * A widget's page gets its data from the Board and nothing else: no network, no forms, no other
 * pages. With the frame's sandbox, which gives it no origin of its own, it cannot reach the app,
 * its session, or a server.
 */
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

/** Fills `{{path}}` in text and attributes, draws components, and calls `onData` listeners. */
const RUNTIME = String.raw`(() => {
  const SVG = new Set(["svg", "polyline", "rect"]);
  const BOUND = /\{\{\s*([\w.$-]*)\s*\}\}/g;
  const ONLY = /^\s*\{\{\s*([\w.$-]*)\s*\}\}\s*$/;
  const tones = ${JSON.stringify(WIDGET_TONES)};
  const text = (value) =>
    value == null ? "–"
      : typeof value === "number" ? value.toLocaleString(undefined, { maximumFractionDigits: 2 })
      : typeof value === "object" ? JSON.stringify(value) : String(value);
  const at = (data, path) => path.split(".").filter(Boolean).reduce((value, key) => value?.[key], data);
  const make = (tag) => (SVG.has(tag) ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag));
  const ui = {
    text,
    tone: (name, otherwise) => "var(" + (Object.hasOwn(tones, name ?? "") ? tones[name] : otherwise) + ")",
    set: (el, values) => { for (const [name, value] of Object.entries(values)) el.setAttribute(name, value); },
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
    if (known) for (const listener of listeners) listener(data);
  };
  window.onData = (listener) => {
    listeners.add(listener);
    if (known) listener(data);
  };
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || event.data?.method !== "${METHOD}") return;
    data = event.data.params.data;
    known = data != null;
    if (document.readyState !== "loading") update();
  });
  document.addEventListener("DOMContentLoaded", update);
})();`;

const STYLE = `body{display:grid;gap:12px}${WIDGET_COMPONENTS.map(({ css }) => css).join("")}`;

/** A widget's whole page, for a frame's \`srcdoc\`. It changes only when the bot rewrites the view. */
export function widgetPage(view: string) {
  const page = withBoardFrame(
    injectHtmlRenderBootstrap(
      `<!doctype html><html><head><style>${STYLE}</style><script>${RUNTIME}</script></head><body>${view}</body></html>`,
    ),
  );
  // First of all, so it holds for everything after it.
  return page.replace(
    "<head>",
    `<head><meta http-equiv="Content-Security-Policy" content="${POLICY}">`,
  );
}

export const widgetDataMessage = (data: unknown) =>
  ({ jsonrpc: "2.0", method: METHOD, params: { data } }) as const;
