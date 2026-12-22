import type { BoardPiece } from "@t3tools/contracts";
import * as Predicate from "effect/Predicate";

import { injectHtmlRenderBootstrap } from "../htmlRender.ts";
import { withBoardFrame } from "./boardFrame.ts";
import { PIECE_HELPERS, PIECE_TONES } from "./pieceHelpers.ts";

/** To the page: what its commands printed and what it saved. */
const NEWS = "board/news";
/** From the page: a value to keep, or a mistake in its code. Nothing it sends can name a command. */
const SAVE = "board/save";
const ERROR = "board/error";
const ERROR_CHARS = 300;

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
  // Every string the page turns into markup goes through GUARD's one policy.
  "require-trusted-types-for 'script'",
  "trusted-types default",
].join("; ");

// A page's own policy cannot stop it from going elsewhere with its data in the address. The policy of
// the page around it can, so each piece sits in one that allows no frame but the one it holds.
const WRAPPER_POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; frame-src 'none'; base-uri 'none'; form-action 'none'";
const WRAPPER_SCRIPT = `addEventListener("message", (event) => {
  const page = document.querySelector("iframe");
  if (event.source === page.contentWindow) parent.postMessage(event.data, "*");
  else if (event.source === parent) page.contentWindow.postMessage(event.data, "*");
});`;

// A frame brings its own WebRTC, and a link opens a connection to any host: ways out that no policy
// covers. Neither has a use in a page with no network, so their markup becomes an unknown element.
const BANNED = "iframe|frame|frameset|fencedframe|object|embed|portal|link|meta|base";
/** Any of those tags, however it is prefixed, and what could smuggle one past this. */
const BANNED_MARKUP = new RegExp(
  String.raw`<(\/?)([\w.-]+:)?(?=(?:${BANNED})(?:[\s/>]|$))|<(?=!ENTITY)|shadowroot(?=mode)`,
  "gi",
);
const defuse = (html: string) =>
  html.replace(BANNED_MARKUP, (match, slash: string | undefined) =>
    match.startsWith("<") ? `<${slash ?? ""}x-` : "x-",
  );

/** Runs before the piece's own code, which could undo anything it can reach. */
const GUARD = `(() => {
  const fix = (target, name, value) => Object.defineProperty(target, name, { value, writable: false, configurable: false });
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "XSLTProcessor"]) fix(window, name, undefined);
  const { apply } = Reflect;
  const { replace } = String.prototype;
  Object.freeze(RegExp.prototype);
  const markup = ${BANNED_MARKUP};
  const defuse = (html) => apply(replace, html, [markup, (match, slash) => (match[0] === "<" ? "<" + (slash ?? "") + "x-" : "x-")]);
  window.trustedTypes?.createPolicy("default", { createHTML: defuse, createScript: (text) => text, createScriptURL: (url) => url });
  const banned = /^(?:.*:)?(?:${BANNED})$/i;
  const { test } = RegExp.prototype;
  for (const [name, at] of [["createElement", 0], ["createElementNS", 1]]) {
    const make = Document.prototype[name];
    fix(Document.prototype, name, function (...given) {
      const tag = "" + given[at];
      given[at] = apply(test, banned, [tag]) ? "x-blocked" : tag;
      return apply(make, this, given);
    });
  }
  // Markup in pieces could spell a tag no check saw whole.
  for (const name of ["write", "writeln", "open"]) fix(Document.prototype, name, () => {});
  // Focus moves when the person presses here, never because a script says so.
  const { get: isActive } = Object.getOwnPropertyDescriptor(window.UserActivation?.prototype ?? {}, "isActive") ?? {};
  const { userActivation } = navigator;
  for (const [target, name] of [[HTMLElement.prototype, "focus"], [SVGElement.prototype, "focus"], [window, "focus"], [HTMLDialogElement.prototype, "showModal"]]) {
    const move = target[name];
    fix(target, name, function (...given) {
      if (!isActive || apply(isActive, userActivation, [])) return apply(move, this, given);
    });
  }
  // The page has no address, so only full links lead anywhere; the rest stay in it.
  addEventListener("click", (event) => {
    const href = event.composedPath().find((node) => node.matches?.("a[href]"))?.getAttribute("href");
    if (href === undefined || /^https?:\\/\\//i.test(href)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (href.startsWith("#")) document.getElementById(href.slice(1))?.scrollIntoView();
  }, true);
})();`;

