import type { ThreadGroup } from "@t3tools/contracts";

import { isBotGroup } from "./threadBots.ts";

/** What a bot marks for the person: an answer it has, or a decision it needs from them. */
export type BotHighlightKind = "result" | "question";

export type BotHighlight = { readonly kind: BotHighlightKind; readonly body: string };

// A plain-text label, so clients without highlights and read-aloud still read it naturally.
const LABEL =
  /^\s*(?:#{1,6}[ \t]*)?(?:\*\*|__)?(result|question)(?:\*\*|__)?[ \t]*:[ \t]*(?:\*\*|__)?[ \t]*\n?/i;

/** The highlight a bot opened its message with ("Result:" or "Question:"), or null. */
export function botHighlight(text: string): BotHighlight | null {
  const match = LABEL.exec(text);
  if (!match) return null;
  return {
    kind: match[1]!.toLowerCase() as BotHighlightKind,
    body: text.slice(match[0].length).trimStart(),
  };
}

/** Whether the thread is a bot's own conversation rather than one the bot started. */
export const isBotConversation = (group: ThreadGroup | null | undefined) =>
  isBotGroup(group) && group.launched !== true;
