import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  type OrchestrationV2Run,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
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
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ServerSettings from "../serverSettings.ts";
import { startReports } from "./bots.ts";
import { closeSecretCards, openSecretCard, sweepSecretCards } from "./botSecretCards.ts";

const START = "2026-12-22T09:00:00.000Z";
const threadId = ThreadId.make("thread:ops-bot");
const projectId = ProjectId.make("project-ops");
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} as const;
const group = { id: "bot-ops", name: "Ops", bot: true } as const;
const VALUE = "hunter2-the-value";

/** A bot conversation in the real event store, whose turns end as soon as they start. */
const withBot = <A, E>(
  test: (tools: {
    readonly engine: Orchestrator.OrchestratorV2["Service"];
    readonly secrets: SecretRequests.SecretRequests["Service"];
    /** What `request_secret` does in the bot's latest turn, and the note it returns. */
    readonly request: (label: string, delivery?: "file") => Effect.Effect<string>;
    readonly close: (label: string) => Effect.Effect<void>;
    readonly answer: (label: string, secret: string | null) => Effect.Effect<void>;
    /** Runs the bot's next queued turn to its end and returns its prompt. */
    readonly runTurn: Effect.Effect<string>;
    /** Someone writes to the bot, and that turn runs to its end. */
    readonly write: (text: string) => Effect.Effect<string>;
    /** The labels every client lists as open. */
    readonly open: Effect.Effect<ReadonlyArray<string>>;
    /** Waits until they list just these. */
    readonly lists: (labels: ReadonlyArray<string>) => Effect.Effect<void>;
    /** What the server said to the bot. */
    readonly told: Queue.Queue<string>;
    /** The regular sweep, as it would run these hours from now. */
    readonly sweepAfter: (hours: number) => Effect.Effect<void>;
    readonly stop: Effect.Effect<void>;
    readonly start: Effect.Effect<void>;
  }) => Effect.Effect<A, E, Scope.Scope | FileSystem.FileSystem | SqlClient.SqlClient>,
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse(START));
    const sql = yield* SqlClient.SqlClient;
    const captured = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    yield* sql`
      INSERT INTO projection_projects
        (project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at)
      VALUES (${projectId}, 'Ops', '/repo', '[]', ${START}, ${START}, NULL)
    `;
    yield* Effect.gen(function* () {
      const events = yield* EventSink.EventSinkV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const engine = yield* Orchestrator.OrchestratorV2;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const secrets = yield* SecretRequests.SecretRequests;
      const createdAt = DateTime.makeUnsafe(START);
      yield* events.write({
        events: [
          {
            id: EventId.make("seed:bot"),
            type: "thread.created",
            threadId,
            occurredAt: createdAt,
            payload: makeThread(threadId, createdAt, { projectId, modelSelection, group }),
          },
        ],
      });
      const ended = yield* Queue.unbounded<OrchestrationV2Run>();
      yield* engine.streamDomainEvents.pipe(
        Stream.runForEach((event) =>
          event.type === "run.updated" && event.payload.status === "completed"
            ? Queue.offer(ended, event.payload)
            : Effect.void,
        ),
        Effect.forkScoped({ startImmediately: true }),
      );
      const told = yield* Queue.unbounded<string>();
      yield* engine.streamDomainEvents.pipe(
        Stream.runForEach((event) =>
          event.type === "message.updated" && event.payload.creationSource === "server"
            ? Queue.offer(told, event.payload.text)
            : Effect.void,
        ),
        Effect.forkScoped({ startImmediately: true }),
      );
      const changes = yield* Queue.unbounded<void>();
      yield* engine.streamDomainEvents.pipe(
        Stream.runForEach((event) =>
          event.type === "thread.tags-updated" ? Queue.offer(changes, undefined) : Effect.void,
        ),
        Effect.forkScoped({ startImmediately: true }),
      );
      const context = yield* Effect.context<Effect.Services<typeof startReports>>();
      let running!: Scope.Closeable;
      const start = Effect.gen(function* () {
        running = yield* Scope.make();
        yield* startReports.pipe(Scope.provide(running));
      }).pipe(Effect.provideContext(context), Effect.orDie);
      yield* start;
      const stop = Effect.suspend(() => Scope.close(running, Exit.void));
      yield* Effect.addFinalizer(() => stop);

      let requests = 0;
      const records = engine
        .getThreadRecords(threadId, ["turnItems"], { turnItemTypes: ["secret_request"] })
        .pipe(Effect.orDie);
      const questions = engine.getThreadShell(threadId).pipe(
        Effect.orDie,
        Effect.map((shell) => shell?.group?.questions ?? []),
      );
      const open = Effect.map(questions, (all) => all.map(({ card, text }) => card?.label ?? text));
      let turn: OrchestrationV2Run | undefined;
      const runTurn = Effect.gen(function* () {
        yield* worker.drain();
        const last = turn?.id;
        do turn = yield* Queue.take(ended);
        while (turn.id === last);
        // What the end of a turn leaves to do goes before the next turn.
        yield* worker.drain();
        return (yield* Ref.get(captured)).at(-1)!.text;
      }).pipe(Effect.orDie);
      yield* test({
        engine,
        secrets,
        told,
        runTurn,
        sweepAfter: Effect.fnUntraced(
          function* (hours) {
            const nowMs = DateTime.toEpochMillis(yield* DateTime.now) + hours * 3_600_000;
            yield* sweepSecretCards(threads, [(yield* engine.getThreadShell(threadId))!], nowMs);
          },
          (effect) => effect.pipe(Effect.provideContext(context), Effect.orDie),
        ),
        stop,
        start,
        request: Effect.fnUntraced(
          function* (label, delivery) {
            const id = TurnItemId.make(`turn-item:secret-request:${++requests}`);
            const result = yield* openSecretCard(
              threads,
              threadId,
              turn!,
              { id, label, delivery },
              threads.dispatch({
                type: "secret_request.record",
                commandId: CommandId.make(`request:${requests}`),
                threadId,
                runId: turn!.id,
                nodeId: turn!.rootNodeId!,
                turnItemId: id,
                label,
                reason: "The nightly export needs it.",
                ...(delivery === undefined ? {} : { delivery }),
                secretStatus: "pending",
                outlivesRun: true,
              }),
            );
            return result.note ?? "";
          },
          (effect) => effect.pipe(Effect.provideContext(context), Effect.orDie),
        ),
        close: Effect.fnUntraced(function* (label) {
          const picked = (yield* questions).filter(({ card }) => card?.label === label);
          yield* closeSecretCards(threads, threadId, picked, "cancelled");
        }, Effect.orDie),
        answer: Effect.fnUntraced(function* (label, secret) {
          yield* TestClock.adjust("1 second");
          const card = (yield* records).turnItems.findLast(
            (item) => item.type === "secret_request" && item.label === label,
          )!;
          yield* secrets.answer({
            threadId,
            turnItemId: card.id,
            answer: secret === null ? { type: "decline" } : { type: "save", secret },
          });
        }, Effect.orDie),
        write: Effect.fnUntraced(function* (text) {
          yield* TestClock.adjust("1 second");
          const now = DateTime.formatIso(yield* DateTime.now);
          yield* engine.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(`wrote:${now}`),
            threadId,
            messageId: MessageId.make(`message:wrote:${now}`),
            text,
            attachments: [],
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "web",
          });
          return yield* runTurn;
        }, Effect.orDie),
        open,
        lists: Effect.fnUntraced(function* (labels) {
          while (JSON.stringify(yield* open) !== JSON.stringify(labels)) yield* Queue.take(changes);
        }),
      }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    }).pipe(
      Effect.provide(
        ServerEnvironment.layer.pipe(
          Layer.provideMerge(ServerSettings.layerTest()),
          Layer.provideMerge(ServerConfig.layerTest("/repo", { prefix: "t3-bot-secret-test-" })),
          Layer.provideMerge(NodeServices.layer),
          Layer.provideMerge(
            makeScheduledTaskServiceLayer({
              sql,
              adapters: [
                makeCapturingCodexAdapter(captured, { response: "Done.", modelSelection }),
              ],
            }),
          ),
        ),
      ),
      Effect.scoped,
    );
  }).pipe(Effect.provide(SqlitePersistence.layerMemory));

