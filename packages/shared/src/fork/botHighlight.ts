import type { BotQuestion, ThreadGroup } from "@t3tools/contracts";

import { isBotGroup, type openBotQuestion } from "./threadBots.ts";

/** What a bot marks for the person: an answer it has, or a decision it needs from them. */
export type BotHighlightKind = "result" | "question";

export type BotHighlight = { readonly kind: BotHighlightKind; readonly body: string };

// A plain-text label, so clients without highlights and read-aloud still read it naturally.
const LABEL =
  /^\s*(?:#{1,6}[ \t]*)?(\*\*|__)?(result|question)(\*\*|__)?[ \t]*:[ \t]*(\*\*|__)?[ \t]*\n?/i;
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
function questionText(text: string): string {
  const prose = text.replaceAll(FENCED, "").trim();
  const paragraph = QUESTION_PARAGRAPH.exec(`\n${prose}`);
  return paragraph === null
    ? (prose.split("\n").at(-1) ?? "").trim()
    : `\n${prose}`.slice(paragraph.index).trim();
}

/**
 * Whether text is only the "(done)" a bot ends each turn with. Claude Code asks again when a turn
 * ends without any text, which costs a whole request, so bots write this and nobody is shown it.
 */
export const isQuietText = (text: string) => /^\s*[`*_]*\(done\)[`*_.]*\s*$/i.test(text);

const QUESTION_LABEL = /^[\s>#*_]*question[*_]*\s*:[\s*_]*/i;
const LINE_MAX = 300;

/** Markdown as one plain line of at most `max` characters. */
export function plainLine(text: string, max: number): string {
  const line = text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replaceAll(/[*_`#>]+/g, "")
    .replaceAll(/\s+/g, " ")
    .trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** What a message asks, without its label. */
export const askedText = (text: string) => questionText(text).replace(QUESTION_LABEL, "");

/** What a message asks, as the line that lists it and that an answer quotes. */
export const questionLine = (text: string, asked = 1) =>
  plainLine(askedText(text), LINE_MAX * asked);

/**
 * The open question a message asks, or null when it does not wait on the person. True when it does
 * but an older server keeps no list to find it in.
 */
export function openQuestionOf(
  main: Parameters<typeof openBotQuestion>[0],
  message: { readonly id: string; readonly createdAt: string },
): BotQuestion | true | null {
  if (main.group?.questions !== undefined)
    return main.group.questions.find(({ messageId }) => messageId === message.id) ?? null;
  const answeredAt = main.latestUserAuthoredMessageAt;
  return !answeredAt || Date.parse(message.createdAt) > Date.parse(answeredAt) ? true : null;
}

/**
 * The highlight a bot's message gets. A message that ends by asking something is a question
 * whatever its label, so the ask is never buried. A turn's last reply is a result even without
 * the label, since models drop labels; earlier unlabeled messages (acks, progress) get none.
 */
export function botHighlight(text: string, final = false): BotHighlight | null {
  const match = LABEL.exec(text);
  const body = match ? afterLabel(text, match) : text;
  if (asksQuestion(body)) return { kind: "question", body };
  if (match) return { kind: match[2]!.toLowerCase() as BotHighlightKind, body };
  return final ? { kind: "result", body } : null;
}

/** The words after a label. Bold that began with the label's own words goes on in them. */
function afterLabel(text: string, [label, opened, , closed, next]: RegExpExecArray): string {
  const own = opened === undefined || closed !== undefined ? next : next ? "" : opened;
  return (own ?? "") + text.slice(label.length).trimStart();
}

/** Whether the thread is a bot's own conversation rather than one the bot started. */
export const isBotConversation = (group: ThreadGroup | null | undefined) =>
  isBotGroup(group) && group.launched !== true;
