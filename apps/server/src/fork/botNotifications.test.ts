import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  type BotQuestion,
  CommandId,
  EventId,
  MessageId,
  OrchestrationV2ConversationMessage,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { PAGE_ANSWER_MINUTES } from "@t3tools/contracts";
import { RelayBotPushRequest } from "@t3tools/contracts/relay";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../../testkit/CapturingCodexAdapter.ts";
import { makeThread } from "../../testkit/PersistenceFixtures.ts";
import { makeScheduledTaskServiceLayer } from "../../testkit/ScheduledTaskHarness.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { RELAY_ENVIRONMENT_CREDENTIAL_SECRET, RELAY_URL_SECRET } from "../cloud/config.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { ScheduledTaskWebhookOrigin } from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BotNotifications from "./botNotifications.ts";
import { changeQuestions, startQuestions, without } from "./botQuestions.ts";

const START = "2026-12-22T09:00:00.000Z";
const threadId = ThreadId.make("thread:ops-bot");
const projectId = ProjectId.make("project-ops");
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} as const;
const group = { id: "bot-ops", name: "Ops", bot: true } as const;
const decodePush = Schema.decodeUnknownSync(Schema.fromJsonString(RelayBotPushRequest));
const HOOKS = "https://relay.example.test/v1/hooks/0123456789abcdef";

const encodeMessage = Schema.encodeSync(Schema.fromJsonString(OrchestrationV2ConversationMessage));
const asked = (text: string, now: DateTime.Utc, runId: RunId | null = null) => ({
  id: MessageId.make(`message:asked:${DateTime.formatIso(now)}`),
  threadId,
  runId,
  nodeId: null,
  role: "assistant" as const,
  text,
  attachments: [],
  streaming: false,
  createdBy: "agent" as const,
  creationSource: "provider" as const,
  createdAt: now,
  updatedAt: now,
});

