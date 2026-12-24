import {
  CommandId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type ThreadId,
} from "@t3tools/contracts";
import { botChat, chatOf, isWrittenToBot, unsentAnswers } from "@t3tools/shared/fork/botChat";
import { isBotConversation, isQuietText } from "@t3tools/shared/fork/botHighlight";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type { ProjectionStoreV2Shape } from "../orchestration-v2/ProjectionStore.ts";
import type { ThreadManagementServiceShape } from "../orchestration-v2/ThreadManagementService.ts";
import { reactAsBot, recordChat } from "./botChatTools.ts";

type Projections = Pick<ProjectionStoreV2Shape, "getThreadRecords" | "getThreadShell">;

const SEEN = "👀";
const RUNS_KEPT = 1_000;

/** A finished turn's items in order, whatever filled it. */
const runItems = Effect.fn("BotChat.runItems")(function* (
  projections: Projections,
  threadId: ThreadId,
  runId: OrchestrationV2Run["id"],
) {
  const { turnItems } = yield* projections.getThreadRecords(threadId, ["turnItems"], {
    turnItemRunIds: [runId],
  });
  return turnItems.toSorted((a, b) => a.ordinal - b.ordinal);
});

/** The reply thread a run belongs to because the message that began it does. */
const startedIn = Effect.fnUntraced(function* (
  projections: Projections,
  threadId: ThreadId,
  runId: OrchestrationV2Run["id"],
) {
  const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
    messageRoles: ["user"],
    messageRunIds: [runId],
  });
  return messages[0]?.chat?.replyTo;
});

/** The text a finished turn left unsent that the person reads all the same. */
export const unsentMessages = Effect.fn("BotChat.unsentMessages")(function* (
  projections: Projections,
  threadId: ThreadId,
  runId: OrchestrationV2Run["id"],
): Effect.fn.Return<
  ReadonlyArray<OrchestrationV2ConversationMessage>,
  Effect.Error<ReturnType<Projections["getThreadRecords"]>>
> {
  const items = yield* runItems(projections, threadId, runId);
  const shown = unsentAnswers(items, true);
  const ids = items.flatMap((item) =>
    item.type === "assistant_message" && shown.has(item.id) ? [item.messageId] : [],
  );
  if (ids.length === 0) return [];
  const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
    messageIds: ids,
  });
  return messages;
});

/** What the person read of a turn: what the bot sent, or else its last words. */
export const answerOf = (messages: ReadonlyArray<OrchestrationV2ConversationMessage>): string => {
  const sent = messages.filter(({ chat }) => chat?.sent === true);
  return (sent.length === 0 ? messages.slice(-1) : sent)
    .map(({ text }) => text.trim())
    .filter((text) => text !== "" && !isQuietText(text))
    .join("\n\n");
};

/**
 * Follows bots' turns: marks the messages a bot has read, puts what it left unsent in its reply
 * thread, and keeps a turn that said nothing from showing as unread.
 */
export const makeFollowBotChat = Effect.fnUntraced(function* (
  projections: Projections,
  threads: ThreadManagementServiceShape,
) {
  const random = yield* SecureRandom.SecureRandom;
  const began = new Set<string>();

  const isBot = (threadId: ThreadId) =>
    projections
      .getThreadShell(threadId)
      .pipe(Effect.map((shell) => (isBotConversation(shell?.group) ? shell : null)));

  const markRead = Effect.fnUntraced(function* (threadId: ThreadId, item: OrchestrationV2TurnItem) {
    if (item.type !== "user_message" || !isWrittenToBot(item)) return;
    const messageId = item.chat?.copyOf ?? item.messageId;
    if (item.chat?.reactions?.some(({ emoji, by }) => by === "bot" && emoji === SEEN)) return;
    if ((yield* isBot(threadId)) === null) return;
    yield* reactAsBot(threads, threadId, messageId, SEEN);
  });

  const onRunning = Effect.fnUntraced(function* (threadId: ThreadId, run: OrchestrationV2Run) {
    if ((yield* isBot(threadId)) === null) return;
    const { turnItems } = yield* projections.getThreadRecords(threadId, ["turnItems"], {
      firstUserMessageItemForMessageId: run.userMessageId,
    });
    for (const item of turnItems) yield* markRead(threadId, item);
  });

  const onEnded = Effect.fnUntraced(function* (threadId: ThreadId, run: OrchestrationV2Run) {
    const shell = yield* isBot(threadId);
    if (shell === null) return;
    const items = yield* runItems(projections, threadId, run.id);
    const unsent = unsentAnswers(items, true);
    const replyTo = yield* startedIn(projections, threadId, run.id);
    if (replyTo !== undefined && !items.some(isWrittenToBot))
      for (const item of items)
        if (item.type === "assistant_message" && unsent.has(item.id) && chatOf(item) === undefined)
          yield* recordChat(threads, threadId, item.messageId, { type: "place", replyTo });
    const { main, replies } = botChat(
      items.map((item) => ({ item })),
      () => true,
    );
    const said = [main, ...replies.values()].some((rows) =>
      rows.some(({ item }) => item.type !== "user_message"),
    );
    if (said || run.status !== "completed" || run.completedAt === null) return;
    // Nothing new to read, so what the person had read stays read.
    const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], { latestRunLimit: 5 });
    const before = runs
      .filter(({ ordinal, completedAt }) => ordinal < run.ordinal && completedAt !== null)
      .reduce(
        (latest, { completedAt }) => Math.max(latest, DateTime.toEpochMillis(completedAt!)),
        0,
      );
    const visited = shell.lastVisitedAt;
    if (visited == null || DateTime.toEpochMillis(visited) < before) return;
    yield* threads.dispatch({
      type: "thread.visit",
      commandId: CommandId.make(`server:bot-chat:quiet:${run.id}`),
      threadId,
      visitedAt: DateTime.formatIso(run.completedAt),
    });
  });

  /** Null for the many events that change nothing here. */
  return (event: OrchestrationV2DomainEvent) => {
    const { threadId } = event;
    const followed =
      event.type === "run.updated" && event.payload.status === "running"
        ? began.has(event.payload.id)
          ? undefined
          : onRunning(threadId, event.payload)
        : event.type === "run.updated" && event.payload.completedAt !== null
          ? onEnded(threadId, event.payload)
          : event.type === "turn-item.updated" &&
              event.payload.type === "user_message" &&
              event.payload.status === "completed" &&
              (event.payload.inputIntent === "steer" ||
                event.payload.inputIntent === "promoted_queued_to_steer")
            ? markRead(threadId, event.payload)
            : undefined;
    if (followed === undefined) return null;
    if (event.type === "run.updated") {
      began.add(event.payload.id);
      if (began.size > RUNS_KEPT) began.delete(began.values().next().value!);
    }
    return followed.pipe(
      Effect.provideService(SecureRandom.SecureRandom, random),
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not follow a bot's conversation", { threadId, cause }),
      ),
    );
  };
});
