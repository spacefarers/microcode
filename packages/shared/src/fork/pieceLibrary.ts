import { BOARD_PIECE_LIMITS } from "@t3tools/contracts";

import { PIECE_HELPERS, PIECE_TONES } from "./pieceHelpers.ts";

/** To the page: what it loaded and saved last, here or on another device. */
export const NEWS = "board/news";
/** To the page: what came of one of its requests. */
export const ANSWER = "board/answer";
/** To the page: what one of its feeds printed. */
export const HEARD = "board/heard";
/** From the page: a request, what a load gave, a value to keep, a mistake, or its first loads done. */
export const REQUEST = "board/request";
export const LOADED = "board/loaded";
export const SAVE = "board/save";
export const ERROR = "board/error";
export const SETTLED = "board/settled";
/** What it still waits for, until then. */
export const WAITING = "board/waiting";
export const ERROR_CHARS = 300;

const LIMITS = BOARD_PIECE_LIMITS;

/** The `board` library, run in the page before the piece's own code. */
export const PIECE_LIBRARY = String.raw`(() => {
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
  /** Errors that are nobody's mistake: the person said no, or the card may not load just now. */
  const plain = new WeakSet();
  addEventListener("unhandledrejection", (event) => {
    if (!plain.has(event.reason)) fail(event.reason?.message ?? event.reason);
  });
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
      if (error?.notNow) {
        // Hidden, paused or offline half way: it did not fail, and is due as soon as it may.
        entry.loading = false;
        entry.due = Date.now() + 1000;
        return;
      }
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
  /** When what was loaded at checkedAt, here or elsewhere, is old enough to load again. */
  const dueAfter = (entry, checkedAt) =>
    Date.now() + Math.min(entry.every * 1000, Math.max(0, Date.parse(checkedAt) + entry.every * 1000 - Date.now()));
  /** Shows what is known at once, and loads again when that is old enough. */
  const begin = (entry) => {
    const known = results[entry.name];
    entry.seen = Date.parse(known?.checkedAt ?? 0);
    if (known && known.error === null && known.checkedAt !== null) entry.due = dueAfter(entry, known.checkedAt);
    show(entry);
  };

  /** What each feed printed lately, and what it is doing. */
  const feeds = {};
  const hearing = [];
  const drawFeed = (entry) => {
    const { samples, state } = feeds[entry.name];
    if (samples.length === 0) return;
    // Named, since a bare list reads as "what is new", and code that adds it up draws everything twice.
    attempt(entry, {
      history: samples.map((sample) => sample.value),
      times: samples.map((sample) => new Date(sample.at)),
      latest: samples.at(-1).value,
      status: state.status,
      error: state.error,
    });
  };
  const heard = ({ name, whole, samples, state, history }) => {
    const known = whole ? [] : (feeds[name]?.samples ?? []);
    feeds[name] = { state, samples: [...known, ...samples].slice(-history) };
    for (const entry of hearing) if (entry.name === name) drawFeed(entry);
  };

  /** Tells whoever pictures the page when nothing it began with is still under way. */
  const settle = () => {
    const open = [...live.filter((entry) => entry.loading).map((entry) => entry.name), ...hearing.filter((entry) => !feeds[entry.name]).map((entry) => entry.name)];
    if (open.length === 0 && asked.size === 0) return send("${SETTLED}", {});
    send("${WAITING}", { open });
    setTimeout(settle, 100);
  };
  const board = {
    live: (name, { load, draw, every = ${LIMITS.defaultSeconds} } = {}) => {
      if (typeof load !== "function" || typeof draw !== "function") return fail("board.live takes a name and { every, load, draw }.");
      if (!/^[^\p{Cc}"'\x60\\]{1,${LIMITS.nameChars}}$/u.test(String(name).trim())) return fail('"' + name + '" is no name for board.live: use up to ${LIMITS.nameChars} characters and no quotes.');
      if (live.length >= ${LIMITS.livesPerPiece}) return fail("A piece has at most ${LIMITS.livesPerPiece} board.live.");
      const seconds = Math.round(Math.min(${LIMITS.maxSeconds}, Math.max(${LIMITS.minSeconds}, Number(every) || ${LIMITS.defaultSeconds})));
      const entry = { name: String(name).trim(), load, draw, every: seconds, failures: 0, due: 0, loading: false, seen: 0 };
      live.push(entry);
      if (!ready) return;
      begin(entry);
      loadDue();
    },
    call: async (tool, input = {}) => {
      if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error("board.call takes the tool's name and an object.");
      return (await ask({ kind: "call", tool: String(tool), input })).value;
    },
    feed: (name, draw) => {
      if (typeof draw !== "function") return fail("board.feed takes a name and a function.");
      const entry = { name: String(name), draw };
      hearing.push(entry);
      if (feeds[entry.name]) drawFeed(entry);
    },
    state: (draw) => {
      const entry = { draw };
      states.push(entry);
      if (ready) attempt(entry, state ?? undefined);
    },
    save: (value) => {
      // Saving a default now would write over what the person saved before.
      if (!ready) return fail("board.save came before the saved value was read. Save from a click, a load, or inside board.state.");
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
      loadDue();
      settle();
      setInterval(loadDue, 1000);
      document.addEventListener("visibilitychange", loadDue);
      return;
    }
    // Another device may have loaded since: then this one need not. Only the server's own times are
    // compared, as clocks differ.
    for (const entry of live) {
      const theirs = news.results[entry.name];
      if (!theirs || entry.loading) continue;
      const ours = results[entry.name];
      const at = Date.parse(theirs.checkedAt ?? 0);
      const newer = at > entry.seen;
      const changed = !same(theirs.data, ours?.data) || theirs.error !== (ours?.error ?? null);
      if (!newer && !changed) continue;
      entry.seen = Math.max(entry.seen, at);
      results[entry.name] = theirs;
      if (theirs.error === null && theirs.checkedAt !== null) {
        entry.failures = 0;
        entry.due = dueAfter(entry, theirs.checkedAt);
      }
      if (changed) show(entry);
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
      const { id, error, answer, notNow, declined } = event.data.params;
      const waiting = asked.get(id);
      asked.delete(id);
      if (error === undefined) {
        // Something it asked for by itself works again, so an old failure of that kind is over.
        if (wrong.delete(fail)) tell();
        return waiting?.resolve(answer);
      }
      const refused = Object.assign(new Error(error), notNow ? { notNow } : {});
      if (notNow || declined) plain.add(refused);
      return waiting?.reject(refused);
    }
    if (event.data?.method === "${HEARD}") return heard(event.data.params);
    if (event.data?.method !== "${NEWS}") return;
    if (document.readyState === "loading") waiting = event.data.params; else hear(event.data.params);
  });
  document.addEventListener("DOMContentLoaded", () => waiting && hear(waiting));
})();`;
