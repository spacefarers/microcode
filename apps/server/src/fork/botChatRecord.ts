// oxlint-disable-next-line effecttsgo/node-builtin-import -- a short name is derived inside plain expressions; Effect's Digest is effectful.
import * as NodeCrypto from "node:crypto";
import {
  BotChatFields,
  type BotChatReactCommand,
  type BotChatRecordCommand,
  type MessageId,
  type OrchestrationV2AppThread,
  type OrchestrationV2Command,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { derive } from "@t3tools/provider-core/server/IdAllocator";
import { chatOf, withReaction } from "@t3tools/shared/fork/botChat";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import type {
  ProjectionRecordField,
  ProjectionRecordFilter,
  ProjectionRecords,
  ProjectionStoreV2Shape,
} from "../orchestration-v2/ProjectionStore.ts";

/** Reads that both the projections and the thread service offer, each with errors of its own. */
export type ThreadReads<E> = {
  readonly getThreadRecords: <K extends ProjectionRecordField>(
    threadId: ThreadId,
    fields: ReadonlyArray<K>,
    filter?: ProjectionRecordFilter,
  ) => Effect.Effect<ProjectionRecords<K>, E>;
  readonly getTurnItem: (
    input: Parameters<ProjectionStoreV2Shape["getTurnItem"]>[0],
  ) => Effect.Effect<Effect.Success<ReturnType<ProjectionStoreV2Shape["getTurnItem"]>>, E>;
};
type DispatchCommand = Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>;
type ChatItem = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "user_message" | "assistant_message" }
>;

export class BotChatRefusedError extends Schema.TaggedError<BotChatRefusedError>()(
  "BotChatRefusedError",
  { detail: Schema.String },
) {
  override get message() {
    return this.detail;
  }
}

/** A message's short name for the bot. */
export const handleOf = (messageId: MessageId) =>
  `m${NodeCrypto.createHash("sha256").update(messageId).digest("hex").slice(0, 7)}`;

/** Handles reach this far back, well past what a compacted bot still remembers. */
const HANDLES_READ = 1_000;

/** The message a bot means, or undefined when none of its conversation has that name. */
export const resolveHandle = Effect.fn("BotChat.resolveHandle")(function* <E>(
  store: Pick<ThreadReads<E>, "getThreadRecords">,
  threadId: ThreadId,
  handle: string,
) {
  const { messages } = yield* store.getThreadRecords(threadId, ["messages"], {
    recentMessageLimit: HANDLES_READ,
  });
  return messages.findLast(({ id }) => id === handle || handleOf(id) === handle)?.id;
});

/** The timeline item of a message, whoever wrote it. */
export const chatItem = Effect.fn("BotChat.item")(function* <E>(
  store: ThreadReads<E>,
  threadId: ThreadId,
  messageId: MessageId,
) {
  const own = yield* store.getTurnItem({ threadId, itemId: derive.userTurnItem({ messageId }) });
  if (own?.type === "user_message") return own;
  const posted = yield* store.getTurnItem({ threadId, itemId: postedItemId(messageId) });
  if (posted?.type === "assistant_message") return posted;
  // Text the provider wrote has an id of the provider's own.
  const { messages } = yield* store.getThreadRecords(threadId, ["messages"], {
    messageIds: [messageId],
  });
  const runId = messages[0]?.runId;
  if (runId === undefined) return undefined;
  const { turnItems } = yield* store.getThreadRecords(threadId, ["turnItems"], {
    turnItemRunIds: [runId],
    turnItemTypes: ["user_message", "assistant_message"],
  });
  return turnItems.find(
    (item): item is ChatItem =>
      (item.type === "user_message" || item.type === "assistant_message") &&
      item.messageId === messageId,
  );
});

/** Past this many turns taken back in a row, a copy joins none. */
const RUNS_READ = 50;
const ACTIVE: ReadonlyArray<OrchestrationV2Run["status"]> = [
  "preparing",
  "starting",
  "running",
  "waiting",
];

const postedItemId = (messageId: MessageId) => TurnItemId.make(`turn-item:${messageId}`);

/** The message at the top of the reply thread `messageId` is in, or itself when it is at the top. */
export const replyRoot = Effect.fn("BotChat.replyRoot")(function* <E>(
  store: ThreadReads<E>,
  threadId: ThreadId,
  messageId: MessageId,
) {
  const item = yield* chatItem(store, threadId, messageId);
  return item === undefined ? undefined : (chatOf(item)?.replyTo ?? item.messageId);
});

export type BotChatChange = {
  /** Missing for a message that waits in the queue: its turn makes the item. */
  readonly item?: OrchestrationV2TurnItem;
  /** The stored message, when it changes too. */
  readonly message?: OrchestrationV2ConversationMessage;
  readonly run: OrchestrationV2Run | undefined;
};

