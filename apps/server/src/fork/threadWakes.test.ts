import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { WakeMeInput } from "@t3tools/contracts/threadWake";
import { wokenNote } from "@t3tools/shared/fork/threadWake";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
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
import * as ServerConfig from "../config.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as RetireAutomations from "./retireAutomations.ts";
import {
  checkDelayMinutes,
  makeThreadWakes,
  retryDelayMinutes,
  threadWakeId,
  WAKE_DROPPED_ERROR,
} from "./threadWakes.ts";

const START = "2026-12-21T09:00:00.000Z";
const threadId = ThreadId.make("thread:waiting");
const projectId = ProjectId.make("project-waiting");
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} as const;

const layerWakesOnly = RetireAutomations.layer.pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-wakes-only-" })),
  Layer.provide(NodeServices.layer),
  Layer.orDie,
);

const withWaitingThread = <A, E>(
  runtimeMode: RuntimeMode,
  test: (tools: {
    readonly printed: (output: string, code?: number) => void;
    readonly checksRun: () => number;
    readonly failTurns: () => void;
    readonly arm: (wake: WakeMeInput) => Effect.Effect<
      {
        readonly status: string;
        readonly wakeAt?: string | undefined;
        readonly message?: string | undefined;
      },
      { readonly message: string }
    >;
    /** Moves the clock, then lets due work and any turn it starts finish. */
    readonly pass: (minutes: number) => Effect.Effect<void>;
    readonly turns: Effect.Effect<ReadonlyArray<string>>;
    /** Sends a user message and returns the prompt the agent got. */
    readonly say: (text: string, freshContext?: boolean) => Effect.Effect<string>;
    readonly compact: Effect.Effect<void>;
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
    let failing = false;
    const adapter = makeCapturingCodexAdapter(captured, { response: "ok", modelSelection });
    yield* sql`
      INSERT INTO projection_projects
        (project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at)
      VALUES (${projectId}, 'Waiting', '/repo', '[]', ${START}, ${START}, NULL)
    `;
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      // Ends with the test, before the harness removes the folder its checkpoints write to.
      const worker = yield* EffectWorker.runDaemon.pipe(Effect.forkScoped);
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
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      let said = 0;
      yield* test({
        service,
        say: (text, freshContext = false) =>
          Effect.gen(function* () {
            const id = `said-${++said}`;
            yield* orchestrator.dispatch({
              type: "message.dispatch",
              commandId: CommandId.make(id),
              messageId: MessageId.make(id),
              threadId,
              text,
              attachments: [],
              createdBy: "user",
              creationSource: "web",
              dispatchMode: { type: "queue_after_active" },
              ...(freshContext ? { freshContext } : {}),
            });
            const { messages } = yield* threads.getProjectThreadRecords(
              { projectId, threadId },
              ["messages"],
              { messageIds: [MessageId.make(id)] },
            );
            yield* threads.waitForThread({
              projectId,
              threadId,
              runId: messages[0]!.runId!,
              timeoutMs: 60_000,
            });
            return (yield* Ref.get(captured)).at(-1)!.text;
          }).pipe(Effect.orDie),
        compact: Effect.gen(function* () {
          const { runs, providerThreads } = yield* threads.getProjectThreadRecords(
            { projectId, threadId },
            ["runs", "providerThreads"],
          );
          const run = runs.at(-1)!;
          yield* events.write({
            events: [
              {
                id: EventId.make("compacted"),
                type: "turn-item.updated",
                threadId,
                runId: run.id,
                occurredAt: createdAt,
                payload: {
                  id: TurnItemId.make("compacted"),
                  threadId,
                  runId: run.id,
                  nodeId: run.rootNodeId,
                  providerThreadId: run.providerThreadId,
                  providerTurnId: null,
                  nativeItemRef: null,
                  parentItemId: null,
                  ordinal: 999_999,
                  status: "completed",
                  title: "Context compacted",
                  startedAt: createdAt,
                  completedAt: createdAt,
                  updatedAt: createdAt,
                  type: "compaction",
                  driver: providerThreads[0]!.driver,
                },
              },
            ],
          });
        }).pipe(Effect.orDie),
        printed: (stdout, code = 0) => void (output = { stdout, code }),
        checksRun: () => checks,
        failTurns: () => void (failing = true),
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
          yield* service.subscribeList().pipe(
            Stream.filter(({ tasks }) => tasks.every((task) => !task.lastRunInProgress)),
            Stream.runHead,
            Effect.orDie,
          );
        }),
        turns: Ref.get(captured).pipe(Effect.map((all) => all.map((turn) => turn.text))),
      }).pipe(Effect.ensuring(Fiber.interrupt(worker)));
    }).pipe(
      Effect.provide(
        makeScheduledTaskServiceLayer(
          {
            sql,
            adapters: [
              {
                ...adapter,
                openSession: (input) =>
                  adapter.openSession(input).pipe(
                    Effect.map((session) => ({
                      ...session,
                      events: session.events.pipe(
                        Stream.map((event) =>
                          failing && event.type === "turn.terminal"
                            ? {
                                ...event,
                                status: "failed" as const,
                                failureItemOrdinal: event.runOrdinal * 100 + 2,
                                failure: {
                                  class: "provider_error" as const,
                                  message: "Overloaded",
                                  code: null,
                                  retryable: false,
                                },
                              }
                            : event,
                        ),
                      ),
                    })),
                  ),
              },
            ],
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
          },
          layerWakesOnly,
        ),
      ),
    );
  }).pipe(Effect.provide(SqlitePersistence.layerMemory));

