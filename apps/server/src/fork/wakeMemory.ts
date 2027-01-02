import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import { ScheduledTaskSchedule } from "@t3tools/contracts/scheduledTask";
import type { ThreadWake } from "@t3tools/contracts/threadWake";
import { threadWakeIdFor, wakeNoteLine } from "@t3tools/shared/fork/threadWake";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodeSchedule = Schema.decodeUnknownOption(Schema.fromJsonString(ScheduledTaskSchedule));

export interface WakeSchedule {
  readonly at: string;
  readonly check?: { readonly command: string; readonly everyMinutes: number } | undefined;
}

interface MemoryRow {
  readonly armed_note: string | null;
  readonly armed_at: string | null;
  readonly armed_check: string | null;
  readonly armed_every: number | null;
  readonly seen: string | null;
  readonly seen_run_id: string | null;
  readonly seen_resets: number | null;
  readonly seen_inline: number | null;
  readonly stopped: string | null;
}

interface WakeRow {
  readonly title: string | null;
  readonly enabled: number | null;
  readonly schedule_json: string | null;
  readonly next_run_at: string | null;
  readonly last_run_status: string | null;
  readonly last_run_queued: number | null;
  readonly pending_outcome_message_id: string | null;
}

export interface StoredWake {
  readonly title: string;
  /**
   * `firing`: its message is on its way or being handled. `retrying`: the woken turn failed and
   * the server tries again.
   */
  readonly state: "waiting" | "firing" | "retrying" | "paused" | "lost";
  readonly wake: ThreadWake;
  readonly nextAt: string | null;
  /** What the agent set, also after the wake fired. */
  readonly schedule: WakeSchedule;
  readonly queued: boolean;
}

// A table of its own, outside upstream's migrations, because what an agent must hear outlives
// the deleted wake.
export const ensureWakeMemory = (sql: SqlClient.SqlClient) => sql`
  CREATE TABLE IF NOT EXISTS microcode_wake_memory (
    thread_id TEXT PRIMARY KEY,
    armed_note TEXT, armed_at TEXT, armed_check TEXT, armed_every INTEGER,
    seen TEXT, seen_run_id TEXT, seen_resets INTEGER, seen_inline INTEGER NOT NULL DEFAULT 0,
    stopped TEXT
  )
`;

const quietly =
  <A>(fallback: A) =>
  <B, E, R>(effect: Effect.Effect<B, E, R>) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not use what an agent knows of its wake", cause).pipe(
          Effect.as<A | B>(fallback),
        ),
      ),
    );

const readRow = (sql: SqlClient.SqlClient, threadId: string) =>
  sql<WakeRow & MemoryRow>`
    SELECT t.title, t.enabled, t.schedule_json, t.next_run_at, t.last_run_status,
      t.last_run_queued, t.pending_outcome_message_id,
      m.armed_note, m.armed_at, m.armed_check, m.armed_every,
      m.seen, m.seen_run_id, m.seen_resets, m.seen_inline, m.stopped
    FROM (SELECT 1)
    LEFT JOIN scheduled_tasks t ON t.task_id = ${threadWakeIdFor(threadId)}
    LEFT JOIN microcode_wake_memory m ON m.thread_id = ${threadId}
    WHERE t.task_id IS NOT NULL OR m.thread_id IS NOT NULL
  `.pipe(
    NodeSqliteClient.readOnly,
    Effect.map(([row]) => row),
  );

