import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  AuthOrchestrationOperateScope,
  type MessageId,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  botChat,
  type BotChat,
  chatOf,
  headedThread,
  QUICK_REACTIONS,
} from "@t3tools/shared/fork/botChat";
import { isBotConversation, plainLine } from "@t3tools/shared/fork/botHighlight";
import * as DateTime from "effect/DateTime";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { MessageSquareReplyIcon, SmilePlusIcon } from "lucide-react";
import { createContext, type ReactNode, use } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { Button, InlineButton } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { queuedRunEditDraftId } from "../composerDraftStore";
import { resolveStorage } from "../lib/storage";
import { cn } from "../lib/utils";
import { useRightPanelStore } from "../rightPanelStore";
import {
  useQuietThreadProjection,
  useQuietThreadShellSelector,
  useServerConfigs,
  useTimelineVisibleTurnItems,
} from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { formatDayAwareTimestamp } from "../timestampFormat";
import type { ChatMessage } from "../types";

type Rows = ReadonlyArray<OrchestrationV2ProjectedTurnItem>;

/** Bots whose work the person chose to see, for as long as the window is open. */
const useActivityShown = create<{ readonly keys: ReadonlySet<string> }>(() => ({
  keys: new Set(),
}));

export const isBotActivityShown = (ref: ScopedThreadRef) =>
  useActivityShown.getState().keys.has(scopedThreadKey(ref));

export const toggleBotActivity = (ref: ScopedThreadRef) =>
  useActivityShown.setState(({ keys }) => {
    const next = new Set(keys);
    if (!next.delete(scopedThreadKey(ref))) next.add(scopedThreadKey(ref));
    return { keys: next };
  });

/** Set in a panel that shows one reply thread of the bot instead of the whole conversation. */
export const BotReplyRootContext = createContext<MessageId | null>(null);

/** Whether a view shows a bot's conversation as a chat, without the work behind it. */
export function useIsBotChat(ref: ScopedThreadRef | null): boolean {
  const root = use(BotReplyRootContext);
  const isBot = useQuietThreadShellSelector(ref, (shell) => isBotConversation(shell?.group));
  const activity = useActivityShown(({ keys }) => ref !== null && keys.has(scopedThreadKey(ref)));
  return isBot === true && (root !== null || !activity);
}

type Chat = {
  readonly threadRef: ScopedThreadRef;
  readonly replies: BotChat<OrchestrationV2ProjectedTurnItem>["replies"];
  /** The reply thread on screen, or null in the conversation itself. */
  readonly root: MessageId | null;
  /** The thread's first message is loaded. */
  readonly isWhole: boolean;
};
const ChatContext = createContext<Chat | null>(null);

const EMPTY: ReadonlySet<string> = new Set();

/** The rows a view shows, and what its messages need to show replies and reactions. */
export function useBotChatRows(
  ref: ScopedThreadRef | null,
  rows: Rows,
): { readonly rows: Rows; readonly chat: Chat | null } {
  const root = use(BotReplyRootContext);
  const on = useIsBotChat(ref);
  const runs = useQuietThreadProjection(on ? ref : null)?.projection.runs;
  if (!on || ref === null) return { rows, chat: null };
  const running =
    runs === undefined
      ? EMPTY
      : new Set<string>(runs.flatMap((run) => (run.completedAt === null ? [run.id] : [])));
  const { main, replies } = botChat(rows, (runId) => !running.has(runId));
  const top =
    root === null
      ? undefined
      : main.find(({ item }) => "messageId" in item && item.messageId === root);
  return {
    chat: { threadRef: ref, replies, root, isWhole: root === null || top !== undefined },
    rows:
      root === null ? main : [...(top === undefined ? [] : [top]), ...(replies.get(root) ?? [])],
  };
}

/** Each view of a thread remembers its own rows and scroll position. */
export const botChatViewKey = (threadKey: string | null, chat: Chat | null) =>
  threadKey === null || chat === null ? threadKey : `${threadKey}#${chat.root ?? "chat"}`;

/** Which of the messages still on their way belong in this view. */
export function useOwnMessages(messages: ReadonlyArray<ChatMessage>): ReadonlyArray<ChatMessage> {
  const root = use(BotReplyRootContext);
  const own = messages.filter(({ chat }) => (chat?.replyTo ?? null) === root);
  return own.length === messages.length ? messages : own;
}

export function BotChatProvider(props: { chat: Chat | null; children: ReactNode }) {
  return <ChatContext value={props.chat}>{props.children}</ChatContext>;
}

/** What the composer of this view adds to a message. */
export function useBotReplyTarget() {
  const root = use(BotReplyRootContext);
  return root === null ? undefined : { replyTo: root };
}

/** Reactions and replies need a server that keeps them. */
function useCanChat(ref: ScopedThreadRef): boolean {
  const config = useServerConfigs().get(ref.environmentId);
  const canOperate = useEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope);
  return canOperate && config?.environment.capabilities.botChat === true;
}