/** The `board` library. */
const LIBRARY = String.raw`(() => {
  const send = (method, params) => window.parent.postMessage({ jsonrpc: "2.0", method, params }, "*");
  /** What is wrong now, by what it is wrong with; a drawing that works again clears its own. */
  const wrong = new Map();
  let told = null;
  const tell = () => {
    const message = wrong.values().next().value ?? null;
    if (message !== told) send("${ERROR}", { message: (told = message) });
  };
  const fail = (message, about = fail) => {
    wrong.set(about, String(message).slice(0, ${ERROR_CHARS}));
    tell();
  };
  addEventListener("error", (event) => fail(event.message || event.error));
  addEventListener("unhandledrejection", (event) => fail(event.reason?.message ?? event.reason));
  addEventListener("securitypolicyviolation", ({ blockedURI }) => {
    if (/^\w+:/.test(blockedURI)) fail("The page has no network, so it cannot load " + blockedURI + ". Get it with a command.");
    else if (blockedURI === "eval") fail("The page cannot turn text into code.");
  });
  /** A mistake in one drawing must not stop the others. */
  const attempt = (entry, ...given) => {
    try { entry.draw(...given); } catch (error) { return fail(error?.message ?? error, entry); }
    if (wrong.delete(entry)) tell();
  };

  const SVG = new Set(["svg", "polyline", "rect"]);
  // A moment, shown in the reader's own time.
  const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/;
  const tones = ${JSON.stringify(PIECE_TONES)};
  const make = (tag) => (SVG.has(tag) ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag));
  const ui = {
    text: (value) =>
      value == null ? "–"
        : typeof value === "string" && TIME.test(value) && !Number.isNaN(Date.parse(value))
          ? new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
        : typeof value === "number" ? value.toLocaleString(undefined, { maximumFractionDigits: 2 })
        : typeof value === "object" ? JSON.stringify(value) : String(value),
    tone: (name, otherwise) => "var(" + (Object.hasOwn(tones, name ?? "") ? tones[name] : otherwise) + ")",
    set: (el, values) => { for (const [name, value] of Object.entries(values)) el.setAttribute(name, value); },
    link: (el, label, url) => {
      el.textContent = label;
      if (/^https?:\/\//.test(url ?? "")) el.setAttribute("href", url); else el.removeAttribute("href");
    },
    part: (el, tag, name) => {
      for (const child of el.children) if (child.getAttribute("data-b") === name) return child;
      const child = make(tag);
      child.setAttribute("data-b", name);
      return el.appendChild(child);
    },
    rows: (el, tag, count, name) => {
      const kept = [...el.children].filter((child) => child.localName === tag);
      for (const child of [...el.children]) if (child.localName !== tag) child.remove();
      while (kept.length > count) kept.pop().remove();
      while (kept.length < count) {
        const child = make(tag);
        if (name) child.setAttribute("data-b", name);
        kept.push(el.appendChild(child));
      }
      return kept;
    },
  };
  const elementFor = (target) => {
    if (target instanceof Element) return target;
    const id = String(target).replace(/^#/, "");
    const found = document.getElementById(id);
    if (found) return found;
    const added = document.createElement("div");
    added.id = id;
    return document.body.appendChild(added);
  };
  const helpers = {
    ${PIECE_HELPERS.map(({ name, draw }) => `${JSON.stringify(name)}: (el, props, ui) => {${draw}\n}`).join(",\n    ")}
  };

  let results = {};
  let state = null;
  /** Its own saves so far; news older than the last of them is not news. */
  let saves = 0;
  let ready = false;
  const live = [];
  const states = [];
  const show = (entry) => {
    const { name } = entry;
    const result = results[name];
    if (result === undefined) return fail('There is no command "' + name + '" for board.live.');
    if (result.data !== null) attempt(entry, result.data, { at: result.checkedAt === null ? null : new Date(result.checkedAt), error: result.error });
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const lastOf = (given) => given.findLast((value) => typeof value === "function") ?? (() => {});
  const board = {
    live: (name, ...given) => {
      const entry = { name: String(name), draw: lastOf(given) };
      live.push(entry);
      if (ready) show(entry);
    },
    state: (draw) => {
      const entry = { draw };
      states.push(entry);
      if (ready) attempt(entry, state ?? undefined);
    },
    save: (value) => {
      if (same(state, value ?? null)) return;
      state = value ?? null;
      send("${SAVE}", { state, count: ++saves });
      for (const entry of states) attempt(entry, state ?? undefined);
    },
  };
  /** The helper each element was last drawn by. */
  const drawn = new WeakMap();
  for (const [name, draw] of Object.entries(helpers))
    board[name] = (target, props) => {
      const el = elementFor(target);
      const last = drawn.get(el);
      if (last !== name) {
        // A placeholder, or what another helper drew there, makes way.
        el.replaceChildren();
        if (last) el.classList.remove("b-" + last);
        el.classList.add("b-" + name);
        drawn.set(el, name);
      }
      draw(el, props ?? {}, ui);
      return el;
    };
  Object.defineProperty(window, "board", { value: Object.freeze(board) });

  const hear = (news) => {
    const first = !ready;
    const saved = news.saved?.count === saves ? news.saved : null;
    // What was saved comes first: code may add the new result to it and save both.
    if (first && !saved) return;
    const before = results;
    ready = true;
    results = news.results;
    if (saved && (first || !same(state, saved.state))) {
      state = saved.state;
      for (const entry of states) attempt(entry, state ?? undefined);
    }
    for (const entry of live) if (first || !same(before[entry.name], results[entry.name])) show(entry);
  };
  let waiting = null;
  addEventListener("message", (event) => {
    if (event.source !== window.parent || event.data?.method !== "${NEWS}") return;
    if (document.readyState === "loading") waiting = event.data.params; else hear(event.data.params);
  });
  document.addEventListener("DOMContentLoaded", () => waiting && hear(waiting));
})();`;

