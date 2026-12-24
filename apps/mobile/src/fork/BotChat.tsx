import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ThreadFeedMessage } from "@t3tools/client-runtime/work-log/thread-feed";
import {
  AuthOrchestrationOperateScope,
  type MessageId,
  type OrchestrationV2ProjectedTurnItem,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  botChat,
  type BotChat,
  chatOf,
  headedThread,
  newReplies,
  QUICK_REACTIONS,
} from "@t3tools/shared/fork/botChat";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { part, plural, T, useGT, useMessages } from "gt-react-native";
import { createContext, use, useEffect, useEffectEvent, useState } from "react";
import { type ColorValue, Platform, Pressable, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import * as Dialog from "../components/ui/Dialog";
import { Menu } from "../components/ui/Menu";
import type { ThreadStatusLineModel } from "../features/threads/thread-context-divider";
import type { ThreadContentPresentation } from "../features/threads/threadContentPresentation";
import { useMessageTimeFormatter } from "../features/threads/useMessageTimeFormatter";
import { useAppActive } from "../lib/appState";
import { cn } from "../lib/cn";
import { tryOpenWebLink } from "../lib/openExternalUrl";
import { scopedThreadKey } from "../lib/scopedEntities";
import { useEnvironmentServerConfig, useQuietThreadShellSelector } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import {
  environmentThreadDetails,
  threadEnvironment,
  unconfirmedEnvironmentAtom,
} from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useQuietThreadStructure } from "../state/use-thread-detail";
import { botActivityShownAtom } from "./botActivity";
import { questionLineKey } from "./botQuestions";
import { BotReplyRootContext } from "./botReplyRoot";
import { useOpenBotReplies } from "./useOpenBotReplies";

type Rows = ReadonlyArray<OrchestrationV2ProjectedTurnItem>;

/** What this needs of the feed's history controls, which importing them would make circular. */
type History = {
  readonly hasMoreHistory: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly gaps: ReadonlyArray<unknown>;
  readonly onLoadEarlier: () => void;
};

type Chat = {
  readonly threadRef: ScopedThreadRef;
  readonly replies: BotChat<OrchestrationV2ProjectedTurnItem>["replies"];
  /** The reply thread on screen, or null in the conversation itself. */
  readonly root: MessageId | null;
  /** The thread's first message is loaded. */
  readonly isWhole: boolean;
};
export const BotChatContext = createContext<Chat | null>(null);

const EMPTY: ReadonlySet<string> = new Set();
const NO_STATUS_ATOM = Atom.make(null);
const CONFIRMED_ATOM = Atom.make(false);

/** Whether a screen shows a bot's conversation as a chat, without the work behind it. */
function useIsBotChat(ref: ScopedThreadRef | null): boolean {
  const root = use(BotReplyRootContext);
  const isBot = useQuietThreadShellSelector(ref, (shell) => isBotConversation(shell?.group));
  const activity = useAtomValue(
    botActivityShownAtom,
    (shown) => ref !== null && scopedThreadKey(ref.environmentId, ref.threadId) in shown,
  );
  return isBot && (root !== null || !activity);
}

