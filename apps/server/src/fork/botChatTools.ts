import {
  BotEditInput,
  type BotMirrorInput as MirrorInput,
  BotMirrorInput,
  BotMirrorResult,
  BotReactInput,
  BotSendInput,
  BotSendResult,
  type BotChatFields,
  type BotChatRecordCommand,
  CommandId,
  MessageId,
  OrchestratorMcpFailure,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { BOT_MESSAGE_PREFIX, sentText, unsentAnswers } from "@t3tools/shared/fork/botChat";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { dispatchFailure, unavailable } from "../mcp/threadAccess.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { answerPlace, itemsOfRun } from "./botChatPlaces.ts";
import { chatItem, handleOf, replyRoot, resolveHandle } from "./botChatRecord.ts";

type Threads = ThreadManagementService.ThreadManagementServiceShape;

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  SecureRandom.SecureRandom,
];

const BotSendTool = Tool.make("bot_send", {
  description:
    "Say something to the user in this conversation. It is the only thing they read: text you write outside it stays hidden. It goes in the replies under the message it answers. A topic of your own starts with `newTopic`, one topic to a message, and everything later about it goes under that message with `replyTo`. Send nothing when there is nothing to tell. A `question` stays open in front of the user until you close it with `close_question`.",
  parameters: BotSendInput,
  success: BotSendResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Send a message")
  // Deferred, a bot would write plain text rather than look for it.
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.botChatOnly);

const BotReactTool = Tool.make("bot_react", {
  description:
    "React to a message in this conversation with one emoji, where a reply would say no more than that. The user is not notified.",
  parameters: BotReactInput,
  success: BotSendResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "React to a message")
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.botChatOnly);

const BotEditTool = Tool.make("bot_edit", {
  description:
    "Correct a message you sent with `bot_send`. News goes in a new message, since nobody is told of an edit.",
  parameters: BotEditInput,
  success: BotSendResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Edit a message")
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.botChatOnly);

/** Offered to a bot that has switched to them, so no other thread's tool list changes. */
export const BotChatToolkit = Toolkit.make(BotSendTool, BotReactTool, BotEditTool);

const refuse = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

/** The thread service as the reads of `botChatRecord.ts`. */
const readsOf = ({ getThreadRecords, getTurnItem }: Threads) => ({
  getThreadRecords,
  getTurnItem: (input: Parameters<Threads["getTurnItem"]>[0]) =>
    getTurnItem(input).pipe(Effect.map((found) => found?.item)),
});

export const recordChat = Effect.fnUntraced(function* (
  threads: Threads,
  threadId: ThreadId,
  messageId: MessageId,
  change: BotChatRecordCommand["change"],
) {
  const random = yield* SecureRandom.SecureRandom;
  return yield* threads
    .dispatch({
      type: "bot-chat.record",
      commandId: CommandId.make(`server:bot-chat:${yield* random.uuidV4()}`),
      threadId,
      messageId,
      change,
    })
    .pipe(Effect.mapError(dispatchFailure));
});

/** Shows that the bot has seen a message, or is done with it, without a turn of its own. */
export const reactAsBot = (
  threads: Threads,
  threadId: ThreadId,
  messageId: MessageId,
  emoji: string,
) =>
  recordChat(threads, threadId, messageId, { type: "react", emoji }).pipe(
    Effect.catchCause((cause) =>
      Effect.logDebug("Could not add a bot's reaction", { threadId, messageId, cause }),
    ),
  );

const inBotChat = Effect.fnUntraced(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (scope.botChat !== true || scope.thread === undefined)
    return yield* refuse("Only a bot's own conversation has this tool. Write your answer as text.");
  const threads = yield* ThreadManagementService.ThreadManagementService;
  return { threads, threadId: scope.thread.threadId };
});

/** The message a call names, or a refusal the bot can act on. */
const named = Effect.fnUntraced(function* (threads: Threads, threadId: ThreadId, handle: string) {
  const messageId = yield* resolveHandle(threads, threadId, handle).pipe(
    Effect.mapError(unavailable),
  );
  return messageId === undefined
    ? yield* refuse(`No message ${handle} is here. A message's chat note gives its id.`)
    : messageId;
});

const send = Effect.fn("BotChat.send")(function* (input: BotSendInput, activeRunId: RunId | null) {
  const { threads, threadId } = yield* inBotChat();
  const text = sentText(input);
  if (text === "") return yield* refuse("`text` is empty.");
  const { turnItems } =
    activeRunId === null
      ? { turnItems: [] }
      : yield* threads
          .getThreadRecords(threadId, ["turnItems"], {
            turnItemRunIds: [activeRunId],
            turnItemTypes: ["user_message", "assistant_message"],
          })
          .pipe(Effect.mapError(unavailable));
  const inOrder = turnItems.toSorted((a, b) => a.ordinal - b.ordinal);
  if (input.newTopic === true && input.replyTo !== undefined)
    return yield* refuse("A new topic answers nothing. Pass `newTopic` or `replyTo`, not both.");
  const replyTo =
    input.newTopic === true
      ? undefined
      : input.replyTo !== undefined
        ? yield* replyRoot(
            readsOf(threads),
            threadId,
            yield* named(threads, threadId, input.replyTo),
          ).pipe(Effect.mapError(unavailable))
        : activeRunId === null
          ? undefined
          : yield* answerPlace(threads, threadId, activeRunId).pipe(Effect.mapError(unavailable));
  // A client that heard no answer calls again; the person must not read it twice.
  const last = inOrder.findLast((item) => item.type === "assistant_message" && item.chat?.sent);
  if (last?.type === "assistant_message" && last.text === text && last.chat?.replyTo === replyTo)
    return { messageId: handleOf(last.messageId) };
  const random = yield* SecureRandom.SecureRandom;
  const messageId = MessageId.make(`${BOT_MESSAGE_PREFIX}${yield* random.uuidV4()}`);
  yield* recordChat(threads, threadId, messageId, {
    type: "post",
    role: "assistant",
    text,
    chat: {
      sent: true,
      ...(replyTo === undefined ? {} : { replyTo }),
      ...(input.choices === undefined || input.choices.length === 0
        ? {}
        : { choices: input.choices }),
    },
  });
  return { messageId: handleOf(messageId) };
});

export const layer = McpToolAccess.toLayer(BotChatToolkit, {
  bot_send: McpToolAccess.actsAsCaller(send),
  bot_react: McpToolAccess.actsAsCaller(({ messageId: handle, emoji, remove }) =>
    Effect.gen(function* () {
      const { threads, threadId } = yield* inBotChat();
      const messageId = yield* named(threads, threadId, handle);
      yield* recordChat(threads, threadId, messageId, {
        type: "react",
        emoji,
        ...(remove === undefined ? {} : { remove }),
      });
      return { messageId: handle };
    }),
  ),
  bot_edit: McpToolAccess.actsAsCaller(({ messageId: handle, text }) =>
    Effect.gen(function* () {
      const { threads, threadId } = yield* inBotChat();
      const messageId = yield* named(threads, threadId, handle);
      const item = yield* chatItem(readsOf(threads), threadId, messageId).pipe(
        Effect.mapError(unavailable),
      );
      if (item?.type !== "assistant_message" || item.chat?.sent !== true)
        return yield* refuse("You can only edit messages you sent with `bot_send`.");
      const label = /^(Result|Question): /.exec(item.text)?.[1]?.toLowerCase();
      yield* recordChat(threads, threadId, messageId, {
        type: "edit",
        text: sentText({
          text,
          ...(label === "result" || label === "question" ? { kind: label } : {}),
        }),
      });
      return { messageId: handle };
    }),
  ),
});

/** Puts what a finished turn left unsent under the message it answers. Returns what is shown. */
export const placeUnsent = Effect.fn("BotChat.placeUnsent")(function* (
  threads: Threads,
  threadId: ThreadId,
  runId: RunId,
) {
  const items = yield* itemsOfRun(threads, threadId, runId).pipe(Effect.mapError(unavailable));
  const shown = unsentAnswers(items, true);
  const placed = new Map<MessageId, MessageId | undefined>();
  for (const item of items) {
    if (item.type !== "assistant_message" || !shown.has(item.id)) continue;
    const replyTo = yield* answerPlace(threads, threadId, runId, item.ordinal).pipe(
      Effect.mapError(unavailable),
    );
    if (replyTo !== undefined)
      yield* recordChat(threads, threadId, item.messageId, { type: "place", replyTo });
    placed.set(item.messageId, replyTo);
  }
  return { items, placed };
});

const BotMirrorTool = Tool.make("bot_mirror", {
  description:
    "Shows a message from another app in a bot's conversation. A bridge calls it for each message, edit and deletion; the outside ids keep repeats out.",
  parameters: BotMirrorInput,
  success: BotMirrorResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [...dependencies, SqlClient.SqlClient],
})
  .annotate(Tool.Title, "Mirror a message")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromThreads);