/** A bot conversation in the real event store, with the relay replaced by `pushes`. */
const withBot = <A, E>(
  test: (tools: {
    /** Has the bot end a turn with these words, which the server stamps as a question. */
    readonly ask: (text: string, runId?: RunId) => Effect.Effect<void>;
    /** Has the bot send a question in the replies under one of the person's messages. */
    readonly askUnder: (root: MessageId, text: string) => Effect.Effect<void>;
    /** Which reply threads the person's messages are in, oldest first. */
    readonly places: Effect.Effect<ReadonlyArray<MessageId | undefined>>;
    /** The same, but stored while nothing listened, as around a restart. */
    readonly missed: (text: string) => Effect.Effect<void>;
    /** Files a question under another message that the bot sent before the server started. */
    readonly moveEarlier: (text: string) => Effect.Effect<void>;
    readonly pushes: Queue.Queue<RelayBotPushRequest>;
    readonly turns: Effect.Effect<ReadonlyArray<string>>;
    /** What the server itself said to the bot. */
    readonly told: Queue.Queue<string>;
    /** The page every client reads from the thread, once the server has put it there. */
    readonly page: Effect.Effect<unknown>;
    /** What every client lists as open, each time it changes. `ask` takes its own change. */
    readonly questions: Queue.Queue<ReadonlyArray<string>>;
    /** What the bot does with `close_question`, once it has read an answer. */
    readonly close: (text: string) => Effect.Effect<void>;
    readonly change: (
      next: (open: readonly BotQuestion[]) => readonly BotQuestion[],
    ) => Effect.Effect<void>;
    /** The person writes in the bot's thread, from the app, and the bot's turn runs to its end. */
    readonly write: (text: string) => Effect.Effect<MessageId>;
    readonly bots: () => (typeof BotNotifications.BotNotifications)["Service"];
    /** Stops the service and starts it again on what it saved. */
    readonly restart: Effect.Effect<void>;
  }) => Effect.Effect<A, E, Scope.Scope>,
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse(START));
    const sql = yield* SqlClient.SqlClient;
    const captured = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const pushes = yield* Queue.unbounded<RelayBotPushRequest>();
    const relay: typeof fetch = async (_url, init) => {
      // The relay refuses what its contract does not allow, and nothing would sound.
      Queue.offerUnsafe(pushes, decodePush(await new Response(init?.body).text()));
      return Response.json({ devices: [{ deviceId: "iphone", ok: true, reason: null }] });
    };
    yield* sql`
      INSERT INTO projection_projects
        (project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at)
      VALUES (${projectId}, 'Ops', '/repo', '[]', ${START}, ${START}, NULL)
    `;
    yield* Effect.gen(function* () {
      const events = yield* EventSink.EventSinkV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const engine = yield* Orchestrator.OrchestratorV2;
      const secrets = yield* ServerSecretStore.ServerSecretStore;
      const random = yield* SecureRandom.SecureRandom;
      const createdAt = DateTime.makeUnsafe(START);
      yield* secrets.set(RELAY_URL_SECRET, new TextEncoder().encode("https://relay.example.test"));
      yield* secrets.set(RELAY_ENVIRONMENT_CREDENTIAL_SECRET, new TextEncoder().encode("key"));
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
              group,
            }),
          },
        ],
      });
      let bots!: (typeof BotNotifications.BotNotifications)["Service"];
      let running!: Scope.Closeable;
      const start = Effect.gen(function* () {
        running = yield* Scope.make();
        const built = yield* Layer.buildWithScope(BotNotifications.layer, running);
        bots = Context.get(built, BotNotifications.BotNotifications);
      }).pipe(
        Effect.provideContext(
          yield* Effect.context<Layer.Services<typeof BotNotifications.layer>>(),
        ),
      );
      yield* startQuestions(() => Effect.succeed(true));
      yield* start;
      const questions = yield* Queue.unbounded<ReadonlyArray<string>>();
      const listed = yield* Ref.make<ReadonlyArray<BotQuestion>>([]);
      yield* engine.streamDomainEvents.pipe(
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            if (event.type !== "thread.tags-updated") return;
            const next = event.payload.group?.questions ?? [];
            const before = yield* Ref.getAndSet(listed, next);
            if (JSON.stringify(before) !== JSON.stringify(next))
              yield* Queue.offer(
                questions,
                next.map(({ text }) => text),
              );
          }),
        ),
        Effect.forkScoped({ startImmediately: true }),
      );
      const ended = yield* Queue.unbounded<void>();
      yield* engine.streamDomainEvents.pipe(
        Stream.runForEach((event) =>
          event.type === "run.updated" && event.payload.status === "completed"
            ? Queue.offer(ended, undefined)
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
      yield* Effect.addFinalizer(() => Scope.close(running, Exit.void));
      const change = (next: (open: readonly BotQuestion[]) => readonly BotQuestion[]) =>
        changeQuestions(engine, threadId, next).pipe(
          Effect.provideService(SecureRandom.SecureRandom, random),
          Effect.orDie,
          Effect.asVoid,
        );
      yield* test({
        pushes,
        told,
        bots: () => bots,
        restart: Effect.suspend(() => Scope.close(running, Exit.void)).pipe(
          Effect.andThen(start),
          Effect.orDie,
        ),
        ask: Effect.fnUntraced(function* (text, runId) {
          const now = yield* DateTime.now;
          yield* events.write({
            events: [
              {
                id: EventId.make(`asked:${DateTime.formatIso(now)}`),
                type: "message.updated",
                threadId,
                occurredAt: now,
                payload: asked(text, now, runId),
              },
            ],
          });
          yield* Queue.take(questions);
        }, Effect.orDie),
        missed: Effect.fnUntraced(function* (text) {
          const now = yield* DateTime.now;
          const at = DateTime.formatIso(now);
          const message = asked(text, now);
          yield* sql`
            INSERT INTO orchestration_v2_projection_messages
              (message_id, thread_id, role, streaming, created_at, updated_at, payload_json)
            VALUES (${message.id}, ${threadId}, 'assistant', 0, ${at}, ${at},
              ${encodeMessage(message)})
          `;
        }, Effect.orDie),
        moveEarlier: Effect.fnUntraced(function* (text) {
          const now = yield* DateTime.now;
          yield* events.write({
            events: [
              {
                id: EventId.make(`moved:${DateTime.formatIso(now)}`),
                type: "message.updated",
                threadId,
                occurredAt: now,
                payload: {
                  ...asked(text, DateTime.subtract(createdAt, { hours: 3 })),
                  creationSource: "mcp",
                  chat: { sent: true, replyTo: MessageId.make("message:head") },
                },
              },
            ],
          });
        }, Effect.orDie),
        questions,
        close: (text) => change((open) => without(open, (question) => question.text === text)),
        change,
        askUnder: Effect.fnUntraced(function* (root, text) {
          const at = DateTime.formatIso(yield* DateTime.now);
          yield* engine.dispatch({
            type: "bot-chat.record",
            commandId: CommandId.make(`sent:${at}`),
            threadId,
            messageId: MessageId.make(`message:bot:${at}`),
            change: { type: "post", role: "assistant", text, chat: { sent: true, replyTo: root } },
          });
          yield* Queue.take(questions);
        }, Effect.orDie),
        places: engine.getThreadRecords(threadId, ["messages"]).pipe(
          Effect.orDie,
          Effect.map(({ messages }) =>
            messages.filter(({ role }) => role === "user").map(({ chat }) => chat?.replyTo),
          ),
        ),
        write: Effect.fnUntraced(function* (text) {
          const now = DateTime.formatIso(yield* DateTime.now);
          const messageId = MessageId.make(`message:wrote:${now}`);
          yield* engine.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(`wrote:${now}`),
            threadId,
            messageId,
            text,
            attachments: [],
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();
          yield* Queue.take(ended);
          return messageId;
        }, Effect.orDie),
        page: engine.getThreadShell(threadId).pipe(
          Effect.orDie,
          Effect.map((shell) => shell?.group?.page),
        ),
        turns: worker.drain().pipe(
          Effect.orDie,
          Effect.andThen(Ref.get(captured)),
          Effect.map((all) => all.map((turn) => turn.text)),
        ),
      });
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(ScheduledTaskWebhookOrigin, Effect.succeed({ relayHookBaseUrl: HOOKS })),
          ServerSettings.layerTest(),
          FetchHttpClient.layer,
          ServerEnvironment.layerIdentity,
        ).pipe(
          Layer.provideMerge(ServerConfig.layerTest("/repo", { prefix: "t3-bot-push-test-" })),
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
      Effect.provideService(FetchHttpClient.Fetch, relay),
      Effect.scoped,
    );
  }).pipe(Effect.provide(SqlitePersistence.layerMemory));