function storedWake(row: WakeRow & MemoryRow): StoredWake | undefined {
  const schedule =
    row.schedule_json === null
      ? undefined
      : Option.getOrUndefined(decodeSchedule(row.schedule_json));
  if (schedule?.type !== "once" || schedule.wake === undefined) return undefined;
  const { wake } = schedule;
  const dispatching = row.last_run_status === "running";
  const state: StoredWake["state"] =
    row.enabled !== 1
      ? wake.reminded
        ? "lost"
        : "paused"
      : dispatching || (row.next_run_at === null && row.pending_outcome_message_id !== null)
        ? "firing"
        : row.next_run_at === null || (wake.failures ?? 0) > 0
          ? "retrying"
          : wake.reminded
            ? "firing"
            : "waiting";
  const armed = row.armed_note === wake.note && row.armed_at !== null;
  const check =
    wake.check ??
    (armed && state !== "waiting" && row.armed_check !== null && row.armed_every !== null
      ? { command: row.armed_check, everyMinutes: row.armed_every }
      : undefined);
  return {
    title: row.title ?? "",
    state,
    wake,
    nextAt: row.next_run_at,
    schedule: {
      at: state !== "waiting" && armed ? row.armed_at! : (row.next_run_at ?? schedule.runAt),
      ...(check === undefined
        ? {}
        : { check: { command: check.command, everyMinutes: check.everyMinutes } }),
    },
    queued:
      dispatching ||
      row.last_run_queued === 1 ||
      (wake.reminded === true && row.next_run_at !== null),
  };
}

export const readStoredWake = (sql: SqlClient.SqlClient, threadId: string) =>
  readRow(sql, threadId).pipe(
    Effect.map((row) => (row === undefined ? undefined : storedWake(row))),
  );

const STOPPED = "stopped";

// A retry moves while the thread works, so its time is not news.
const fingerprint = (stored: StoredWake) =>
  [
    stored.state,
    stored.state === "waiting" ? stored.nextAt : "",
    stored.schedule.check?.everyMinutes ?? "",
    stored.schedule.check?.command ?? "",
    stored.wake.note,
  ].join("\n");

/** How often this thread's conversation was compacted or rebuilt from a summary. */
const resets = (sql: SqlClient.SqlClient, threadId: string) => sql`
  (SELECT COUNT(*) FROM orchestration_v2_projection_turn_items
    WHERE thread_id = ${threadId} AND type = 'compaction' AND status = 'completed')
  + (SELECT COUNT(*) FROM orchestration_v2_projection_context_handoffs
    WHERE thread_id = ${threadId} AND strategy IN ('full_thread_summary', 'checkpoint_summary'))
`;

const latestRun = (sql: SqlClient.SqlClient, threadId: string) => sql`
  COALESCE(
    (SELECT run_id FROM orchestration_v2_projection_runs
      WHERE thread_id = ${threadId} AND status IN ('starting', 'running', 'waiting')
      ORDER BY ordinal DESC LIMIT 1),
    (SELECT run_id FROM orchestration_v2_projection_runs
      WHERE thread_id = ${threadId} AND status <> 'queued'
      ORDER BY ordinal DESC LIMIT 1)
  )
`;

/** The agent set this wake itself, so it knows it. */
export const rememberArmedWake = Effect.fn("WakeMemory.rememberArmedWake")(function* (
  sql: SqlClient.SqlClient,
  threadId: string,
  note: string,
  schedule: WakeSchedule,
) {
  yield* sql`
      INSERT INTO microcode_wake_memory (thread_id, armed_note, armed_at, armed_check, armed_every)
      VALUES (${threadId}, ${note}, ${schedule.at}, ${schedule.check?.command ?? null},
        ${schedule.check?.everyMinutes ?? null})
      ON CONFLICT (thread_id) DO UPDATE SET armed_note = excluded.armed_note,
        armed_at = excluded.armed_at, armed_check = excluded.armed_check,
        armed_every = excluded.armed_every, stopped = NULL
    `;
  yield* rememberSeenWake(sql, threadId);
}, quietly(undefined));