const STYLE = `body{display:grid;gap:12px}${BANNED.split("|")
  .map((tag) => `x-${tag}`)
  .join(",")}{display:contents}${PIECE_HELPERS.map(({ css }) => css).join("")}`;

const attribute = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
const policy = (content: string) =>
  `<meta http-equiv="Content-Security-Policy" content="${content}">`;

const documentOf = (code: string, head = "") =>
  `<!doctype html><html><head><style>${STYLE}</style><script>${LIBRARY}</script>${head}</head><body>${defuse(code)}</body></html>`;
const guarded = (page: string) =>
  page.replace("<head>", () => `<head>${policy(POLICY)}<script>${GUARD}</script>`);

/** A piece's whole page, for a frame's `srcdoc`. It changes only when the bot rewrites the code. */
export function piecePage(code: string) {
  const page = guarded(withBoardFrame(injectHtmlRenderBootstrap(documentOf(code))));
  return `<!doctype html><html><head>${policy(WRAPPER_POLICY)}<style>html,body,iframe{margin:0;width:100%;height:100%;overflow:hidden}iframe{display:block;border:0}</style><script>${WRAPPER_SCRIPT}</script></head><body><iframe sandbox="allow-scripts" srcdoc="${attribute(page)}"></iframe></body></html>`;
}

/**
 * What the page is told. `saved` is what the server holds once it has the page's first `count`
 * saves, or null while one is on its way.
 */
export const pieceNews = (
  results: BoardPiece["results"],
  saved: { readonly state: unknown; readonly count: number } | null,
) => ({ jsonrpc: "2.0", method: NEWS, params: { results, saved } }) as const;

/** The piece on its own with its results already in, for the bot to look at. Mistakes go to the console. */
export function pieceLookPage(piece: Pick<BoardPiece, "code" | "results" | "state">) {
  const news = JSON.stringify(
    pieceNews(piece.results, { state: piece.state, count: 0 }),
  ).replaceAll("<", "\\u003c");
  return guarded(
    documentOf(
      piece.code,
      `<script>addEventListener("message",({data})=>data?.method==="${ERROR}"&&data.params.message&&console.error(data.params.message));postMessage(${news},"*")</script>`,
    ),
  );
}

export type PieceMessage =
  /** `count` is how many saves this page made, this one included. */
  | { readonly type: "save"; readonly state: unknown; readonly count: number }
  /** What is wrong with the page now, or null once nothing is. */
  | { readonly type: "error"; readonly message: string | null };

/** Reads a message from the page, which its own code can forge. */
export function readPieceMessage(data: unknown): PieceMessage | null {
  if (!Predicate.isObject(data) || !Predicate.isObject(data.params)) return null;
  if (data.method === SAVE) {
    const { state, count } = data.params;
    try {
      // Messages can carry what JSON cannot, and everything after this expects JSON.
      const plain: unknown = JSON.parse(JSON.stringify(state ?? null));
      return { type: "save", state: plain, count: typeof count === "number" ? count : 0 };
    } catch {
      return {
        type: "error",
        message: "board.save takes plain data: text, numbers, lists, objects.",
      };
    }
  }
  if (data.method === ERROR) {
    const { message } = data.params;
    return {
      type: "error",
      message: typeof message === "string" ? message.slice(0, ERROR_CHARS) : null,
    };
  }
  return null;
}
