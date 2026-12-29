import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { makeScheduledTaskServiceLayer } from "../../testkit/ScheduledTaskHarness.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as RetireAutomations from "./retireAutomations.ts";

const RETIRED = "2026-12-24T09:00:00.000Z";
const BEFORE = "2026-12-20T09:00:00.000Z";
const JUST_BEFORE = "2026-12-24T08:00:00.000Z";
const AFTER = "2026-12-25T09:00:00.000Z";
const LATER = "2026-12-26T09:00:00.000Z";

const layerWakesOnly = RetireAutomations.layer.pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-wakes-only-" })),
  Layer.provide(NodeServices.layer),
  Layer.orDie,
);

const addThread = Effect.fnUntraced(function* (id: string, createdAt: string, parent?: string) {
  const sql = yield* SqlClient.SqlClient;
  const forkedFrom = parent === undefined ? null : { type: "run", threadId: parent, runId: "run" };
  yield* sql`
    INSERT INTO orchestration_v2_projection_threads
      (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
       created_at, updated_at, payload_json)
    VALUES (${id}, 'project', ${id}, 'codex', 'full-access', 'default', ${createdAt}, ${createdAt},
      ${JSON.stringify({ id, forkedFrom })})
  `;
});

const compact = Effect.fnUntraced(function* (threadId: string, at: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO orchestration_v2_projection_turn_items
      (turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json)
    VALUES (${`${threadId}:${at}`}, ${threadId}, 1, 'compaction', 'completed', ${at}, '{}')
  `;
});

it.effect("a conversation keeps its scheduling tools until it is compacted", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse(RETIRED));
    const keeps = yield* RetireAutomations.makeKeepsScheduling;
    const kept = (ids: ReadonlyArray<string>) =>
      Effect.filter(ids, (id) => keeps(ThreadId.make(id)));
    yield* addThread("old", BEFORE);
    yield* addThread("compacted before", BEFORE);
    yield* compact("compacted before", BEFORE);
    yield* addThread("new", AFTER);
    yield* addThread("side chat", AFTER, "old");
    const ids = ["old", "compacted before", "new", "side chat"];
    expect(yield* kept(ids)).toEqual(["old", "compacted before", "side chat"]);

    // Its side chat already started from the older text, so only its own compaction counts.
    yield* compact("old", LATER);
    expect(yield* kept(ids)).toEqual(["compacted before", "side chat"]);

    // A restart later must not count as another retirement.
    yield* TestClock.setTime(Date.parse(LATER));
    const restarted = yield* RetireAutomations.makeKeepsScheduling;
    expect(yield* restarted(ThreadId.make("new"))).toBe(false);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        SqlitePersistence.layerMemory,
        ServerConfig.layerTest(process.cwd(), { prefix: "t3-retire-automations-" }),
      ).pipe(Layer.provideMerge(NodeServices.layer)),
    ),
  ),
);

it.effect("pauses saved tasks before they can run, and leaves an agent's wake alone", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse(RETIRED));
    const sql = yield* SqlClient.SqlClient;
    for (const id of ["scheduled-task:weekly", "thread-wake:thread:waiting"]) {
      yield* sql`
        INSERT INTO scheduled_tasks
          (task_id, title, prompt, enabled, schedule_json, project_id, workspace_strategy_json,
           model_selection_json, runtime_mode, interaction_mode, created_by, creation_source,
           created_at, updated_at, next_run_at, last_run_status, run_count)
        VALUES (${id}, ${id}, 'Go on', 1, ${JSON.stringify({ type: "once", runAt: AFTER })},
          'project', '{"type":"root"}', '{"instanceId":"codex","model":"gpt-5.4"}', 'full-access',
          'default', 'agent', 'mcp', ${BEFORE}, ${BEFORE}, ${AFTER}, 'never', 0)
      `;
    }
    // An older version gave up here, or the user stopped it, so an upgrade must not start it again.
    // The other one was still at work when the upgrade cut it short.
    for (const [id, lastRun] of [
      ["thread-wake:stopped", BEFORE],
      ["thread-wake:cut", JUST_BEFORE],
    ]) {
      yield* sql`
        INSERT INTO scheduled_tasks
          (task_id, title, prompt, enabled, schedule_json, project_id, workspace_strategy_json,
           model_selection_json, runtime_mode, interaction_mode, created_by, creation_source,
           created_at, updated_at, next_run_at, last_run_at, last_run_status, run_count)
        VALUES (${id}, 'Stopped', 'Go on', 1,
          ${JSON.stringify({ type: "once", runAt: BEFORE, wake: { note: "Go on", quiet: 0 } })},
          'project', '{"type":"root"}', '{"instanceId":"codex","model":"gpt-5.4"}', 'full-access',
          'default', 'agent', 'mcp', ${BEFORE}, ${BEFORE}, NULL, ${lastRun}, 'failed', 1)
      `;
    }
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const { tasks } = yield* service.list();
      expect(tasks.map(({ id, enabled, nextRunAt }) => [id, enabled, nextRunAt])).toEqual([
        ["scheduled-task:weekly", false, null],
        ["thread-wake:cut", true, null],
        ["thread-wake:stopped", false, null],
        ["thread-wake:thread:waiting", true, AFTER],
      ]);
      const [weekly] = tasks;
      for (const act of [
        service.runNow({ id: weekly!.id }),
        service.setEnabled({ id: weekly!.id, enabled: true }),
      ]) {
        const refused = yield* Effect.flip(act);
        expect(refused.message).toBe(RetireAutomations.AUTOMATIONS_RETIRED_ERROR);
      }
    }).pipe(Effect.provide(makeScheduledTaskServiceLayer({ sql }, layerWakesOnly)));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);
