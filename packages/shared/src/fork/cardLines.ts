import { COMMENT_STAYS_KEY } from "./botHighlight.ts";

/**
 * Small values a bot writes with a reply: `key: value` lines in a fenced `board` block. A later line
 * sets its key again, and one without a value drops it.
 */
const BLOCK = /```board[ \t]*\n([\s\S]*?)```/g;

export interface CardLine {
  readonly key: string;
  readonly value: string;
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
): CardLine[] {
  const lines = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const { key, value } of blockLines(message.text)) {
      if (key === COMMENT_STAYS_KEY) continue;
      if (value === "") lines.delete(key);
      else lines.set(key, value);
    }
  }
  return [...lines].map(([key, value]) => ({ key, value }));
}
