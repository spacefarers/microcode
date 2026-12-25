import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import {
  CommandId,
  IsoDateTime,
  MessageId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { AgentChatFileAttachment, ChatAttachment, ChatImageAttachment } from "./chatAttachment.ts";

/** Where a message came from when a bridge brought it here from another app. */
export const BotChatSource = Schema.Struct({
  /** The other app's name, as people know it. */
  app: TrimmedNonEmptyString.check(Schema.isMaxLength(40)),
  /** Where in it, such as "DM" or "#general". */
  place: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
  /** Opens the message there. */
  url: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(2_048))),
  /** The conversation there and the message in it. Together with `bridge` they name the message. */
  bridge: TrimmedNonEmptyString.check(Schema.isMaxLength(40)),
  thread: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  message: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  /** Who wrote it when that is neither this environment's owner nor the bot. */
  author: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
});
export type BotChatSource = typeof BotChatSource.Type;

/**
 * What a message carries in a bot's conversation, on the message and on its timeline item. Clients
 * and servers without it read the message's plain text, which stays complete on its own.
 */
export const BotChatFields = Schema.Struct({
  /** The message at the top of the reply thread this one is in. */
  replyTo: Schema.optional(MessageId),
  /** The bot sent it with `bot_send`, so it is not text the bot wrote while working. */
  sent: Schema.optional(Schema.Literal(true)),
  /** The answers a question offers, which its text lists too. */
  choices: Schema.optional(Schema.Array(Schema.String)),
  source: Schema.optional(BotChatSource),
  /** What people read, when `text` also holds a header the agent needs. */
  shown: Schema.optional(Schema.String),
  /** Copied from another app for people to read; the agent never received it. */
  mirrored: Schema.optional(Schema.Literal(true)),
  /** Gives the agent a message that is shown already, which this one names. Nobody reads both. */
  copyOf: Schema.optional(MessageId),
  editedAt: Schema.optional(IsoDateTime),
  /** The person has seen this reply, and with it every one before it in its thread. */
  read: Schema.optional(Schema.Literal(true)),
  /** Taken back where it was written. The row stays, so its replies keep their place. */
  deletedAt: Schema.optional(IsoDateTime),
  /** Legacy .34 chat metadata. Keep it through edits and event replay. */
  about: Schema.optional(Schema.String),
  /** The one on screen while the person wrote it. Its answers show there, whatever they are about. */
  typedIn: Schema.optional(Schema.String),
  /** The original author of a forwarded .34 answer. */
  from: Schema.optional(ThreadId),
  /** A request from another bot, answered there through the normal report path. */
  relay: Schema.optional(Schema.Literal(true)),
  /** The requester's topic at dispatch time, even if another request reaches this bot first. */
  relayReplyTo: Schema.optional(MessageId),
});
export type BotChatFields = typeof BotChatFields.Type;

/** The person has a reply thread open that ends with this message. */
export const BotChatReadCommand = Schema.Struct({
  type: Schema.Literal("message.read"),
  commandId: CommandId,
  threadId: ThreadId,
  messageId: MessageId,
});
export type BotChatReadCommand = typeof BotChatReadCommand.Type;

/** Without the screenshot tree of an image, whose recursion breaks tool schemas. */
const BridgedAttachments = Schema.Array(
  Schema.Union([ChatImageAttachment.mapFields(Struct.omit(["source"])), AgentChatFileAttachment]),
);

/** Changes only the server makes: what the bot sends, and what a bridge brings. */
export const BotChatRecordCommand = Schema.Struct({
  type: Schema.Literal("bot-chat.record"),
  commandId: CommandId,
  threadId: ThreadId,
  messageId: MessageId,
  change: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("post"),
      role: Schema.Literals(["user", "assistant"]),
      text: Schema.String,
      chat: BotChatFields,
      /** When it was written, for a message that arrives later. */
      at: Schema.optional(IsoDateTime),
      attachments: Schema.optional(Schema.Array(ChatAttachment)),
    }),
    Schema.Struct({ type: Schema.Literal("edit"), text: Schema.String }),
    Schema.Struct({ type: Schema.Literal("delete") }),
    /** Says which project or tracked thing it is about. */
    Schema.Struct({ type: Schema.Literal("file"), about: Schema.String }),
    /** Puts a message in the reply thread it belongs to, as `read` when it is old. */
    Schema.Struct({
      type: Schema.Literal("place"),
      replyTo: MessageId,
      read: BotChatFields.fields.read,
    }),
    /** Says where a message that is already here came from, and what of it people read. */
    Schema.Struct({
      type: Schema.Literal("describe"),
      source: BotChatSource,
      shown: Schema.optional(Schema.String),
      replyTo: BotChatFields.fields.replyTo,
      attachments: Schema.optional(Schema.Array(ChatAttachment)),
    }),
  ]),
});
export type BotChatRecordCommand = typeof BotChatRecordCommand.Type;