it.effect("an open card holds up no turn, and its answer reaches the bot after a restart", () =>
  withBot(({ answer, engine, lists, open, request, runTurn, start, stop, told, write }) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const files = yield* FileSystem.FileSystem;
      yield* write("Run the nightly export.");
      const id = /id (\S+Z)/.exec(yield* request("Vault token", "file"))![1];
      // Asked again in other letters it is the same card, and another secret has its own.
      expect(yield* request("vault token", "file")).toContain(
        "already open (The nightly export needs it.)",
      );
      yield* request("Database password");
      expect(yield* open).toEqual(["Vault token", "Database password"]);
      // No run waits on it, so the thread does not read as stuck on a request.
      expect((yield* engine.getThreadShell(threadId))?.pendingRuntimeRequest).toBeNull();

      const prompt = yield* write("How is it going?");
      expect(prompt).toContain("How is it going?");
      expect(prompt).toContain(`- ${id}: Secret card: Vault token`);

      yield* stop;
      yield* answer("Vault token", VALUE);
      expect(yield* open).toEqual(["Vault token", "Database password"]);
      yield* start;
      const text = yield* Queue.take(told);
      expect(text).toMatch(/^The user saved the secret you asked for, "Vault token"/);
      expect(yield* runTurn).toContain(text);
      const file = /private file: (\S+)/.exec(text)![1]!;
      expect(yield* files.readFileString(file)).toBe(VALUE);
      expect((yield* files.stat(file)).mode & 0o777).toBe(0o600);
      yield* lists(["Database password"]);

      // Another restart says it no second time, and the value is nowhere in the database.
      yield* stop;
      yield* start;
      yield* TestClock.adjust("10 minutes");
      expect(yield* Queue.size(told)).toBe(0);
      const stored = yield* sql<{ readonly found: number }>`
        SELECT (SELECT COUNT(*) FROM orchestration_events WHERE instr(payload_json, ${VALUE})) +
          (SELECT COUNT(*) FROM orchestration_v2_projection_messages
            WHERE instr(payload_json, ${VALUE})) +
          (SELECT COUNT(*) FROM orchestration_v2_projection_turn_items
            WHERE instr(payload_json, ${VALUE})) AS found
      `;
      expect(stored[0]?.found).toBe(0);
    }),
  ),
);

