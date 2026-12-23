import * as NodeVM from "node:vm";

import * as Result from "effect/Result";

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

/** Parses it; nothing runs. */
const compile = (script: string) => new NodeVM.Script(script);
const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const FETCHED = /\bfetch\(\s*["'`]https?:\/\/([^/"'`$?#\s]+)/g;
const CALLED = /\bboard\s*\.\s*call\(\s*(["'`])([^"'`$]+)\1/g;

const HEARD = /\bboard\s*\.\s*feed\(\s*(["'`])([^"'`$]+)\1/g;

/** What bots reach for out of habit that this page does not have, and what it has instead. */
const MISSING: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /\b(?:localStorage|sessionStorage|indexedDB)\b/,
    "The page has no storage of its own: keep values with board.save and board.state, which work on every device.",
  ],
  [
    /\bnew\s+(?:XMLHttpRequest|WebSocket|EventSource)\b/,
    "The page can only use `fetch`: load again with board.live and `every`.",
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
  for (const [, attributes = "", body = ""] of code.matchAll(SCRIPT)) {
    if (/\ssrc\s*=/i.test(attributes))
      return "The page cannot load a script from an address. Write it inline.";
    if (/\stype\s*=/i.test(attributes)) continue;
    const missing = MISSING.find(([habit]) => habit.test(body));
    if (missing) return missing[1];
    try {
      compile(body);
    } catch (cause) {
      return `A script does not parse: ${cause instanceof Error ? cause.message : String(cause)}`;
    }
  }
  for (const [, host = ""] of code.matchAll(FETCHED))
    if (!may.sites.includes(host.toLowerCase()))
      return `The code fetches from ${host}, so add it to \`sites\`.`;
  for (const [, , tool = ""] of code.matchAll(CALLED))
    if (!may.tools.includes(tool)) return `The code calls ${tool}, so add it to \`tools\`.`;
  for (const [, , feed = ""] of code.matchAll(HEARD))
    if (!may.feeds.includes(feed)) return `The code hears ${feed}, so add it to \`feeds\`.`;
  return null;
}