/** The short name a bot is given for a message, since models garble long ids. */
const MessageHandle = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500));
const MessageRef = MessageHandle.annotate({
  description: "A message's id, as its chat note gives it.",
});

const BOT_SEND_MAX_LENGTH = 20_000;
export const BotSendInput = Schema.Struct({
  text: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(BOT_SEND_MAX_LENGTH),
  ).annotate({ description: "Markdown, shown as written." }),
  replyTo: Schema.optional(
    MessageRef.annotate({
      description:
        "The message this belongs under: the one it answers, or the first message of the topic it goes on with. Left out, it answers the newest message you read this turn, or goes on with the topic that woke you.",
    }),
  ),
  newTopic: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "Starts a topic of your own in the main conversation: something nobody asked about, such as an unrelated question, a suggestion or what a check found. Never for an answer, or for a question you need answered to finish what was asked.",
    }),
  ),
  kind: Schema.optional(
    Schema.Literals(["message", "result", "question"]).annotate({
      description:
        "`result` for what the user asked for, `question` when work waits on their answer. Default `message`.",
    }),
  ),
  choices: Schema.optional(
    Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)))
      .check(Schema.isMaxLength(6))
      .annotate({ description: "Short answers to a question, listed under it." }),
  ),
});
export type BotSendInput = typeof BotSendInput.Type;
export const BotSendResult = Schema.Struct({ messageId: MessageHandle });
export type BotSendResult = typeof BotSendResult.Type;

export const BotEditInput = Schema.Struct({
  messageId: MessageRef,
  text: BotSendInput.fields.text,
});
export type BotEditInput = typeof BotEditInput.Type;

/** What `microcode bot mirror` sends, for any bridge between a bot and another app. */
export const BotMirrorInput = Schema.Struct({
  threadId: ThreadId,
  op: Schema.Literals(["upsert", "delete"]),
  bridge: BotChatSource.fields.bridge,
  outsideThread: BotChatSource.fields.thread,
  outsideMessage: BotChatSource.fields.message,
  /** `direct` when only the owner and the bot are in it. Default `group`. */
  conversation: Schema.optional(Schema.Literals(["direct", "group"])),
  /** `owner`, `bot`, or `person` with a name. */
  author: Schema.optional(Schema.Literals(["owner", "bot", "person"])),
  authorName: BotChatSource.fields.author,
  text: Schema.optional(Schema.String),
  /** Uploads that come with it. */
  attachments: Schema.optional(BridgedAttachments),
  /** The first message of its outside thread: the rest goes under it, also what came before it. */
  head: Schema.optional(Schema.Literal(true)),
  /** An old message, so it never shows as new. */
  read: BotChatFields.fields.read,
  app: Schema.optional(BotChatSource.fields.app),
  place: BotChatSource.fields.place,
  url: BotChatSource.fields.url,
  at: Schema.optional(IsoDateTime),
  /** Also gives it to the bot, as this text when set: the same words with a header it needs. */
  deliver: Schema.optional(Schema.Boolean),
  agentText: Schema.optional(Schema.String),
  /** Describes this message, already in the conversation, instead of adding one. */
  existingMessageId: Schema.optional(MessageId),
});
export type BotMirrorInput = typeof BotMirrorInput.Type;
export const BotMirrorResult = Schema.Struct({
  messageId: MessageId,
  /** What became of it; `unchanged` when it was here already. */
  outcome: Schema.Literals(["added", "changed", "unchanged", "delivered"]),
  /** The turn that reads it, once delivered. */
  runId: Schema.optional(RunId),
});
export type BotMirrorResult = typeof BotMirrorResult.Type;
