import {
  type BotChatFields,
  isCompactionCommandMessage,
  type MessageId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { classifyToolActivity } from "../toolActivity.ts";
import {
  homeWidgetIdFromToolItem,
  htmlRenderFromToolItem,
  mcpAppFromToolItem,
  sentMessageFromToolItem,
} from "../toolOutput.ts";
import { resolveT3McpToolDefinition, resolveT3McpToolId } from "../t3McpToolPresentation.ts";
import {
  findTerminalTurnFoldAssistantIndex,
  selectRetainedTurnFoldAssistantIds,
  selectTurnFoldSteerAnswerIds,
  turnItemFoldReplyEntry,
  type TurnFoldReplyEntry,
} from "../turnFoldReplies.ts";
import { asksQuestion, botHighlight, isQuietText } from "./botHighlight.ts";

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
const isWrittenToBot = (item: Item): boolean =>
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
  // What a turn posted in another app, unless it was asked here: what else it wrote is about that.
  const outside = items.some((item) => isReadByBot(item) && chatOf(item)?.source === undefined)
    ? []
    : items.flatMap((item) =>
        item.type === "assistant_message" && item.chat?.mirrored === true ? [item.text] : [],
      );
  const sent = items.flatMap((item) =>
    item.type === "assistant_message" && isSent(item) ? [wordsOf(item.text)] : [],
  );
  for (const item of items) {
    if (item.type !== "assistant_message" || isSent(item) || isSilent(item.text)) continue;
    if (item.streaming) continue;
    // A question is kept unless it was asked there too.
    const isQuestion = botHighlight(item.text)?.kind === "question";
    if (outside.length > 0 && (!isQuestion || outside.some(asksQuestion))) continue;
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

/**
 * Everything said in a bot's conversation in the order it was written, whichever message it answers:
 * an answer is read where it arrives, without opening anything.
 */
export function flatBotChat<R extends Row>(
  rows: readonly R[],
  isEnded: (runId: NonNullable<Item["runId"]>) => boolean,
): readonly R[] {
  const { main, replies } = botChat(rows, isEnded);
  const said = new Set([...main, ...[...replies.values()].flat()]);
  return rows
    .filter((row) => {
      const { item } = row;
      if (chatOf(item)?.deletedAt !== undefined) return false;
      return (
        said.has(row) ||
        item.type === "compaction" ||
        (item.type === "user_message" &&
          item.runId !== null &&
          item.chat?.copyOf === undefined &&
          isCompactionCommandMessage({
            role: "user",
            text: item.text,
            attachments: item.attachments,
          }))
      );
    })
    .sort((a, b) => writtenAt(a) - writtenAt(b));
}

/** The message each piece of work shows under: the newest one shown of what the work is about. */
export function workByNewest<T = BotWork>(
  rows: readonly Row[],
  work: ReadonlyMap<string, T>,
): ReadonlyMap<string, T> {
  if (work.size === 0) return work;
  const newest = new Map<string, string>();
  for (const { item } of rows)
    if ("messageId" in item) newest.set(chatOf(item)?.replyTo ?? item.messageId, item.messageId);
  return new Map([...work].map(([root, state]) => [newest.get(root) ?? root, state]));
}

/** What an active bot turn is doing now, derived from its latest active work item. */
export type BotWorkActivity =
  | { readonly kind: "starting" }
  | { readonly kind: "compacting" }
  | { readonly kind: "thinking" }
  | { readonly kind: "reading" }
  | { readonly kind: "editing" }
  | { readonly kind: "searching" }
  | { readonly kind: "running-command" }
  | { readonly kind: "delegating" }
  | {
      readonly kind: "tool";
      readonly toolName: string;
      readonly input: unknown;
      /** Running label from `t3McpToolPresentation.ts`, e.g. "Reading a T3 thread". */
      readonly label: string;
    };

/** `working` while a turn is on a message, `waiting` while only a thread it led to still runs. */
export type BotWork =
  | {
      readonly state: "working";
      readonly activity?: BotWorkActivity | undefined;
    }
  | {
      readonly state: "waiting";
      /** Running child thread ids on the bot's environment that this turn handed work to. */
      readonly threads: readonly string[];
    };

type Run = Pick<
  OrchestrationV2Run,
  | "id"
  | "status"
  | "restartContinuationOfRunId"
  | "manualContinuationOfRunId"
  | "usageLimitContinuationOfRunId"
>;
const ACTIVE: ReadonlySet<OrchestrationV2Run["status"]> = new Set([
  "preparing",
  "starting",
  "running",
  "waiting",
]);
const ACTIVE_ITEM: ReadonlySet<Item["status"]> = new Set(["pending", "running", "waiting"]);

function activeRunActivity(rows: readonly Row[], active: Run): BotWorkActivity | undefined {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const { item } = rows[index]!;
    if (item.runId !== active.id) continue;
    if (item.type === "assistant_message" && item.streaming) return undefined;
    if (!ACTIVE_ITEM.has(item.status)) continue;
    switch (item.type) {
      case "compaction":
        return { kind: "compacting" };
      case "reasoning":
        return { kind: "thinking" };
      case "command_execution":
        return { kind: "running-command" };
      case "file_change":
        return { kind: "editing" };
      case "file_search":
      case "web_search":
        return { kind: "searching" };
      case "subagent":
        return { kind: "delegating" };
      case "dynamic_tool": {
        const definition = resolveT3McpToolDefinition(item.toolName, item.input);
        if (definition !== null && item.toolName !== null) {
          return {
            kind: "tool",
            toolName: item.toolName,
            input: item.input,
            label: `${definition.labels[1]} ${definition.labels[3]}`,
          };
        }
        switch (
          classifyToolActivity({
            itemType: "dynamic_tool",
            title: item.title ?? undefined,
            data: {
              ...(item.toolName === null ? {} : { toolName: item.toolName }),
              input: item.input,
            },
          })
        ) {
          case "read":
            return { kind: "reading" };
          case "file_change":
            return { kind: "editing" };
          case "search":
            return { kind: "searching" };
          case "command":
            return { kind: "running-command" };
          case "other":
            return undefined;
        }
      }
      default:
        continue;
    }
  }
  return active.status === "preparing" || active.status === "starting"
    ? { kind: "starting" }
    : undefined;
}

/** What names the thread an item of a bot's turn gave work to, or null for any other item. */
function handover(item: Item): string | null {
  if (item.type === "thread_created") return item.targetThreadId;
  if (item.type === "subagent") return item.childThreadId;
  if (item.type !== "dynamic_tool") return null;
  const tool = resolveT3McpToolId(item.toolName);
  return tool === "t3_thread_launch" ||
    tool === "t3_thread_send" ||
    tool === "delegate_task" ||
    tool === "create_threads" ||
    tool === "t3_thread_start"
    ? JSON.stringify([item.input, item.output])
    : null;
}

/**
 * What still goes on in a bot's conversation, by the message whose replies the outcome goes in.
 * Told from what runs now and nothing remembered, so it ends with the work, however that ended.
 */
export function botWork(input: {
  readonly rows: readonly Row[];
  readonly runs: readonly Run[];
  /** The conversation's messages: a thread's report has its place there alone. */
  readonly messages: readonly Pick<OrchestrationV2ConversationMessage, "role" | "runId" | "chat">[];
  /** The other threads that run now, each as the time its turn was asked for, a space and its id. */
  readonly running: readonly string[];
}): ReadonlyMap<string, BotWork> {
  const { rows, runs, messages } = input;
  const running = input.running.map((line) => {
    const space = line.indexOf(" ");
    return { threadId: line.slice(space + 1), since: Date.parse(line.slice(0, space)) };
  });
  const work = new Map<string, BotWork>();
  const topics = new Map<string, Set<string>>();
  const addTopic = (runId: string, topic: string) =>
    topics.set(runId, (topics.get(runId) ?? new Set()).add(topic));
  // Where a turn stands, as the server places its answers and reports (see `botChatPlaces.ts`).
  const places = new Map<string, string>();
  for (const { role, runId, chat } of messages)
    if (role === "user" && runId !== null && chat?.replyTo !== undefined) {
      addTopic(runId, chat.replyTo);
      places.set(runId, chat.replyTo);
    }
  const handed = new Map<string, { readonly run: string; readonly place: string | undefined }>();
  for (const { item } of rows) {
    const { runId } = item;
    if (runId === null) continue;
    if (item.type === "user_message") {
      const place = isWrittenToBot(item) ? threadUnder(item) : undefined;
      if (place === undefined || item.status === "cancelled") continue;
      addTopic(runId, place);
      if (item.status !== "pending") places.set(runId, place);
      continue;
    }
    const sent = item.type === "assistant_message" && item.chat?.sent === true ? item : null;
    if (sent !== null) places.set(runId, threadUnder(sent)!);
    if (running.length === 0) continue;
    const given = handover(item);
    if (given === null && sent === null) continue;
    const at = DateTime.toEpochMillis(item.completedAt ?? item.updatedAt);
    for (const { threadId, since } of running) {
      // A turn asked for later is somebody else's, or work the bot has not given yet.
      if (since > at) continue;
      if (given?.includes(threadId)) handed.set(threadId, { run: runId, place: places.get(runId) });
      // Its link in what the bot said of it tells better what the work is for.
      else if (sent?.text.includes(threadId) && handed.get(threadId)?.run === runId)
        handed.set(threadId, { run: runId, place: threadUnder(sent) });
    }
  }
  const activeRunIds = new Set<string>();
  const workingPlaces: Array<{
    readonly place: string;
    readonly activity: BotWorkActivity | undefined;
  }> = [];
  for (const active of runs) {
    if (!ACTIVE.has(active.status)) continue;
    activeRunIds.add(active.id);
    // A turn that goes on after a restart was asked for by the one it continues.
    let run: Run | undefined = active;
    for (let steps = 0; run !== undefined && !topics.has(run.id) && steps < runs.length; steps++) {
      const before: string | undefined =
        run.restartContinuationOfRunId ??
        run.manualContinuationOfRunId ??
        run.usageLimitContinuationOfRunId;
      run = runs.find(({ id }) => id === before);
      if (run !== undefined) activeRunIds.add(run.id);
    }
    const place = places.get(run?.id ?? "") ?? [...(topics.get(run?.id ?? "") ?? [])][0];
    if (place !== undefined) {
      workingPlaces.push({ place, activity: activeRunActivity(rows, active) });
    }
  }
  const waitingByPlace = new Map<string, string[]>();
  for (const [threadId, { run, place }] of handed) {
    if (place === undefined || activeRunIds.has(run)) continue;
    const list = waitingByPlace.get(place);
    if (list) list.push(threadId);
    else waitingByPlace.set(place, [threadId]);
  }
  for (const [place, threads] of waitingByPlace) {
    work.set(place, { state: "waiting", threads });
  }
  for (const { place, activity } of workingPlaces) {
    work.set(place, activity === undefined ? { state: "working" } : { state: "working", activity });
  }
  return work;
}
