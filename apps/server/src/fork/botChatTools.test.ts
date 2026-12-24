import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  type BotMirrorInput,
  CommandId,
  EventId,
  type MessageId,
  type OrchestrationV2ConversationMessage,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { botChat } from "@t3tools/shared/fork/botChat";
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
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ServerConfig from "../config.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { mirror } from "./botChatTools.ts";

const START = "2026-12-22T09:00:00.000Z";
const threadId = ThreadId.make("thread:ops-bot");
const projectId = ProjectId.make("project-ops");
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} as const;

/** A bot conversation in the real event store. Its turns run only when `turns` lets them. */
const withBot = <A, E, R>(
  test: (tools: {
    readonly bring: (
      outside: string,
      message: string,
      more: Partial<BotMirrorInput>,
    ) => Effect.Effect<MessageId, never, Effect.Services<ReturnType<typeof mirror>>>;
    /** Lets every waiting turn run, and says what the agent has been given so far. */
    readonly turns: Effect.Effect<ReadonlyArray<string>>;
    readonly message: (
      id: MessageId,
    ) => Effect.Effect<OrchestrationV2ConversationMessage | undefined>;
    /** The turn a message is shown in. */
    readonly runOf: (id: MessageId) => Effect.Effect<string | null | undefined>;
    /** What the person sees in the conversation itself. */
    readonly heads: Effect.Effect<ReadonlyArray<string>>;
    readonly cancelQueued: Effect.Effect<void>;
  }) => Effect.Effect<A, E, R>,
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
      const createdAt = DateTime.makeUnsafe(START);
      yield* events.write({
        events: [
          {
            id: EventId.make("seed:bot"),
            type: "thread.created",
            threadId,
            occurredAt: createdAt,
            payload: makeThread(threadId, createdAt, {
              projectId,
              modelSelection,
              group: { id: "bot-ops", name: "Ops", bot: true },
            }),
          },
        ],
      });
      const changed = yield* Queue.unbounded<void>();
      yield* engine.streamDomainEvents.pipe(
        Stream.runForEach((event) =>
          event.type === "run.updated" ? Queue.offer(changed, undefined) : Effect.void,
        ),
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* test({
        bring: Effect.fnUntraced(function* (outsideThread, outsideMessage, more) {
          yield* TestClock.adjust("1 minute");
          const { messageId } = yield* mirror({
            threadId,
            op: "upsert",
            bridge: "test",
            app: "Chat",
            outsideThread,
            outsideMessage,
            ...more,
          });
          return messageId;
        }, Effect.orDie),
        turns: Effect.gen(function* () {
          while (true) {
            yield* worker.drain();
            const { runs } = yield* engine.getThreadRecords(threadId, ["runs"]);
            if (runs.every(({ completedAt }) => completedAt !== null)) break;
            // A turn that ends makes the next one ready to start.
            yield* Queue.take(changed);
          }
          return (yield* Ref.get(captured)).map(({ text }) => text);
        }).pipe(Effect.orDie),
        message: (id) =>
          engine.getThreadRecords(threadId, ["messages"], { messageIds: [id] }).pipe(
            Effect.map(({ messages }) => messages[0]),
            Effect.orDie,
          ),
        runOf: (id) =>
          engine.getThreadRecords(threadId, ["turnItems"]).pipe(
            Effect.map(
              ({ turnItems }) =>
                turnItems.find((item) => "messageId" in item && item.messageId === id)?.runId,
            ),
            Effect.orDie,
          ),
        heads: engine.getThreadRecords(threadId, ["turnItems"]).pipe(
          Effect.map(({ turnItems }) =>
            botChat(
              turnItems.map((item) => ({ item })),
              () => true,
            ).main.flatMap(({ item }) => ("messageId" in item ? [item.messageId] : [])),
          ),
          Effect.orDie,
        ),
        cancelQueued: Effect.gen(function* () {
          const { runs } = yield* engine.getThreadRecords(threadId, ["runs"]);
          for (const { id, status } of runs)
            if (status === "queued")
              yield* engine.dispatch({
                type: "queued-run.cancel",
                commandId: CommandId.make(`cancel:${id}`),
                threadId,
                runId: id,
              });
        }).pipe(Effect.orDie),
      });
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          DocumentText.layer.pipe(
            Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-bot-chat-" })),
            Layer.provideMerge(NodeServices.layer),
          ),
          makeScheduledTaskServiceLayer({
            sql,
            adapters: [makeCapturingCodexAdapter(captured, { response: "Done.", modelSelection })],
          }),
        ),
      ),
      Effect.scoped,
    );
  }).pipe(Effect.provide(SqlitePersistence.layerMemory));