/** For the owner's command line, which bridges use. No thread is offered it. */
export const BotMirrorToolkit = Toolkit.make(BotMirrorTool);

/**
 * How an outside conversation reads here. `thread`: all of it is one reply thread, as it is there.
 * `answers`: what the owner writes stays in the main conversation, and the bot's words go in the
 * replies under it, as with a message written here. The only place that decides it: answers and
 * reports follow the message they belong to, and mirroring a message again files it anew.
 */
const READS_AS: Record<NonNullable<MirrorInput["conversation"]>, "thread" | "answers"> = {
  direct: "answers",
  group: "thread",
};

// Two first messages of one outside thread at once would each start a reply thread.
const mirroring = Semaphore.makeUnsafe(1);

type Outside = {
  readonly messageId: MessageId;
  readonly outsideMessage: string;
  readonly replyTo: MessageId | null;
  readonly mirrored: number | null;
  readonly type: "user_message" | "assistant_message";
};

const readOutside = Effect.fnUntraced(function* (input: MirrorInput) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<Outside>`
    SELECT
      json_extract(payload_json, '$.messageId') AS "messageId",
      json_extract(payload_json, '$.chat.source.message') AS "outsideMessage",
      json_extract(payload_json, '$.chat.replyTo') AS "replyTo",
      json_extract(payload_json, '$.chat.mirrored') AS "mirrored",
      type
    FROM orchestration_v2_projection_turn_items
    WHERE thread_id = ${input.threadId}
      AND type IN ('user_message', 'assistant_message')
      AND json_extract(payload_json, '$.chat.source.bridge') = ${input.bridge}
      AND json_extract(payload_json, '$.chat.source.thread') = ${input.outsideThread}
      AND json_extract(payload_json, '$.chat.copyOf') IS NULL
    ORDER BY ordinal
  `.pipe(Effect.mapError(unavailable));
});

