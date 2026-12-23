import * as NodeVM from "node:vm";

import { PIECE_MODULES } from "@t3tools/shared/fork/pieceModules";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import { transform } from "sucrase";

/** The code with each edit made, or why one could not be. */
export function editCode(
  code: string,
  edits: ReadonlyArray<{ readonly find: string; readonly replace: string }>,
): Result.Result<string, string> {
  let next = code;
  for (const { find, replace } of edits) {
    const at = find === "" ? -1 : next.indexOf(find);
    if (at === -1) return Result.fail(`The code does not have: ${find}`);
    if (next.includes(find, at + 1))
      return Result.fail(`The code has this more than once, so give more around it: ${find}`);
    next = next.slice(0, at) + replace + next.slice(at + find.length);
  }
  return Result.succeed(next);
}

/** The compiler tries some nested code in ever more ways. It gets this long, as the server waits. */
const COMPILE_MS = 1_000;
const TOO_SLOW = "ERR_SCRIPT_EXECUTION_TIMEOUT";
/** Runs it here, and ends it when it takes too long, which only a VM can do to code of this thread. */
const within = <A>(run: () => A): A =>
  new NodeVM.Script("run()").runInNewContext({ run }, { timeout: COMPILE_MS });

/** What of the library the code names. */
export const usesOf = (code: string) =>
  PIECE_MODULES.board.filter((name) => new RegExp(`\\b${name}\\b`).test(code));

