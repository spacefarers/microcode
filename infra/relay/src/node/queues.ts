// In-process stand-in for Cloudflare Queues with the semantics the relay's consumers rely on:
// batches, per-message ack/retry (first decision wins), retry delays and limits, and success acks
// or failure retries for undecided messages. Messages are in memory: jobs queued at shutdown are
// lost, and the next publish or sweep re-creates them.
import type * as Cloudflare from "@alchemy.run/cloudflare";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schedule from "effect/Schedule";

export interface InProcessQueueOptions {
  readonly name: string;
  readonly batchSize: number;
  /** How long a partial batch waits for more messages before it is delivered. */
  readonly maxWaitMillis: number;
  readonly maxRetries: number;
  readonly retryDelaySeconds: number;
  /** Batches handled at once. */
  readonly maxConcurrency?: number;
  /** Messages kept before new sends are dropped, bounding memory under a stuck consumer. */
  readonly maxPending?: number;
}

interface Pending {
  readonly id: string;
  readonly body: unknown;
  readonly enqueuedAt: number;
  attempts: number;
  availableAt: number;
}

type Decision =
  | { readonly kind: "ack" }
  | { readonly kind: "retry"; readonly delaySeconds?: number };

const POLL_INTERVAL = "100 millis";

/**
 * Starts the consumer in the current scope and returns the sender. `handle` receives Cloudflare
 * shaped messages so the relay's queue consumers run unchanged.
 */
export const make = Effect.fn("InProcessQueue.make")(function* <E, R>(
  options: InProcessQueueOptions,
  handle: (
    messages: ReadonlyArray<Cloudflare.Queues.Message<unknown>>,
  ) => Effect.Effect<void, E, R>,
) {
  const pending: Array<Pending> = [];
  const maxPending = options.maxPending ?? 10_000;
  const maxConcurrency = options.maxConcurrency ?? 1;
  let inFlight = 0;
  let nextId = 1;

  const enqueue = Effect.fn("InProcessQueue.enqueue")(function* (bodies: ReadonlyArray<unknown>) {
    const now = yield* Clock.currentTimeMillis;
    const room = Math.max(0, maxPending - pending.length);
    for (const body of bodies.slice(0, room)) {
      pending.push({
        id: `${options.name}-${nextId++}`,
        body,
        enqueuedAt: now,
        attempts: 1,
        availableAt: now,
      });
    }
    if (bodies.length > room) {
      yield* Effect.logWarning("In-process queue is full; dropping messages", {
        queue: options.name,
        dropped: bodies.length - room,
      });
    }
  });

  const settle = Effect.fn("InProcessQueue.settle")(function* (
    message: Pending,
    decision: Decision,
    now: number,
  ) {
    if (decision.kind === "ack") return;
    if (message.attempts > options.maxRetries) {
      return yield* Effect.logError("Queue message exhausted its retries; dropping it", {
        queue: options.name,
        messageId: message.id,
        attempts: message.attempts,
      });
    }
    message.attempts += 1;
    message.availableAt = now + (decision.delaySeconds ?? options.retryDelaySeconds) * 1_000;
    pending.push(message);
  });

  const runBatch = Effect.fn("InProcessQueue.runBatch")(
    function* (batch: ReadonlyArray<Pending>) {
      const decisions = new Map<string, Decision>();
      const decide = (id: string, decision: Decision) => {
        if (!decisions.has(id)) decisions.set(id, decision);
      };
      const messages = batch.map((message): Cloudflare.Queues.Message<unknown> => ({
        id: message.id,
        timestamp: DateTime.toDateUtc(DateTime.makeUnsafe(message.enqueuedAt)),
        body: message.body,
        attempts: message.attempts,
        ack: () => decide(message.id, { kind: "ack" }),
        retry: (retryOptions) =>
          decide(message.id, {
            kind: "retry",
            ...(retryOptions?.delaySeconds === undefined
              ? {}
              : { delaySeconds: retryOptions.delaySeconds }),
          }),
      }));
      const exit = yield* Effect.exit(handle(messages));
      if (Exit.isFailure(exit)) {
        yield* Effect.logWarning("Queue batch failed; retrying undecided messages", {
          queue: options.name,
          cause: exit.cause,
        });
      }
      const fallback: Decision = Exit.isSuccess(exit) ? { kind: "ack" } : { kind: "retry" };
      const now = yield* Clock.currentTimeMillis;
      yield* Effect.forEach(
        batch,
        (message) => settle(message, decisions.get(message.id) ?? fallback, now),
        { discard: true },
      );
    },
    Effect.ensuring(Effect.sync(() => void (inFlight -= 1))),
  );

  const takeReadyBatch = (now: number): ReadonlyArray<Pending> | undefined => {
    const ready = pending.filter((message) => message.availableAt <= now);
    if (ready.length === 0) return undefined;
    const oldest = Math.min(
      ...ready.map((message) => Math.max(message.enqueuedAt, message.availableAt)),
    );
    if (ready.length < options.batchSize && now - oldest < options.maxWaitMillis) return undefined;
    const batch = ready.slice(0, options.batchSize);
    for (const message of batch) pending.splice(pending.indexOf(message), 1);
    return batch;
  };

  const tick = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    while (inFlight < maxConcurrency) {
      const batch = takeReadyBatch(now);
      if (batch === undefined) return;
      inFlight += 1;
      yield* Effect.forkScoped(runBatch(batch));
    }
  });

  yield* tick.pipe(Effect.repeat(Schedule.spaced(POLL_INTERVAL)), Effect.forkScoped);

  return {
    send: (body: unknown) => enqueue([body]),
    sendBatch: (bodies: ReadonlyArray<unknown>) => enqueue(bodies),
    size: Effect.sync(() => pending.length),
  };
});