const mirror = Effect.fn("BotChat.mirror")(function* (input: MirrorInput) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const { threadId } = input;
  const shell = yield* threads.getThreadShell(threadId).pipe(Effect.mapError(unavailable));
  if (shell === null || !isBotConversation(shell.group))
    return yield* refuse(`Thread ${threadId} is not a bot's conversation.`);
  const outside = yield* readOutside(input);
  const same = outside.find(({ outsideMessage }) => outsideMessage === input.outsideMessage);
  if (input.op === "delete") {
    if (same === undefined)
      return yield* refuse(`Message ${input.outsideMessage} was never brought here.`);
    yield* recordChat(threads, threadId, same.messageId, { type: "delete" });
    return { messageId: same.messageId, outcome: "changed" as const };
  }
  const { text } = input;
  if (text === undefined || text.trim() === "") return yield* refuse("`text` is empty.");
  if (input.app === undefined) return yield* refuse("`app` names the app the message is from.");
  if (input.author === "person" && input.authorName === undefined)
    return yield* refuse("A person's message needs `authorName`.");
  const source = {
    app: input.app,
    ...(input.place === undefined ? {} : { place: input.place }),
    bridge: input.bridge,
    thread: input.outsideThread,
    message: input.outsideMessage,
    ...(input.url === undefined ? {} : { url: input.url }),
    ...(input.author === "person" ? { author: input.authorName } : {}),
  };
  const id = MessageId.make(
    `message:mirror:${[input.bridge, input.outsideThread, input.outsideMessage].map(encodeURIComponent).join(":")}`,
  );
  const inThread = (messageId: MessageId) => {
    const under =
      READS_AS[input.conversation ?? "group"] === "thread"
        ? outside.find(({ replyTo }) => replyTo === null)?.messageId
        : input.author === "bot"
          ? outside.findLast(({ type }) => type === "user_message")?.messageId
          : undefined;
    return under === undefined || under === messageId ? {} : { replyTo: under };
  };

  const edit = Effect.fnUntraced(function* (messageId: MessageId, words: string) {
    const { storedEvents } = yield* recordChat(threads, threadId, messageId, {
      type: "edit",
      text: words,
    });
    return {
      messageId,
      outcome: storedEvents.length === 0 ? ("unchanged" as const) : ("changed" as const),
    };
  });

  if (input.existingMessageId !== undefined) {
    const messageId = input.existingMessageId;
    if (same !== undefined && same.messageId !== messageId)
      return { messageId: same.messageId, outcome: "unchanged" as const };
    const { storedEvents } = yield* recordChat(threads, threadId, messageId, {
      type: "describe",
      source,
      shown: text,
      ...inThread(messageId),
    });
    // What the bot answered back then belongs under it too.
    const { messages } = yield* threads
      .getThreadRecords(threadId, ["messages"], { messageIds: [messageId] })
      .pipe(Effect.mapError(unavailable));
    if (messages[0]?.runId) yield* placeUnsent(threads, threadId, messages[0].runId);
    return {
      messageId,
      outcome: storedEvents.length === 0 ? ("unchanged" as const) : ("changed" as const),
    };
  }

  if (input.deliver === true && input.author !== "bot") {
    // Given to the bot already, by this call before or as a turn of its own.
    if (same !== undefined && same.mirrored === null) return yield* edit(same.messageId, text);
    const chat: BotChatFields = {
      source,
      shown: text,
      ...(same === undefined
        ? inThread(id)
        : {
            copyOf: same.messageId,
            ...(same.replyTo === null ? {} : { replyTo: same.replyTo }),
          }),
    };
    const messageId = same === undefined ? id : MessageId.make(`${id}:delivered`);
    const sent = yield* threads
      .sendToThread({
        projectId: shell.projectId,
        threadId,
        commandId: CommandId.make(`bot-mirror:${messageId}`),
        messageId,
        text: input.agentText ?? text,
        attachments: [],
        mode: "queue",
        createdBy: "agent",
        creationSource: "mcp",
        chat,
      })
      .pipe(Effect.mapError(({ message }) => refuse(message)));
    return { messageId, outcome: "delivered" as const, runId: sent.run.id };
  }

  if (same !== undefined) return yield* edit(same.messageId, text);
  yield* recordChat(threads, threadId, id, {
    type: "post",
    role: input.author === "bot" ? "assistant" : "user",
    text,
    chat: { source, mirrored: true, ...inThread(id) },
    ...(input.at === undefined ? {} : { at: input.at }),
  });
  return { messageId: id, outcome: "added" as const };
});

export const layerMirror = McpToolAccess.toLayer(BotMirrorToolkit, {
  bot_mirror: McpToolAccess.writesThreads(
    ({ threadId }) => [threadId],
    (input) => mirroring.withPermits(1)(mirror(input)),
  ),
});
