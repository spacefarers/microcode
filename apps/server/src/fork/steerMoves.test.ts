import { assert, describe, it } from "@effect/vitest";
import {
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { endWaitOnSteer } from "./steerMoves.ts";

type Threads = Parameters<typeof endWaitOnSteer>[0];
const callerId = ThreadId.make("thread:caller");

const steerItem = (fields: object = {}) => ({
  type: "user_message",
  inputIntent: "steer",
  status: "pending",
  startedAt: DateTime.makeUnsafe(0),
  ...fields,
});

const setup = Effect.fn(function* (pending: ReadonlyArray<object> = []) {
  const events = yield* Queue.unbounded<object>();
  const delivered = yield* Deferred.make<void>();
  const read: Array<object> = [];
  const threads = {
    getThreadEventSequence: () => Effect.succeed(0),
    getThreadRecords: () => Effect.succeed({ turnItems: pending }),
    streamStoredEventsFrom: () =>
      Stream.fromQueue(events).pipe(Stream.tap((event) => Effect.sync(() => read.push(event)))),
    awaitActiveSteerDelivery: () => Deferred.await(delivered),
  } as unknown as Threads;
  const waiting = yield* endWaitOnSteer(
    threads,
    callerId,
    Effect.never,
    Effect.succeed("gave up"),
  ).pipe(Effect.forkChild({ startImmediately: true }));
  const emit = (item: object) =>
    Queue.offer(events, { event: { type: "turn-item.updated", payload: item } });
  return { emit, delivered, read, waiting };
});

describe("endWaitOnSteer", () => {
  it.effect("ends the wait for a person's steer once the provider holds it", () =>
    Effect.gen(function* () {
      const { emit, delivered, read, waiting } = yield* setup();
      yield* emit(steerItem({ scheduledTaskId: ScheduledTaskId.make("task") }));
      yield* emit({ type: "notification", status: "pending" });
      yield* emit(steerItem({ status: "completed", completedAt: DateTime.makeUnsafe(5) }));
      yield* emit(steerItem());
      assert.isUndefined(waiting.pollUnsafe());
      yield* Deferred.succeed(delivered, undefined);
      assert.equal(yield* Fiber.join(waiting), "gave up");
      assert.lengthOf(
        read,
        4,
        "the scheduled message, the notice and the read steer did not end it",
      );
    }),
  );

  it.effect("ends a wait that starts after the steer arrived, later the longer it is unread", () =>
    Effect.gen(function* () {
      yield* TestClock.adjust("100 seconds");
      const { delivered, waiting } = yield* setup([steerItem()]);
      yield* Deferred.succeed(delivered, undefined);
      yield* TestClock.adjust("9 seconds");
      assert.isUndefined(waiting.pollUnsafe());
      yield* TestClock.adjust("1 second");
      assert.equal(yield* Fiber.join(waiting), "gave up");
    }),
  );
});
