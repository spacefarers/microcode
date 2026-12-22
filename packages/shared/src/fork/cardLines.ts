import { COMMENT_STAYS_KEY } from "./botHighlight.ts";

/**
 * Shorthand for a piece that only says a value: a `key: value` line in a fenced `board` block of a
 * reply. It costs a bot a few words and no tool call. A later line sets its key again, one without
 * a value drops it, and a piece of code with that name takes its place.
 */
const BLOCK = /```board[ \t]*\n([\s\S]*?)```/g;

export interface CardLine {
  readonly key: string;
  readonly value: string;
  /** Set or changed by the latest reply that wrote any. */
  readonly updated: boolean;
}

/** Every `key: value` line of a message's blocks, blank values included. */
export const blockLines = (text: string) =>
  [...text.matchAll(BLOCK)].flatMap(([, block]) =>
    block!.split("\n").flatMap((line) => {
      const at = line.indexOf(":");
      const key = line.slice(0, at).trim();
      return at < 1 || key === "" ? [] : [{ key, value: line.slice(at + 1).trim() }];
    }),
  );

/** A bot's lines in the order it first wrote them, each at its last value. */
export function cardLines(
  messages: ReadonlyArray<{ readonly role: string; readonly text: string }>,
  /** The names of the card's pieces of code. */
  pieces: ReadonlySet<string>,
): CardLine[] {
  const lines = new Map<string, string>();
  let latest = new Set<string>();
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    const written = new Set<string>();
    for (const { key, value } of blockLines(message.text)) {
      if (key === COMMENT_STAYS_KEY) continue;
      if (lines.get(key) !== value) written.add(key);
      if (value === "") lines.delete(key);
      else lines.set(key, value);
    }
    if (written.size > 0) latest = written;
  }
  return [...lines]
    .filter(([key]) => !pieces.has(key))
    .map(([key, value]) => ({ key, value, updated: latest.has(key) }));
}