/** What one command changes, or null when it changes nothing. Runs under the thread's lock. */
export const planBotChat = Effect.fn("BotChat.plan")(function* <E, F>(
  store: ThreadReads<E>,
  command: BotChatReactCommand | BotChatRecordCommand,
  nextOrdinal: Effect.Effect<number, F>,
) {
  const { threadId, messageId } = command;
  const now = yield* DateTime.now;
  const at = DateTime.formatIso(now);
  const change =
    command.type === "message.react"
      ? { type: "react" as const, emoji: command.emoji, remove: command.remove }
      : command.change;
  const existing = yield* chatItem(store, threadId, messageId);
  const stored = yield* store.getThreadRecords(threadId, ["messages"], { messageIds: [messageId] });

  if (change.type === "post") {
    if (existing !== undefined || stored.messages.length > 0) return null;
    const { runs } = yield* store.getThreadRecords(threadId, ["runs"], {
      latestRunLimit: RUNS_READ,
    });
    // Runless rows sort before the whole conversation, so a copy joins the turn it arrived in, or
    // the last one the timeline still shows.
    const run =
      runs.findLast(({ status }) => ACTIVE.includes(status)) ??
      runs.findLast(({ status, startedAt }) => status !== "rolled_back" && startedAt !== null);
    const written = change.at === undefined ? now : DateTime.make(change.at).pipe(Option.getOrNull);
    if (written === null)
      return yield* new BotChatRefusedError({ detail: `\`at\` is no time: ${change.at}` });
    const user = change.role === "user";
    const message: OrchestrationV2ConversationMessage = {
      createdBy: "agent",
      creationSource: "mcp",
      id: messageId,
      threadId,
      // A copy is no part of what the turn was asked or answered.
      runId: change.chat.mirrored ? null : (run?.id ?? null),
      nodeId: change.chat.mirrored ? null : (run?.rootNodeId ?? null),
      role: change.role,
      text: change.text,
      attachments: [],
      chat: change.chat,
      streaming: false,
      createdAt: written,
      updatedAt: now,
    };
    const item: OrchestrationV2TurnItem = {
      id: user ? derive.userTurnItem({ messageId }) : postedItemId(messageId),
      threadId,
      runId: run?.id ?? null,
      nodeId: run?.rootNodeId ?? null,
      providerThreadId: run?.providerThreadId ?? null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: yield* nextOrdinal,
      status: "completed",
      title: null,
      startedAt: written,
      completedAt: written,
      updatedAt: now,
      messageId,
      text: change.text,
      attachments: [],
      chat: change.chat,
      ...(user
        ? {
            type: "user_message" as const,
            createdBy: "agent" as const,
            creationSource: "mcp" as const,
            inputIntent: "turn_start" as const,
          }
        : // Mid-turn text of its own: apps never fold it away or take it for the turn's answer.
          { type: "assistant_message" as const, delivery: "async" as const, streaming: false }),
    };
    return { item, message, run } satisfies BotChatChange;
  }

  const [waiting] = stored.messages;
  if (existing === undefined && waiting !== undefined) {
    const { chat } = waiting;
    const changed =
      change.type === "edit" && chat?.shown !== change.text
        ? { ...chat, shown: change.text, editedAt: at }
        : change.type === "delete" && chat?.deletedAt === undefined
          ? { ...chat, deletedAt: at }
          : null;
    return changed === null
      ? null
      : ({
          message: { ...waiting, chat: changed, updatedAt: now },
          run: undefined,
        } satisfies BotChatChange);
  }
  if (existing === undefined)
    return yield* new BotChatRefusedError({
      detail: `Message ${messageId} is not in this thread.`,
    });
  const next = (chat: BotChatFields | undefined, text = existing.text) => {
    const { chat: _, ...item } = existing;
    return { ...item, text, ...(chat === undefined ? {} : { chat }), updatedAt: now };
  };
  const withMessage = (item: ChatItem) =>
    ({
      item,
      run: undefined,
      ...(waiting === undefined
        ? {}
        : {
            message: {
              ...waiting,
              text: item.text,
              // Its times stay: a change made here is not the person writing again.
              ...(item.chat === undefined ? {} : { chat: item.chat }),
            },
          }),
    }) satisfies BotChatChange;
  const { chat } = existing;
  switch (change.type) {
    case "react": {
      const by = command.type === "message.react" ? ("user" as const) : ("bot" as const);
      const reacted = withReaction(chat, { emoji: change.emoji, by, at }, change.remove === true);
      // An empty object clears the last reaction: a missing field would keep the stored one.
      return reacted === chat
        ? null
        : ({ item: next(reacted ?? {}), run: undefined } satisfies BotChatChange);
    }
    case "edit": {
      // What the agent read stays as it was; people see the new words.
      const shown = chat?.shown === undefined ? existing.text : chat.shown;
      if (shown === change.text) return null;
      const edited = { ...chat, editedAt: at };
      return withMessage(
        chat?.shown === undefined
          ? next(edited, change.text)
          : next({ ...edited, shown: change.text }),
      );
    }
    case "delete":
      return chat?.deletedAt === undefined ? withMessage(next({ ...chat, deletedAt: at })) : null;
    case "place":
      return chat?.replyTo === change.replyTo
        ? null
        : withMessage(next({ ...chat, replyTo: change.replyTo }));
    case "describe": {
      const { replyTo: _, ...rest } = chat ?? {};
      const described = {
        ...rest,
        source: change.source,
        ...(change.shown === undefined ? {} : { shown: change.shown }),
        ...(change.replyTo === undefined ? {} : { replyTo: change.replyTo }),
      };
      return chat !== undefined && sameChat(described, chat) ? null : withMessage(next(described));
    }
  }
});