it.effect("checks without the agent, then wakes it once with what changed", () =>
  withWaitingThread("full-access", ({ arm, checksRun, pass, printed, service, turns }) =>
    Effect.gen(function* () {
      printed("404");
      const watch = { note: "Tell me when the post is back.", check: "status", inMinutes: 600 };
      expect((yield* Effect.flip(arm(watch))).message).toContain("waitingFor");
      yield* arm({ ...watch, waitingFor: "Post is back" });
      for (let check = 0; check < 5; check++) yield* pass(5);
      expect(checksRun()).toBe(6);
      expect(yield* turns).toEqual([]);

      printed("200");
      yield* pass(5);
      const [prompt, ...rest] = yield* turns;
      expect(rest).toEqual([]);
      expect(prompt).toContain("Tell me when the post is back.");
      expect(prompt).toMatch(/404[^]*200/);

      expect(wokenNote({ scheduledTaskId: threadWakeId(threadId), text: prompt! })).toBe(
        "Post is back",
      );

      // The turn ended without a next wake or a stop: the agent is asked once, then the user sees it.
      yield* pass(1);
      expect((yield* turns)[1]).toContain("ended without a next wake");
      const dropped = yield* service.find(threadWakeId(threadId));
      expect(dropped).toMatchObject({ enabled: false, lastRunError: WAKE_DROPPED_ERROR });
      yield* pass(30);
      expect(yield* turns).toHaveLength(2);
      expect(checksRun()).toBe(7);

      // Waking it by hand gives the agent its work, not the reminder again.
      yield* service.runNow({ id: threadWakeId(threadId) });
      yield* pass(0);
      expect((yield* turns)[2]).toContain("The user woke you now.");
      expect((yield* turns)[2]).toContain("Before you finish, call `wake_me`");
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

it.effect("wakes the agent again, later each time, while its turns fail", () =>
  withWaitingThread("full-access", ({ arm, failTurns, pass, service }) =>
    Effect.gen(function* () {
      yield* arm({ note: "Write the half-year report.", at: "2026-12-21T01:30:00-08:00" });
      failTurns();
      yield* pass(30);
      yield* pass(0);
      expect(yield* service.find(threadWakeId(threadId))).toMatchObject({
        enabled: true,
        lastRunStatus: "failed",
        nextRunAt: "2026-12-21T09:35:00.000Z",
      });
      yield* pass(5);
      yield* pass(0);
      const retry = yield* service.find(threadWakeId(threadId));
      expect(retry).toMatchObject({ runCount: 2, nextRunAt: "2026-12-21T09:45:00.000Z" });
      expect(retry!.prompt.match(/Check what is already done/g)).toHaveLength(1);

      yield* arm({ note: "Write the half-year report.", at: "2027-06-01T09:00:00-07:00" });
      const { schedule, nextRunAt } = (yield* service.find(threadWakeId(threadId)))!;
      expect(nextRunAt).toBe("2027-06-01T16:00:00.000Z");
      expect(schedule).toMatchObject({ wake: { note: "Write the half-year report.", quiet: 0 } });
      expect(schedule).not.toHaveProperty("wake.failures");
    }),
  ),
);

it.effect("runs nothing but wakes", () =>
  withWaitingThread("full-access", ({ service }) =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(
        service.upsert({
          title: "Nightly",
          prompt: "Run nightly",
          enabled: true,
          schedule: { type: "interval", everyMs: 60_000 },
          projectId,
          workspaceStrategy: { type: "root" },
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
        }),
      );
      expect(refused.message).toBe(RetireAutomations.AUTOMATIONS_RETIRED_ERROR);
      expect((yield* service.list()).tasks).toEqual([]);
    }),
  ),
);

it("waits longer between failed turns, but never gives up for more than six hours", () => {
  expect([1, 2, 3, 7, 40].map(retryDelayMinutes)).toEqual([5, 10, 20, 320, 360]);
});

it.effect("tells a wake the user stopped from one a restart cut short", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const taskId = threadWakeId(threadId);
    const wakes = makeThreadWakes({
      sql,
      scope: yield* Effect.scope,
      processRunner: Option.none(),
      getThread: () => Effect.succeed(null),
      notifyChanged: Effect.void,
      fail: (message) => message,
    });
    const run = { taskId, threadId, startedAtIso: START, messageId: "message" };
    const pausedBy = Effect.fnUntraced(function* (
      ended: { readonly runId: string; readonly status: string; readonly started: boolean },
      completedAt: string,
    ) {
      yield* sql`DELETE FROM scheduled_tasks`;
      yield* sql`
        INSERT INTO scheduled_tasks
          (task_id, title, prompt, enabled, schedule_json, project_id, thread_id,
           workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode, created_by,
           creation_source, created_at, updated_at, last_run_at, last_run_status, run_count,
           pending_outcome_message_id)
        VALUES (${taskId}, 'Wait', 'Go on', 1,
          ${JSON.stringify({ type: "once", runAt: START, wake: { note: "Wait", quiet: 0 } })},
          ${projectId}, ${threadId}, '{"type":"root"}', ${JSON.stringify(modelSelection)},
          'full-access', 'default', 'agent', 'mcp', ${START}, ${START}, ${START}, 'succeeded', 1,
          'message')
      `;
      yield* wakes.settleUnfinished({ ...run, ...ended, completedAt });
      const [row] = yield* sql<{ enabled: number }>`SELECT enabled FROM scheduled_tasks`;
      return row!.enabled === 0;
    });
    const restart = "2026-12-21T10:00:00.000Z";
    yield* sql`
      INSERT INTO orchestration_command_receipts
        (command_id, aggregate_kind, aggregate_id, accepted_at, result_sequence, status, command_type)
      VALUES ('reconcile', 'thread', ${threadId}, ${restart}, 1, 'accepted',
        'provider-runtime.reconcile')
    `;
    yield* sql`
      INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
      VALUES ('stop', ${threadId}, 'stopped', 1, 'run_interrupt_request', 'completed', ${START}, '{}')
    `;
    const later = "2026-12-21T11:00:00.000Z";
    const unsent = { runId: "unsent", status: "cancelled", started: false };
    expect(yield* pausedBy(unsent, later)).toBe(true);
    expect(yield* pausedBy(unsent, restart)).toBe(false);
    expect(yield* pausedBy({ runId: "stopped", status: "interrupted", started: true }, later)).toBe(
      true,
    );
    expect(yield* pausedBy({ runId: "cut", status: "cancelled", started: true }, restart)).toBe(
      false,
    );
    expect(yield* pausedBy({ runId: "failed", status: "failed", started: true }, later)).toBe(
      false,
    );
  }).pipe(Effect.scoped, Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("reads a wake and changes one part of it, also after it fired", () =>
  withWaitingThread("full-access", ({ arm, checksRun, pass, printed, service, turns }) =>
    Effect.gen(function* () {
      expect(yield* arm({})).toMatchObject({ status: "stopped", message: "No wake is set." });
      printed("404");
      const { wakeAt } = yield* arm({
        waitingFor: "Post is back",
        note: "Watch the post.",
        check: "status",
        inMinutes: 600,
      });
      expect((yield* arm({})).message).toContain("Watch the post.");
      expect(yield* service.find(threadWakeId(threadId))).toMatchObject({
        title: "Post is back",
        schedule: { wake: { waitingFor: "Post is back", note: "Watch the post." } },
      });

      printed("200");
      expect((yield* arm({ note: "Watch the blog post." })).wakeAt).toBe(wakeAt);
      expect(yield* service.find(threadWakeId(threadId))).toMatchObject({
        title: "Post is back",
        schedule: { wake: { waitingFor: "Post is back", note: "Watch the blog post." } },
      });
      expect(checksRun()).toBe(1);
      yield* pass(5);
      const [prompt] = yield* turns;
      expect(prompt).toMatch(/404[^]*200/);
      expect(prompt).toContain(wakeAt);
      expect(prompt).toContain("status");

      yield* arm({ inMinutes: 60 });
      expect(yield* service.find(threadWakeId(threadId))).toMatchObject({
        schedule: { wake: { note: "Watch the blog post.", check: { command: "status" } } },
      });
      yield* arm({ stop: true });
      expect((yield* service.list()).tasks).toEqual([]);
    }),
  ),
);

it.effect("tells a later turn about the wake only when the agent may not know it", () =>
  withWaitingThread("full-access", ({ arm, compact, say, service }) =>
    Effect.gen(function* () {
      expect(yield* say("one")).toBe("one");
      yield* arm({ note: "Send the report.", inMinutes: 600 });
      expect(yield* say("two")).toBe("two");

      yield* compact;
      expect(yield* say("three")).toContain("Send the report.");
      expect(yield* say("four")).toBe("four");
      expect(yield* say("five", true)).toContain("Send the report.");
      expect(yield* say("six")).toBe("six");

      yield* service.delete({ id: threadWakeId(threadId) });
      expect(yield* say("seven")).toContain("was stopped outside this conversation");
      expect(yield* say("eight")).toBe("eight");

      yield* arm({ note: "Send the report.", inMinutes: 600 });
      yield* arm({ stop: true });
      expect(yield* say("nine")).toBe("nine");
    }),
  ),
);