const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const REQUIRED = /\brequire\(\s*(["'])([^"']+)\1\s*\)/g;
const NAMED = /\bimport\s+(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*["']board["']/g;
const BOARD: ReadonlySet<string> = new Set(PIECE_MODULES.board);

/** One TSX module as a function's body for the page to run, or what is wrong with it. */
export function compileCode(code: string): Result.Result<string, string> {
  if (/^\s*<!?(?:doctype|html|script|style|div)\b/i.test(code) && !/\bexport\b/.test(code))
    return Result.fail(
      "The code is one React component in TSX, `export default function Section() { ... }`, not an HTML page.",
    );
  let compiled: string;
  try {
    compiled = within(
      () =>
        transform(code, {
          transforms: ["typescript", "jsx", "imports"],
          production: true,
          jsxPragma: "React.createElement",
          jsxFragmentPragma: "React.Fragment",
        }).code,
    );
  } catch (cause) {
    if (Predicate.hasProperty(cause, "code") && cause.code === TOO_SLOW)
      return Result.fail("The code takes too long to compile. Nest its functions less deeply.");
    const [, what = messageOf(cause), line = "", column = ""] =
      /^(?:Error transforming [^:]*: )?(.*?) \((\d+):(\d+)\)$/s.exec(messageOf(cause)) ?? [];
    const text = code.split("\n")[Number(line) - 1];
    return Result.fail(
      text === undefined
        ? `The code does not compile: ${what}`
        : `The code does not compile: ${what} in line ${line}, column ${column}: ${text.trim().slice(0, 200)}`,
    );
  }
  for (const [, , name = ""] of compiled.matchAll(REQUIRED))
    if (!Object.hasOwn(PIECE_MODULES, name))
      return Result.fail(
        `"${name}" cannot be imported: a section has only "react" and "board" (${PIECE_MODULES.board.join(", ")}). Write what you need yourself, with SVG or canvas for drawings.`,
      );
  for (const [, names = ""] of code.matchAll(NAMED))
    for (const part of names.replaceAll(/\/\/.*|\/\*[\s\S]*?\*\//g, "").split(",")) {
      const [name = ""] = part.trim().split(/\s/);
      // A type is gone once this is compiled, so its name matters to nobody.
      if (name !== "" && name !== "type" && !BOARD.has(name))
        return Result.fail(`"board" has no ${name}. It has ${PIECE_MODULES.board.join(", ")}.`);
    }
  if (!/\bexports\s*\.\s*default\b/.test(compiled))
    return Result.fail(
      "The code exports no component. Start it with `export default function Section() {`.",
    );
  try {
    // Parsed, never run: the compiler lets some mistakes through that a browser would not.
    void new NodeVM.Script(`(function (require, module, exports) {${compiled}\n})`);
  } catch (cause) {
    return Result.fail(`The code does not compile: ${messageOf(cause)}`);
  }
  return Result.succeed(compiled);
}

const FETCHED = /\bfetch\(\s*["'`]https?:\/\/([^/"'`$?#\s]+)/g;
const CALLED = /\bcallTool\(\s*(["'`])([^"'`$]+)\1/g;
const HEARD = /\buseFeed(?:<[^>(]*>)?\(\s*(["'`])([^"'`$]+)\1/g;

/** What bots reach for out of habit that this page does not have, and what it has instead. */
const MISSING: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /\b(?:localStorage|sessionStorage|indexedDB)\b/,
    "The page has no storage of its own: keep values with useSaved, which works on every device.",
  ],
  [
    /\bnew\s+(?:XMLHttpRequest|WebSocket|EventSource)\b/,
    "The page can only use `fetch`: load again with useLive and `every`, or stream with a feed.",
  ],
  [
    /\b(?:createRoot|ReactDOM)\b/,
    "The page draws the component you export; don't render it yourself.",
  ],
];

/**
 * What a bot would otherwise only learn from its card failing in front of the person. It finds
 * slips; what a page may reach is settled by the server at every request.
 */
export function codeProblem(
  code: string,
  may: {
    readonly sites: readonly string[];
    readonly tools: readonly string[];
    readonly feeds: readonly string[];
  },
): string | null {
  const missing = MISSING.find(([habit]) => habit.test(code));
  if (missing) return missing[1];
  for (const [, host = ""] of code.matchAll(FETCHED))
    if (!may.sites.includes(host.toLowerCase()))
      return `The code fetches from ${host}, so add it to \`sites\`.`;
  for (const [, , tool = ""] of code.matchAll(CALLED))
    if (!may.tools.includes(tool)) return `The code calls ${tool}, so add it to \`tools\`.`;
  for (const [, , feed = ""] of code.matchAll(HEARD))
    if (!may.feeds.includes(feed)) return `The code hears ${feed}, so add it to \`feeds\`.`;
  return null;
}

/** What `useSaved` is given in compiled code: a whole literal, or the start of a key put together as it runs. */
const SAVED_KEY =
  /\buseSaved\s*(?:\.call\(\s*void 0\s*,|\()\s*(?:(["'`])((?:\\.|(?!\1|\$\{|\\).)*)(\1\s*[,)])?)?/g;

/** How sure it is that code reads a saved key: 2 names it, 1 reads keys only known as it runs, 0 does not. */
function readsKey(key: string, compiled: string): 0 | 1 | 2 {
  let sure: 0 | 1 | 2 = 0;
  for (const [, , start = "", closed] of compiled.matchAll(SAVED_KEY)) {
    if (closed !== undefined ? key === start : start !== "" && key.startsWith(start)) return 2;
    if (closed !== undefined || start !== "") continue;
    // A component of the bot's own may take the key, which is then written where it is used.
    if (["'", '"', "`"].some((quote) => compiled.includes(quote + key + quote))) return 2;
    sure = 1;
  }
  return sure;
}
const sureIn = (codes: readonly string[], key: string) =>
  Math.max(0, ...codes.map((compiled) => readsKey(key, compiled)));
/** The saved keys that nothing in a section's code can be reading. */
export const unreadKeys = (keys: readonly string[], codes: readonly string[]) =>
  keys.filter((key) => sureIn(codes, key) === 0);
/** The saved keys that a change to a section's code leaves with nothing sure to read them as before. */
export function lostKeys(
  keys: readonly string[],
  before: readonly string[],
  after: readonly string[],
): string[] {
  return keys.filter((key) => sureIn(after, key) < sureIn(before, key));
}
