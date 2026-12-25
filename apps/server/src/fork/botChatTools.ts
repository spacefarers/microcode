import {
  BotEditInput,
  type BotMirrorInput as MirrorInput,
  BotMirrorInput,
  BotMirrorResult,
  BotSendInput,
  BotSendResult,
  type BotChatFields,
  type BotChatRecordCommand,
  CommandId,
  MessageId,
  OrchestratorMcpFailure,
  type OrchestrationV2Run,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { BOT_MESSAGE_PREFIX, chatOf, sentText, unsentAnswers } from "@t3tools/shared/fork/botChat";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Semaphore from "effect/Semaphore";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ServerConfig from "../config.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { dispatchFailure, unavailable } from "../mcp/threadAccess.ts";
import * as AttachmentClaims from "../orchestration-v2/AttachmentClaims.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as DocumentText from "../provider/DocumentText.ts";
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
export const BotChatToolkit = Toolkit.make(BotSendTool, BotEditTool);

const refuse = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

/** The thread service as the reads of `botChatRecord.ts`. */
const readsOf = ({ getThreadRecords, getTurnItem }: Threads) => ({
  getThreadRecords,
  getTurnItem: (input: Parameters<Threads["getTurnItem"]>[0]) =>
    getTurnItem(input).pipe(Effect.map((found) => found?.item)),
});

const recordChat = Effect.fnUntraced(function* (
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
  const relay =
    replyTo !== undefined &&
    (yield* chatItem(readsOf(threads), threadId, replyTo).pipe(Effect.mapError(unavailable)))?.chat
      ?.relay === true;
  const random = yield* SecureRandom.SecureRandom;
  const messageId = MessageId.make(`${BOT_MESSAGE_PREFIX}${yield* random.uuidV4()}`);
  yield* recordChat(threads, threadId, messageId, {
    type: "post",
    role: "assistant",
    text,
    chat: {
      sent: true,
      ...(relay ? { relay: true as const, read: true as const } : {}),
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
  /**
   * For a turn of any age that a bridge links to: an answer that had no place until now is from
   * before there were reply threads, and not new.
   */
  hadPlace?: (messageId: MessageId, replyTo: MessageId | undefined) => boolean,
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
      yield* recordChat(threads, threadId, item.messageId, {
        type: "place",
        replyTo,
        ...(items.some(
          (entry) =>
            entry.type === "user_message" && entry.chat?.relay && entry.messageId === replyTo,
        ) || hadPlace?.(item.messageId, item.chat?.replyTo) === false
          ? { read: true }
          : {}),
      });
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
  dependencies: [
    ...dependencies,
    SqlClient.SqlClient,
    ServerConfig.ServerConfig,
    FileSystem.FileSystem,
    DocumentText.DocumentText,
  ],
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
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly createdAt: string;
  readonly outsideMessage: string;
  readonly replyTo: MessageId | null;
  readonly copyOf: MessageId | null;
  readonly shown: string | null;
  readonly mirrored: number | null;
  readonly deletedAt: string | null;
  readonly runId: RunId | null;
  readonly runStatus: OrchestrationV2Run["status"] | null;
  readonly runStartedAt: string | null;
};

/** Read from the messages, since one that waits in the queue has no timeline item yet. */
const readOutside = Effect.fnUntraced(function* (input: MirrorInput) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<Outside>`
    SELECT
      messages.message_id AS "messageId",
      messages.role AS "role",
      messages.created_at AS "createdAt",
      json_extract(messages.payload_json, '$.text') AS "text",
      json_extract(messages.payload_json, '$.chat.source.message') AS "outsideMessage",
      json_extract(messages.payload_json, '$.chat.replyTo') AS "replyTo",
      json_extract(messages.payload_json, '$.chat.copyOf') AS "copyOf",
      json_extract(messages.payload_json, '$.chat.shown') AS "shown",
      json_extract(messages.payload_json, '$.chat.mirrored') AS "mirrored",
      json_extract(messages.payload_json, '$.chat.deletedAt') AS "deletedAt",
      messages.run_id AS "runId",
      runs.status AS "runStatus",
      json_extract(runs.payload_json, '$.startedAt') AS "runStartedAt"
    FROM orchestration_v2_projection_messages AS messages
    LEFT JOIN orchestration_v2_projection_runs AS runs ON runs.run_id = messages.run_id
    WHERE messages.thread_id = ${input.threadId}
      AND json_extract(messages.payload_json, '$.chat.source.bridge') = ${input.bridge}
      AND json_extract(messages.payload_json, '$.chat.source.thread') = ${input.outsideThread}
    ORDER BY messages.created_at, messages.message_id
  `.pipe(Effect.mapError(unavailable));
});

/**
 * Puts a message that heads a reply thread, and everything under it, in the thread of `to`: the two
 * turned out to be one outside thread.
 */
const joinThreads = Effect.fnUntraced(function* (
  threads: Threads,
  threadId: ThreadId,
  head: MessageId,
  to: MessageId,
) {
  const sql = yield* SqlClient.SqlClient;
  const under = yield* sql<{ readonly messageId: MessageId }>`
    SELECT message_id AS "messageId"
    FROM orchestration_v2_projection_messages
    WHERE thread_id = ${threadId} AND json_extract(payload_json, '$.chat.replyTo') = ${head}
  `.pipe(Effect.mapError(unavailable));
  for (const messageId of [head, ...under.map((row) => row.messageId)])
    yield* recordChat(threads, threadId, messageId, { type: "place", replyTo: to });
});

export const mirror = Effect.fn("BotChat.mirror")(function* (input: MirrorInput) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const random = yield* SecureRandom.SecureRandom;
  const { threadId } = input;
  const shell = yield* threads.getThreadShell(threadId).pipe(Effect.mapError(unavailable));
  if (shell === null || !isBotConversation(shell.group))
    return yield* refuse(`Thread ${threadId} is not a bot's conversation.`);
  const known = yield* readOutside(input);
  const outside = known.filter(({ copyOf }) => copyOf === null);
  const same = outside.find(({ outsideMessage }) => outsideMessage === input.outsideMessage);
  /** What the bot gets of a message: itself, or the turn a mirrored one was given as. */
  const givenOf = (one: Outside) =>
    one.mirrored === null ? one : known.find(({ copyOf }) => copyOf === one.messageId);
  const given = same && givenOf(same);
  const queued = given?.runStatus === "queued" ? given.runId : null;
  const commandId = CommandId.make(`server:bot-mirror:${yield* random.uuidV4()}`);

  if (input.op === "delete") {
    if (same === undefined)
      return yield* refuse(`Message ${input.outsideMessage} was never brought here.`);
    // The bot has not read it, and must not act on what was taken back.
    if (queued !== null)
      yield* threads
        .dispatch({ type: "queued-run.cancel", commandId, threadId, runId: queued })
        .pipe(Effect.mapError(dispatchFailure));
    yield* recordChat(threads, threadId, same.messageId, { type: "delete" });
    // A later handoff to another provider must leave out what the bot was given of it too.
    if (given !== undefined && given !== same)
      yield* recordChat(threads, threadId, given.messageId, { type: "delete" });
    return { messageId: same.messageId, outcome: "changed" as const };
  }
  const { text } = input;
  if (text === undefined || (text.trim() === "" && !input.attachments?.length))
    return yield* refuse("`text` is empty.");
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
  const isThread = READS_AS[input.conversation ?? "group"] === "thread";
  /** What stood in for the first message of the outside thread goes under it once it comes. */
  const gather = Effect.fnUntraced(function* (head: MessageId) {
    if (!isThread || input.head !== true) return;
    for (const { messageId, replyTo } of outside)
      if (replyTo === null && messageId !== head)
        yield* joinThreads(threads, threadId, messageId, head);
  });
  /** Moves the uploads that come with it into this conversation. */
  const claimed =
    input.attachments === undefined
      ? Effect.succeed({})
      : AttachmentClaims.claimPendingAttachments({
          threadId,
          attachments: input.attachments,
        }).pipe(
          Effect.map(({ attachments }) => ({ attachments })),
          Effect.mapError(({ message }) => refuse(message)),
        );
  /** The bot answers what it has read, or what it only saw there; never what still waits. */
  const isAnswerable = (one: Outside) => {
    if (one.role !== "user") return false;
    const turn = givenOf(one);
    return turn === undefined
      ? one.deletedAt === null
      : turn.runId === null || turn.runStartedAt !== null;
  };
  const inThread = Effect.fnUntraced(function* (messageId: MessageId) {
    if (input.head === true) return {};
    const under = isThread
      ? outside.find(({ replyTo }) => replyTo === null)
      : input.author === "bot"
        ? outside.findLast(isAnswerable)
        : undefined;
    if (under === undefined || under.messageId === messageId) return {};
    // Cancelled in the queue here, so it was never shown, and replies need a message above them.
    // One cancelled by a restart as its turn began is shown, and nobody took it back.
    if (
      under.mirrored === null &&
      under.runStatus === "cancelled" &&
      under.runStartedAt === null &&
      (yield* chatItem(readsOf(threads), threadId, under.messageId).pipe(
        Effect.mapError(unavailable),
      )) === undefined
    )
      yield* recordChat(threads, threadId, under.messageId, { type: "delete" });
    return { replyTo: under.messageId };
  });

  const edit = Effect.fnUntraced(function* (from: Outside) {
    const { storedEvents } = yield* recordChat(threads, threadId, from.messageId, {
      type: "edit",
      text,
    });
    // Still waiting for its turn, so the bot reads the new words instead.
    if (storedEvents.length > 0 && queued !== null && given !== undefined) {
      const before = from.shown ?? from.text;
      if (given !== from)
        yield* recordChat(threads, threadId, given.messageId, { type: "edit", text });
      yield* threads
        .dispatch({
          type: "queued-run.edit",
          commandId,
          threadId,
          runId: queued,
          text:
            input.agentText ??
            // The words end what the bot gets, after whatever header the bridge put above them.
            (given.text.endsWith(before)
              ? given.text.slice(0, -before.length) + text
              : `${given.text}\n\n(Edited since. It now says: ${text})`),
        })
        .pipe(Effect.mapError(dispatchFailure));
    }
    return {
      messageId: from.messageId,
      outcome: storedEvents.length === 0 ? ("unchanged" as const) : ("changed" as const),
      ...(input.deliver === true && given?.runId ? { runId: given.runId } : {}),
    };
  });

  if (input.existingMessageId !== undefined) {
    const messageId = input.existingMessageId;
    if (same !== undefined && same.messageId !== messageId)
      return { messageId: same.messageId, outcome: "unchanged" as const };
    const item = yield* chatItem(readsOf(threads), threadId, messageId).pipe(
      Effect.mapError(unavailable),
    );
    // What the bot said is in the thread it answered in already, unless a bridge filed it.
    const answered =
      input.author === "bot" && (same === undefined || !isThread)
        ? item && chatOf(item)?.replyTo
        : undefined;
    const hasFiles =
      item !== undefined && item.attachments !== undefined && item.attachments.length > 0;
    const place = answered === undefined ? yield* inThread(messageId) : { replyTo: answered };
    const { storedEvents } = yield* recordChat(threads, threadId, messageId, {
      type: "describe",
      source,
      shown: text,
      ...place,
      ...(hasFiles ? {} : yield* claimed),
    });
    if (isThread && "replyTo" in place)
      yield* joinThreads(threads, threadId, messageId, place.replyTo);
    yield* gather(messageId);
    // What the bot answered back then belongs under it too.
    const { messages } = yield* threads
      .getThreadRecords(threadId, ["messages"], { messageIds: [messageId] })
      .pipe(Effect.mapError(unavailable));
    if (messages[0]?.runId)
      yield* placeUnsent(threads, threadId, messages[0].runId, (id, replyTo) =>
        // The answer linked here got its place just now.
        id === messageId ? answered !== undefined : replyTo !== undefined,
      );
    return {
      messageId,
      outcome: storedEvents.length === 0 ? ("unchanged" as const) : ("changed" as const),
    };
  }

  // Shown already, and given to the bot already if it is to get it.
  if (
    same !== undefined &&
    (input.deliver !== true || input.author === "bot" || given !== undefined)
  )
    return yield* edit(same);

  if (input.deliver === true && input.author !== "bot") {
    const chat: BotChatFields = {
      source,
      shown: text,
      ...(same === undefined
        ? yield* inThread(id)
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

  yield* recordChat(threads, threadId, id, {
    type: "post",
    role: input.author === "bot" ? "assistant" : "user",
    text,
    chat: {
      source,
      mirrored: true,
      ...(input.read === undefined ? {} : { read: input.read }),
      ...(yield* inThread(id)),
    },
    ...(input.at === undefined ? {} : { at: input.at }),
    ...(yield* claimed),
  });
  yield* gather(id);
  return { messageId: id, outcome: "added" as const };
});

export const layerMirror = McpToolAccess.toLayer(BotMirrorToolkit, {
  bot_mirror: McpToolAccess.writesThreads(
    ({ threadId }) => [threadId],
    (input) => mirroring.withPermits(1)(mirror(input)),
  ),
});