const tokenOf = (push: RelayBotPushRequest) =>
  push.data.replyUrl!.slice(`${HOOKS}/bot-reply/`.length);
const tap = (id: string, reply: Record<string, unknown>) => JSON.stringify({ id, ...reply });

it.effect("a question reaches the phone once, and the answer from there reaches the bot", () =>
  withBot(({ ask, bots, close, pushes, restart, turns }) =>
    Effect.gen(function* () {
      yield* ask("Question: Deploy to **production** now?");
      yield* TestClock.adjust("2 minutes");
      const push = yield* Queue.take(pushes);
      expect(push).toMatchObject({
        alert: { title: "Ops", body: "Deploy to production now?" },
        interruptionLevel: "active",
        category: "bot_ask",
        data: { kind: "ask", threadId },
      });

      yield* restart;
      yield* TestClock.adjust("30 minutes");
      expect(yield* Queue.size(pushes)).toBe(0);

      const yes = tap("tap-00000001", { action: "reply", text: "Yes, go" });
      expect(yield* bots().answer(tokenOf(push).toUpperCase(), yes)).toBe("answered");
      expect(yield* bots().answer(tokenOf(push), yes)).toBe("accepted");
      // The phone heard nothing back and tries again.
      expect(yield* bots().answer(tokenOf(push), yes)).toBe("accepted");
      expect(yield* turns).toEqual([
        expect.stringMatching(
          /^My answer to "Deploy to production now\?": Yes, go\n\n<open_questions>/,
        ),
      ]);
      expect(yield* Queue.size(pushes)).toBe(0);
      // The phone cleared it when it answered, and a restart before the bot closes it says no more.
      yield* restart;
      yield* close("Deploy to production now?");
      const late = tap("tap-00000002", { action: "reply", text: "No, wait" });
      expect(yield* bots().answer(tokenOf(push), late)).toBe("answered");

      // The phone cleared its own notification, so this only wakes the app on any other one.
      expect(yield* Queue.take(pushes)).toMatchObject({
        collapseId: push.collapseId,
        alert: null,
        wakeApp: true,
        data: { kind: "answered" },
      });
    }),
  ),
);

it.effect("an answer from the phone goes in the reply thread that asked", () =>
  withBot(({ askUnder, bots, places, pushes, turns, write }) =>
    Effect.gen(function* () {
      const root = yield* write("Ship the release.");
      yield* TestClock.adjust("1 minute");
      yield* askUnder(root, "Question: Which version?");
      yield* TestClock.adjust("2 minutes");
      const push = yield* Queue.take(pushes);
      expect(push.alert?.body).toBe("Which version?");
      const reply = tap("tap-00000003", { action: "reply", text: "2.0" });
      expect(yield* bots().answer(tokenOf(push), reply)).toBe("accepted");
      yield* turns;
      expect(yield* places).toEqual([undefined, root]);
      expect(yield* Queue.size(pushes)).toBe(0);
    }),
  ),
);

