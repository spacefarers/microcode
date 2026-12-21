import { expect, it } from "@effect/vitest";
import {
  EventId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type RuntimeMode,
  type WakeMeInput,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../../testkit/CapturingCodexAdapter.ts";
import { makeThread } from "../../testkit/PersistenceFixtures.ts";
import { makeScheduledTaskServiceLayer } from "../../testkit/ScheduledTaskHarness.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import { checkDelayMinutes, threadWakeId, WAKE_DROPPED_ERROR } from "./threadWakes.ts";

const START = "2026-12-21T09:00:00.000Z";
const threadId = ThreadId.make("thread:waiting");
const projectId = ProjectId.make("project-waiting");
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} as const;

const withWaitingThread = <A, E>(
  runtimeMode: RuntimeMode,
  test: (tools: {
    readonly printed: (output: string, code?: number) => void;
    readonly checksRun: () => number;
    readonly arm: (
      wake: WakeMeInput,
    ) => Effect.Effect<
      { readonly wakeAt?: string | undefined; readonly message?: string | undefined },
      { readonly message: string }
    >;
    /** Moves the clock, then lets due work and any turn it starts finish. */
    readonly pass: (minutes: number) => Effect.Effect<void>;
    readonly turns: Effect.Effect<ReadonlyArray<string>>;
    readonly service: ScheduledTaskService.ScheduledTaskService["Service"];
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse(START));
    const sql = yield* SqlClient.SqlClient;
    const captured = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const due = new Map<string, Effect.Effect<void>>();
    let output = { stdout: "", code: 0 };
    let checks = 0;
    yield* sql`
      INSERT INTO projection_projects
        (project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at)
      VALUES (${projectId}, 'Waiting', '/repo', '[]', ${START}, ${START}, NULL)
    `;
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const events = yield* EventSink.EventSinkV2;
      const createdAt = DateTime.makeUnsafe(START);
      const thread = makeThread(threadId, createdAt, { projectId, runtimeMode, modelSelection });
      yield* events.write({
        events: [
          {
            id: EventId.make("seed:waiting"),
            type: "thread.created",
            threadId,
            occurredAt: createdAt,
            payload: thread,
          },
        ],
      });
      yield* test({
        service,
        printed: (stdout, code = 0) => void (output = { stdout, code }),
        checksRun: () => checks,
        arm: (wake) => service.armWake!({ thread, wake }),
        pass: Effect.fnUntraced(function* (minutes) {
          yield* TestClock.adjust(`${minutes} minutes`);
          for (const source of ["thread-wakes", "scheduled-tasks"]) {
            yield* due.get(source)!;
            for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow;
            yield* service.subscribeList().pipe(
              Stream.filter(({ tasks }) => tasks.every((task) => task.lastRunStatus !== "running")),
              Stream.runHead,
              Effect.orDie,
            );
          }
          yield* worker.drain().pipe(Effect.orDie);
          yield* service.subscribeList().pipe(
            Stream.filter(({ tasks }) => tasks.every((task) => !task.lastRunInProgress)),
            Stream.runHead,
            Effect.orDie,
          );
        }),
        turns: Ref.get(captured).pipe(Effect.map((all) => all.map((turn) => turn.text))),
      });
    }).pipe(
      Effect.provide(
        makeScheduledTaskServiceLayer({
          sql,
          adapters: [makeCapturingCodexAdapter(captured, { response: "ok", modelSelection })],
          processRunner: {
            run: () =>
              Effect.sync(() => {
                checks++;
                return {
                  ...output,
                  stderr: "",
                  timedOut: false,
                  stdoutTruncated: false,
                  stderrTruncated: false,
                  stdoutInvalidUtf8: false,
                  stderrInvalidUtf8: false,
                } as never;
              }),
          },
          scheduler: {
            register: (name, work) =>
              Effect.context<Effect.Services<typeof work>>().pipe(
                Effect.map((context) => {
                  due.set(name, work.pipe(Effect.provideContext(context), Effect.ignore));
                }),
              ),
          },
        }),
      ),
    );
  }).pipe(Effect.provide(SqlitePersistence.layerMemory));

