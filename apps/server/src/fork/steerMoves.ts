import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2StoredEvent,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import type { ThreadManagementServiceShape } from "../orchestration-v2/ThreadManagementService.ts";

/**
 * Whether nobody chose to steer now. Background results, notices and scheduled messages join a
 * running turn too, but they can wait for the step in progress.
 */
export const isAutomaticSteer = (
  message: Pick<
    OrchestrationV2ConversationMessage,
    "notification" | "delegatedCompletion" | "scheduledTaskId"
  >,
): boolean =>
  message.notification !== undefined ||
  message.delegatedCompletion !== undefined ||
  message.scheduledTaskId !== undefined;

/** Whether an unread steer should move running work out of its way. */
export const steersMoveWork = (
  pending: ReadonlyMap<string, { readonly automatic: boolean }>,
): boolean => [...pending.values()].some((steer) => !steer.automatic);

export interface SteerMove {
  /** Ends the current pause, or the next one if none is running. */
  readonly hurry: Effect.Effect<unknown>;
  readonly pause: (millis: number) => Effect.Effect<unknown>;
}

export const makeSteerMove: Effect.Effect<SteerMove> = Effect.map(
  Queue.sliding<void>(1),
  (wake) => ({
    hurry: Queue.offer(wake, undefined),
    pause: (millis) => Queue.take(wake).pipe(Effect.timeoutOption(millis)),
  }),
);

type Threads = Pick<
  ThreadManagementServiceShape,
  | "awaitActiveSteerDelivery"
  | "getThreadEventSequence"
  | "getThreadRecords"
  | "streamStoredEventsFrom"
>;

/** Some providers hold a steer for minutes before they take it. */
const DELIVERY_LIMIT = "3 seconds";

const isDeliberateSteer = (item: OrchestrationV2TurnItem) =>
  item.type === "user_message" &&
  (item.inputIntent === "steer" || item.inputIntent === "promoted_queued_to_steer") &&
  item.scheduledTaskId === undefined;

const sentAt = (item: OrchestrationV2TurnItem) =>
  item.startedAt === null ? 0 : DateTime.toEpochMillis(item.startedAt);

/** Reading an older steer completes its item, at a later time than it was sent. */
const isUnreadOrNew = (item: OrchestrationV2TurnItem) =>
  item.status === "pending" ||
  (item.completedAt !== null && DateTime.toEpochMillis(item.completedAt) === sentAt(item));

/**
 * Runs a tool call that only waits, and ends the wait early once someone steers the thread that
 * made it: the agent reads a steer when its open call returns. `giveUp` answers as the wait does
 * when its time runs out, so the agent sees nothing new and can wait again.
 */
export const endWaitOnSteer = <A, E, R, E2, R2>(
  threads: Threads,
  callerId: ThreadId | undefined,
  wait: Effect.Effect<A, E, R>,
  giveUp: Effect.Effect<A, E2, R2>,
): Effect.Effect<A, E | E2, R | R2> => {
  if (callerId === undefined) return wait;
  const steered = Effect.gen(function* () {
    const afterSequence = yield* threads.getThreadEventSequence(callerId);
    const nextSteer = threads
      .streamStoredEventsFrom({ threadId: callerId, afterSequence, eventType: "turn-item.updated" })
      .pipe(
        Stream.filter(
          ({ event }: OrchestrationV2StoredEvent) =>
            event.type === "turn-item.updated" &&
            isDeliberateSteer(event.payload) &&
            isUnreadOrNew(event.payload),
        ),
        Stream.runHead,
        Effect.flatMap((steer) => (Option.isNone(steer) ? Effect.never : Effect.void)),
      );
    // A steer sent while the agent was still writing this call is unread already.
    const { turnItems } = yield* threads.getThreadRecords(callerId, ["turnItems"], {
      turnItemTypes: ["user_message"],
      turnItemStatuses: ["pending"],
    });
    const unread = turnItems.filter(isDeliberateSteer).map(sentAt);
    if (unread.length === 0) {
      yield* nextSteer;
    } else {
      // The caller can be a subagent that never reads it, so each new wait lasts a little longer.
      const age = DateTime.toEpochMillis(yield* DateTime.now) - Math.max(...unread);
      yield* nextSteer.pipe(Effect.timeoutOption(Math.max(0, age) / 10));
    }
    // The provider must hold the steer before the call returns, or the agent answers without it.
    yield* threads.awaitActiveSteerDelivery(callerId).pipe(Effect.timeoutOption(DELIVERY_LIMIT));
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not watch for a steer during a wait", { cause }).pipe(
        Effect.andThen(Effect.never),
      ),
    ),
  );
  return Effect.raceFirst(Effect.asSome(wait), Effect.as(steered, Option.none<A>())).pipe(
    Effect.flatMap(Option.match({ onNone: () => giveUp, onSome: Effect.succeed })),
  );
};
