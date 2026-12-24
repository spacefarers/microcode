import type { BotChatFields, MessageId, OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { resolveT3McpToolId } from "../t3McpToolPresentation.ts";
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
type AssistantItem = Extract<Item, { readonly type: "assistant_message" }>;
type Row = { readonly item: Item };

/** Tools that only tidy up, so text after one is a sign-off and not news. */
const TIDY_TOOLS: ReadonlySet<string> = new Set([
  "bot_send",
  "bot_react",
  "bot_edit",
  "close_question",
  "page_user",
  "request_secret",
  "send_to_user",
  "wake_me",
  "t3_background_wait",
  "t3_thread_organize",
]);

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

/** The reply thread that a run's own words belong to: the one everything written to it is in. */
export function runReplyTo(items: readonly Item[]): MessageId | undefined {
  const written = items.filter(isWrittenToBot);
  const asked =
    written.length > 0 ? written : items.filter((item) => item.type === "user_message").slice(0, 1);
  const first = asked[0] === undefined ? undefined : chatOf(asked[0])?.replyTo;
  return asked.every((item) => chatOf(item)?.replyTo === first) ? first : undefined;
}

const isWork = (item: Item): boolean => {
  switch (item.type) {
    case "command_execution":
    case "file_change":
    case "file_search":
    case "web_search":
    case "subagent":
    case "thread_created":
      return true;
    case "dynamic_tool":
      return !TIDY_TOOLS.has(resolveT3McpToolId(item.toolName) ?? "");
    default:
      return false;
  }
};

const isSent = (item: Item) =>
  item.type === "assistant_message" &&
  (item.chat?.sent === true || item.chat?.source !== undefined);

const isSilent = (text: string) => text.trim() === "" || isQuietText(text);

function foldEntry(item: Item): TurnFoldReplyEntry | null {
  if (item.type === "user_message") return isWrittenToBot(item) ? { kind: "steer" } : null;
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

const squash = (text: string) => text.replaceAll(/[\s*_`#>]+/g, " ").trim();

/** Whether text at `at` tells more than the last message sent, since work happened in between. */
function isNews(part: readonly Item[], lastSent: number, at: number): boolean {
  if (lastSent < 0) return true;
  if (at < lastSent) return false;
  // A long turn loads with its work folded into one row, which says how far it reaches.
  const sentAt = part[lastSent]!.ordinal;
  return part.some(
    (item, index) =>
      (index > lastSent && index < at && isWork(item)) ||
      (item.deferredWork !== undefined && item.deferredWork.lastOrdinal > sentAt),
  );
}

/**
 * Text a bot wrote without sending it, that the person must read all the same, with the reply
 * thread it belongs to. An answer is never lost when a bot forgets the tool, has not switched to
 * it yet or has no tools at all: such a turn shows what a folded turn has always shown.
 */
export function unsentAnswers(
  items: readonly Item[],
  ended: boolean,
): ReadonlyMap<string, MessageId | undefined> {
  const shown = new Map<string, MessageId | undefined>();
  const sent = items.filter(isSent) as readonly AssistantItem[];
  const wroteIt = (body: string) =>
    sent.some((message) => squash(message.text).includes(squash(body)));
  const replyTo = runReplyTo(items);
  const starts = items.flatMap((item, index) => (isWrittenToBot(item) ? [index] : []));
  if (starts[0] !== 0) starts.unshift(0);
  const entries = items.map(foldEntry);
  const kept = new Set<string>();
  if (ended) {
    const list = entries.filter((entry) => entry !== null);
    for (const id of selectRetainedTurnFoldAssistantIds(list)) kept.add(id);
    for (const id of selectTurnFoldSteerAnswerIds(list)) kept.add(id);
    const terminal = list[findTerminalTurnFoldAssistantIndex(list)];
    if (terminal?.kind === "assistant") kept.add(terminal.id);
  }
  for (const [index, start] of starts.entries()) {
    const end = starts[index + 1] ?? items.length;
    const part = items.slice(start, end);
    const lastSent = part.findLastIndex(isSent);
    for (const [at, item] of part.entries()) {
      if (item.type !== "assistant_message" || isSent(item) || isSilent(item.text)) continue;
      if (item.streaming) continue;
      const highlight = botHighlight(item.text);
      if (
        item.delivery === "async" ||
        (kept.has(item.id) && isNews(part, lastSent, at)) ||
        (highlight !== null &&
          (sent.length === 0 || (highlight.body !== item.text && !wroteIt(highlight.body))))
      )
        shown.set(item.id, index < starts.length - 1 ? chatOf(items[start]!)?.replyTo : replyTo);
    }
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
  { readonly items: readonly Item[]; readonly shown: ReadonlyMap<string, MessageId | undefined> }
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
  const unsent = new Map<string, MessageId | undefined>();
  for (const [runId, items] of runs)
    for (const [id, replyTo] of unsentOfRun(items, isEnded(runId as NonNullable<Item["runId"]>)))
      unsent.set(id, replyTo);
  const roots = new Set(
    rows.flatMap(({ item }) =>
      (item.type === "user_message" || item.type === "assistant_message") &&
      chatOf(item)?.replyTo === undefined
        ? [item.messageId as string]
        : [],
    ),
  );
  const main: R[] = [];
  const replies = new Map<string, R[]>();
  const heads = new Set<string>();
  for (const row of rows) {
    const { item } = row;
    let root: MessageId | undefined;
    if (item.type === "user_message") {
      if (!isWrittenToBot(item) && item.chat?.mirrored !== true) continue;
      if (item.chat?.copyOf !== undefined) continue;
      root = item.chat?.replyTo;
    } else if (item.type === "assistant_message") {
      if (isSent(item) || item.runId === null) root = item.chat?.replyTo;
      else if (unsent.has(item.id)) root = item.chat?.replyTo ?? unsent.get(item.id);
      else continue;
    } else if (!isForPerson(item)) continue;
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
