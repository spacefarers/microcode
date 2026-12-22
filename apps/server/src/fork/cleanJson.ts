import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";

import { redactCredentials } from "../feedback/scrubFeedback.ts";

/** No data worth drawing nests this deep, and what does could exhaust the stack. */
const DEEPEST = 100;
const TOO_DEEP = "It is nested too deeply.";

/** The same JSON with anything shaped like a credential taken out of its text, or why it cannot be. */
export function cleanJson(value: unknown): Result.Result<unknown, string> {
  const walk = (at: unknown, depth: number): unknown => {
    if (depth > DEEPEST) throw new RangeError(TOO_DEEP);
    if (typeof at === "string") return redactCredentials(at);
    if (Array.isArray(at)) return at.map((entry) => walk(entry, depth + 1));
    if (!Predicate.isObject(at)) return at;
    return Object.fromEntries(
      Object.entries(at).map(([key, entry]) => [redactCredentials(key), walk(entry, depth + 1)]),
    );
  };
  return Result.try({ try: () => walk(value, 0), catch: () => TOO_DEEP });
}
