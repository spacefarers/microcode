import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  type ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts";
import type { ProviderAdapterEvent } from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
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
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import { startReports } from "./bots.ts";
import { reminderPrompt, threadWakeId } from "./threadWakes.ts";

const START = "2026-12-22T09:00:00.000Z";
const primary = ThreadId.make("thread:main");
const botId = ThreadId.make("thread:ops-bot");
const builds = ThreadId.make("thread:builds");
const workerId = ThreadId.make("thread:export");
const projectId = ProjectId.make("project-ops");
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} as const;
const group = { id: "bot-ops", name: "Ops", bot: true } as const;

it.effect("a bot gets the result although the agent forgot to say that it was done", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse(START));
    const sql = yield* SqlClient.SqlClient;
    const captured = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    let response = "";
    const adapter = makeCapturingCodexAdapter(captured, {
      get response() {
        return response;
      },
      modelSelection,
    });
    // Real adapters record what the agent wrote as a message too, which is what a report reads.
    const withMessages: typeof adapter = {
      ...adapter,
      openSession: (input) =>
        adapter.openSession(input).pipe(
          Effect.map((session) => ({
            ...session,
            events: session.events.pipe(
              Stream.flatMap((event): Stream.Stream<ProviderAdapterEvent> => {
                if (event.type !== "turn_item.updated") return Stream.make(event);
                const item = event.turnItem;
                if (item.type !== "assistant_message") return Stream.make(event);
                return Stream.make(
                  {
                    type: "message.updated" as const,
                    driver: event.driver,
                    message: {
                      id: item.messageId,
                      threadId: item.threadId,
                      runId: item.runId,
                      nodeId: item.nodeId,
                      role: "assistant" as const,
                      text: item.text,
                      attachments: [],
                      streaming: false,
                      createdBy: "agent" as const,
                      creationSource: "provider" as const,
                      createdAt: item.updatedAt,
                      updatedAt: item.updatedAt,
                    },
                  },
                  event,
                );
              }),
            ),
          })),
        ),
    };
    yield* sql`
      INSERT INTO projection_projects
        (project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at)
      VALUES (${projectId}, 'Ops', '/repo', '[]', ${START}, ${START}, NULL)
    `;
    yield* Effect.gen(function* () {
      const engine = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const events = yield* EventSink.EventSinkV2;
      const createdAt = DateTime.makeUnsafe(START);
      yield* events.write({
        events: [
          { id: primary, group: { id: "primary", name: "Mini Michael", bot: true as const } },
          { id: botId, group },
          { id: builds, group: { id: "builds", name: "Builds", bot: true as const } },
          { id: workerId, group: { ...group, launched: true as const } },
        ].map((thread) => ({
          id: EventId.make(`seed:${thread.id}`),
          type: "thread.created" as const,
          threadId: thread.id,
          occurredAt: createdAt,
          payload: makeThread(thread.id, createdAt, {
            projectId,
            modelSelection,
            group: thread.group,
          }),
        })),
      });
      const told = yield* Queue.unbounded<string>();
      yield* engine.streamDomainEvents.pipe(
        Stream.runForEach((event) =>
          event.type === "message.updated" &&
          event.threadId === botId &&
          event.payload.creationSource === "server"
            ? Queue.offer(told, event.payload.text)
            : Effect.void,
        ),
        Effect.forkScoped({ startImmediately: true }),
      );
      const returned = yield* Queue.unbounded<{ text: string; topic: string | undefined }>();
      yield* engine.streamDomainEvents.pipe(
        Stream.runForEach((event) =>
          event.type === "message.updated" &&
          event.threadId === primary &&
          event.payload.creationSource === "server"
            ? Queue.offer(returned, {
                text: event.payload.text,
                topic: event.payload.chat?.replyTo,
              })
            : Effect.void,
        ),
        Effect.forkScoped({ startImmediately: true }),
      );
      const ended = yield* Queue.unbounded<string>();
      yield* engine.streamDomainEvents.pipe(
        Stream.runForEach((event) =>
          event.type === "run.updated" &&
          event.threadId === workerId &&
          event.payload.status === "completed"
            ? Queue.offer(ended, event.payload.id)
            : Effect.void,
        ),
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* startReports;

      let sent = 0;
      let last = "";
      const turn = Effect.fnUntraced(function* (
        text: string,
        answer: string,
        from: { readonly senderThreadId: ThreadId } | { readonly scheduledTaskId: ScheduledTaskId },
      ) {
        yield* TestClock.adjust("1 minute");
        response = answer;
        yield* engine.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`send:${++sent}`),
          threadId: workerId,
          messageId: MessageId.make(`message:${sent}`),
          text,
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          createdBy: "agent",
          creationSource: "mcp",
          ...from,
        });
        yield* worker.drain();
        // A run says so again once its checkpoint is saved.
        const previous = last;
        do last = yield* Queue.take(ended);
        while (last === previous);
        yield* worker.drain();
      });
      const wake = { scheduledTaskId: threadWakeId(workerId) };
      // Its row while the server still means to wake the agent.
      yield* sql`
        INSERT INTO scheduled_tasks
          (task_id, title, prompt, enabled, schedule_json, project_id, thread_id,
           workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode, created_by,
           creation_source, created_at, updated_at, last_run_status, run_count)
        VALUES (${wake.scheduledTaskId}, 'Export', 'Go on', 1,
          ${JSON.stringify({ type: "once", runAt: START, wake: { note: "Export", quiet: 0 } })},
          ${projectId}, ${workerId}, '{"type":"root"}', ${JSON.stringify(modelSelection)},
          'full-access', 'default', 'agent', 'mcp', ${START}, ${START}, 'never', 0)
      `;
      yield* turn("Export the orders.", "Started.", { senderThreadId: botId });
      expect(yield* Queue.take(told)).toMatch(/it set a wake[^]*Started\./);
      yield* turn("Your check saw a change.", "RESULT 42", wake);
      yield* turn("How is it going?", "Nearly there.", { senderThreadId: botId });
      expect(yield* Queue.take(told)).toMatch(/it set a wake[^]*Nearly there\./);
      yield* sql`DELETE FROM scheduled_tasks`;
      yield* turn(reminderPrompt("Export"), "", wake);
      expect(yield* Queue.take(told)).toMatch(/ended: completed\.[^]*RESULT 42$/);
      expect(yield* Queue.size(told)).toBe(0);
      // A handoff returns through the same report stream, once, to the bot that asked.
      response = "All five checks passed.";
      const delivered = yield* Queue.unbounded<string>();
      yield* engine.streamDomainEvents.pipe(
        Stream.runForEach((event) =>
          event.type === "run.updated" &&
          event.threadId === builds &&
          event.payload.status === "completed"
            ? Queue.offer(delivered, event.payload.userMessageId)
            : Effect.void,
        ),
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* engine.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("relay:1"),
        threadId: builds,
        senderThreadId: primary,
        messageId: MessageId.make("message:relay"),
        text: "Check the build.",
        attachments: [],
        chat: { relay: true, relayReplyTo: MessageId.make("message:build-request") },
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "mcp",
      });
      yield* worker.drain();
      expect(yield* Queue.take(delivered)).toBe("message:relay");
      yield* worker.drain();
      const result = yield* Queue.take(returned);
      expect(result.text).toContain("All five checks passed.");
      expect(result.topic).toBe("message:build-request");
      expect(yield* Queue.size(returned)).toBe(0);
    }).pipe(
      Effect.provide(
        ServerEnvironment.layer.pipe(
          Layer.provideMerge(ServerSettings.layerTest()),
          Layer.provideMerge(ServerConfig.layerTest("/repo", { prefix: "t3-bots-test-" })),
          Layer.provideMerge(NodeServices.layer),
          Layer.provideMerge(makeScheduledTaskServiceLayer({ sql, adapters: [withMessages] })),
        ),
      ),
      Effect.scoped,
    );
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);