it.effect("a secret card reaches the phone once, and nothing typed there can answer it", () =>
  withBot(({ change, pushes }) =>
    Effect.gen(function* () {
      const card = {
        at: START,
        messageId: MessageId.make("turn-item:secret-request:1"),
        text: "Secret card: Vault token",
        card: { label: "Vault token", reason: "The nightly export needs it." },
      };
      yield* change((open) => [...open, card]);
      yield* TestClock.adjust("2 minutes");
      const push = yield* Queue.take(pushes);
      expect(push.alert?.body).toBe(
        "Needs a secret from you: Vault token. Open Microcode to enter it.",
      );
      // A reply from the lock screen would arrive as a message, with the secret in it.
      expect(push.data.replyUrl).toBeUndefined();
      expect(push.category).toBeUndefined();

      yield* change(() => []);
      expect(yield* Queue.take(pushes)).toMatchObject({
        collapseId: push.collapseId,
        data: { kind: "answered" },
      });
    }),
  ),
);

it.effect(
  "an answer to an older question names it, and leaves the page that came after it open",
  () =>
    withBot(({ ask, bots, close, page, pushes, turns }) =>
      Effect.gen(function* () {
        yield* ask("Question: Which logo do you like?");
        yield* TestClock.adjust("2 minutes");
        const logo = yield* Queue.take(pushes);
        yield* bots().page(threadId, "run:outage", {
          question: "Fail over now?",
          why: "Production is down",
          ifNoAnswer: "I fail over",
          answerWithinMinutes: 30,
        });
        expect((yield* Queue.take(pushes)).data.kind).toBe("page");
        yield* TestClock.adjust("30 seconds");
        const blue = tap("tap-00000009", { action: "reply", text: "The blue one" });
        expect(yield* bots().answer(tokenOf(logo), blue)).toBe("accepted");
        expect((yield* turns)[0]).toMatch(
          /^My answer to "Which logo do you like\?": The blue one\n/,
        );
        yield* close("Which logo do you like?");
        const kinds = [(yield* Queue.take(pushes)).data.kind];
        yield* TestClock.adjust("40 seconds");
        kinds.push((yield* Queue.take(pushes)).data.kind);
        expect(kinds).toEqual(["answered", "page"]);
        expect(yield* page).toMatchObject({ question: "Fail over now?" });
      }),
    ),
);

it.effect(
  "a page shows on the thread, takes a choice by number, and tells the bot when ignored",
  () =>
    withBot(({ bots, page, pushes, told, turns }) =>
      Effect.gen(function* () {
        const urgent = {
          question: "Stop the training run?",
          why: "It burns money",
          ifNoAnswer: "I pause it",
          answerWithinMinutes: 30,
          choices: ["Stop it", "Let it run"],
        };
        yield* TestClock.adjust("2 minutes");
        yield* bots().reportPresence({ clientId: "laptop", idleSeconds: 0, locked: false });
        expect(yield* bots().page(threadId, null, urgent)).toMatchObject({ status: "on_computer" });
        expect(yield* page).toMatchObject({ question: urgent.question });
        yield* bots().reportPresence({ clientId: "laptop", idleSeconds: 4, locked: true });
        const push = yield* Queue.take(pushes);
        expect(push).toMatchObject({
          interruptionLevel: "time-sensitive",
          sound: "page.caf",
          category: "bot_page_2",
        });
        expect(push.alert!.body).toContain("2. Let it run");
        yield* TestClock.adjust("1 minute");
        const repeat = yield* Queue.take(pushes);
        expect([repeat.collapseId, tokenOf(repeat)]).toEqual([push.collapseId, tokenOf(push)]);
        const second = tap("tap-00000003", { action: "choice", choice: 2 });
        expect(yield* bots().answer(tokenOf(push), second)).toBe("accepted");
        expect(yield* turns).toEqual(['My answer to "Stop the training run?": Let it run']);
        expect((yield* Queue.take(pushes)).data.kind).toBe("answered");

        yield* TestClock.adjust("1 minute");
        const full = (letter: string) => letter.repeat(300);
        yield* bots().page(threadId, null, {
          question: full("q"),
          why: full("w"),
          ifNoAnswer: "I pause it",
          answerWithinMinutes: PAGE_ANSWER_MINUTES.minimum,
          choices: ["a", "b", "c"].map((letter) => letter.repeat(80)),
        });
        const again = yield* Queue.take(pushes);
        expect(yield* bots().answer(tokenOf(again), tap("tap-00000004", { action: "seen" }))).toBe(
          "accepted",
        );
        yield* TestClock.adjust("6 minutes");
        expect(yield* Queue.take(told)).toMatch(
          /not answered your page[^]*have seen it[^]*I pause it/,
        );
      }),
    ),
);

