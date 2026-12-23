// The page's side of a piece: what it loads, hears, saves and gets wrong, passed on to the app around
// it. It runs in a sandboxed frame without the app, so of the app it imports only types and names.
import type { BoardFeedState, BoardPiece } from "@t3tools/contracts";
import { PIECE, PIECE_ERROR_CHARS } from "@t3tools/shared/fork/pieceMessages";
import type {
  pieceAnswer,
  pieceHeard,
  PieceSetup,
  pieceNews,
} from "@t3tools/shared/fork/piecePage";

let limits: PieceSetup["limits"];
const FEEDS_WITHIN_MS = 1000;
type News = ReturnType<typeof pieceNews>["params"];
type Heard = ReturnType<typeof pieceHeard>["params"];
type Answer = ReturnType<typeof pieceAnswer>["params"];
type Asked =
  | { kind: "fetch"; url: string; method: string; headers: Record<string, string>; body?: string }
  | { kind: "call"; tool: string; input: Record<string, unknown> };

const send = (method: string, params: unknown) =>
  window.parent.postMessage({ jsonrpc: "2.0", method, params }, "*");
const textOf = (error: unknown) =>
  String(error instanceof Error && error.message ? error.message : error).slice(
    0,
    PIECE_ERROR_CHARS,
  );
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Whoever draws from what is kept here, told whenever any of it changes. */
const readers = new Set<() => void>();
let version = 0;
export const subscribe = (reader: () => void) => {
  readers.add(reader);
  return () => void readers.delete(reader);
};
export const getVersion = () => version;
const changed = () => {
  version += 1;
  for (const reader of readers) reader();
  settle();
};

/** What is wrong now, by what it is wrong with; whatever works again clears its own. */
const wrong = new Map<string, string>();
let told: string | null = null;
export function fail(about: string, error: unknown) {
  wrong.set(about, textOf(error));
  tellWrong();
}
export function works(about: string) {
  if (wrong.delete(about)) tellWrong();
}
function tellWrong() {
  const message = wrong.values().next().value ?? null;
  if (message !== told) send(PIECE.error, { message: (told = message) });
}
const HANDLER = "handler";
/** Errors that are nobody's mistake, the person said no or the card may not load now, by which. */
const refused = new WeakMap<Error, "declined" | "notNow">();
addEventListener("error", (event) => fail(HANDLER, event.error ?? event.message));
addEventListener("unhandledrejection", ({ reason }) => {
  if (!refused.has(reason)) fail(HANDLER, reason);
});
addEventListener("securitypolicyviolation", ({ blockedURI }) => {
  if (/^\w+:/.test(blockedURI))
    fail(
      HANDLER,
      `The page cannot load ${blockedURI} by itself. Get it with fetch, and an image as a blob.`,
    );
  else if (blockedURI === "eval") fail(HANDLER, "The page cannot turn text into code.");
});

/** Requests under way, by their number. */
const asked = new Map<number, { resolve: (answer: never) => void; reject: (why: Error) => void }>();
let asks = 0;
const ask = <T>(request: Asked) =>
  new Promise<T>((resolve, reject) => {
    asked.set(++asks, { resolve, reject });
    send(PIECE.request, { id: asks, request });
  });
function answered(given: Answer) {
  const waiting = asked.get(given.id);
  asked.delete(given.id);
  if ("error" in given) {
    const why = new Error(given.error);
    if (given.notNow || given.declined) refused.set(why, given.notNow ? "notNow" : "declined");
    waiting?.reject(why);
  } else {
    // Something it asked for by itself works again, so an old failure of that kind is over.
    works(HANDLER);
    waiting?.resolve(given.answer as never);
  }
  settle();
}

const NO_BODY = new Set([204, 205, 304]);
Object.defineProperty(window, "fetch", {
  writable: false,
  configurable: false,
  value: async (input: RequestInfo | URL, init?: RequestInit) => {
    const wanted = new Request(input, init);
    const answer = await ask<{
      url: string;
      status: number;
      headers: Record<string, string>;
      body: string;
      encoded: boolean;
    }>({
      kind: "fetch",
      url: wanted.url,
      method: wanted.method,
      headers: Object.fromEntries(wanted.headers),
      ...(/^(?:GET|HEAD)$/.test(wanted.method) ? {} : { body: await wanted.text() }),
    });
    const body = answer.encoded
      ? Uint8Array.from(atob(answer.body), (byte) => byte.charCodeAt(0))
      : answer.body;
    const response = new Response(NO_BODY.has(answer.status) ? null : body, {
      status: answer.status,
      headers: answer.headers,
    });
    return Object.defineProperty(response, "url", { value: answer.url });
  },
});