const direct = { conversation: "direct", author: "owner", deliver: true } as const;

it.effect("messages with the same id in two outside chats stay two messages", () =>
  withBot(({ bring, message, turns }) =>
    Effect.gen(function* () {
      const a = yield* bring("a", "5", { ...direct, text: "hello from A" });
      const b = yield* bring("b", "5", { ...direct, text: "hello from B" });
      expect((yield* message(a))?.text).toBe("hello from A");
      expect((yield* message(b))?.text).toBe("hello from B");
      expect(yield* turns).toEqual([
        expect.stringContaining("hello from A"),
        expect.stringContaining("hello from B"),
      ]);
    }),
  ),
);

it.effect("an edit reaches the bot before it reads the message, and its header stays whole", () =>
  withBot(({ bring, turns }) =>
    Effect.gen(function* () {
      yield* bring("a", "1", { ...direct, text: "first" });
      const agentText = "Message from Jason in #general:\non";
      yield* bring("a", "2", { ...direct, text: "on", agentText });
      yield* bring("a", "2", { ...direct, text: "off" });
      // Written here and waiting, then named by the bridge and edited outside.
      const described = yield* bring("a", "3", { ...direct, text: "now" });
      yield* bring("b", "4", { ...direct, text: "now", existingMessageId: described });
      yield* bring("b", "4", { ...direct, text: "later" });
      expect((yield* turns).slice(1)).toEqual([
        expect.stringContaining("Message from Jason in #general:\noff"),
        expect.stringContaining("later"),
      ]);
    }),
  ),
);

it.effect("an answer from outside goes under the message the bot has read", () =>
  withBot(({ bring, message, turns }) =>
    Effect.gen(function* () {
      const read = yield* bring("a", "1", { ...direct, text: "one" });
      yield* turns;
      yield* bring("a", "2", { ...direct, text: "two" });
      yield* bring("a", "3", { ...direct, text: "three" });
      const answer = yield* bring("a", "4", { ...direct, author: "bot", text: "to one" });
      expect((yield* message(answer))?.chat?.replyTo).toBe(read);
    }),
  ),
);

it.effect("a thread whose first message was taken back in the queue keeps its place", () =>
  withBot(({ bring, heads, turns, cancelQueued }) =>
    Effect.gen(function* () {
      const group = { author: "owner", deliver: true } as const;
      yield* bring("busy", "0", { ...group, text: "work" });
      const deleted = yield* bring("a", "1", { ...group, text: "oops" });
      yield* bring("a", "1", { op: "delete" });
      const cancelled = yield* bring("b", "1", { ...group, text: "never mind" });
      yield* cancelQueued;
      yield* bring("a", "2", { ...group, text: "what I meant" });
      yield* bring("b", "2", { ...group, text: "or do" });
      const given = yield* turns;
      expect(given.some((text) => /oops|never mind/.test(text))).toBe(false);
      expect(yield* heads).toEqual(expect.arrayContaining([deleted, cancelled]));
    }),
  ),
);

it.effect(
  "an old message joins the turn of its time, and the thread's first message leads it",
  () =>
    withBot(({ bring, heads, runOf, message, turns }) =>
      Effect.gen(function* () {
        const reply = yield* bring("a", "2", {
          author: "owner",
          deliver: true,
          text: "and today?",
        });
        yield* turns;
        const other = yield* bring("b", "1", { author: "owner", deliver: true, text: "else" });
        yield* turns;
        const answer = yield* bring("a", "3", {
          author: "bot",
          text: "Today too.",
          at: "2026-12-22T09:01:30.000Z",
          read: true,
        });
        expect(yield* runOf(answer)).toBe(yield* runOf(reply));
        expect(yield* runOf(answer)).not.toBe(yield* runOf(other));
        const head = yield* bring("a", "1", {
          author: "person",
          authorName: "Dana",
          text: "The build is slow.",
          at: "2026-12-22T08:00:00.000Z",
          head: true,
        });
        expect((yield* message(reply))?.chat?.replyTo).toBe(head);
        expect((yield* message(answer))?.chat).toMatchObject({ replyTo: head, read: true });
        expect(yield* heads).not.toContain(reply);
      }),
    ),
);