it.effect("checks without the agent, then wakes it once with what changed", () =>
  withWaitingThread("full-access", ({ arm, checksRun, pass, printed, service, turns }) =>
    Effect.gen(function* () {
      printed("404");
      yield* arm({ note: "Tell me when the post is back.", check: "status", inMinutes: 600 });
      for (let check = 0; check < 5; check++) yield* pass(5);
      expect(checksRun()).toBe(6);
      expect(yield* turns).toEqual([]);

      printed("200");
      yield* pass(5);
      const [prompt, ...rest] = yield* turns;
      expect(rest).toEqual([]);
      expect(prompt).toContain("Tell me when the post is back.");
      expect(prompt).toMatch(/404[^]*200/);

      // The turn ended without a next wake or a stop, which the user must see.
      const dropped = yield* service.find(threadWakeId(threadId));
      expect(dropped).toMatchObject({ enabled: false, lastRunError: WAKE_DROPPED_ERROR });
      yield* pass(600);
      expect(yield* turns).toHaveLength(1);
      expect(checksRun()).toBe(7);
    }),
  ),
);

it.effect("wakes by the deadline when the check never changes", () =>
  withWaitingThread("full-access", ({ arm, pass, turns }) =>
    Effect.gen(function* () {
      yield* arm({ note: "Watch it.", check: "status", inMinutes: 30 });
      yield* pass(29);
      expect(yield* turns).toEqual([]);
      yield* pass(2);
      expect((yield* turns)[0]).toContain("Your check saw no change.");
    }),
  ),
);

it.effect("wakes the agent to fix a check that keeps failing, not for one failure", () =>
  withWaitingThread("full-access", ({ arm, pass, printed, turns }) =>
    Effect.gen(function* () {
      printed("ok");
      yield* arm({ note: "Watch it.", check: "status" });
      printed("", 7);
      yield* pass(5);
      printed("ok");
      yield* pass(5);
      printed("", 7);
      yield* pass(5);
      yield* pass(5);
      expect(yield* turns).toEqual([]);
      yield* pass(5);
      expect((yield* turns)[0]).toContain("failed 3 times");
    }),
  ),
);

it.effect("sleeps longer after each wake that found nothing, and keeps one wake per thread", () =>
  withWaitingThread("full-access", ({ arm, service }) =>
    Effect.gen(function* () {
      yield* arm({ note: "Look again.", inMinutes: 1 });
      const wakes: Array<string | undefined> = [];
      for (let wake = 0; wake < 7; wake++) {
        wakes.push((yield* arm({ note: "Look again.", inMinutes: 1, nothingNew: true })).wakeAt);
      }
      const minutes = wakes.map((at) => (Date.parse(at!) - Date.parse(START)) / 60_000);
      expect(minutes).toEqual([2, 4, 8, 16, 32, 60, 60]);
      expect((yield* arm({ note: "It moved.", inMinutes: 1 })).message).toContain("Look again.");
      const { tasks } = yield* service.list();
      expect(tasks.map((task) => task.title)).toEqual(["It moved."]);
    }),
  ),
);

it.effect("never runs a command for a thread the user keeps on approvals", () =>
  withWaitingThread("approval-required", ({ arm, checksRun, service }) =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(arm({ note: "Watch it.", check: "status" }));
      expect(refused.message).toContain("full access");
      expect(checksRun()).toBe(0);
      expect((yield* service.list()).tasks).toEqual([]);
    }),
  ),
);

it("slows an unchanged check to hourly, and never speeds up a slower one", () => {
  expect([0, 11, 12, 24, 500].map((quiet) => checkDelayMinutes(5, quiet))).toEqual([
    5, 5, 10, 20, 60,
  ]);
  expect(checkDelayMinutes(240, 500)).toBe(240);
});
