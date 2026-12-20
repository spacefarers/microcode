// Node replacement for the HookInboxObject Durable Object: one SQLite file per endpoint running the
// same HookInboxStore, operations serialized per inbox like a Durable Object, and the alarm kept in
// memory and driven by a one-second ticker. Inboxes found on disk at boot are delivered right away.
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as HttpClient from "effect/http/HttpClient";
import type * as SqlClient from "effect/sql/SqlClient";

import * as HookInbox from "../hooks/HookInbox.ts";
import * as HookInboxStore from "../hooks/HookInboxStore.ts";
import { sendUpstream, TUNNEL_OFFLINE_STATUS } from "../hooks/upstream.ts";

// Same outcome mapping and failure backoff as HookInboxObject.
const UNREACHABLE_STATUSES = new Set([502, 503, 504, TUNNEL_OFFLINE_STATUS]);
const BUSY_STATUSES = new Set([429, 500]);
const RUN_FAILURE_RETRY_MS = 60_000;
const SAFE_FILE_KEY = /^[A-Za-z0-9_-]{1,96}$/u;
const FILE_SUFFIX = ".sqlite";

interface Inbox {
  readonly sql: Context.Context<SqlClient.SqlClient>;
  readonly lock: Semaphore.Semaphore;
  alarmAt: number | null;
}

export const layer = (dataDir: string) =>
  Layer.effect(
    HookInbox.HookInbox,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const httpClient = yield* HttpClient.HttpClient;
      const digest = yield* Digest.Digest;
      const scope = yield* Effect.scope;
      const directory = path.join(dataDir, "hook-inbox");
      yield* fs.makeDirectory(directory, { recursive: true });
      const inboxes = new Map<string, Inbox>();
      const opening = yield* Semaphore.make(1);

      const fileKey = (endpointKey: string) =>
        SAFE_FILE_KEY.test(endpointKey)
          ? Effect.succeed(endpointKey)
          : digest
              .digest(Digest.sha256, new TextEncoder().encode(endpointKey))
              .pipe(Effect.map(Hex.encode));

      const open = (key: string) =>
        opening.withPermits(1)(
          Effect.gen(function* () {
            const existing = inboxes.get(key);
            if (existing !== undefined) return existing;
            const sql = yield* Layer.buildWithScope(
              NodeSqliteClient.layer({ filename: path.join(directory, `${key}${FILE_SUFFIX}`) }),
              scope,
            );
            yield* HookInboxStore.migrate.pipe(Effect.provideContext(sql));
            const inbox: Inbox = { sql, lock: yield* Semaphore.make(1), alarmAt: null };
            inboxes.set(key, inbox);
            return inbox;
          }),
        );

      const deliver = (baseUrl: string, hook: HookInboxStore.HeldHook) =>
        sendUpstream(baseUrl, hook).pipe(
          Effect.result,
          Effect.map((result): HookInboxStore.DeliveryOutcome => {
            if (Result.isFailure(result) || Option.isNone(result.success)) return "unreachable";
            const status = result.success.value.status;
            if (UNREACHABLE_STATUSES.has(status)) return "unreachable";
            if (BUSY_STATUSES.has(status)) return "busy";
            return "delivered";
          }),
          Effect.tap((outcome) =>
            outcome === "delivered"
              ? Effect.void
              : Effect.logInfo("Held webhook not delivered yet", { outcome, deliveryId: hook.id }),
          ),
          Effect.provideService(HttpClient.HttpClient, httpClient),
        );

      const scheduleBy = (inbox: Inbox, at: number) => {
        if (inbox.alarmAt === null || inbox.alarmAt > at) inbox.alarmAt = at;
      };

      const runAlarm = (inbox: Inbox) =>
        inbox.lock.withPermits(1)(
          Effect.gen(function* () {
            inbox.alarmAt = null;
            const nextAt = yield* HookInboxStore.deliverDue(deliver).pipe(
              Effect.provideContext(inbox.sql),
            );
            if (nextAt !== null) scheduleBy(inbox, nextAt);
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Held webhook delivery run failed", { cause }).pipe(
                Effect.andThen(Clock.currentTimeMillis),
                Effect.map((now) => scheduleBy(inbox, now + RUN_FAILURE_RETRY_MS)),
              ),
            ),
            Effect.withSpan("relay.inbox.deliver"),
          ),
        );

      const tick = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const due = [...inboxes.values()].filter(
          (inbox) => inbox.alarmAt !== null && inbox.alarmAt <= now,
        );
        yield* Effect.forEach(due, runAlarm, { concurrency: 4, discard: true });
      });

      // Pick up inboxes left with held hooks by the previous process.
      const now = yield* Clock.currentTimeMillis;
      for (const name of yield* fs.readDirectory(directory)) {
        if (!name.endsWith(FILE_SUFFIX)) continue;
        const inbox = yield* open(name.slice(0, -FILE_SUFFIX.length));
        scheduleBy(inbox, now);
      }
      yield* tick.pipe(Effect.repeat(Schedule.spaced("1 second")), Effect.forkIn(scope));

      const withInbox = <A, E>(
        operation: HookInbox.HookInboxError["operation"],
        endpointKey: string,
        use: (inbox: Inbox) => Effect.Effect<A, E>,
      ) =>
        fileKey(endpointKey).pipe(
          Effect.flatMap(open),
          Effect.flatMap((inbox) => inbox.lock.withPermits(1)(use(inbox))),
          Effect.mapError(
            (cause) => new HookInbox.HookInboxError({ operation, endpointKey, cause }),
          ),
          Effect.annotateSpans({ "relay.hook.endpoint_key": endpointKey }),
        );

      return HookInbox.HookInbox.of({
        hold: Effect.fn("relay.inbox.hold")(function* ({ endpointKey, baseUrl, hook }) {
          return yield* withInbox("hold", endpointKey, (inbox) =>
            HookInboxStore.hold(hook, baseUrl).pipe(
              Effect.provideContext(inbox.sql),
              Effect.map((dueAt) => {
                if (dueAt === null) return false;
                scheduleBy(inbox, dueAt);
                return true;
              }),
            ),
          );
        }),
        wake: Effect.fn("relay.inbox.wake")(function* ({ endpointKey, baseUrl }) {
          return yield* withInbox("wake", endpointKey, (inbox) =>
            HookInboxStore.wake(baseUrl).pipe(
              Effect.provideContext(inbox.sql),
              Effect.flatMap((pending) =>
                pending
                  ? Effect.map(Clock.currentTimeMillis, (at) => {
                      inbox.alarmAt = at;
                      return true;
                    })
                  : Effect.succeed(false),
              ),
            ),
          );
        }),
        clear: Effect.fn("relay.inbox.clear")(function* ({ endpointKey }) {
          yield* withInbox("clear", endpointKey, (inbox) =>
            HookInboxStore.clear.pipe(
              Effect.provideContext(inbox.sql),
              Effect.map(() => {
                inbox.alarmAt = null;
              }),
            ),
          );
        }),
      });
    }),
  );
