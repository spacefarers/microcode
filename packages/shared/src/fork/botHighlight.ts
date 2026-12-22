import type { ThreadGroup } from "@t3tools/contracts";

import { isBotGroup } from "./threadBots.ts";

/** What a bot marks for the person: an answer it has, or a decision it needs from them. */
export type BotHighlightKind = "result" | "question";

export type BotHighlight = { readonly kind: BotHighlightKind; readonly body: string };

// A plain-text label, so clients without highlights and read-aloud still read it naturally.
const LABEL =
  /^\s*(?:#{1,6}[ \t]*)?(?:\*\*|__)?(result|question)(?:\*\*|__)?[ \t]*:[ \t]*(?:\*\*|__)?[ \t]*\n?/i;
const QUESTION_PARAGRAPH = /\n[ \t>]*(?:#{1,6}[ \t]*)?(?:\*\*|__)?question(?:\*\*|__)?[ \t]*:/i;
const FENCED = /```[\s\S]*?(?:```|$)/g;
const TRAILING_MARKUP = /[\s*_`)"'”’\]]+$/;

/** Whether a message waits on the person: a "Question:" paragraph, or a last line that asks. */
export function asksQuestion(text: string): boolean {
  const prose = text.replaceAll(FENCED, "");
  if (QUESTION_PARAGRAPH.test(`\n${prose}`)) return true;
  const last = prose.trim().split("\n").at(-1) ?? "";
  return last.replace(TRAILING_MARKUP, "").endsWith("?");
}

/** The part of a message that asks: its "Question:" paragraph, or else its last line. */
export function questionText(text: string): string {
  const prose = text.replaceAll(FENCED, "").trim();
  const paragraph = QUESTION_PARAGRAPH.exec(`\n${prose}`);
  return paragraph === null
    ? (prose.split("\n").at(-1) ?? "").trim()
    : `\n${prose}`.slice(paragraph.index).trim();
}

/**
 * The highlight a bot's message gets: its "Result:" or "Question:" label, or null. A message
 * that ends by asking something is a question whatever its label, so the ask is never buried.
 */
export function botHighlight(text: string): BotHighlight | null {
  const match = LABEL.exec(text);
  const body = match ? text.slice(match[0].length).trimStart() : text;
  if (asksQuestion(body)) return { kind: "question", body };
  if (!match) return null;
  return { kind: match[1]!.toLowerCase() as BotHighlightKind, body };
}

/** Whether the thread is a bot's own conversation rather than one the bot started. */
export const isBotConversation = (group: ThreadGroup | null | undefined) =>
  isBotGroup(group) && group.launched !== true;