it.effect("the bot hears that a card was declined or ran out, but not that it closed one", () =>
  withBot(({ answer, close, lists, open, request, runTurn, secrets, sweepAfter, told, write }) =>
    Effect.gen(function* () {
      yield* write("Set up the integrations.");
      yield* request("GitHub token");
      yield* answer("GitHub token", null);
      expect(yield* Queue.take(told)).toMatch(/^The user declined to give you .*"GitHub token"/);
      // The bot asks again before it has read that. The user is not asked twice.
      expect(yield* request("GitHub token")).toContain("already answered");
      yield* runTurn;
      yield* lists([]);

      yield* request("Slack token");
      yield* close("Slack token");
      yield* lists([]);
      yield* request("Stripe key");
      yield* sweepAfter(23);
      expect(yield* open).toEqual(["Stripe key"]);
      expect(yield* Queue.size(told)).toBe(0);
      yield* sweepAfter(25);
      expect(yield* Queue.take(told)).toMatch(/^Nobody gave you .*"Stripe key"/);
      yield* lists([]);
      yield* TestClock.adjust("10 minutes");
      expect(yield* Queue.size(told)).toBe(0);

      // A secretRef works once, from a later turn.
      yield* runTurn;
      yield* request("Deploy key");
      yield* answer("Deploy key", VALUE);
      const ref = /secret-ref:[0-9a-f]{32}/.exec(yield* Queue.take(told))![0];
      const use = secrets.consume({ ref: ref as never, projectId });
      expect(yield* use).toBe(VALUE);
      expect((yield* Effect.flip(use)).reason).toBe("ref_unavailable");
    }),
  ),
);
