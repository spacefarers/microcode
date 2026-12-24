import type { BotChatFields, MessageId, OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import {
  homeWidgetIdFromToolItem,
  htmlRenderFromToolItem,
  mcpAppFromToolItem,
  sentMessageFromToolItem,
} from "../toolOutput.ts";
import {
  findTerminalTurnFoldAssistantIndex,
  selectRetainedTurnFoldAssistantIds,
  selectTurnFoldSteerAnswerIds,
  turnItemFoldReplyEntry,
  type TurnFoldReplyEntry,
} from "../turnFoldReplies.ts";
import { botHighlight, isQuietText } from "./botHighlight.ts";

type Item = OrchestrationV2TurnItem;
type Row = { readonly item: Item };

/** Names the messages bots send, so a caller that sees only ids can tell them from other text. */
export const BOT_MESSAGE_PREFIX = "message:bot:";

const LABELS = { result: "Result", question: "Question" } as const;

/**
 * The words of a message sent with `bot_send`. Its kind travels as the label bots always wrote, so
 * apps, notifications and read-aloud that know nothing of `bot_send` treat it the same.
 */
export function sentText(input: {
  readonly text: string;
  readonly kind?: "message" | "result" | "question" | undefined;
  readonly choices?: readonly string[] | undefined;
}): string {
  const text = input.text.trim();
  const labeled = (botHighlight(text)?.body ?? text) !== text;
  const label =
    input.kind === undefined || input.kind === "message" || labeled
      ? ""
      : `${LABELS[input.kind]}: `;
  const choices = (input.choices ?? []).map((choice, index) => `${index + 1}. ${choice}`);
  return `${label}${text}${choices.length === 0 ? "" : `\n\n${choices.join("\n")}`}`;
}

export const chatOf = (item: Item): BotChatFields | undefined =>
  item.type === "user_message" || item.type === "assistant_message" ? item.chat : undefined;

/** A message somebody wrote to the bot, unlike a report, a wake or a copy it never received. */
export const isWrittenToBot = (item: Item): boolean =>
  item.type === "user_message" &&
  item.creationSource !== "server" &&
  item.scheduledTaskId === undefined &&
  item.idleCompaction === undefined &&
  item.chat?.mirrored !== true &&
  !/^\s*\/compact\b/i.test(item.text);

/** Written to the bot, and in front of it: one still waiting to be read changes nothing yet. */
export const isReadByBot = (item: Item): boolean =>
  isWrittenToBot(item) && item.status !== "pending" && item.status !== "cancelled";

/** The message whose reply thread an answer to this one goes in. */
export const threadUnder = (item: Item): MessageId | undefined => {
  if (item.type !== "user_message" && item.type !== "assistant_message") return undefined;
  return item.chat?.replyTo ?? item.chat?.copyOf ?? item.messageId;
};

/** What the agent must not hear of: copies it never got, and messages taken back. */
export const isKeptFromAgent = (item: Item): boolean => {
  const chat = chatOf(item);
  return chat?.mirrored === true || chat?.deletedAt !== undefined;
};

const isSent = (item: Item) =>
  item.type === "assistant_message" && (item.chat?.sent === true || item.chat?.mirrored === true);

const isSilent = (text: string) => text.trim() === "" || isQuietText(text);

function foldEntry(item: Item): TurnFoldReplyEntry | null {
  if (item.type === "user_message")
    return item.inputIntent === "steer" || item.inputIntent === "promoted_queued_to_steer"
      ? { kind: "steer" }
      : null;
  if (isSent(item)) return null;
  if (item.type !== "assistant_message") {
    if (item.type === "checkpoint" || item.type === "system_notice" || item.type === "todo_list")
      return null;
    if (item.type === "user_input_request" && item.questionAnswer !== undefined)
      return { kind: "question-answer" };
    return turnItemFoldReplyEntry(item);
  }
  if (isSilent(item.text)) return null;
  return {
    kind: "assistant",
    id: item.id,
    text: item.text,
    ...(item.phase === undefined ? {} : { phase: item.phase }),
    ...(item.delivery === undefined ? {} : { delivery: item.delivery }),
  };
}

/** A message's words without their label and Markdown, to tell whether two say the same. */
const wordsOf = (text: string) =>
  (botHighlight(text)?.body ?? text)
    .replace(/[*_`#]/g, "")
    .replaceAll("’", "'")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!]+$/, "")
    .toLowerCase();

const MESSAGE = "(?:the |my |your )?(?:answer|reply|message|result|question|update)s?";
const PLACE = "(?:in|to|into) (?:the |this |our )?(?:chat|conversation|thread)";
/** "I've sent that to the chat." and nothing else: about a message, and no message itself. */
const CLOSING = new RegExp(
  `^(?:(?:done|ok|okay)[.,:]? )?(?:(?:i|i've|i have) )?(?:just |already )?(?:sent|posted|shared) (?:${MESSAGE}(?: ${PLACE})?|(?:it|that|this|them|both) ${PLACE})$|^(?:it|that|${MESSAGE}) (?:is|are) (?:already )?${PLACE}$`,
);

/**
 * Whether text beside sent messages says nothing they don't: the words of one of them again, or
 * only that something was sent. In doubt it is an answer, and shows.
 */
function repeatsSent(text: string, sent: readonly string[]): boolean {
  const own = wordsOf(text);
  return sent.includes(own) || CLOSING.test(own);
}

/**
 * Text a bot wrote without sending it, that the person must read all the same. An answer is never
 * lost when a bot forgets the tool, has not switched to it yet or has no tools at all: such a turn
 * shows what a folded turn has always shown.
 */
export function unsentAnswers(items: readonly Item[], ended: boolean): ReadonlySet<string> {
  const shown = new Set<string>();
  const kept = new Set<string>();
  if (ended) {
    const list = items.map(foldEntry).filter((entry) => entry !== null);
    for (const id of selectRetainedTurnFoldAssistantIds(list)) kept.add(id);
    for (const id of selectTurnFoldSteerAnswerIds(list)) kept.add(id);
    const terminal = list[findTerminalTurnFoldAssistantIndex(list)];
    if (terminal?.kind === "assistant") kept.add(terminal.id);
  }
  const sent = items.flatMap((item) =>
    item.type === "assistant_message" && isSent(item) ? [wordsOf(item.text)] : [],
  );
  for (const item of items) {
    if (item.type !== "assistant_message" || isSent(item) || isSilent(item.text)) continue;
    if (item.streaming) continue;
    // A labeled answer or a question is meant for the person wherever in the turn it stands.
    const wanted =
      item.delivery === "async" || kept.has(item.id) || botHighlight(item.text) !== null;
    if (wanted && (sent.length === 0 || !repeatsSent(item.text, sent))) shown.add(item.id);
  }
  return shown;
}

/** Whether a row that is no message still belongs in the conversation, looking as it always has. */
function isForPerson(item: Item): boolean {
  switch (item.type) {
    case "proposed_plan":
    case "user_input_request":
    case "error":
    case "run_interrupt_result":
      return true;
    case "approval_request":
      return item.status === "waiting" || item.status === "pending";
    case "dynamic_tool":
      return (
        item.status === "completed" &&
        (sentMessageFromToolItem(item) !== undefined ||
          htmlRenderFromToolItem(item) !== undefined ||
          homeWidgetIdFromToolItem(item) !== undefined ||
          mcpAppFromToolItem(item) !== undefined)
      );
    default:
      // Cards that ask the person for something.
      return item.type.endsWith("_request") && item.type !== "run_interrupt_request";
  }
}

const settled = new WeakMap<
  Item,
  { readonly items: readonly Item[]; readonly shown: ReadonlySet<string> }
>();

/** The same answer for a finished turn that did not change, since a view asks at every update. */
function unsentOfRun(items: readonly Item[], ended: boolean) {
  if (!ended) return unsentAnswers(items, false);
  const last = items.at(-1)!;
  const known = settled.get(last);
  if (known?.items.length === items.length && items.every((item, at) => item === known.items[at]))
    return known.shown;
  const shown = unsentAnswers(items, true);
  settled.set(last, { items, shown });
  return shown;
}

export type BotChat<R extends Row> = {
  readonly main: readonly R[];
  /** By the message at the top of the thread, oldest first. */
  readonly replies: ReadonlyMap<string, readonly R[]>;
};

const writtenAt = ({ item }: Row) => DateTime.toEpochMillis(item.startedAt ?? item.updatedAt);

/**
 * A bot's timeline as a conversation: what was said, without the work behind it. `isEnded` tells
 * whether a run is over. While the message at the top of a thread is not loaded, the thread's first
 * loaded reply stands in for it, so the thread is never out of reach.
 */
export function botChat<R extends Row>(
  rows: readonly R[],
  isEnded: (runId: NonNullable<Item["runId"]>) => boolean,
): BotChat<R> {
  const runs = new Map<string, Item[]>();
  for (const { item } of rows) {
    if (item.runId === null) continue;
    const run = runs.get(item.runId);
    if (run) run.push(item);
    else runs.set(item.runId, [item]);
  }
  const unsent = new Set<string>();
  for (const [runId, items] of runs)
    for (const id of unsentOfRun(items, isEnded(runId as NonNullable<Item["runId"]>)))
      unsent.add(id);
  const isShown = ({ item }: R): boolean => {
    if (item.type === "user_message")
      return (
        (isWrittenToBot(item) || item.chat?.mirrored === true) && item.chat?.copyOf === undefined
      );
    if (item.type === "assistant_message")
      return isSent(item) || item.runId === null || unsent.has(item.id);
    return isForPerson(item);
  };
  const said = rows.filter(isShown);
  const roots = new Set(
    said.flatMap(({ item }) =>
      "messageId" in item && chatOf(item)?.replyTo === undefined ? [item.messageId as string] : [],
    ),
  );
  const main: R[] = [];
  const replies = new Map<string, R[]>();
  const heads = new Set<string>();
  for (const row of said) {
    const { item } = row;
    const root = chatOf(item)?.replyTo;
    if (root === undefined) {
      main.push(row);
      continue;
    }
    const thread = replies.get(root);
    if (thread) thread.push(row);
    else replies.set(root, [row]);
    if (roots.has(root) || heads.has(root) || chatOf(item)?.deletedAt !== undefined) continue;
    if (chatOf(item)?.replyTo === undefined) continue;
    heads.add(root);
    main.push(row);
  }
  // A message taken back is gone, unless it heads replies that need their place.
  const isGone = ({ item }: R) =>
    chatOf(item)?.deletedAt !== undefined &&
    !("messageId" in item && replies.has(item.messageId as string));
  for (const [root, thread] of replies) {
    const kept = thread.filter((row) => !isGone(row));
    if (kept.length === 0) replies.delete(root);
    else
      replies.set(
        root,
        kept.sort((a, b) => writtenAt(a) - writtenAt(b)),
      );
  }
  return { main: main.some(isGone) ? main.filter((row) => !isGone(row)) : main, replies };
}

/** The thread a message in the main list heads: its own, or the one it stands in for. */
export const headedThread = (message: {
  readonly id: MessageId;
  readonly chat?: BotChatFields | undefined;
}): MessageId => message.chat?.replyTo ?? message.id;

/** Written by the person themselves, here or in another app, so they have read up to it. */
const isOwn = (item: Item): boolean =>
  item.type === "user_message" &&
  (item.chat?.source === undefined
    ? item.createdBy === "user"
    : item.chat.source.author === undefined);

/** The replies of a thread, oldest first, that came since the person last had it open. */
export function newReplies<R extends Row>(replies: readonly R[]): readonly R[] {
  const seen = replies.findLastIndex(({ item }) => isOwn(item) || chatOf(item)?.read === true);
  return replies.slice(seen + 1).filter(({ item }) => "messageId" in item);
}

/** Adds or takes back a reaction. The same list when nothing changes. */
export function withReaction(
  chat: BotChatFields | undefined,
  { emoji, by, at }: { readonly emoji: string; readonly by: "user" | "bot"; readonly at: string },
  remove: boolean,
): BotChatFields | undefined {
  const { reactions = [], ...rest } = chat ?? {};
  const has = reactions.some((one) => one.emoji === emoji && one.by === by);
  if (has !== remove) return chat;
  const next = remove
    ? reactions.filter((one) => one.emoji !== emoji || one.by !== by)
    : [...reactions, { emoji, by, at }];
  return next.length === 0 ? rest : { ...rest, reactions: next };
}

/** The reactions offered at a tap. Any other emoji a bot or bridge uses shows all the same. */
export const QUICK_REACTIONS = ["👍", "✅", "👀", "🙏", "❤️", "🎉", "❌"] as const;
