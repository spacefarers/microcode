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

/** Whether the code spells the command's name, as `board.live` has to. */
export const namesCommand = (code: string, name: string) =>
  ['"', "'", "`"].some((quote) => code.includes(quote + name + quote));

/** Parses it; nothing runs. */
const compile = (script: string) => new NodeVM.Script(script);
const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const LIVE = /\bboard\s*\.\s*live\(\s*(["'`])([^"'`]*)\1/g;

/** What bots reach for out of habit that this page does not have, and what it has instead. */
const MISSING: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /\b(?:localStorage|sessionStorage|indexedDB)\b/,
    "The page has no storage of its own: keep values with board.save and board.state, which work on every device.",
  ],
  [
    /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(/,
    "The page has no network: get data with a command and board.live.",
  ],
];

/**
 * What a bot would otherwise only learn from its card failing in front of the person. It finds
 * slips; what the page may do is settled by its sandbox, and what may run by the piece's commands.
 */
export function codeProblem(code: string, commands: readonly string[]): string | null {
  for (const [, attributes = "", body = ""] of code.matchAll(SCRIPT)) {
    if (/\ssrc\s*=/i.test(attributes))
      return "The page has no network, so a script's `src` cannot load. Write the script inline.";
    if (/\stype\s*=/i.test(attributes)) continue;
    const missing = MISSING.find(([habit]) => habit.test(body));
    if (missing) return missing[1];
    try {
      compile(body);
    } catch (cause) {
      return `A script does not parse: ${cause instanceof Error ? cause.message : String(cause)}`;
    }
  }
  for (const [, , name = ""] of code.matchAll(LIVE))
    if (!commands.includes(name))
      return `board.live("${name}") has no command: add it to \`commands\` with its \`run\`.`;
  return null;
}
