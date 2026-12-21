import type * as NodeNet from "node:net";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeWS from "@effect/platform-node/NodeWS";
import { it } from "@effect/vitest";
import {
  EnvironmentId,
  EventId,
  MessageId,
  type OrchestrationV2DomainEvent,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Socket from "effect/socket/Socket";
import { expect } from "vite-plus/test";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { descriptorOf } from "../peer/PeerLinks.testkit.ts";
import * as SecretResolverLayer from "../secrets/SecretResolver.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as CloudSpeech from "../speech/CloudSpeech.ts";
import * as LiveCalls from "./LiveCalls.ts";

type Threads = ThreadManagementService.ThreadManagementService["Service"];
type SidebandCommand = Record<string, unknown> & { type: string };

const threadId = ThreadId.make("thread-voice-call");
const runId = RunId.make("run-voice-call");
const thread = { ...liveThreadShell(threadId, { activeRunId: null }), title: "Router retries" };

const layerBase = McpToolkitSupport.makeMcpTestBaseLayer({
  prefix: "t3-live-calls-test-",
  name: "live-calls-test",
  environmentDescriptor: descriptorOf(EnvironmentId.make("environment-live-calls"), "Calls test"),
});

/** OpenAI on loopback: a fetch that creates the session, and the socket the server follows it on. */
const withCall = Effect.fn("test.withCall")(function* (status = 201) {
  const created: Array<{ readonly url: string; readonly body: any }> = [];
  const sent: Array<{ readonly text: string; readonly createdBy: string }> = [];
  const commands = yield* Queue.unbounded<SidebandCommand>();
  const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
  const attached = yield* Queue.unbounded<(event: unknown) => void>();
  const server = yield* Effect.acquireRelease(
    Effect.promise(async () => {
      const listening = new NodeWS.WebSocketServer({ host: "127.0.0.1", port: 0 });
      await new Promise<void>((resolve) => listening.once("listening", () => resolve()));
      return listening;
    }),
    (listening) => Effect.sync(() => listening.close()),
  );
  server.on("connection", (socket) => {
    Queue.offerUnsafe(attached, (event) => socket.send(JSON.stringify(event)));
    socket.on("message", (data) => Queue.offerUnsafe(commands, JSON.parse(String(data))));
  });
  const layerSocket = Layer.effect(
    Socket.WebSocketConstructor,
    Effect.map(
      Socket.WebSocketConstructor,
      (make) => (_url: string, options?: Parameters<typeof make>[1]) =>
        make(`ws://127.0.0.1:${(server.address() as NodeNet.AddressInfo).port}`, options),
    ),
  ).pipe(Layer.provide(NodeSocket.layerWebSocketConstructor));
  const openAi: typeof fetch = async (url, init) => {
    created.push({ url: String(url), body: JSON.parse(await new Response(init?.body).text()) });
    return Response.json(
      { session: { id: "live_1" }, transport: { type: "webrtc", sdp: "answer" } },
      { status },
    );
  };
  const layerCloud = CloudSpeech.layer.pipe(
    Layer.provide(SecretResolverLayer.layer),
    Layer.provide(
      ServerSettings.ServerSettingsService.layerTest({ cloudSpeechCredentials: { openai: "key" } }),
    ),
    Layer.provide(
      Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer, NodeCrypto.layerSecureRandom),
    ),
  );
  const listed = [
    ...Array.from({ length: 25 }, (_, i) => liveThreadShell(ThreadId.make(`newer-${i}`))),
    thread,
  ];
  const layerThreads = Layer.effect(
    ThreadManagementService.ThreadManagementService,
    Effect.map(ThreadManagementService.ThreadManagementService, (real) =>
      ThreadManagementService.ThreadManagementService.of({
        ...real,
        listProjectThreads: () => Effect.succeed(listed),
        getShellSnapshot: (options) =>
          Effect.succeed({
            schemaVersion: 1,
            snapshotSequence: 0,
            archivedThreads: [],
            threads: listed.filter(({ id }) => options?.threadIds?.includes(id)),
          }),
        getThreadShell: (id) => Effect.succeed(id === threadId ? thread : null),
        getThreadRecords: (() =>
          Effect.succeed({
            messages: [{ role: "assistant", text: "Moved the timeout into the router." }],
          })) as unknown as Threads["getThreadRecords"],
        sendToThread: ((input: Parameters<Threads["sendToThread"]>[0]) =>
          Effect.sync(() => {
            sent.push(input);
            return { delivery: "started" };
          })) as unknown as Threads["sendToThread"],
        streamDomainEvents: Stream.fromQueue(events),
      }),
    ),
  );
  // Built into the test's scope: the service ends its calls with its own.
  const services = yield* Layer.build(
    LiveCalls.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          layerSocket,
          layerCloud,
          layerThreads,
          FetchHttpClient.layer,
          NodeCrypto.layerSecureRandom,
        ),
      ),
    ),
  );
  const calls = Context.get(services, LiveCalls.LiveCalls);
  const legacyOffer = { sdp: "offer", threadId };
  const start = (navigation = false) =>
    calls
      .start(navigation ? { sdp: "offer", navigation } : legacyOffer)
      .pipe(Effect.provideService(FetchHttpClient.Fetch, openAi));
  return { start, created, sent, commands, events, attached };
});