function useReact() {
  const m = useMessages();
  const gt = useGT();
  const react = useAtomCommand(threadEnvironment.reactToMessage, { reportFailure: false });
  return async (
    { environmentId, threadId }: ScopedThreadRef,
    messageId: MessageId,
    emoji: string,
    remove: boolean,
  ) => {
    const result = await react({ environmentId, input: { threadId, messageId, emoji, remove } });
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not react`,
        description: thrownErrorMessage(squashAtomCommandFailure(result), m),
      }),
    );
  };
}

/** The message a row stands for, once the server has it. */
const messageOf = (message: ChatMessage) => (message.streaming ? null : message.id);

/** React and Reply, among a message's other actions. */
export function BotMessageActions({ message }: { message: ChatMessage }) {
  const chat = use(ChatContext);
  if (chat === null || message.runId === null) return null;
  return <Actions chat={chat} message={message} />;
}

function Actions({ chat, message }: { chat: Chat; message: ChatMessage }) {
  const gt = useGT();
  const react = useReact();
  const canChat = useCanChat(chat.threadRef);
  const messageId = messageOf(message);
  if (!canChat || messageId === null) return null;
  const mine = new Set(
    (message.chat?.reactions ?? []).flatMap(({ by, emoji }) => (by === "user" ? [emoji] : [])),
  );
  return (
    <>
      <Popover>
        <PopoverTrigger
          render={
            <Button type="button" size="xs" variant="ghost" aria-label={gt`React`}>
              <SmilePlusIcon className="size-3" />
            </Button>
          }
        />
        <PopoverPopup padding="none" side="top">
          <div className="flex gap-0.5 p-1" role="group" aria-label={gt`Reactions`}>
            {QUICK_REACTIONS.map((emoji) => (
              <Button
                key={emoji}
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={gt`React with ${{ emoji }}`}
                aria-pressed={mine.has(emoji)}
                onClick={() => void react(chat.threadRef, messageId, emoji, mine.has(emoji))}
              >
                <span aria-hidden className="text-base">
                  {emoji}
                </span>
              </Button>
            ))}
          </div>
        </PopoverPopup>
      </Popover>
      {chat.root === null ? (
        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-label={gt`Reply in thread`}
              onClick={() => openReplies(chat.threadRef, headedThread(message))}
            />
          }
          label={gt`Reply in thread`}
        >
          <MessageSquareReplyIcon className="size-3" />
        </SharedTooltipTrigger>
      ) : null}
    </>
  );
}

export const openReplies = (ref: ScopedThreadRef, messageId: MessageId) =>
  useRightPanelStore.getState().openReplies(ref, messageId);

/** Where a message came from, its reactions and its replies, under the message. */
export function BotMessageFooter(props: { message: ChatMessage; end?: boolean }) {
  const chat = use(ChatContext);
  const { message } = props;
  const replies = chat?.root === null ? chat.replies.get(headedThread(message)) : undefined;
  const { source, reactions = [], deletedAt } = message.chat ?? {};
  if (chat === null || (!source && !replies && reactions.length === 0 && !deletedAt)) return null;
  return (
    <div
      className={cn(
        "flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground",
        props.end ? "justify-end pe-1" : "mt-1.5",
      )}
    >
      {deletedAt ? <T>Deleted</T> : null}
      {source ? (
        source.url ? (
          <a
            href={source.url}
            target="_blank"
            rel="noreferrer"
            className="truncate rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          >
            {source.label}
          </a>
        ) : (
          <span className="truncate">{source.label}</span>
        )
      ) : null}
      {reactions.length > 0 ? <Reactions chat={chat} message={message} /> : null}
      {replies && replies.length > 0 ? (
        <RepliesLink chat={chat} message={message} replies={replies} />
      ) : null}
    </div>
  );
}

function Reactions({ chat, message }: { chat: Chat; message: ChatMessage }) {
  const gt = useGT();
  const react = useReact();
  const canChat = useCanChat(chat.threadRef);
  const messageId = messageOf(message);
  const given = message.chat?.reactions ?? [];
  return (
    <span className="flex flex-wrap items-center gap-1">
      {[...new Set(given.map(({ emoji }) => emoji))].map((emoji) => {
        const by = given.filter((one) => one.emoji === emoji);
        const mine = by.some((one) => one.by === "user");
        return (
          <button
            key={emoji}
            type="button"
            disabled={!canChat || messageId === null}
            aria-pressed={mine}
            aria-label={
              mine ? gt`Take back ${{ emoji }}` : gt`React with ${{ emoji }}, as the bot did`
            }
            onClick={() => messageId && void react(chat.threadRef, messageId, emoji, mine)}
            className={cn(
              "flex h-5 items-center gap-1 rounded-full border border-border bg-card px-1.5 text-2xs tabular-nums focus-visible:outline-2 focus-visible:outline-ring",
              mine && "bg-accent text-accent-foreground",
            )}
          >
            <span aria-hidden>{emoji}</span>
            {by.length > 1 ? by.length : null}
          </button>
        );
      })}
    </span>
  );
}

function RepliesLink(props: { chat: Chat; message: ChatMessage; replies: Rows }) {
  const gt = useGT();
  const m = useMessages();
  const count = props.replies.filter(
    ({ item }) => "messageId" in item && item.messageId !== props.message.id,
  ).length;
  if (count === 0) return null;
  const last = props.replies.at(-1)!.item;
  const at = DateTime.formatIso(last.startedAt ?? last.updatedAt);
  return (
    <span className="flex items-center gap-1.5">
      <InlineButton onClick={() => openReplies(props.chat.threadRef, headedThread(props.message))}>
        {gt`${plural(
          { count },
          { one: part`${{ count }} reply`, other: part`${{ count }} replies` },
        )}`}
      </InlineButton>
      <span className="tabular-nums">
        {formatDayAwareTimestamp(at, "locale", undefined, undefined, m)}
      </span>
    </span>
  );
}

/** What a reply panel's composer holds, apart from the draft of the conversation itself. */
export function useBotReplyDraft(ref: ScopedThreadRef) {
  const root = use(BotReplyRootContext);
  return root === null ? null : queuedRunEditDraftId(ref, `reply:${root}`);
}

const useRepliesRead = create<{ readonly since: number; readonly at: Record<string, number> }>()(
  persist(() => ({ since: Date.now(), at: {} as Record<string, number> }), {
    name: "microcode:bot-replies-read:v1",
    storage: createJSONStorage(() =>
      resolveStorage(typeof window === "undefined" ? undefined : window.localStorage),
    ),
  }),
);
const READ_KEPT = 200;

const timeOf = ({ item }: Rows[number]) => DateTime.toEpochMillis(item.startedAt ?? item.updatedAt);

const readKey = (ref: ScopedThreadRef, root: string) => `${scopedThreadKey(ref)}#${root}`;

/** The person has this reply thread open. */
export function markRepliesRead(ref: ScopedThreadRef, root: MessageId, at: number) {
  const key = readKey(ref, root);
  if ((useRepliesRead.getState().at[key] ?? 0) >= at) return;
  useRepliesRead.setState((state) => ({
    ...state,
    at: Object.fromEntries(
      Object.entries({ ...state.at, [key]: at })
        .sort(([, a], [, b]) => b - a)
        .slice(0, READ_KEPT),
    ),
  }));
}

type UnreadThread = { readonly root: MessageId; readonly count: number; readonly text: string };

/** What stands below a bot's conversation, or null for any other view. */
export function useBotChatFooter(ref: ScopedThreadRef | null) {
  const { rows, chat } = useBotChatRows(ref, useTimelineVisibleTurnItems(ref));
  const read = useRepliesRead();
  if (chat === null) return null;
  const last = rows.findLast(({ item }) => "messageId" in item)?.item;
  const unread: UnreadThread[] = [];
  for (const [root, replies] of chat.root === null ? chat.replies : []) {
    const own = replies.findLast(({ item }) => item.type === "user_message");
    const since = Math.max(
      read.since,
      read.at[readKey(chat.threadRef, root)] ?? 0,
      own === undefined ? 0 : timeOf(own),
    );
    const fresh = replies.filter(
      (row) => row.item.type === "assistant_message" && timeOf(row) > since,
    );
    const top = rows.find(
      ({ item }) =>
        "messageId" in item && (item.messageId === root || chatOf(item)?.replyTo === root),
    )?.item;
    if (fresh.length === 0 || (top?.type !== "user_message" && top?.type !== "assistant_message"))
      continue;
    unread.push({
      root: root as MessageId,
      count: fresh.length,
      text: plainLine(top.chat?.shown ?? top.text, 80),
    });
  }
  return {
    threadRef: chat.threadRef,
    isReply: chat.root !== null,
    lastMessageId: last !== undefined && "messageId" in last ? last.messageId : undefined,
    lastAt: rows.length === 0 ? 0 : timeOf(rows.at(-1)!),
    unread,
  };
}

/** Replies the person has not opened. Their messages may be far up, so the end names them. */
export function UnreadReplies(props: {
  threadRef: ScopedThreadRef;
  unread: readonly UnreadThread[];
}) {
  const gt = useGT();
  if (props.unread.length === 0) return null;
  return (
    <ul
      aria-label={gt`New replies`}
      className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-1.5 px-1 pb-2 text-xs"
    >
      {props.unread.map(({ root, count, text }) => (
        <li key={root} className="flex items-baseline gap-1.5">
          <MessageSquareReplyIcon
            aria-hidden
            className="mt-0.5 size-3.5 shrink-0 self-start text-primary"
          />
          <InlineButton onClick={() => openReplies(props.threadRef, root)}>
            {gt`${plural(
              { count },
              { one: part`${{ count }} new reply`, other: part`${{ count }} new replies` },
            )}`}
          </InlineButton>
          <span className="line-clamp-1 min-w-0 text-muted-foreground wrap-anywhere" dir="auto">
            {text}
          </span>
        </li>
      ))}
    </ul>
  );
}
