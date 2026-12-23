import {
  BOARD_PIECE_LIMITS,
  type BoardFeedUpdate,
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
import { PIECE, PIECE_ERROR_CHARS } from "./pieceMessages.ts";
import { pieceRuntime } from "./pieceRuntime.ts";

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

// Several things in a row, which is what most pieces are, stand a little apart.
const STYLE = `body>div{display:grid;gap:12px}${BANNED.split("|")
  .map((tag) => `x-${tag}`)
  .join(",")}{display:contents}`;

const attribute = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
const policy = (content: string) =>
  `<meta http-equiv="Content-Security-Policy" content="${content}">`;

const { minSeconds, defaultSeconds, maxSeconds, maxBackoffSeconds } = BOARD_PIECE_LIMITS;
/** What the library is told: it is built without the app. */
export interface PieceSetup {
  readonly limits: typeof LIMITS;
  readonly feeds: readonly string[];
}
const LIMITS = { minSeconds, defaultSeconds, maxSeconds, maxBackoffSeconds };

type Written = Pick<BoardPiece, "compiled" | "library" | "feeds">;
/** Text that is code, safe inside a script element. */
const inScript = (text: string) => JSON.stringify(text).replaceAll("<", "\\u003c");
function documentOf({ compiled, library, feeds }: Written, head = "") {
  const runtime = pieceRuntime(library);
  const setup: PieceSetup = { limits: LIMITS, feeds };
  // In a script of its own, so a mistake in it is one the library is there to report.
  const code = `runPiece(function (require, module, exports) {${compiled}\n}, ${JSON.stringify(setup)})`;
  const run = `const script = document.createElement("script"); script.text = ${inScript(code)}; document.body.append(script); script.remove();`;
  return `<!doctype html><html><head><style>${STYLE}</style>${head}</head><body>${runtime === undefined ? "" : `<script>${runtime}</script><script>${run}</script>`}</body></html>`;
}
const guarded = (page: string) =>
  page.replace("<head>", () => `<head>${policy(POLICY)}<script>${GUARD}</script>`);

/** A piece's whole page, for a frame's `srcdoc`. It changes only when the bot rewrites the code. */
export function piecePage(piece: Written) {
  const page = guarded(withBoardFrame(injectHtmlRenderBootstrap(documentOf(piece))));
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
) => message(PIECE.news, { results, saved, paused, refresh });

export type PieceOutcome =
  | { readonly answer: BoardPieceAnswer }
  | {
      readonly error: string;
      /** Nothing is wrong: the Board is hidden or offline, or the piece is paused. */
      readonly notNow?: boolean;
      /** The person said no. */
      readonly declined?: boolean;
    };
export const pieceAnswer = (id: number, outcome: PieceOutcome) =>
  message(PIECE.answer, { id, ...outcome });

/** What a feed printed, for the pages that hear it. They get values and its state, never its script. */
export const pieceHeard = (
  name: string,
  { whole, samples, state, kept }: Pick<BoardFeedUpdate, "whole" | "samples" | "state" | "kept">,
) => message(PIECE.heard, { name, whole, samples, state, kept });

/** Where the piece's page reaches the server while its bot looks at it, answered by what opened it. */
export const PIECE_LOOK_PATH = "/board";
/** Done once the page's first loads are. */
export const PIECE_LOOK_SETTLED = "window.pieceSettled";

/**
 * The piece on its own, for its bot to look at. It runs as it will on the Board, but what it asks for
 * goes over the page's one address instead of through the app. Mistakes go to the console.
 */
export function pieceLookPage(
  piece: Written & Pick<BoardPiece, "results" | "state" | "paused">,
  /** What its feeds printed lately. */
  heard: ReadonlyArray<ReturnType<typeof pieceHeard>>,
  origin: string,
) {
  const news = JSON.stringify([
    pieceNews(
      piece.results,
      { state: piece.state, count: 0 },
      { paused: piece.paused, refresh: 0 },
    ),
    ...heard,
  ]).replaceAll("<", "\\u003c");
  const bridge = `(() => {
  const reach = fetch.bind(window);
  // Before the browser stops waiting, so a slow load does not pass for a blank card.
  setTimeout(() => {
    const waiting = window.pieceWaiting?.() ?? [];
    if (waiting.length) console.error("Still loading after 9 seconds: " + waiting.join(", "));
  }, 9000);
  const post = (params) => reach("${PIECE_LOOK_PATH}", { method: "POST", body: JSON.stringify(params) }).then((response) => response.json());
  ${PIECE_LOOK_SETTLED} = new Promise((resolve) => addEventListener("message", async ({ source, data }) => {
    if (source !== window) return;
    if (data?.method === "${PIECE.error}" && data.params.message) console.error(data.params.message);
    if (data?.method === "${PIECE.settled}") resolve();
    if (data?.method === "${PIECE.loaded}") {
      if (data.params.outcome.error) console.error(data.params.live + ": " + data.params.outcome.error);
      const { error } = await post({ loaded: data.params });
      if (error) console.error(error);
    }
    if (data?.method === "${PIECE.request}") postMessage({ jsonrpc: "2.0", method: "${PIECE.answer}", params: { id: data.params.id, ...(await post({ request: data.params.request })) } }, "*");
  }));
  // Once the library above the piece listens, which is before the page counts as loaded.
  addEventListener("DOMContentLoaded", () => { for (const message of ${news}) postMessage(message, "*"); });
})()`;
  return documentOf(piece).replace(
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
  /** `request` is null when it makes no sense, so it can be told so instead of waiting for good. */
  | { readonly type: "request"; readonly id: number; readonly request: BoardPieceRequest | null }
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
  if (method === PIECE.error) {
    const text = params.message;
    return {
      type: "error",
      message: typeof text === "string" ? text.slice(0, PIECE_ERROR_CHARS) : null,
    };
  }
  if (method === PIECE.save) {
    const state = plain(params.state);
    if (state === undefined)
      return {
        type: "error",
        message: "useSaved keeps plain data: text, numbers, lists, objects.",
      };
    return { type: "save", state, count: typeof params.count === "number" ? params.count : 0 };
  }
  if (method === PIECE.loaded) {
    const loaded = Option.getOrUndefined(readLoaded(plain(params)));
    return loaded ? { type: "loaded", loaded } : null;
  }
  if (method === PIECE.request && typeof params.id === "number") {
    const request = Option.getOrNull(readRequest(plain(params.request)));
    return { type: "request", id: params.id, request };
  }
  return null;
}