/** The events that store a change, without their ids. */
export function botChatEvents(
  change: BotChatChange | null,
  thread: Pick<OrchestrationV2AppThread, "providerInstanceId">,
): ReadonlyArray<Omit<OrchestrationV2DomainEvent, "id">> {
  if (change === null) return [];
  const { item, message, run } = change;
  const about = item ?? message;
  if (about === undefined) return [];
  const base = {
    threadId: about.threadId,
    providerInstanceId: run?.providerInstanceId ?? thread.providerInstanceId,
    occurredAt: about.updatedAt,
    ...(about.runId === null ? {} : { runId: about.runId }),
    ...(about.nodeId === null ? {} : { nodeId: about.nodeId }),
  };
  return [
    ...(message === undefined
      ? []
      : [{ ...base, type: "message.updated" as const, payload: message }]),
    ...(item === undefined ? [] : [{ ...base, type: "turn-item.updated" as const, payload: item }]),
  ];
}

/** The events of a dispatched message, carrying what the command says of its place in the chat. */
export function withDispatchedChat(
  { chat, messageId }: Pick<DispatchCommand, "chat" | "messageId">,
  events: ReadonlyArray<OrchestrationV2DomainEvent>,
): Array<OrchestrationV2DomainEvent> {
  if (chat === undefined) return [...events];
  return events.map((event) => {
    if (event.type === "message.updated" && event.payload.id === messageId)
      return { ...event, payload: { ...event.payload, chat } };
    if (
      event.type === "turn-item.updated" &&
      event.payload.type === "user_message" &&
      event.payload.messageId === messageId
    )
      return { ...event, payload: { ...event.payload, chat } };
    return event;
  });
}

const sameChat = Schema.toEquivalence(BotChatFields);
const decodeChat = Schema.decodeUnknownEffect(Schema.fromJsonString(BotChatFields));

/**
 * Providers and the turn lifecycle write whole messages from copies of their own, which know
 * nothing of a reaction or an edit made meanwhile. What is stored stays unless an event brings its
 * own. Read only for messages at rest, so streaming text costs nothing more.
 */
export const keepStoredChat = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  event: OrchestrationV2DomainEvent,
): Effect.fn.Return<OrchestrationV2DomainEvent, unknown> {
  if (event.type === "message.updated") {
    const { payload } = event;
    if (payload.chat !== undefined || payload.streaming) return event;
    const rows = yield* sql<{ readonly chat: string | null }>`
      SELECT json_extract(payload_json, '$.chat') AS chat
      FROM orchestration_v2_projection_messages
      WHERE thread_id = ${payload.threadId} AND message_id = ${payload.id}
    `;
    const chat = rows[0]?.chat;
    return chat ? { ...event, payload: { ...payload, chat: yield* decodeChat(chat) } } : event;
  }
  if (event.type !== "turn-item.updated") return event;
  const { payload } = event;
  if (
    (payload.type !== "user_message" && payload.type !== "assistant_message") ||
    payload.chat !== undefined ||
    (payload.type === "assistant_message" && payload.streaming)
  )
    return event;
  const rows = yield* sql<{ readonly chat: string | null }>`
    SELECT json_extract(payload_json, '$.chat') AS chat
    FROM orchestration_v2_projection_turn_items
    WHERE thread_id = ${payload.threadId} AND turn_item_id = ${payload.id}
  `;
  // A queued message has no row of its own until its turn starts, and what it carries is on the
  // message alone.
  const chat =
    rows[0]?.chat ??
    (payload.type === "user_message"
      ? (yield* sql<{ readonly chat: string | null }>`
          SELECT json_extract(payload_json, '$.chat') AS chat
          FROM orchestration_v2_projection_messages
          WHERE thread_id = ${payload.threadId} AND message_id = ${payload.messageId}
        `)[0]?.chat
      : undefined);
  return chat ? { ...event, payload: { ...payload, chat: yield* decodeChat(chat) } } : event;
});
