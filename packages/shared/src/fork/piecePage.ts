import {
  BOARD_PIECE_LIMITS,
  type BoardPiece,
  type BoardPieceAnswer,
  BoardPieceRequest,
  BoardPieceResultInput,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { injectHtmlRenderBootstrap } from "../htmlRender.ts";
import { withBoardFrame } from "./boardFrame.ts";
import { PIECE_HELPERS, PIECE_TONES } from "./pieceHelpers.ts";

/** To the page: what it loaded and saved last, here or on another device. */
const NEWS = "board/news";
/** To the page: what came of one of its requests. */
const ANSWER = "board/answer";
/** From the page: a request, what a load gave, a value to keep, a mistake, or its first loads done. */
const REQUEST = "board/request";
const LOADED = "board/loaded";
const SAVE = "board/save";
const ERROR = "board/error";
const SETTLED = "board/settled";
const ERROR_CHARS = 300;
const LIMITS = BOARD_PIECE_LIMITS;

// The page reaches nothing itself: no network, no forms, no other pages. What it asks for goes to the
// server, which checks it against what the bot declared. With the frame's sandbox, which gives it no
// origin of its own, it cannot reach the app or its session either.
const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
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
    if (/^\w+:/.test(blockedURI)) fail("The page cannot load " + blockedURI + " by itself. Get it with fetch, and an image as a blob.");
    else if (blockedURI === "eval") fail("The page cannot turn text into code.");
  });

  /** Requests under way, by their number. */
  const asked = new Map();
  let count = 0;
  const ask = (request) => new Promise((resolve, reject) => {
    asked.set(++count, { resolve, reject });
    send("${REQUEST}", { id: count, request });
  });
  const NO_BODY = new Set([204, 205, 304]);
  Object.defineProperty(window, "fetch", { writable: false, configurable: false, value: async (input, init) => {
    const wanted = new Request(input, init);
    const answer = await ask({
      kind: "fetch",
      url: wanted.url,
      method: wanted.method,
      headers: Object.fromEntries(wanted.headers),
      ...(/^(?:GET|HEAD)$/.test(wanted.method) ? {} : { body: await wanted.text() }),
    });
    const body = answer.encoded ? Uint8Array.from(atob(answer.body), (byte) => byte.charCodeAt(0)) : answer.body;
    const response = new Response(NO_BODY.has(answer.status) ? null : body, { status: answer.status, headers: answer.headers });
    return Object.defineProperty(response, "url", { value: answer.url });
  } });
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
    const result = results[entry.name];
    if (result === undefined || result.data === null) return;
    attempt(entry, result.data, { at: result.checkedAt === null ? null : new Date(result.checkedAt), error: result.error });
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  let paused = false;
  /** Waits as asked while it works, and longer each time it fails in a row. */
  const wait = ({ every, failures }) => 1000 * Math.min(Math.max(every, ${LIMITS.maxBackoffSeconds}), every * 2 ** Math.min(16, failures));
  const load = async (entry) => {
    entry.loading = true;
    const known = results[entry.name];
    let outcome;
    try {
      // As the server will keep it, so what is drawn now is what is drawn after a reload.
      const data = JSON.parse(JSON.stringify((await entry.load()) ?? null));
      if (data === null) throw new Error("It loaded nothing.");
      outcome = { data };
      entry.failures = 0;
      results[entry.name] = { data, checkedAt: new Date().toISOString(), error: null };
    } catch (error) {
      const text = String(error?.message ?? error).slice(0, ${ERROR_CHARS});
      outcome = { error: text };
      entry.failures += 1;
      results[entry.name] = { data: known?.data ?? null, checkedAt: known?.checkedAt ?? null, error: text };
    }
    entry.loading = false;
    entry.due = Date.now() + wait(entry);
    show(entry);
    send("${LOADED}", { live: entry.name, everySeconds: entry.every, outcome });
  };
  const loadDue = () => {
    if (!ready || paused || document.hidden) return [];
    return live.filter((entry) => !entry.loading && entry.due <= Date.now()).map(load);
  };
  /** Shows what is known at once, and loads again when that is old enough. */
  const begin = (entry) => {
    const known = results[entry.name];
    if (known && known.error === null && known.checkedAt !== null)
      entry.due = Date.now() + Math.min(entry.every * 1000, Math.max(0, Date.parse(known.checkedAt) + entry.every * 1000 - Date.now()));
    show(entry);
  };
  const board = {
    live: (name, { load, draw, every = ${LIMITS.defaultSeconds} } = {}) => {
      if (typeof load !== "function" || typeof draw !== "function") throw new Error("board.live takes a name and { every, load, draw }.");
      const seconds = Math.round(Math.min(${LIMITS.maxSeconds}, Math.max(${LIMITS.minSeconds}, Number(every) || ${LIMITS.defaultSeconds})));
      const entry = { name: String(name), load, draw, every: seconds, failures: 0, due: 0, loading: false };
      live.push(entry);
      if (!ready) return;
      begin(entry);
      loadDue();
    },
    call: async (tool, input = {}) => (await ask({ kind: "call", tool: String(tool), input })).value,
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
    ready = true;
    paused = news.paused;
    if (saved && (first || !same(state, saved.state))) {
      state = saved.state;
      for (const entry of states) attempt(entry, state ?? undefined);
    }
    if (first) {
      results = news.results;
      for (const entry of live) begin(entry);
      Promise.all(loadDue()).then(() => send("${SETTLED}", {}));
      setInterval(loadDue, 1000);
      document.addEventListener("visibilitychange", loadDue);
      return;
    }
    // Another device may have loaded since: then this one need not.
    for (const entry of live) {
      const theirs = news.results[entry.name];
      const ours = results[entry.name];
      if (!theirs || entry.loading || (same(theirs.data, ours?.data) && theirs.error === (ours?.error ?? null))) continue;
      if (ours?.checkedAt && theirs.checkedAt && Date.parse(theirs.checkedAt) < Date.parse(ours.checkedAt)) continue;
      results[entry.name] = theirs;
      if (theirs.error === null) entry.due = Date.now() + entry.every * 1000;
      show(entry);
    }
    if (news.refresh !== refreshed) {
      refreshed = news.refresh;
      for (const entry of live) entry.due = 0;
    }
    loadDue();
  };
  let refreshed = 0;
  let waiting = null;
  addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    if (event.data?.method === "${ANSWER}") {
      const { id, error, answer } = event.data.params;
      const waiting = asked.get(id);
      asked.delete(id);
      return error === undefined ? waiting?.resolve(answer) : waiting?.reject(new Error(error));
    }
    if (event.data?.method !== "${NEWS}") return;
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