export const rememberSeenWake = Effect.fn("WakeMemory.rememberSeenWake")(function* (
  sql: SqlClient.SqlClient,
  threadId: string,
) {
  const stored = yield* readStoredWake(sql, threadId);
  if (stored === undefined) return yield* forgetWake(sql, threadId);
  yield* sql`
      INSERT INTO microcode_wake_memory (thread_id, seen, seen_run_id, seen_resets)
      VALUES (${threadId}, ${fingerprint(stored)}, ${latestRun(sql, threadId)},
        ${resets(sql, threadId)})
      ON CONFLICT (thread_id) DO UPDATE SET seen = excluded.seen,
        seen_run_id = excluded.seen_run_id, seen_resets = excluded.seen_resets, seen_inline = 0
    `;
}, quietly(undefined));

export const forgetWake = (sql: SqlClient.SqlClient, threadId: string) =>
  sql`DELETE FROM microcode_wake_memory WHERE thread_id = ${threadId}`.pipe(
    Effect.asVoid,
    quietly(undefined),
  );

/** Someone other than the thread's agent is about to delete its wake. */
export const rememberStoppedWake = (sql: SqlClient.SqlClient, taskId: string) =>
  sql`
    INSERT INTO microcode_wake_memory (thread_id, stopped)
    SELECT thread_id, title FROM scheduled_tasks
    WHERE task_id = ${taskId} AND thread_id IS NOT NULL AND enabled = 1
    ON CONFLICT (thread_id) DO UPDATE SET stopped = excluded.stopped, seen = NULL,
      seen_run_id = NULL, seen_inline = 0, armed_note = NULL, armed_at = NULL,
      armed_check = NULL, armed_every = NULL
  `.pipe(Effect.asVoid, quietly(undefined));

