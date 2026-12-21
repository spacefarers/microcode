// microcode: voice calls. The client's audio goes straight to OpenAI over WebRTC; this server creates
// the session, so the key stays here, and follows it on a second connection that carries no audio.
// GPT-Live talks, a small backend model picks tools, the tools below run here, and the coding
// agents do the work in their threads as they would for a typed message.
import {
  CloudSpeechError,
  CommandId,
  MessageId,
  type OrchestrationV2ThreadShell,
  type RunId,
  type ServerSettingsError,
  ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import * as Socket from "effect/socket/Socket";

import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as CloudSpeech from "../speech/CloudSpeech.ts";
import { BACKEND_INSTRUCTIONS, CALL_TOOLS, VOICE_INSTRUCTIONS } from "./liveCallPrompt.ts";

const LIVE_SESSIONS_PATH = "api.openai.com/v1/live/sessions";
const VOICE_MODEL = "gpt-live-1.2";
const BACKEND_MODEL = "gpt-6-luna";
const VOICE = "marin";
// OpenAI takes 500 tokens per update.
const MAX_UPDATE_CHARS = 1_500;
const MAX_MESSAGE_CHARS = 3_000;
const LISTED_THREADS = 25;
const READ_MESSAGES = 6;
/** A forgotten call is billed by the minute, so one with nobody talking and nothing running ends. */
const IDLE_LIMIT_MS = 5 * 60_000;

const LiveEvent = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.String,
    delta: Schema.optionalKey(Schema.String),
    event: Schema.optionalKey(
      Schema.Struct({
        type: Schema.String,
        item: Schema.optionalKey(
          Schema.Struct({
            type: Schema.String,
            call_id: Schema.optionalKey(Schema.String),
            name: Schema.optionalKey(Schema.String),
            arguments: Schema.optionalKey(Schema.String),
          }),
        ),
      }),
    ),
  }),
);
const decodeEvent = Schema.decodeUnknownEffect(LiveEvent);
const CreatedSession = Schema.Struct({
  session: Schema.Struct({ id: Schema.String }),
  transport: Schema.Struct({ sdp: Schema.String }),
});
const ToolCall = Schema.Union([
  Schema.Struct({ name: Schema.Literal("list_threads") }),
  Schema.Struct({ name: Schema.Literals(["read_thread", "stop_thread"]), thread_id: ThreadId }),
  Schema.Struct({
    name: Schema.Literal("send_to_thread"),
    thread_id: ThreadId,
    message: Schema.NonEmptyString,
  }),
  Schema.Struct({
    name: Schema.Literal("start_thread"),
    like_thread_id: ThreadId,
    message: Schema.NonEmptyString,
  }),
]);
const encodeOutput = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeToolCall = Schema.decodeUnknownEffect(ToolCall);
const decodeArguments = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

/** What the backend model is told when a tool cannot do what it asked. */
class CallToolError extends Schema.TaggedError<CallToolError>()("CallToolError", {
  problem: Schema.String,
}) {
  override get message() {
    return this.problem;
  }
}

export class LiveCalls extends Context.Service<
  LiveCalls,
  {
    /** Answers a client's WebRTC offer and follows the call until it ends. */
    readonly start: (input: {
      readonly sdp: string;
      readonly threadId?: ThreadId | undefined;
    }) => Effect.Effect<{ readonly sdp: string }, CloudSpeechError | ServerSettingsError>;
  }
>()("t3/fork/LiveCalls") {}

const clip = (text: string, limit: number) =>
  text.length <= limit ? text : `${text.slice(0, limit)}… [cut off; the rest is on screen]`;

const isWaiting = (thread: OrchestrationV2ThreadShell) => thread.pendingRuntimeRequest !== null;
const describeStatus = (thread: OrchestrationV2ThreadShell) =>
  isWaiting(thread)
    ? "waiting for the user's answer or approval in the app"
    : thread.activeRunId !== null
      ? "working"
      : thread.status;

