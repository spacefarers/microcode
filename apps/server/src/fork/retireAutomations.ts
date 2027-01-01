import type {
  type ScheduledTaskId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ScheduledTaskError } from "@t3tools/contracts/scheduledTask";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import { isThreadWakeId } from "@t3tools/shared/fork/threadWake";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as ServerConfig from "../config.ts";
import * as RuntimePolicy from "../orchestration-v2/RuntimePolicy.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import { wakeNow } from "./threadWakes.ts";
import { rememberStoppedWake } from "./wakeMemory.ts";

// Microcode has no scheduled tasks: an agent that repeats work chooses each next wake itself with
// `wake_me`. Upstream's scheduler stays, because a wake is stored as a one-time task.

export const AUTOMATIONS_RETIRED_ERROR =
  "Scheduled tasks no longer exist. An agent repeats work by waking itself: call `wake_me` with `at` set to the next time, and after each wake set the one after.";

const refuse = (taskId?: ScheduledTaskId) =>
  Effect.fail(
    new ScheduledTaskError({
      message: AUTOMATIONS_RETIRED_ERROR,
      ...(taskId === undefined ? {} : { taskId }),
    }),
  );

const RETIRED_AT_FILE = "automations-retired-at";

/** When this server first ran without scheduled tasks. */
const readRetiredAt = Effect.fnUntraced(function* (stateDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(stateDir, RETIRED_AT_FILE);
  if (!(yield* fs.exists(file))) {
    // Linked into place whole, so whoever comes second reads the first one's time.
    const draft = yield* fs.makeTempFileScoped({ directory: stateDir });
    const now = DateTime.formatIso(yield* DateTime.now);
    yield* fs.writeFileString(draft, now);
    yield* fs.link(draft, file).pipe(
      // Some disks have no hard links.
      Effect.catch(() => fs.writeFileString(file, now, { flag: "wx" })),
      Effect.ignore,
    );
  }
  return (yield* fs.readFileString(file)).trim();
}, Effect.scoped);

/**
 * Nothing shows a saved task any more, so none may go on by itself. Its row and history stay. A wake
 * that an older version gave up on stays given up: that version did not try again, and the user may
 * have stopped it. One from the last day before the upgrade is tried again instead, because the
 * upgrade itself may have cut it short.
 */
const pauseSavedTasks = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const retiredAt = yield* readRetiredAt(stateDir);
  yield* sql`
    UPDATE scheduled_tasks SET enabled = 0
    WHERE enabled = 1 AND next_run_at IS NULL AND pending_outcome_message_id IS NULL
      AND last_run_status <> 'running'
      AND julianday(COALESCE(last_run_at, updated_at)) < julianday(${retiredAt}) - 1
      AND json_extract(schedule_json, '$.wake') IS NOT NULL
  `;
  const saved = yield* sql<{ readonly task_id: ScheduledTaskId; readonly title: string }>`
    SELECT task_id, title FROM scheduled_tasks WHERE enabled = 1
  `;
  for (const { task_id, title } of saved) {
    if (isThreadWakeId(task_id)) continue;
    yield* sql`
      UPDATE scheduled_tasks SET enabled = 0, next_run_at = NULL WHERE task_id = ${task_id}
    `;
    yield* Effect.logWarning("Paused a scheduled task: agents wake themselves now", {
      taskId: task_id,
      title,
    });
  }
}).pipe(Effect.orDie, Effect.withSpan("microcode.retireAutomations.pauseSavedTasks"));

const wakesOnly = Effect.gen(function* () {
  const base = yield* ScheduledTaskService.ScheduledTaskService;
  const sql = yield* SqlClient.SqlClient;
  return ScheduledTaskService.ScheduledTaskService.of({
    ...base,
    upsert: Effect.fn("RetireAutomations.upsert")(function* (input) {
      // An agent of an older conversation may still pause a task. `armWake` does not pass here.
      if (input.id !== undefined && !input.enabled) return yield* base.upsert(input);
      return yield* refuse(input.id);
    }),
    setEnabled: Effect.fn("RetireAutomations.setEnabled")(function* (input) {
      if (input.enabled && !isThreadWakeId(input.id)) return yield* refuse(input.id);
      return yield* base.setEnabled(input);
    }),
    // The agent's own stop goes through `armWake`.
    delete: Effect.fn("RetireAutomations.delete")(function* (input) {
      if (isThreadWakeId(input.id)) yield* rememberStoppedWake(sql, input.id);
      return yield* base.delete(input);
    }),
    runNow: Effect.fn("RetireAutomations.runNow")(function* (input) {
      if (!isThreadWakeId(input.id)) return yield* refuse(input.id);
      yield* wakeNow(sql, input.id).pipe(
        Effect.mapError(
          (cause) =>
            new ScheduledTaskError({
              message: "Could not wake the agent.",
              taskId: input.id,
              cause,
            }),
        ),
      );
      return yield* base.runNow(input);
    }),
  });
});