const block = (text: string) => `\`\`\`\n${text.replaceAll("```", "'''")}\n\`\`\``;

export const describeSchedule = ({ at, check }: WakeSchedule, lead: string) =>
  check === undefined
    ? `${lead} ${at}.`
    : `${lead} ${at}, or sooner when this check, run every ${check.everyMinutes} min, prints something new:\n${block(check.command)}`;

export const WAKE_EDIT_HINT =
  "To change it, call `wake_me` with only the new `at`, `inMinutes` or `check`, or with only `note`; the rest stays. Passing `note` with a time or check replaces the whole wake. `wake_me` with no arguments reads it, and `stop: true` ends it.";

const AGAIN_HINT =
  "To set it again, call `wake_me` with only the next `at` or `inMinutes`; `stop: true` clears it.";

export function describeWake(stored: StoredWake): string {
  const note = wakeNoteLine(stored.wake.note, stored.wake.waitingFor);
  switch (stored.state) {
    case "waiting":
      return [describeSchedule(stored.schedule, "Your wake is set for"), note].join("\n\n");
    case "firing":
      return [
        stored.queued
          ? "Your wake is due, and its message follows this turn."
          : "Your wake has fired, and no next wake is set.",
        describeSchedule(stored.schedule, "It was set for"),
        note,
      ].join("\n\n");
    case "retrying":
      return [
        `Your last wake did not finish. The server tries it again ${stored.nextAt === null ? "shortly" : `at ${stored.nextAt}`}, unless you set another wake or stop this one.`,
        note,
      ].join("\n\n");
    case "paused":
      return [
        "Your wake is paused, usually because its turn was stopped. Nothing will wake you.",
        note,
      ].join("\n\n");
    case "lost":
      return ["Your last wake ended without a next one. Nothing will wake you.", note].join("\n\n");
  }
}

// agy runs a known command found anywhere in a prompt; a word joiner keeps quoted ones inert.
const inert = (text: string) => text.replace(/(?<=^|\s)\/(?=[^\s/]+(?:\s|$))/gu, "/\u2060");

const stillKnown = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  row: MemoryRow,
  seen: string,
  run: Pick<OrchestrationV2Run, "id" | "threadId" | "providerThreadId">,
) {
  if (row.seen !== seen || row.seen_run_id === null || row.seen_run_id === run.id) return false;
  const [known] = yield* sql<{
    readonly status: string;
    readonly provider_thread_id: string | null;
    readonly resets: number;
  }>`
    SELECT status, provider_thread_id, ${resets(sql, run.threadId)} AS resets
    FROM orchestration_v2_projection_runs WHERE run_id = ${row.seen_run_id}
  `.pipe(NodeSqliteClient.readOnly);
  return (
    known !== undefined &&
    known.provider_thread_id === run.providerThreadId &&
    known.resets === row.seen_resets &&
    known.status !== "rolled_back" &&
    (row.seen_inline !== 1 || known.status === "completed")
  );
});

interface WakeTurn {
  readonly run: Pick<OrchestrationV2Run, "id" | "threadId" | "providerThreadId">;
  readonly message: Pick<OrchestrationV2ConversationMessage, "scheduledTaskId">;
  /** This turn starts a new provider session. */
  readonly rebuilt: boolean;
}

/** What a starting turn tells its agent about the thread's wake: only what the agent may not know. */
const wakeTurnContext = Effect.fn("WakeMemory.wakeTurnContext")(function* (
  sql: SqlClient.SqlClient,
  { run, message, rebuilt }: WakeTurn,
) {
  const row = yield* readRow(sql, run.threadId);
  if (row === undefined) return "";
  const stored = storedWake(row);
  let seen: string;
  let text: string;
  if (stored === undefined) {
    if (row.stopped === null) return "";
    seen = STOPPED;
    if (row.seen === STOPPED && row.seen_run_id !== run.id) {
      const told = yield* sql`
          SELECT 1 FROM orchestration_v2_projection_runs
          WHERE run_id = ${row.seen_run_id} AND status = 'completed'
        `.pipe(NodeSqliteClient.readOnly);
      if (told.length > 0) {
        yield* forgetWake(sql, run.threadId);
        return "";
      }
    }
    text = `Your wake "${row.stopped}" was stopped outside this conversation, usually by the user. Nothing will wake you for it.`;
  } else {
    const ownWake = message.scheduledTaskId === threadWakeIdFor(run.threadId);
    if (stored.state !== "waiting" && ownWake) return "";
    if (stored.state === "firing" && !stored.queued) return "";
    seen = fingerprint(stored);
    if (stored.state === "paused" || stored.state === "lost") {
      // Said once: an inactive wake is not worth repeating, nor is one from before this record.
      if (row.seen_inline === null) return "";
      if (row.seen === seen && row.seen_run_id !== run.id) return "";
    } else if (!rebuilt && (yield* stillKnown(sql, row, seen, run))) return "";
    const hint =
      stored.state === "waiting"
        ? WAKE_EDIT_HINT
        : stored.state === "firing"
          ? "Leave its work for that message."
          : AGAIN_HINT;
    text = `${describeWake(stored)}\n\n${hint}`;
  }
  yield* sql`
      INSERT INTO microcode_wake_memory (thread_id, seen, seen_run_id, seen_resets, seen_inline)
      VALUES (${run.threadId}, ${seen}, ${run.id}, ${resets(sql, run.threadId)}, 1)
      ON CONFLICT (thread_id) DO UPDATE SET seen = excluded.seen,
        seen_run_id = excluded.seen_run_id, seen_resets = excluded.seen_resets, seen_inline = 1
    `;
  return `[T3 Code: background on this thread's wake.]\n\n${inert(text)}`;
}, quietly(""));

export const makeWakeTurnContext = Effect.gen(function* () {
  // Optional, as tests of turn start alone have no database.
  const database = yield* Effect.serviceOption(SqlClient.SqlClient);
  const none = (_turn: WakeTurn): Effect.Effect<string> => Effect.succeed("");
  if (Option.isNone(database)) return none;
  const sql = database.value;
  const ready = yield* ensureWakeMemory(sql).pipe(Effect.as(true), quietly(false));
  return ready ? (turn: WakeTurn): Effect.Effect<string> => wakeTurnContext(sql, turn) : none;
});

export const readStoredWakeById = (sql: SqlClient.SqlClient, taskId: string) =>
  readStoredWake(sql, taskId.slice(threadWakeIdFor("").length));