/** Runs one of the tools the piece declared, as its bot. */
export async function callTool(tool: string, input: Record<string, unknown> = {}) {
  if (input === null || typeof input !== "object" || Array.isArray(input))
    throw new Error("callTool takes the tool's name and an object.");
  const { value } = await ask<{ value: unknown }>({ kind: "call", tool: String(tool), input });
  return value;
}

export interface Live {
  readonly name: string;
  load: () => unknown;
  every: number;
  failures: number;
  due: number;
  loading: boolean;
  /** The server's time of the newest result it knows. */
  seen: number;
}
type Results = Record<string, Pick<BoardPiece["results"][string], "data" | "checkedAt" | "error">>;
let results: Results = {};
let ready = false;
let paused = false;
let refreshed = 0;
const lives = new Map<string, Live>();
export const resultOf = (name: string) => results[name];

/** Waits as asked while it works, and longer each time it fails in a row. */
const wait = ({ every, failures }: Live) =>
  1000 * Math.min(Math.max(every, limits.maxBackoffSeconds), every * 2 ** Math.min(16, failures));
async function load(live: Live) {
  live.loading = true;
  const known = results[live.name];
  let outcome;
  try {
    // As the server will keep it, so what is drawn now is what is drawn after a reload.
    const data: unknown = JSON.parse(JSON.stringify((await live.load()) ?? null));
    if (data === null) throw new Error("It loaded nothing.");
    outcome = { data };
    live.failures = 0;
    results = {
      ...results,
      [live.name]: { data, checkedAt: new Date().toISOString(), error: null },
    };
  } catch (error) {
    if (refused.get(error as Error) === "notNow") {
      // Hidden, paused or offline half way: it did not fail, and is due as soon as it may.
      live.loading = false;
      live.due = Date.now() + 1000;
      return;
    }
    outcome = { error: textOf(error) };
    live.failures += 1;
    results = {
      ...results,
      [live.name]: {
        data: known?.data ?? null,
        checkedAt: known?.checkedAt ?? null,
        error: outcome.error,
      },
    };
  }
  live.loading = false;
  live.due = Date.now() + wait(live);
  send(PIECE.loaded, { live: live.name, everySeconds: live.every, outcome });
  changed();
}
function loadDue() {
  if (!ready || paused || document.hidden) return;
  for (const live of lives.values()) if (!live.loading && live.due <= Date.now()) void load(live);
}
/** When what was loaded at `checkedAt`, here or elsewhere, is old enough to load again. */
const dueAfter = ({ every }: Live, checkedAt: string) =>
  Date.now() +
  Math.min(every * 1000, Math.max(0, Date.parse(checkedAt) + every * 1000 - Date.now()));

/** Loads `load` again and again for as long as something draws it. */
export function keepLive(name: string, load: () => unknown, every: number) {
  const known = results[name];
  const live: Live = {
    name,
    load,
    every: Math.round(
      Math.min(
        limits.maxSeconds,
        Math.max(limits.minSeconds, Number(every) || limits.defaultSeconds),
      ),
    ),
    failures: 0,
    due: 0,
    loading: false,
    seen: Date.parse(known?.checkedAt ?? "") || 0,
  };
  if (known?.checkedAt && known.error === null) live.due = dueAfter(live, known.checkedAt);
  lives.set(name, live);
  loadDue();
  return () => {
    if (lives.get(name) === live) lives.delete(name);
  };
}

let saved: Record<string, unknown> = {};
/** Its own saves so far; news older than the last of them is not news. */
let saves = 0;
export const savedOf = (key: string) => saved[key];
export function keepSaved(key: string, value: unknown) {
  if (same(saved[key], value)) return;
  saved = { ...saved, [key]: value };
  send(PIECE.save, { state: saved, count: ++saves });
  changed();
}
const asSaved = (state: unknown): Record<string, unknown> =>
  state !== null && typeof state === "object" && !Array.isArray(state) ? { ...state } : {};