/** The rows a screen shows, and what its messages need to show replies and reactions. */
export function useBotChatRows(
  ref: ScopedThreadRef | null,
  rows: Rows,
): { readonly rows: Rows; readonly chat: Chat | null } {
  const root = use(BotReplyRootContext);
  const on = useIsBotChat(ref);
  const runs = useQuietThreadStructure(on ? ref : null)?.projection.runs;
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

const messageIdOf = (row: Rows[number] | undefined): MessageId | null =>
  row !== undefined && "messageId" in row.item ? row.item.messageId : null;

/** What a screen shows of a thread: a bot's conversation, one reply thread of it, or all of it. */
export function useBotView(ref: ScopedThreadRef | null): "chat" | "replies" | null {
  const root = use(BotReplyRootContext);
  return useIsBotChat(ref) ? (root === null ? "chat" : "replies") : null;
}

/** The lines at the end of a conversation, without the question its last message asks anyway. */
export function withoutShownQuestion(
  lines: ReadonlyArray<ThreadStatusLineModel> | undefined,
  rows: Rows,
) {
  const last = messageIdOf(rows.findLast((row) => messageIdOf(row) !== null));
  return lines?.filter(({ key }) => last === null || key !== questionLineKey(last));
}

/** Which of the messages still on their way belong on this screen. */
export function useOwnBotMessages<M extends { readonly chat?: { readonly replyTo: MessageId } }>(
  messages: ReadonlyArray<M>,
): ReadonlyArray<M> {
  const root = use(BotReplyRootContext);
  const own = messages.filter(({ chat }) => (chat?.replyTo ?? null) === root);
  return own.length === messages.length ? messages : own;
}

/**
 * Loads back to the message a reply screen is about, which an old question may have far behind it.
 * Returns the history controls: once that message shows, only gaps after it can still load.
 */
export function useRepliesHistory<H extends History>(
  chat: Chat | null,
  history: H | undefined,
): H | undefined {
  const isDue =
    chat !== null &&
    !chat.isWhole &&
    history !== undefined &&
    history.hasMoreHistory &&
    !history.loading &&
    history.error === null;
  const loadEarlier = useEffectEvent(() => history?.onLoadEarlier());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pages the thread's history until the screen's first message is loaded
  useEffect(() => {
    if (isDue) loadEarlier();
  }, [isDue]);
  if (chat === null || chat.root === null || !chat.isWhole || history === undefined) return history;
  return history.gaps.length > 0 ? { ...history, hasMoreHistory: false } : undefined;
}

/**
 * A message to open at leads to the screen that shows it: this one, or the reply thread it is in,
 * which then opens at it.
 */
export function useOwnJump(
  chat: Chat | null,
  all: Rows,
  shown: Rows,
  messageId: MessageId | null,
): MessageId | null {
  const openReplies = useOpenBotReplies();
  const focused = useIsFocused();
  const isTarget = (row: Rows[number]) => messageIdOf(row) === messageId;
  const elsewhere =
    chat !== null && messageId !== null && !shown.some(isTarget)
      ? all.find(isTarget)?.item
      : undefined;
  const root = elsewhere === undefined ? undefined : chatOf(elsewhere)?.replyTo;
  const key = chat?.root === null && root !== undefined ? messageId : null;
  const open = useEffectEvent(() => {
    if (chat !== null && root !== undefined) openReplies(chat.threadRef, root);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a followed link opens the reply thread once its message has loaded
  useEffect(() => {
    if (key !== null) open();
  }, [key]);
  // A replies screen that is closing, or lacks the message, leaves it to the conversation, which
  // shares the request.
  return root !== undefined ||
    (chat !== null && chat.root !== null && (!focused || !shown.some(isTarget)))
    ? null
    : messageId;
}

/** Longer than a reconnected phone takes to hear of what happened meanwhile. */
const CATCH_UP_MS = 1_500;

/**
 * Whether a message that is not loaded may be looked for further back, or given up. A push can be
 * tapped before its message arrives, while the thread still counts as current.
 */
export function useMayLookBack(ref: ScopedThreadRef | null, messageId: MessageId | null): boolean {
  const isReplies = use(BotReplyRootContext) !== null;
  const isBot = useQuietThreadShellSelector(ref, (shell) => isBotConversation(shell?.group));
  const live = useAtomValue(
    ref === null ? NO_STATUS_ATOM : environmentThreadDetails.statusAtom(ref),
    (status) => status === "live",
  );
  const unconfirmed = useAtomValue(
    ref === null ? CONFIRMED_ATOM : unconfirmedEnvironmentAtom(ref.environmentId),
  );
  const waitsFor = isBot && !isReplies && live && !unconfirmed ? messageId : null;
  const [caughtUpFor, setCaughtUpFor] = useState<MessageId | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer gives the server time to send what is new
  useEffect(() => {
    if (waitsFor === null) return;
    const timer = setTimeout(() => setCaughtUpFor(waitsFor), CATCH_UP_MS);
    return () => clearTimeout(timer);
  }, [waitsFor]);
  return (!isBot && !isReplies) || (waitsFor !== null && caughtUpFor === waitsFor);
}

/** Still loading while nothing said is loaded yet, rather than an empty conversation. */
export const contentOfChat = (
  content: ThreadContentPresentation,
  rows: Rows,
  history: History | undefined,
): ThreadContentPresentation =>
  content.kind === "ready" && rows.length === 0 && history?.hasMoreHistory
    ? { kind: "loading" }
    : content;

/** Reactions and replies need a server that keeps them. */
function useCanChat(ref: ScopedThreadRef | null): boolean {
  const config = useEnvironmentServerConfig(ref?.environmentId ?? null);
  const canOperate = useEnvironmentScope(ref?.environmentId ?? null, AuthOrchestrationOperateScope);
  return canOperate && config?.environment.capabilities.botChat === true;
}

/** Marks the replies on screen as read, here and on every other device. */
export function useMarkRepliesRead(chat: Chat | null) {
  const focused = useIsFocused();
  const active = useAppActive();
  const canChat = useCanChat(chat?.threadRef ?? null);
  const read = useAtomCommand(threadEnvironment.readMessage, { reportFailure: false });
  const last =
    chat === null || chat.root === null
      ? null
      : messageIdOf(newReplies(chat.replies.get(chat.root) ?? []).at(-1));
  const messageId = canChat && focused && active ? last : null;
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

function useReact() {
  const gt = useGT();
  const messages = useMessages();
  const react = useAtomCommand(threadEnvironment.reactToMessage, { reportFailure: false });
  return async (
    { environmentId, threadId }: ScopedThreadRef,
    messageId: MessageId,
    emoji: string,
    remove: boolean,
  ) => {
    const result = await react({ environmentId, input: { threadId, messageId, emoji, remove } });
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    Dialog.alert(
      gt`Could not react`,
      errorDisplayMessage(squashAtomCommandFailure(result), messages) ?? gt`Try again.`,
    );
  };
}

/** React and Reply, among a message's other actions. */
export function BotMessageActions(props: {
  readonly message: ThreadFeedMessage;
  readonly iconColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
}) {
  const chat = use(BotChatContext);
  if (chat === null || props.message.runId === null || props.message.streaming) return null;
  return <Actions {...props} chat={chat} />;
}

function Actions(props: Parameters<typeof BotMessageActions>[0] & { readonly chat: Chat }) {
  const gt = useGT();
  const react = useReact();
  const openReplies = useOpenBotReplies();
  const { chat, message } = props;
  if (!useCanChat(chat.threadRef)) return null;
  const mine = new Set(
    (message.chat?.reactions ?? []).flatMap(({ by, emoji }) => (by === "user" ? [emoji] : [])),
  );
  const button = "h-7 w-7 items-center justify-center";
  const size =
    Platform.OS === "android" ? { width: props.buttonSize, height: props.buttonSize } : undefined;
  return (
    <>
      <Menu
        accessibilityLabel={gt`React`}
        actions={QUICK_REACTIONS.map((emoji) => ({
          id: emoji,
          title: emoji,
          state: mine.has(emoji) ? ("on" as const) : ("off" as const),
        }))}
        onPressAction={({ nativeEvent }) => {
          const emoji = QUICK_REACTIONS.find((one) => one === nativeEvent.event);
          if (emoji) void react(chat.threadRef, message.id, emoji, mine.has(emoji));
        }}
      >
        <View className={button} style={size}>
          <SymbolView
            name="face.smiling"
            size={props.iconSize}
            tintColor={props.iconColor}
            type="monochrome"
          />
        </View>
      </Menu>
      {chat.root === null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Reply in thread`}
          onPress={() => openReplies(chat.threadRef, headedThread(message))}
          className={button}
          style={size}
        >
          <SymbolView
            name="bubble.left"
            size={props.iconSize}
            tintColor={props.iconColor}
            type="monochrome"
          />
        </Pressable>
      ) : null}
    </>
  );
}

/** Where a message came from, its reactions and its replies, under the message. */
export function BotMessageFooter(props: { readonly message: ThreadFeedMessage; end?: boolean }) {
  const chat = use(BotChatContext);
  const { message } = props;
  const replies = chat?.root === null ? chat.replies.get(headedThread(message)) : undefined;
  const { source, reactions = [], deletedAt } = message.chat ?? {};
  const place = source?.place ?? (source?.url === undefined ? undefined : source.app);
  if (chat === null || (!place && !replies && reactions.length === 0 && !deletedAt)) return null;
  const url = source?.url;
  return (
    <View
      className={cn(
        "max-w-full flex-row flex-wrap items-center gap-x-2 gap-y-1",
        props.end ? "mt-1 justify-end pr-1" : "mt-1.5",
      )}
    >
      {deletedAt ? (
        <Text className="text-xs text-foreground-muted">
          <T>Deleted</T>
        </Text>
      ) : null}
      {place === undefined ? null : url === undefined ? (
        <Text numberOfLines={1} className="shrink text-xs text-foreground-muted">
          {place}
        </Text>
      ) : (
        <Pressable
          accessibilityRole="link"
          hitSlop={8}
          onPress={() => void tryOpenWebLink(url)}
          className="shrink active:opacity-70"
        >
          <Text numberOfLines={1} className="text-xs text-foreground-muted">
            {place}
          </Text>
        </Pressable>
      )}
      {reactions.length > 0 ? <Reactions chat={chat} message={message} /> : null}
      {replies && replies.length > 0 ? (
        <RepliesLink chat={chat} message={message} replies={replies} />
      ) : null}
    </View>
  );
}

function Reactions({
  chat,
  message,
}: {
  readonly chat: Chat;
  readonly message: ThreadFeedMessage;
}) {
  const gt = useGT();
  const react = useReact();
  const canChat = useCanChat(chat.threadRef);
  const given = message.chat?.reactions ?? [];
  return [...new Set(given.map(({ emoji }) => emoji))].map((emoji) => {
    const by = given.filter((one) => one.emoji === emoji);
    const mine = by.some((one) => one.by === "user");
    return (
      <Pressable
        key={emoji}
        accessibilityRole="button"
        accessibilityLabel={
          mine ? gt`Take back ${{ emoji }}` : gt`React with ${{ emoji }}, as the bot did`
        }
        accessibilityState={{ selected: mine, disabled: !canChat }}
        disabled={!canChat}
        hitSlop={8}
        onPress={() => void react(chat.threadRef, message.id, emoji, mine)}
        className={cn(
          "min-h-6 flex-row items-center gap-1 rounded-full border px-2 active:opacity-70",
          mine ? "border-primary bg-primary/10" : "border-border-subtle bg-grouped-card",
        )}
      >
        <Text className="text-xs">{emoji}</Text>
        {by.length > 1 ? (
          <Text className="text-xs font-t3-medium text-foreground-muted">{by.length}</Text>
        ) : null}
      </Pressable>
    );
  });
}

function RepliesLink(props: {
  readonly chat: Chat;
  readonly message: ThreadFeedMessage;
  readonly replies: Rows;
}) {
  const gt = useGT();
  const openReplies = useOpenBotReplies();
  const formatTime = useMessageTimeFormatter();
  const others = (rows: Rows) =>
    rows.filter((row) => ![null, props.message.id].includes(messageIdOf(row))).length;
  const count = others(props.replies);
  const unread = others(newReplies(props.replies));
  if (count === 0) return null;
  const last = props.replies.at(-1)!.item;
  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={10}
      onPress={() => openReplies(props.chat.threadRef, headedThread(props.message))}
      className="flex-row items-center gap-1.5 active:opacity-70"
    >
      <Text className="font-t3-medium text-xs text-foreground-muted">
        {unread > 0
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
      </Text>
      <Text className="font-chrome text-xs tabular-nums text-foreground-muted">
        {formatTime(DateTime.formatIso(last.startedAt ?? last.updatedAt))}
      </Text>
    </Pressable>
  );
}

/** Names the app a message came from, as the mark on an agent's message names the agent. */
export function BotSourceMark(props: {
  readonly message: Pick<ThreadFeedMessage, "chat">;
  /** Outside a message's bubble. */
  readonly plain?: boolean;
}) {
  const app = props.message.chat?.source?.app;
  if (app === undefined) return null;
  return (
    <View className="flex-row items-center gap-1.5">
      <SymbolView
        name="bubble.left.and.bubble.right"
        size={props.plain ? 11 : 14}
        weight="medium"
        tintColorClassName={
          props.plain ? "accent-foreground-muted" : "accent-user-bubble-foreground-muted"
        }
        type="monochrome"
      />
      <Text
        numberOfLines={1}
        className={cn(
          "min-w-0 shrink font-t3-medium",
          props.plain
            ? "text-2xs text-foreground-muted"
            : "text-sm text-user-bubble-foreground-muted",
        )}
      >
        {app}
      </Text>
    </View>
  );
}
