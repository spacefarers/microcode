import {
  CommandId,
  type MessageId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type ThreadId,
} from "@t3tools/contracts";
import { botChat, isWrittenToBot, unsentAnswers } from "@t3tools/shared/fork/botChat";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type { ProjectionStoreV2Shape } from "../orchestration-v2/ProjectionStore.ts";
import type { ThreadManagementServiceShape } from "../orchestration-v2/ThreadManagementService.ts";
import type { ThreadReads } from "./botChatRecord.ts";
import { itemsOfRun } from "./botChatPlaces.ts";
import { placeUnsent, reactAsBot } from "./botChatTools.ts";

type Projections = Pick<ProjectionStoreV2Shape, "getThreadRecords" | "getThreadShell">;

const SEEN = "👀";
const RUNS_KEPT = 1_000;
/** Turns read after a restart, past the ones that wait in the queue. */
const RUNS_READ = 50;

/** The text a finished turn left unsent that the person reads all the same. */
export const unsentMessages = Effect.fn("BotChat.unsentMessages")(function* (
  projections: Projections,
  threadId: ThreadId,
  runId: OrchestrationV2Run["id"],
): Effect.fn.Return<
  ReadonlyArray<OrchestrationV2ConversationMessage>,
  Effect.Error<ReturnType<Projections["getThreadRecords"]>>
> {
  const items = yield* itemsOfRun(projections, threadId, runId);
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

/** Everything the person read of a bot's turn, in the order it came. */
export const answerOfRun = Effect.fn("BotChat.answerOfRun")(function* <E>(
  projections: Pick<ThreadReads<E>, "getThreadRecords">,
  threadId: ThreadId,
  runId: OrchestrationV2Run["id"],
) {
  const items = yield* itemsOfRun(projections, threadId, runId);
  const unsent = unsentAnswers(items, true);
  return items
    .flatMap((item) =>
      item.type === "assistant_message" && (item.chat?.sent === true || unsent.has(item.id))
        ? [item.text.trim()]
        : [],
    )
    .join("\n\n");
});

/**
 * Follows bots' turns: marks the messages a bot has read, puts what it left unsent in its reply
 * thread, and keeps a turn that said nothing from showing as unread.
 */
export const makeFollowBotChat = Effect.fnUntraced(function* (
  projections: Projections & Pick<ProjectionStoreV2Shape, "getShellSnapshot">,
  threads: ThreadManagementServiceShape,
  /**
   * Hears where the unsent words of a turn went, since a question may be among them. After a
   * restart, `isCatchUp`: a question found then may be closed already.
   */
  onPlaced: (
    threadId: ThreadId,
    runId: OrchestrationV2Run["id"],
    placed: ReadonlyMap<MessageId, MessageId | undefined>,
    isCatchUp: boolean,
  ) => Effect.Effect<void>,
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

  const onEnded = Effect.fnUntraced(function* (
    threadId: ThreadId,
    run: OrchestrationV2Run,
    isCatchUp: boolean,
  ) {
    const shell = yield* isBot(threadId);
    if (shell === null) return;
    const { items, placed } = yield* placeUnsent(threads, threadId, run.id);
    yield* onPlaced(threadId, run.id, placed, isCatchUp);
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

  /**
   * Files what the last turn before a restart left unsent, and the one a newer turn goes on with
   * after the restart cut it off. Doing it again changes nothing.
   */
  const catchUp = Effect.gen(function* () {
    const { threads: active } = yield* projections.getShellSnapshot({ location: "active" });
    for (const { id, group } of active) {
      if (!isBotConversation(group)) continue;
      const { runs } = yield* projections.getThreadRecords(id, ["runs"], {
        latestRunLimit: RUNS_READ,
      });
      const began = runs.filter(({ startedAt }) => startedAt !== null);
      const last = began.findLastIndex(({ completedAt }) => completedAt !== null);
      if (last === -1) continue;
      const continued = new Set(
        began.slice(last).map((run) => run.restartContinuationOfRunId as string | undefined),
      );
      for (const [at, run] of began.entries())
        if (run.completedAt !== null && (at === last || continued.has(run.id)))
          yield* onEnded(id, run, true);
    }
  }).pipe(
    Effect.provideService(SecureRandom.SecureRandom, random),
    Effect.catchCause((cause) => Effect.logWarning("Could not file bots' last words", { cause })),
  );

  /** Null for the many events that change nothing here. */
  const follow = (event: OrchestrationV2DomainEvent) => {
    const { threadId } = event;
    const followed =
      event.type === "run.updated" && event.payload.status === "running"
        ? began.has(event.payload.id)
          ? undefined
          : onRunning(threadId, event.payload)
        : event.type === "run.updated" && event.payload.completedAt !== null
          ? onEnded(threadId, event.payload, false)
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
  return { follow, catchUp };
});