/** The scheduler for wakes alone. Tasks saved before are paused before the first one could run. */
export const layer = Layer.effect(ScheduledTaskService.ScheduledTaskService, wakesOnly).pipe(
  Layer.provide(ScheduledTaskService.layer),
  Layer.provide(Layer.effectDiscard(pauseSavedTasks)),
);

const decodeForkedFrom = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      forkedFrom: Schema.NullOr(
        Schema.Struct({ type: Schema.String, threadId: Schema.optional(Schema.String) }),
      ),
    }),
  ),
);

/**
 * Tells conversations that began with the scheduling tools from the rest. Tools and instructions
 * open every request, so dropping them mid-conversation would throw away its prompt cache. A
 * conversation keeps them until it is compacted; the tools themselves already refuse to schedule.
 */
export const makeKeepsScheduling = Effect.gen(function* () {
  // Optional, so a test of the MCP server alone needs no database and keeps upstream's tools.
  const database = yield* Effect.serviceOption(SqlClient.SqlClient);
  const config = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  if (Option.isNone(database) || Option.isNone(config)) return () => Effect.succeed(true);
  const sql = database.value;
  const retiredAt = yield* readRetiredAt(config.value.stateDir).pipe(
    Effect.asSome,
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not read when scheduled tasks were retired", cause).pipe(
        Effect.as(Option.none<string>()),
      ),
    ),
  );
  const dropped = new Set<string>();

  /** Whether the conversation has gone on without the scheduling tools since `retiredAt`. */
  const hasDropped = Effect.fn("RetireAutomations.hasDropped")(function* (
    ownThreadId: ThreadId,
    since: string,
  ) {
    let threadId: string = ownThreadId;
    let until: string | null = null;
    while (true) {
      const [thread] = yield* sql<{ readonly created_at: string; readonly payload_json: string }>`
        SELECT created_at, payload_json FROM orchestration_v2_projection_threads
        WHERE thread_id = ${threadId}
      `.pipe(NodeSqliteClient.readOnly);
      if (thread === undefined) return true;
      const compacted = yield* sql`
        SELECT 1 FROM orchestration_v2_projection_turn_items
        WHERE thread_id = ${threadId} AND type = 'compaction' AND status = 'completed'
          AND updated_at >= ${since} AND (${until} IS NULL OR updated_at <= ${until})
        LIMIT 1
      `.pipe(NodeSqliteClient.readOnly);
      if (compacted.length > 0) return true;
      if (thread.created_at < since) return false;
      // A side chat starts from its parent's conversation, and from its cache.
      const source = Option.getOrUndefined(decodeForkedFrom(thread.payload_json))?.forkedFrom;
      if (source?.type !== "run" || source.threadId === undefined) return true;
      threadId = source.threadId;
      until = thread.created_at;
    }
  });

  return (threadId: ThreadId): Effect.Effect<boolean> => {
    if (Option.isNone(retiredAt) || dropped.has(threadId)) return Effect.succeed(false);
    return hasDropped(threadId, retiredAt.value).pipe(
      Effect.tap((done) => Effect.sync(() => done && dropped.add(threadId))),
      Effect.map((done) => !done),
      Effect.catchCause((cause) =>
        // Only an older conversation is asked about again and again, and it must not lose them.
        Effect.logWarning("Could not tell whether a thread keeps its scheduling tools", cause).pipe(
          Effect.as(true),
        ),
      ),
    );
  };
});

/** Keeps the instructions of a conversation in step with the tools it still has. */
export const layerRuntimePolicy = Layer.effect(
  RuntimePolicy.RuntimePolicyV2,
  Effect.gen(function* () {
    const base = yield* RuntimePolicy.RuntimePolicyV2;
    const keepsScheduling = yield* makeKeepsScheduling;
    return RuntimePolicy.RuntimePolicyV2.of({
      resolve: Effect.fn("RetireAutomations.resolveRuntimePolicy")(function* (input: {
        readonly thread: OrchestrationV2AppThread;
        readonly modelSelection: OrchestrationV2AppThread["modelSelection"];
        readonly includeWorkspace?: boolean;
      }) {
        const policy = yield* base.resolve(input);
        if (input.includeWorkspace === false || !(yield* keepsScheduling(input.thread.id)))
          return policy;
        return { ...policy, keepsScheduling: true };
      }),
    });
  }),
);
