import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef, ThreadGroup } from "@t3tools/contracts";
import {
  AuthOrchestrationOperateScope,
  type MessageId,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { COMPACT_COMMAND_PATTERN } from "@t3tools/client-runtime/state/context-window";
import { runningThreads } from "@t3tools/client-runtime/state/bot-mark";
import { resolveThreadConnectionStatus } from "@t3tools/client-runtime/state/models";
import {
  botChat,
  type BotChat,
  chatOf,
  botWork,
  type BotWork,
  headedThread,
  newReplies,
} from "@t3tools/shared/fork/botChat";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";
import * as DateTime from "effect/DateTime";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { MessageSquareReplyIcon, MessagesSquareIcon } from "lucide-react";
import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useEffectEvent,
  useSyncExternalStore,
} from "react";

import { Button, InlineButton } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { queuedRunEditDraftId } from "../composerDraftStore";
import { getDocumentActivity, subscribeDocumentActivity } from "../lib/documentActivity";
import { useRightPanelSheetLayout } from "../hooks/useRightPanelSheetLayout";
import { useOwnerWindow } from "../lib/ownerWindow";
import { cn } from "../lib/utils";
import { useRightPanelStore } from "../rightPanelStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  readThreadShell,
  useQuietThreadProjection,
  useQuietThreadShellSelector,
  useServerConfigs,
  useTimelineVisibleTurnItems,
} from "../state/entities";
import { environmentServerConfigsAtom } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { environmentThreadShells, threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { formatDayAwareTimestamp } from "../timestampFormat";
import type { ChatMessage } from "../types";
import { isBotActivityShown, useActivityShown } from "./botActivity";
import { ThreadActivityRing } from "./ThreadActivityRing";

type Rows = ReadonlyArray<OrchestrationV2ProjectedTurnItem>;

/** Set in a panel that shows one reply thread of the bot instead of the whole conversation. */
export const BotReplyRootContext = createContext<MessageId | null>(null);

/** Whether a view shows a bot's conversation as a chat, without the work behind it. */
function useIsBotChat(ref: ScopedThreadRef | null): boolean {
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
  /** What still goes on, by the message its outcome goes under. */
  readonly work: ReadonlyMap<string, BotWork>;
};
const ChatContext = createContext<Chat | null>(null);

const EMPTY: ReadonlySet<string> = new Set();

/** The rows a view shows, and what its messages need to show their replies. */
export function useBotChatRows(
  ref: ScopedThreadRef | null,
  rows: Rows,
  /** Messages the server has not confirmed yet. */
  sending: ReadonlyArray<ChatMessage> = [],
): { readonly rows: Rows; readonly chat: Chat | null } {
  const root = use(BotReplyRootContext);
  const on = useIsBotChat(ref);
  const runningNow = useAtomValue(environmentThreadShells.quietThreadShellsAtom, (threads) =>
    on && ref !== null ? runningThreads(threads, ref) : "",
  );
  // Whether it still works is unknown while the server cannot be reached.
  const connected = useQuietThreadShellSelector(
    ref,
    (shell) => shell !== null && resolveThreadConnectionStatus(shell) === null,
  );
  const projection = useQuietThreadProjection(on ? ref : null)?.projection;
  const runs = projection?.runs;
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
  const work = new Map(
    connected && projection !== undefined
      ? botWork({
          rows,
          runs: projection.runs,
          messages: projection.messages,
          running: runningNow === "" ? [] : runningNow.split("\n"),
        })
      : [],
  );
  if (connected)
    for (const message of sending)
      if (!rows.some(({ item }) => "messageId" in item && item.messageId === message.id))
        work.set(headedThread(message), "working");
  return {
    chat: { threadRef: ref, replies, root, isWhole: root === null || top !== undefined, work },
    rows:
      root === null ? main : [...(top === undefined ? [] : [top]), ...(replies.get(root) ?? [])],
  };
}

/** Sent here and accepted, but not yet in the conversation, so its panel must not look back for it. */
const arriving = new Set<MessageId>();

/** Loads back to the message a reply panel is about, which an old question may have far behind it. */
export function useRepliesFromStart(
  chat: Chat | null,
  history:
    | {
        readonly hasMoreHistory: boolean;
        readonly loading: boolean;
        readonly error: string | null;
        readonly onLoadEarlier: () => void;
      }
    | undefined,
) {
  const isDue =
    chat !== null &&
    !chat.isWhole &&
    history !== undefined &&
    history.hasMoreHistory &&
    !history.loading &&
    history.error === null;
  const loadEarlier = useEffectEvent(() => {
    if (chat?.root && !arriving.has(chat.root)) history?.onLoadEarlier();
  });
  const arrived = chat !== null && chat.root !== null && chat.isWhole ? chat.root : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pages the thread's history until the panel's first message is loaded
  useEffect(() => {
    if (isDue) loadEarlier();
    if (arrived !== null) arriving.delete(arrived);
  }, [isDue, arrived]);
}

/** Marks the replies in an open panel as read, here and on every other device. */
export function useMarkRepliesRead(chat: Chat | null) {
  const view = useOwnerWindow();
  const viewed = useSyncExternalStore(
    (listener) => subscribeDocumentActivity(listener, view),
    () => {
      const { visible, focused } = getDocumentActivity(view);
      return visible && focused;
    },
  );
  const read = useAtomCommand(threadEnvironment.readMessage, { reportFailure: false });
  const canChat = useCanChat(chat?.threadRef ?? null);
  const last =
    chat === null || chat.root === null
      ? undefined
      : newReplies(chat.replies.get(chat.root) ?? []).at(-1)?.item;
  const messageId =
    canChat && viewed && last !== undefined && "messageId" in last ? last.messageId : null;
  const markRead = useEffectEvent((id: MessageId) => {
    if (chat === null) return;
    const { environmentId, threadId } = chat.threadRef;
    void read({ environmentId, input: { threadId, messageId: id } });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the server which reply is on screen
  useEffect(() => {
    if (messageId !== null) markRead(messageId);
  }, [messageId]);
}

/** History controls once a panel shows its first message: only what is missing after it can load. */
export const withoutEarlier = <
  H extends { readonly hasMoreHistory: boolean; readonly gaps?: ReadonlyArray<unknown> },
>(
  history: H | undefined,
): H | undefined => (history?.gaps?.length ? { ...history, hasMoreHistory: false } : undefined);

/** A link to a message leads to the view that shows it: this one, or the reply thread it is in. */
export function useOwnCitation<
  R extends { readonly key: string; readonly citation: { readonly messageId: string } },
>(chat: Chat | null, all: Rows, shown: Rows, request: R | null | undefined): R | null {
  const cites = ({ item }: Rows[number]) =>
    "messageId" in item && item.messageId === request?.citation.messageId;
  const elsewhere =
    chat !== null && request != null && !shown.some(cites) ? all.find(cites)?.item : undefined;
  const root =
    chat?.root === null && elsewhere !== undefined ? chatOf(elsewhere)?.replyTo : undefined;
  const key = root === undefined ? null : request!.key;
  const open = useEffectEvent(() => {
    if (chat !== null && root !== undefined) openReplies(chat.threadRef, root);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a followed link opens the panel once its message has loaded
  useEffect(() => {
    if (key !== null) open();
  }, [key]);
  return elsewhere === undefined ? (request ?? null) : null;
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

/** Whether the row around is part of a bot's chat, where an answer follows its message closely. */
export const useInBotChat = () => use(ChatContext) !== null;

/** What the composer of this view adds to a message. */
export function useBotReplyTarget() {
  const root = use(BotReplyRootContext);
  return root === null ? undefined : { replyTo: root };
}

/** Replies need a server that keeps them. */
function useCanChat(ref: ScopedThreadRef | null): boolean {
  const configs = useServerConfigs();
  const config = ref === null ? undefined : configs.get(ref.environmentId);
  const canOperate = useEnvironmentScope(ref?.environmentId ?? null, AuthOrchestrationOperateScope);
  return canOperate && config?.environment.capabilities.botChat === true;
}

/** Reply, among a message's other actions. */
export function BotMessageActions({ message }: { message: ChatMessage }) {
  const chat = use(ChatContext);
  if (chat === null || chat.root !== null || message.runId === null || message.streaming)
    return null;
  return <ReplyAction chat={chat} message={message} />;
}

function ReplyAction({ chat, message }: { chat: Chat; message: ChatMessage }) {
  const gt = useGT();
  if (!useCanChat(chat.threadRef)) return null;
  return (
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
  );
}

export const openReplies = (ref: ScopedThreadRef, messageId: MessageId) =>
  useRightPanelStore.getState().openReplies(ref, messageId);

/** Opens the replies of a message sent here, where the panel has room beside the conversation. */
export function useOpenSentReplies() {
  const root = use(BotReplyRootContext);
  const covers = useRightPanelSheetLayout();
  return (
    ref: ScopedThreadRef,
    message: { readonly id: MessageId; readonly text: string },
    /** Of a thread this message starts. */
    group: ThreadGroup | undefined,
  ) => {
    const config = appAtomRegistry.get(environmentServerConfigsAtom).get(ref.environmentId);
    if (
      root === null &&
      !covers &&
      config?.environment.capabilities.botChat === true &&
      isBotConversation(group ?? readThreadShell(ref)?.group) &&
      !isBotActivityShown(ref) &&
      !COMPACT_COMMAND_PATTERN.test(message.text)
    ) {
      arriving.add(message.id);
      useRightPanelStore.getState().openReplies(ref, message.id, true);
    }
  };
}

/** Where a message came from, its replies, and whether the bot is still on it, under the message. */
export function BotMessageFooter(props: { message: ChatMessage; end?: boolean }) {
  const chat = use(ChatContext);
  const { message } = props;
  const replies = chat?.root === null ? chat.replies.get(headedThread(message)) : undefined;
  const work = chat?.root === null ? chat.work.get(headedThread(message)) : undefined;
  const { source, deletedAt } = message.chat ?? {};
  const place = source?.place ?? (source?.url === undefined ? undefined : source.app);
  if (chat === null || (!place && !replies && !work && !deletedAt)) return null;
  return (
    <div
      className={cn(
        "flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground",
        props.end ? "justify-end pe-1" : "mt-1.5",
      )}
    >
      {deletedAt ? <T>Deleted</T> : null}
      {place === undefined ? null : source?.url ? (
        <a
          href={source.url}
          target="_blank"
          rel="noreferrer"
          className="truncate rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          {place}
        </a>
      ) : (
        <span className="truncate">{place}</span>
      )}
      {replies && replies.length > 0 ? (
        <RepliesLink chat={chat} message={message} replies={replies} />
      ) : null}
      {work ? <WorkMark work={work} /> : null}
    </div>
  );
}

function WorkMark({ work }: { work: BotWork }) {
  const gt = useGT();
  return (
    <span
      role="img"
      aria-label={work === "working" ? gt`Working` : gt`Waiting for a thread it started`}
      className="flex"
    >
      <ThreadActivityRing state={work} className="size-3.5" />
    </span>
  );
}

/** At the end of a reply thread, where the answer will appear. */
export function BotReplyWork({ chat }: { chat: Chat }) {
  const work = chat.root === null ? undefined : chat.work.get(chat.root);
  return work === undefined ? null : (
    <div className="chat-content-lane px-1 pb-2 text-muted-foreground">
      <WorkMark work={work} />
    </div>
  );
}

function RepliesLink(props: { chat: Chat; message: ChatMessage; replies: Rows }) {
  const gt = useGT();
  const m = useMessages();
  const others = (rows: Rows) =>
    rows.filter(({ item }) => "messageId" in item && item.messageId !== props.message.id).length;
  const count = others(props.replies);
  const unread = others(newReplies(props.replies));
  // A reply that stands in for the message above it, which is not loaded, still leads to its thread.
  if (count === 0 && props.message.chat?.replyTo === undefined) return null;
  const last = props.replies.at(-1)!.item;
  const at = DateTime.formatIso(last.startedAt ?? last.updatedAt);
  return (
    <span className="flex items-center gap-1.5">
      <InlineButton onClick={() => openReplies(props.chat.threadRef, headedThread(props.message))}>
        {count === 0
          ? gt`Replies`
          : unread > 0
            ? gt`${plural(
                { count: unread },
                {
                  one: part`${{ count: unread }} new reply`,
                  other: part`${{ count: unread }} new replies`,
                },
              )}`
            : gt`${plural(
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

/** What stands below a bot's conversation, or null for any other view. */
export function useBotChatFooter(ref: ScopedThreadRef | null) {
  const { rows, chat } = useBotChatRows(ref, useTimelineVisibleTurnItems(ref));
  if (chat === null) return null;
  const last = rows.findLast(({ item }) => "messageId" in item)?.item;
  return {
    isReply: chat.root !== null,
    lastMessageId: last !== undefined && "messageId" in last ? last.messageId : undefined,
  };
}

/** Names the app a message came from, as the mark on an agent's message names the agent. */
export function BotSourceMark({ message }: { message: Pick<ChatMessage, "chat"> | null }) {
  const app = message?.chat?.source?.app;
  if (app === undefined) return null;
  return (
    <div className="mb-1 flex items-center gap-1.5 text-sm text-muted-foreground">
      <MessagesSquareIcon className="size-4 shrink-0 stroke-2" />
      <span className="truncate">{app}</span>
    </div>
  );
}