export const layer = Layer.effect(
  LiveCalls,
  Effect.gen(function* () {
    const cloud = yield* CloudSpeech.CloudSpeech;
    const http = yield* HttpClient.HttpClient;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const launcher = yield* ThreadLaunchService.ThreadLaunchService;
    const projectService = yield* ProjectService.ProjectService;
    const random = yield* SecureRandom.SecureRandom;
    const webSocketConstructor = yield* Socket.WebSocketConstructor;
    const serviceScope = yield* Effect.scope;

    const commandId = random.uuidV4().pipe(Effect.map((id) => CommandId.make(`voice-call:${id}`)));

    const requireThread = Effect.fn("LiveCalls.requireThread")(function* (threadId: ThreadId) {
      const thread = yield* threads.getThreadShell(threadId);
      if (thread === null || thread.deletedAt !== null)
        return yield* new CallToolError({ problem: `No thread has the id ${threadId}.` });
      return thread;
    });

    const recentMessages = Effect.fn("LiveCalls.recentMessages")(function* (
      threadId: ThreadId,
      limit: number,
    ) {
      const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
        messageRoles: ["user", "assistant"],
        recentMessageLimit: limit,
      });
      return messages
        .filter((message) => message.text.trim() !== "")
        .map(({ role, text }) => ({ role, text: clip(text, MAX_MESSAGE_CHARS) }));
    });

    const listThreads = Effect.fn("LiveCalls.listThreads")(function* () {
      const listed = yield* threads.listProjectThreads({ includeSubagents: false });
      const recent = listed
        .toSorted(
          (left, right) =>
            DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt),
        )
        .slice(0, LISTED_THREADS);
      const shells = yield* threads.getShellSnapshot({
        location: "active",
        threadIds: recent.map(({ id }) => id),
      });
      const projects = new Map(
        (yield* projectService.listShells()).map(({ id, title }) => [id, title]),
      );
      return shells.threads.map((thread) => ({
        thread_id: thread.id,
        title: thread.title,
        project: projects.get(thread.projectId),
        status: describeStatus(thread),
        last_message: thread.latestVisibleMessage?.text.slice(0, 200),
      }));
    });

    const runTool = Effect.fn("LiveCalls.runTool")(function* (
      call: typeof ToolCall.Type,
      follow: (threadId: ThreadId) => void,
    ) {
      switch (call.name) {
        case "list_threads":
          return yield* listThreads();
        case "read_thread": {
          const thread = yield* requireThread(call.thread_id);
          return {
            title: thread.title,
            status: describeStatus(thread),
            messages: yield* recentMessages(thread.id, READ_MESSAGES),
          };
        }
        case "send_to_thread": {
          const thread = yield* requireThread(call.thread_id);
          follow(thread.id);
          const sent = yield* threads.sendToThread({
            projectId: thread.projectId,
            commandId: yield* commandId,
            threadId: thread.id,
            messageId: MessageId.make(yield* random.uuidV4()),
            text: call.message,
            attachments: [],
            mode: "auto",
            createdBy: "user",
            creationSource: "server",
          });
          return { sent: true, delivery: sent.delivery, title: thread.title };
        }
        case "stop_thread": {
          const thread = yield* requireThread(call.thread_id);
          const stopped = yield* threads.interruptThread({
            projectId: thread.projectId,
            commandId: yield* commandId,
            threadId: thread.id,
            reason: "Stopped by the user on a voice call.",
          });
          return { stopped: stopped.type === "interrupt_requested", title: thread.title };
        }
        case "start_thread": {
          const like = yield* requireThread(call.like_thread_id);
          const launched = yield* launcher.launch({
            commandId: yield* commandId,
            projectId: like.projectId,
            title: call.message.slice(0, 80),
            generateTitle: true,
            modelSelection: like.modelSelection,
            runtimeMode: like.runtimeMode,
            interactionMode: like.interactionMode,
            workspaceStrategy: { type: "root" },
            initialMessage: { text: call.message, attachments: [] },
            createdBy: "user",
            creationSource: "server",
          });
          follow(launched.threadId);
          return { started: true, thread_id: launched.threadId };
        }
      }
    });

    const callContext = Effect.fn("LiveCalls.callContext")(function* (threadId?: ThreadId) {
      if (threadId === undefined)
        return "The user started this call without opening a thread. Greet them in a few words and ask what they need, then listen.";
      const thread = yield* requireThread(threadId);
      const messages = yield* recentMessages(threadId, 2);
      return [
        `The call is about the thread "${thread.title}" (thread_id ${threadId}), now ${describeStatus(thread)}.`,
        ...messages.map(({ role, text }) => `Latest ${role} message:\n${text}`),
        "Greet the user in a few words that show you know the thread, then listen.",
      ].join("\n\n");
    });

    const follow = Effect.fn("LiveCalls.follow")(function* (
      sessionId: string,
      key: string,
      threadId: ThreadId | undefined,
    ) {
      const socket = yield* Socket.makeWebSocket(
        `wss://${LIVE_SESSIONS_PATH}/${encodeURIComponent(sessionId)}/attach`,
        { openTimeout: "5 seconds", headers: { authorization: `Bearer ${key}` } },
      ).pipe(Effect.provideService(Socket.WebSocketConstructor, webSocketConstructor));
      const writer = yield* socket.writer;
      const { pull } = yield* socket.reader;
      const send = (event: Record<string, unknown>) => writer.write(JSON.stringify(event));
      // A server that stops takes its tools with it, so the call must not outlive it.
      yield* Effect.addFinalizer(() =>
        send({ type: "session.close" }).pipe(Effect.timeout("1 second"), Effect.ignore),
      );
      const followed = new Set<ThreadId>(threadId === undefined ? [] : [threadId]);
      const announced = new Set<string>();
      const handledCalls = new Set<string>();
      let lastHeard = yield* Clock.currentTimeMillis;

      const say = (content: string) =>
        send({
          type: "session.commentary.append",
          delegation_id: null,
          content: content.slice(0, MAX_UPDATE_CHARS),
        });

      const announceRun = Effect.fn("LiveCalls.announceRun")(function* (
        finished: ThreadId,
        runId: RunId,
        status: string,
      ) {
        const thread = yield* requireThread(finished);
        const { messages } = yield* threads.getThreadRecords(finished, ["messages"], {
          messageRoles: ["assistant"],
          messageRunIds: [runId],
        });
        const reply = messages.findLast((message) => message.text.trim() !== "")?.text;
        yield* say(
          `The agent in "${thread.title}" ${status === "completed" ? "finished" : `stopped: ${status}`}. ${reply ? `Its reply: ${reply}` : "It left no reply."}`,
        );
      });

      const announcements = threads.streamDomainEvents.pipe(
        Stream.filter((event) => followed.has(event.threadId)),
        Stream.runForEach((event) => {
          if (event.type === "run.updated") {
            const { id, status } = event.payload;
            if (announced.has(id) || !["completed", "failed"].includes(status)) return Effect.void;
            announced.add(id);
            return announceRun(event.threadId, id, status);
          }
          if (event.type === "runtime-request.updated" && event.payload.status === "pending") {
            const { id } = event.payload;
            if (announced.has(id)) return Effect.void;
            announced.add(id);
            return requireThread(event.threadId).pipe(
              Effect.flatMap(({ title }) =>
                say(`The agent in "${title}" is waiting for the user to answer it in the app.`),
              ),
            );
          }
          return Effect.void;
        }),
      );

      const answerTool = Effect.fn("LiveCalls.answerTool")(function* (
        callId: string,
        name: string,
        args: string,
      ) {
        const output = yield* decodeArguments(args).pipe(
          Effect.flatMap((decoded) => decodeToolCall({ ...decoded, name })),
          Effect.flatMap((call) => runTool(call, (id) => void followed.add(id))),
          Effect.catch((cause) =>
            Effect.logWarning("voice call tool failed", { reason: cause._tag }).pipe(
              Effect.as({
                failed: true,
                problem:
                  cause._tag === "CallToolError" ? cause.problem : "The thread request failed.",
              }),
            ),
          ),
        );
        yield* send({
          type: "response.item.create",
          item: { type: "function_call_output", call_id: callId, output: encodeOutput(output) },
        });
        yield* send({ type: "response.create" });
      });

      const read = Effect.gen(function* () {
        while (true) {
          for (const frame of yield* pull) {
            const { type, event } = yield* decodeEvent(frame);
            if (type === "session.closed") return;
            if (type === "error") yield* Effect.logWarning("voice call command rejected");
            if (type.endsWith("_transcript.delta")) lastHeard = yield* Clock.currentTimeMillis;
            const item = event?.type === "response.output_item.done" ? event.item : undefined;
            // Attaching replays the last few seconds, so a call can arrive twice.
            if (item?.type !== "function_call" || !item.call_id || handledCalls.has(item.call_id))
              continue;
            handledCalls.add(item.call_id);
            yield* answerTool(item.call_id, item.name ?? "", item.arguments ?? "{}").pipe(
              Effect.forkScoped,
            );
          }
        }
      });

      const idle = Effect.gen(function* () {
        if ((yield* Clock.currentTimeMillis) - lastHeard < IDLE_LIMIT_MS) return false;
        const shells = yield* Effect.forEach(followed, (id) => threads.getThreadShell(id));
        return !shells.some((thread) => thread !== null && thread.activeRunId !== null);
      }).pipe(
        Effect.repeat({ schedule: Schedule.spaced("30 seconds"), until: (ended) => ended }),
        Effect.asVoid,
      );

      yield* Effect.raceFirst(
        read,
        Effect.raceFirst(idle, Effect.andThen(announcements, Effect.never)),
      );
    });

    const start: LiveCalls["Service"]["start"] = Effect.fn("LiveCalls.start")(function* ({
      sdp,
      threadId,
    }) {
      const unavailable = (cause: unknown) =>
        new CloudSpeechError({ provider: "openai", reason: "unavailable", cause });
      const key = yield* cloud.apiKey("openai");
      const context = yield* callContext(threadId).pipe(Effect.mapError(unavailable));
      const response = yield* http
        .execute(
          HttpClientRequest.post(`https://${LIVE_SESSIONS_PATH}`).pipe(
            HttpClientRequest.bearerToken(Redacted.make(key)),
            HttpClientRequest.bodyJsonUnsafe({
              transport: { type: "webrtc", sdp },
              session: {
                model: VOICE_MODEL,
                instructions: VOICE_INSTRUCTIONS,
                audio: { output: { voice: VOICE } },
                input: [
                  {
                    type: "message",
                    role: "developer",
                    content: [{ type: "input_text", text: context }],
                  },
                ],
                delegation: {
                  type: "responses",
                  responses: {
                    model: BACKEND_MODEL,
                    instructions: BACKEND_INSTRUCTIONS,
                    tools: CALL_TOOLS,
                    tool_choice: "auto",
                    parallel_tool_calls: false,
                  },
                },
              },
            }),
          ),
        )
        .pipe(Effect.timeout("20 seconds"), Effect.mapError(unavailable));
      if (response.status !== 201 && response.status !== 200) {
        return yield* new CloudSpeechError({
          provider: "openai",
          reason:
            response.status === 429
              ? "rate-limit"
              : [401, 402, 403].includes(response.status)
                ? "rejected-key"
                : "unavailable",
          cause: new Error(`HTTP ${response.status}`),
        });
      }
      const created = yield* HttpClientResponse.schemaBodyJson(CreatedSession)(response).pipe(
        Effect.mapError(unavailable),
      );
      // The call belongs to the server, not to the request that opened it.
      yield* follow(created.session.id, key, threadId).pipe(
        Effect.scoped,
        Effect.catch((cause) =>
          Effect.logWarning("voice call lost its tools", { reason: cause._tag }),
        ),
        Effect.forkIn(serviceScope),
      );
      return { sdp: created.transport.sdp };
    });

    return LiveCalls.of({ start });
  }),
);
