import type {
  MessageId,
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { isReadByBot, threadUnder } from "@t3tools/shared/fork/botChat";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import * as Effect from "effect/Effect";

import type { ThreadReads } from "./botChatRecord.ts";

// A place is the message whose reply thread something belongs in, or undefined for the main
// conversation. It is read from what is stored, so it survives compaction and restarts.

/** How many turns back the work that woke a bot may have begun. */
const STEPS_MAX = 12;
const RUNS_READ = 60;

type Item = OrchestrationV2TurnItem;
type Reads<E> = Pick<ThreadReads<E>, "getThreadRecords">;

export const itemsOfRun = Effect.fn("BotChat.itemsOfRun")(function* <E>(
  store: Reads<E>,
  threadId: ThreadId,
  runId: RunId,
) {
  const { turnItems } = yield* store.getThreadRecords(threadId, ["turnItems"], {
    turnItemRunIds: [runId],
  });
  return turnItems.toSorted((a, b) => a.ordinal - b.ordinal);
});

/**
 * Where a turn stands at some point in it: under the newest message the bot has read by then, or
 * where the turn itself came from. With `sent`, what the bot itself said last counts too, since
 * work it starts right after raising a topic is about that topic.
 */
function placeIn(
  items: readonly Item[],
  origin: MessageId | undefined,
  before: number,
  sent: boolean,
): MessageId | undefined {
  let place = origin;
  for (const item of items) {
    if (item.ordinal >= before) break;
    if (isReadByBot(item) || (sent && item.type === "assistant_message" && item.chat?.sent))
      place = threadUnder(item);
  }
  return place;
}

const nameOf = (item: Item) =>
  item.type === "command_execution"
    ? (item.description ?? item.input)
    : item.type === "subagent"
      ? item.title
      : null;

/** The step of an earlier turn that a turn nobody wrote to begins from. */
const sourceOf = (
  message: OrchestrationV2ConversationMessage,
): ((item: Item) => boolean) | "end" | null => {
  if (message.scheduledTaskId !== undefined)
    return (item) =>
      item.type === "dynamic_tool" && resolveT3McpToolId(item.toolName) === "wake_me";
  const { notification } = message;
  if (notification === undefined) return null;
  switch (notification.source.kind) {
    case "command":
    case "subagent":
    case "background_task":
    case "delegated_task":
      // Its notice names what ended, in the provider's own words.
      return (item) => {
        const name = nameOf(item);
        return name !== null && name !== "" && notification.summary.includes(name);
      };
    default:
      return null;
  }
};

/** Where the message that began a turn puts it. Written messages count as the bot reads them. */
const originOf = Effect.fn("BotChat.originOf")(function* <E>(
  store: Reads<E>,
  threadId: ThreadId,
  run: OrchestrationV2Run,
  steps: number,
): Effect.fn.Return<MessageId | undefined, E> {
  const { messages } = yield* store.getThreadRecords(threadId, ["messages"], {
    messageIds: [run.userMessageId],
  });
  const [message] = messages;
  if (message?.chat?.replyTo !== undefined) return message.chat.replyTo;
  if (message === undefined || steps >= STEPS_MAX) return undefined;
  const { runs } = yield* store.getThreadRecords(threadId, ["runs"], {
    latestRunLimit: RUNS_READ,
  });
  const continued =
    run.restartContinuationOfRunId ??
    run.manualContinuationOfRunId ??
    run.usageLimitContinuationOfRunId;
  const source = continued === undefined ? sourceOf(message) : "end";
  if (source === null) return undefined;
  const earlier = runs
    .filter(({ ordinal }) => ordinal < run.ordinal)
    .toSorted((a, b) => b.ordinal - a.ordinal);
  const named = continued ?? message.notification?.sourceRunId;
  for (const candidate of named === undefined
    ? earlier.slice(0, STEPS_MAX)
    : earlier.filter(({ id }) => id === named)) {
    const items = yield* itemsOfRun(store, threadId, candidate.id);
    const at = source === "end" ? Number.POSITIVE_INFINITY : items.findLast(source)?.ordinal;
    if (at === undefined && named === undefined) continue;
    return placeIn(
      items,
      yield* originOf(store, threadId, candidate, steps + 1),
      at ?? Number.POSITIVE_INFINITY,
      true,
    );
  }
  return undefined;
});

const readRun = Effect.fnUntraced(function* <E>(store: Reads<E>, threadId: ThreadId, runId: RunId) {
  const { runs } = yield* store.getThreadRecords(threadId, ["runs"], { runIds: [runId] });
  return runs[0];
});

/** Where the bot's own words go when it names no message: `before` is the ordinal they come at. */
export const answerPlace = Effect.fn("BotChat.answerPlace")(function* <E>(
  store: Reads<E>,
  threadId: ThreadId,
  runId: RunId,
  before = Number.POSITIVE_INFINITY,
) {
  const run = yield* readRun(store, threadId, runId);
  if (run === undefined) return undefined;
  const items = yield* itemsOfRun(store, threadId, runId);
  return placeIn(items, yield* originOf(store, threadId, run, 0), before, false);
});

/**
 * Where the bot asked for the work `about` is doing. What it told the person about that thread, with
 * its link, says best what the work belongs to.
 */
export const workPlace = Effect.fn("BotChat.workPlace")(function* <E>(
  store: Reads<E>,
  threadId: ThreadId,
  runId: RunId,
  about: ThreadId,
) {
  const run = yield* readRun(store, threadId, runId);
  if (run === undefined) return undefined;
  const items = yield* itemsOfRun(store, threadId, runId);
  const told = items.findLast(
    (item) =>
      item.type === "assistant_message" && item.chat?.sent === true && item.text.includes(about),
  );
  if (told !== undefined) return threadUnder(told);
  const sent = items.findLast(
    (item) =>
      item.type === "thread_created" ||
      (item.type === "dynamic_tool" &&
        /^t3_thread_(?:launch|send)$/.test(resolveT3McpToolId(item.toolName) ?? "")),
  );
  return placeIn(
    items,
    yield* originOf(store, threadId, run, 0),
    sent?.ordinal ?? Number.POSITIVE_INFINITY,
    true,
  );
});