const message = <P>(method: string, params: P) => ({ jsonrpc: "2.0", method, params }) as const;

/**
 * What the page is told. `saved` is what the server holds once it has the page's first `count`
 * saves, or null while one is on its way.
 */
export const pieceNews = (
  results: BoardPiece["results"],
  saved: { readonly state: unknown; readonly count: number } | null,
  /** A new `refresh` has it load everything again now. */
  { paused, refresh }: { readonly paused: boolean; readonly refresh: number },
) => message(NEWS, { results, saved, paused, refresh });

export const pieceAnswer = (
  id: number,
  outcome: { readonly answer: BoardPieceAnswer } | { readonly error: string },
) => message(ANSWER, { id, ...outcome });

/** Where the piece's page reaches the server while its bot looks at it, answered by what opened it. */
export const PIECE_LOOK_PATH = "/board";
/** Done once the page's first loads are. */
export const PIECE_LOOK_SETTLED = "window.pieceSettled";

/**
 * The piece on its own, for its bot to look at. It runs as it will on the Board, but what it asks for
 * goes over the page's one address instead of through the app. Mistakes go to the console.
 */
export function pieceLookPage(
  piece: Pick<BoardPiece, "code" | "results" | "state">,
  origin: string,
) {
  const news = JSON.stringify(
    pieceNews(piece.results, { state: piece.state, count: 0 }, { paused: false, refresh: 0 }),
  ).replaceAll("<", "\\u003c");
  const bridge = `(() => {
  const reach = fetch.bind(window);
  const post = (params) => reach("${PIECE_LOOK_PATH}", { method: "POST", body: JSON.stringify(params) }).then((response) => response.json());
  ${PIECE_LOOK_SETTLED} = new Promise((resolve) => addEventListener("message", async ({ source, data }) => {
    if (source !== window) return;
    if (data?.method === "${ERROR}" && data.params.message) console.error(data.params.message);
    if (data?.method === "${SETTLED}") resolve();
    if (data?.method === "${LOADED}") {
      if (data.params.outcome.error) console.error(data.params.live + ": " + data.params.outcome.error);
      await post({ loaded: data.params });
    }
    if (data?.method === "${REQUEST}") postMessage({ jsonrpc: "2.0", method: "${ANSWER}", params: { id: data.params.id, ...(await post({ request: data.params.request })) } }, "*");
  }));
  postMessage(${news}, "*");
})()`;
  return documentOf(piece.code).replace(
    "<head>",
    () =>
      `<head>${policy(`${POLICY}; connect-src ${origin}`)}<script>${bridge}</script><script>${GUARD}</script>`,
  );
}

export type PieceMessage =
  /** `count` is how many saves this page made, this one included. */
  | { readonly type: "save"; readonly state: unknown; readonly count: number }
  /** What is wrong with the page now, or null once nothing is. */
  | { readonly type: "error"; readonly message: string | null }
  | { readonly type: "request"; readonly id: number; readonly request: BoardPieceRequest }
  | { readonly type: "loaded"; readonly loaded: PieceLoaded };

const PieceLoaded = BoardPieceResultInput.mapFields(
  Struct.pick(["live", "everySeconds", "outcome"]),
);
export type PieceLoaded = typeof PieceLoaded.Type;
const readLoaded = Schema.decodeUnknownOption(PieceLoaded);
const readRequest = Schema.decodeUnknownOption(BoardPieceRequest);

/** Messages can carry what JSON cannot, and everything after this expects JSON. */
function plain(value: unknown): unknown {
  try {
    return JSON.parse(JSON.stringify(value ?? null));
  } catch {
    return undefined;
  }
}

/** Reads a message from the page, which its own code can forge. */
export function readPieceMessage(data: unknown): PieceMessage | null {
  if (!Predicate.isObject(data) || !Predicate.isObject(data.params)) return null;
  const { method, params } = data;
  if (method === ERROR) {
    const text = params.message;
    return { type: "error", message: typeof text === "string" ? text.slice(0, ERROR_CHARS) : null };
  }
  if (method === SAVE) {
    const state = plain(params.state);
    if (state === undefined)
      return {
        type: "error",
        message: "board.save takes plain data: text, numbers, lists, objects.",
      };
    return { type: "save", state, count: typeof params.count === "number" ? params.count : 0 };
  }
  if (method === LOADED) {
    const loaded = Option.getOrUndefined(readLoaded(plain(params)));
    return loaded ? { type: "loaded", loaded } : null;
  }
  if (method === REQUEST && typeof params.id === "number") {
    const request = Option.getOrUndefined(readRequest(plain(params.request)));
    return request ? { type: "request", id: params.id, request } : null;
  }
  return null;
}