const toolCall = (name: string, args: unknown, callId = "call_1") => ({
  type: "response.event",
  event: {
    type: "response.output_item.done",
    item: { type: "function_call", call_id: callId, name, arguments: JSON.stringify(args) },
  },
});

it.layer(layerBase, { excludeTestServices: true })("LiveCalls", (it) => {
  it.effect("sends a spoken request to the thread once and speaks the agent's reply", () =>
    Effect.gen(function* () {
      const call = yield* withCall();
      expect(yield* call.start()).toEqual({ sdp: "answer" });
      const { session } = call.created[0]!.body;
      expect(session.delegation.responses.tools).not.toContainEqual(
        expect.objectContaining({ name: "open_thread" }),
      );
      expect(session.model).toBe("gpt-live-1.2");
      expect(JSON.stringify(session)).not.toContain("Router retries");
      expect(JSON.stringify(session)).not.toContain("Moved the timeout into the router.");
      expect(JSON.stringify(session)).not.toContain(threadId);

      const emit = yield* Queue.take(call.attached);
      const request = toolCall("send_to_thread", { thread_id: threadId, message: "Add a test." });
      emit(request);
      // Attaching replays recent events; the message must not go out twice.
      emit(request);
      const answered = yield* Queue.take(call.commands);
      expect(answered).toMatchObject({
        type: "response.item.create",
        item: { type: "function_call_output", call_id: "call_1" },
      });
      expect((yield* Queue.take(call.commands)).type).toBe("response.create");
      expect(call.sent).toMatchObject([{ text: "Add a test.", createdBy: "user" }]);

      yield* Queue.offer(call.events, {
        id: EventId.make("event-1"),
        type: "run.updated",
        threadId,
        payload: { id: runId, status: "completed", userMessageId: MessageId.make("message-1") },
      } as unknown as OrchestrationV2DomainEvent);
      expect(yield* Queue.take(call.commands)).toMatchObject({
        type: "session.commentary.append",
        delegation_id: null,
        content: expect.stringContaining("Moved the timeout into the router."),
      });
      expect(call.sent).toHaveLength(1);
      emit({ type: "session.closed" });
    }).pipe(Effect.scoped),
  );

  it.effect("finds older threads and leaves navigation replies to the calling device", () =>
    Effect.gen(function* () {
      const call = yield* withCall();
      yield* call.start(true);
      expect(call.created[0]!.body.session.delegation.responses.tools).toContainEqual(
        expect.objectContaining({ name: "open_thread" }),
      );
      const emit = yield* Queue.take(call.attached);
      emit(toolCall("open_thread", { thread_id: threadId }, "client"));
      emit(toolCall("list_threads", { query: "ROUTER", offset: 0 }));
      expect(yield* Queue.take(call.commands)).toMatchObject({
        item: { call_id: "call_1", output: expect.stringContaining("Router retries") },
      });
      expect((yield* Queue.take(call.commands)).type).toBe("response.create");
      emit(toolCall("list_threads", { query: "", offset: 25 }, "page"));
      expect(yield* Queue.take(call.commands)).toMatchObject({
        item: { call_id: "page", output: expect.stringContaining("Router retries") },
      });
      expect(call.sent).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("tells the voice when a tool cannot do what was asked", () =>
    Effect.gen(function* () {
      const call = yield* withCall();
      yield* call.start();
      const emit = yield* Queue.take(call.attached);
      emit(toolCall("send_to_thread", { thread_id: "thread-gone", message: "Hi." }));
      expect(yield* Queue.take(call.commands)).toMatchObject({
        item: { output: expect.stringContaining("No thread has the id thread-gone.") },
      });
      expect(call.sent).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("reports a refused key without opening a call", () =>
    Effect.gen(function* () {
      const call = yield* withCall(401);
      expect(yield* Effect.flip(call.start())).toMatchObject({
        _tag: "CloudSpeechError",
        reason: "rejected-key",
      });
    }).pipe(Effect.scoped),
  );
});