export interface Feed {
  readonly history: readonly unknown[];
  readonly times: readonly Date[];
  readonly status: BoardFeedState["status"];
  readonly error: string | null;
}
const feeds = new Map<string, Feed>();
/** The feeds the piece draws, heard yet or not. */
export const wantedFeeds = new Set<string>();
export const feedOf = (name: string) => feeds.get(name);
function heard({ name, whole, samples, state, kept }: Heard) {
  const known = whole ? undefined : feeds.get(name);
  const newest = <T>(old: readonly T[] | undefined, more: readonly T[]) => {
    const all = [...(old ?? []), ...more];
    return all.length > kept ? all.slice(all.length - kept) : all;
  };
  const isNew = known === undefined || samples.length > 0;
  feeds.set(name, {
    // The same lists while nothing came, so what is worked out from them need not be again.
    history: isNew
      ? newest(
          known?.history,
          samples.map(({ value }) => value),
        )
      : known.history,
    times: isNew
      ? newest(
          known?.times,
          samples.map(({ at }) => new Date(at)),
        )
      : known.times,
    status: state.status,
    error: state.error,
  });
  changed();
}

/** What it began with and still waits for. */
const waitingFor = () => [
  ...[...lives.values()].filter((live) => live.loading).map((live) => live.name),
  ...[...wantedFeeds].filter((name) => !feeds.has(name)),
];
let drawn = false;
let settled = false;
/** The component is there, so by now everything it asks for has been asked for. */
export function begin() {
  drawn = true;
  settle();
}
/** Tells whoever pictures the page once nothing it began with is under way. */
function settle() {
  if (settled || !drawn || asked.size > 0 || waitingFor().length > 0) return;
  settled = true;
  // Two frames on, what came last is drawn.
  requestAnimationFrame(() => requestAnimationFrame(() => send(PIECE.settled, {})));
}
Object.defineProperty(window, "pieceWaiting", { value: waitingFor });

function hear(news: News, start: () => void) {
  const theirs = news.saved?.count === saves ? news.saved : null;
  // What was saved comes first: code may add to it and save both.
  if (!ready && theirs === null) return;
  paused = news.paused;
  if (theirs) saved = asSaved(theirs.state);
  if (!ready) {
    ready = true;
    results = news.results;
    refreshed = news.refresh;
    start();
    setInterval(loadDue, 1000);
    document.addEventListener("visibilitychange", loadDue);
    return;
  }
  for (const [name, result] of Object.entries(news.results)) {
    const live = lives.get(name);
    if (live?.loading) continue;
    // Another device may have loaded since: then this one need not. Only the server's own times are
    // compared, as clocks differ.
    const at = Date.parse(result.checkedAt ?? "") || 0;
    const ours = results[name];
    if (live && at <= live.seen && same(result.data, ours?.data) && result.error === ours?.error)
      continue;
    results = { ...results, [name]: result };
    if (!live) continue;
    live.seen = Math.max(live.seen, at);
    if (result.error === null && result.checkedAt !== null) {
      live.failures = 0;
      live.due = dueAfter(live, result.checkedAt);
    }
  }
  if (news.refresh !== refreshed) {
    refreshed = news.refresh;
    for (const live of lives.values()) live.due = 0;
  }
  changed();
  loadDue();
}

/**
 * Hears the app, and calls `draw` once what was kept has arrived, and what its feeds have so far, so
 * nothing is drawn without them.
 */
export function connect(setup: PieceSetup, draw: () => void) {
  limits = setup.limits;
  const start = () => {
    const giveUpAt = Date.now() + FEEDS_WITHIN_MS;
    const look = () => {
      if (setup.feeds.every((name) => feeds.has(name)) || Date.now() > giveUpAt) draw();
      else setTimeout(look, 20);
    };
    look();
  };
  addEventListener("message", (event: MessageEvent) => {
    if (event.source !== window.parent) return;
    const { method, params } = (event.data ?? {}) as { method?: string; params: never };
    if (method === PIECE.answer) answered(params);
    if (method === PIECE.heard) heard(params);
    if (method === PIECE.news) hear(params, start);
  });
}