it.effect(
  "a question stays open, and on the phone, until the bot closes it or the person dismisses it",
  () =>
    withBot(({ ask, bots, close, pushes, questions, told, turns, write }) =>
      Effect.gen(function* () {
        yield* ask("Question: Deploy to **production** now?");
        yield* TestClock.adjust("2 minutes");
        const deploy = yield* Queue.take(pushes);
        yield* write("How is the build going?");
        expect((yield* turns)[0]).toMatch(
          /^How is the build going\?\n\n<open_questions>[^]*Deploy to production/,
        );
        yield* TestClock.adjust("1 minute");
        yield* ask("Result: The build is green.\n\nDelete the old one?");
        yield* close("Delete the old one?");
        expect(yield* Queue.take(questions)).toEqual(["Deploy to production now?"]);

        yield* TestClock.adjust("1 hour");
        expect(yield* Queue.size(pushes)).toBe(0);
        yield* bots().dismissQuestions(threadId, [START]);
        expect(yield* Queue.take(questions)).toEqual([]);
        expect(yield* Queue.take(told)).toMatch(/dismissed your question[^]*Deploy to production/);
        expect(yield* Queue.take(pushes)).toMatchObject({
          collapseId: deploy.collapseId,
          data: { kind: "answered" },
        });
      }),
    ),
);

it.effect(
  "a page answered on the phone leaves its question to the bot, and a restart loses none",
  () =>
    withBot(({ ask, bots, close, missed, pushes, questions, turns }) =>
      Effect.gen(function* () {
        yield* ask("Question: Which logo?");
        yield* TestClock.adjust("1 second");
        yield* bots().page(threadId, null, {
          question: "Fail over now?",
          why: "Production is down",
          ifNoAnswer: "I fail over",
          answerWithinMinutes: 30,
        });
        yield* ask("Question: Fail over now?");
        yield* TestClock.adjust("2 minutes");
        const page = yield* Queue.take(pushes);
        expect(page.data.kind).toBe("page");
        const yes = tap("tap-00000005", { action: "reply", text: "Yes" });
        expect(yield* bots().answer(tokenOf(page), yes)).toBe("accepted");
        expect((yield* turns)[0]).toMatch(/": Yes[^]*Which logo\?[^]*Fail over now\?/);
        yield* close("Fail over now?");
        expect(yield* Queue.take(questions)).toEqual(["Which logo?"]);

        yield* missed("Status: still working.");
        yield* TestClock.adjust("1 second");
        yield* missed("Question: Pay the bill?");
        yield* TestClock.adjust("5 minutes");
        expect(yield* Queue.take(questions)).toEqual(["Which logo?", "Pay the bill?"]);
      }),
    ),
);

it.effect("dismissing the question a page stands for silences the page", () =>
  withBot(({ ask, bots, page, pushes, questions }) =>
    Effect.gen(function* () {
      yield* TestClock.adjust("2 minutes");
      const runId = RunId.make("run:outage");
      yield* bots().page(threadId, runId, {
        question: "Fail over now?",
        why: "Production is down",
        ifNoAnswer: "I fail over",
        answerWithinMinutes: 30,
      });
      expect((yield* Queue.take(pushes)).data.kind).toBe("page");
      yield* TestClock.adjust("1 second");
      const at = DateTime.formatIso(yield* DateTime.now);
      yield* ask("Question: Shall I fail over to the other region?", runId);
      yield* bots().dismissQuestions(threadId, [at]);
      expect(yield* Queue.take(questions)).toEqual([]);
      expect((yield* Queue.take(pushes)).data.kind).toBe("answered");
      yield* TestClock.adjust("40 minutes");
      expect(yield* page).toBeUndefined();
      expect(yield* Queue.size(pushes)).toBe(0);
    }),
  ),
);

it.effect("a closed question stays closed when a bridge files it elsewhere after a restart", () =>
  withBot(({ ask, change, moveEarlier }) =>
    Effect.gen(function* () {
      yield* moveEarlier("Question: Merge the old one?");
      yield* ask("Question: Merge the new one?");
      let open: ReadonlyArray<string> = [];
      yield* change((questions) => {
        open = questions.map(({ text }) => text);
        return questions;
      });
      expect(open).toEqual(["Merge the new one?"]);
    }),
  ),
);
