import type {
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { chatOf, isReadByBot, threadUnder, unsentAnswers } from "@t3tools/shared/fork/botChat";
import { isBotConversation, plainLine } from "@t3tools/shared/fork/botHighlight";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type { ProjectionStoreV2Shape } from "../orchestration-v2/ProjectionStore.ts";
import { chatItem, handleOf } from "./botChatRecord.ts";

type Store = Pick<ProjectionStoreV2Shape, "getThreadRecords" | "getTurnItem" | "getTurnItemTail">;

/** How far back a reaction still reaches the bot. */
const RUNS_READ = 30;
const ITEMS_READ = 200;
const QUOTE_MAX = 160;

const quote = (item: OrchestrationV2TurnItem) =>
  chatOf(item)?.deletedAt !== undefined
    ? "a message that was deleted"
    : item.type === "user_message" || item.type === "assistant_message"
      ? `"${plainLine(item.chat?.shown ?? item.text, QUOTE_MAX)}"`
      : "";

/** What a bot is told about a message beside its words, or an empty list. */
function chatNote(input: {
  readonly message: Pick<OrchestrationV2ConversationMessage, "id" | "chat" | "runId">;
  /** The bot sends with tools, so it needs ids to answer with. */
  readonly toolsOn: boolean;
  readonly root: OrchestrationV2TurnItem | undefined;
  /** The conversation's latest messages, in any order. */
  readonly recent: readonly OrchestrationV2TurnItem[];
  readonly latestRunId: string | undefined;
}): readonly string[] {
  const { message, toolsOn, root } = input;
  const recent = input.recent.toSorted((a, b) => a.ordinal - b.ordinal);
  const ms = (item: OrchestrationV2TurnItem) =>
    item.startedAt === null ? 0 : DateTime.toEpochMillis(item.startedAt);
  const since = Math.max(
    0,
    ...recent.flatMap((item) =>
      // Only a written message carried a note, so only that told the bot of earlier reactions.
      isReadByBot(item) && "messageId" in item && item.messageId !== message.id ? [ms(item)] : [],
    ),
  );
  const reactions = recent.flatMap((item) =>
    (chatOf(item)?.reactions ?? [])
      .filter(({ by, at }) => by === "user" && Date.parse(at) >= since)
      .map(
        ({ emoji }) =>
          `The user reacted ${emoji} to ${"messageId" in item && toolsOn ? `${handleOf(item.messageId)}, ` : ""}${quote(item)}.`,
      ),
  );
  const previous = recent.filter(({ runId }) => runId !== null && runId === input.latestRunId);
  const forgot =
    toolsOn &&
    previous.length > 0 &&
    unsentAnswers(previous, true).size > 0 &&
    !previous.some((item) => chatOf(item)?.sent);
  // Several messages in one turn: a bot tends to answer them all under the last.
  const unanswered = recent.filter(
    (item, index) =>
      toolsOn &&
      message.runId !== null &&
      item.runId === message.runId &&
      isReadByBot(item) &&
      "messageId" in item &&
      item.messageId !== message.id &&
      item.chat?.deletedAt === undefined &&
      !recent.slice(index).some((later) => {
        const chat = chatOf(later);
        return chat?.sent === true && chat.replyTo === threadUnder(item);
      }),
  );
  return [
    ...(toolsOn ? [`This message's id: ${handleOf(message.chat?.copyOf ?? message.id)}`] : []),
    ...(root === undefined
      ? []
      : [
          `It is a reply in the thread under ${toolsOn && "messageId" in root ? `${handleOf(root.messageId)}, ` : ""}${quote(root)}. Your answer goes there too.`,
        ]),
    ...unanswered.map(
      (item) =>
        `You have not answered ${"messageId" in item ? handleOf(item.messageId) : ""}, ${quote(item)}, yet. If it needs an answer, send that one by itself, with \`replyTo\`.`,
    ),
    ...reactions,
    ...(forgot
      ? ["Your last turn ended in plain text, so it was shown for you. Use `bot_send`."]
      : []),
  ];
}

/** An incoming message with where it stands in the conversation, for a bot alone. */
export const withChatNote = Effect.fn("BotChat.withNote")(
  function* (
    store: Store,
    text: string,
    message: Pick<
      OrchestrationV2ConversationMessage,
      "id" | "text" | "attachments" | "creationSource" | "scheduledTaskId" | "chat" | "runId"
    >,
    thread: Pick<OrchestrationV2AppThread, "id" | "group"> | null,
    toolsOn: boolean,
  ) {
    if (
      thread === null ||
      !isBotConversation(thread.group) ||
      message.creationSource === "server" ||
      message.scheduledTaskId !== undefined ||
      (text === "" && message.attachments.length === 0) ||
      // A command's text goes to the provider as it is.
      message.text.trimStart().startsWith("/")
    )
      return text;
    const { runs } = yield* store.getThreadRecords(thread.id, ["runs"], {
      latestRunLimit: RUNS_READ,
    });
    const recent = yield* store.getTurnItemTail(thread.id, {
      runIds: runs.map(({ id }) => id),
      types: ["user_message", "assistant_message"],
      limit: ITEMS_READ,
    });
    const rootId = message.chat?.replyTo;
    const before = runs.filter(({ id, status }) => id !== message.runId && status !== "queued");
    const note = chatNote({
      message,
      toolsOn,
      root:
        rootId === undefined
          ? undefined
          : (recent.find((item) => "messageId" in item && item.messageId === rootId) ??
            (yield* chatItem(store, thread.id, rootId))),
      recent,
      latestRunId: before.toSorted((a, b) => a.ordinal - b.ordinal).at(-1)?.id,
    });
    return note.length === 0
      ? text
      : `${text}\n\n<chat_note>\nAdded by Microcode, not by the sender.\n${note.join("\n")}\n</chat_note>`;
  },
  // The note helps; the message itself must arrive whatever happens to it.
  (effect, _store, text, message) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not add the chat note to a bot's message", {
          messageId: message.id,
          cause,
        }).pipe(Effect.as(text)),
      ),
    ),
);
