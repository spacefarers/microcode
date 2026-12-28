import { useAtomValue } from "@effect/atom-react";
import {
  botWorkActivityLabel,
  MAX_BOT_WAITING_LINKS,
  parseBotWaitingThreads,
  runningThreads,
  serializeBotWaitingThreads,
} from "@t3tools/client-runtime/state/bot-mark";
import {
  type EnvironmentThreadShell,
  resolveThreadConnectionStatus,
} from "@t3tools/client-runtime/state/models";
import type { ThreadFeedMessage } from "@t3tools/client-runtime/work-log/thread-feed";
import type {
  EnvironmentId,
  MessageId,
  OrchestrationV2ProjectedTurnItem,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { botWork, type BotWork, flatBotChat, workByNewest } from "@t3tools/shared/fork/botChat";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";
import {
  botParentChat,
  botThreadTitle,
  isBotGroup,
  isPrimaryBot,
} from "@t3tools/shared/fork/threadBots";
import { Atom } from "effect/reactivity";
import { T, useGT, useMessages, Var } from "gt-react-native";
import { createContext, Fragment, use, useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import type { ThreadStatusLineModel } from "../features/threads/thread-context-divider";
import type { ThreadContentPresentation } from "../features/threads/threadContentPresentation";
import { useOpenLinkedThread } from "../features/threads/useOpenLinkedThread";
import { cn } from "../lib/cn";
import { tryOpenWebLink } from "../lib/openExternalUrl";
import { scopedThreadKey } from "../lib/scopedEntities";
import { useQuietThreadShellSelector } from "../state/entities";
import {
  environmentThreadDetails,
  environmentThreadShells,
  unconfirmedEnvironmentAtom,
} from "../state/threads";
import { useQuietThreadStructure } from "../state/use-thread-detail";
import { botActivityShownAtom } from "./botActivity";
import { questionLineKey } from "./botQuestions";
import { hiddenPrimaryBotEnvironmentIdsAtom } from "./botThreads";
import { ThreadActivityRing } from "./ThreadActivityRing";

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
  /** What still goes on, by the message it shows under. */
  readonly work: ReadonlyMap<string, BotWork>;
  readonly environmentId: EnvironmentId;
};
export const BotChatContext = createContext<Chat | null>(null);

const EMPTY: ReadonlySet<string> = new Set();
const NO_STATUS_ATOM = Atom.make(null);
const CONFIRMED_ATOM = Atom.make(false);

/** Whether a screen shows a bot's conversation as a chat, without the work behind it. */
export function useIsBotChat(ref: ScopedThreadRef | null): boolean {
  const isBot = useQuietThreadShellSelector(ref, (shell) => isBotConversation(shell?.group));
  const activity = useAtomValue(
    botActivityShownAtom,
    (shown) => ref !== null && scopedThreadKey(ref.environmentId, ref.threadId) in shown,
  );
  return isBot && !activity;
}

/** The rows a screen shows, and what its messages say of the work they led to. */
export function useBotChatRows(
  ref: ScopedThreadRef | null,
  allRows: Rows,
): { readonly rows: Rows; readonly chat: Chat | null } {
  const on = useIsBotChat(ref);
  const runningNow = useAtomValue(environmentThreadShells.quietThreadShellsAtom, (threads) =>
    on && ref !== null ? runningThreads(threads, ref) : "",
  );
  // Whether it still works is unknown while the server cannot be reached.
  const connected = useQuietThreadShellSelector(
    ref,
    (shell) => shell !== null && resolveThreadConnectionStatus(shell) === null,
  );
  const projection = useQuietThreadStructure(on ? ref : null)?.projection;
  const runs = projection?.runs;
  if (!on || ref === null) return { rows: allRows, chat: null };
  const running =
    runs === undefined
      ? EMPTY
      : new Set<string>(runs.flatMap((run) => (run.completedAt === null ? [run.id] : [])));
  const rows = flatBotChat(allRows, (runId) => !running.has(runId));
  const work =
    connected && projection !== undefined
      ? workByNewest(
          rows,
          botWork({
            rows: allRows,
            runs: projection.runs,
            messages: projection.messages,
            running: runningNow === "" ? [] : runningNow.split("\n"),
          }),
        )
      : new Map<string, BotWork>();
  return { chat: { work, environmentId: ref.environmentId }, rows };
}

const messageIdOf = (row: Rows[number] | undefined): MessageId | null =>
  row !== undefined && "messageId" in row.item ? row.item.messageId : null;

/** The lines at the end of a conversation, without the question its last message asks anyway. */
export function withoutShownQuestion(
  lines: ReadonlyArray<ThreadStatusLineModel> | undefined,
  rows: Rows,
) {
  const last = messageIdOf(rows.findLast((row) => messageIdOf(row) !== null));
  return lines?.filter(({ key }) => last === null || key !== questionLineKey(last));
}

/** Longer than a reconnected phone takes to hear of what happened meanwhile. */
const CATCH_UP_MS = 1_500;

/**
 * Whether a message that is not loaded may be looked for further back, or given up. A push can be
 * tapped before its message arrives, while the thread still counts as current.
 */
export function useMayLookBack(ref: ScopedThreadRef | null, messageId: MessageId | null): boolean {
  const isBot = useQuietThreadShellSelector(ref, (shell) => isBotConversation(shell?.group));
  const live = useAtomValue(
    ref === null ? NO_STATUS_ATOM : environmentThreadDetails.statusAtom(ref),
    (status) => status === "live",
  );
  const unconfirmed = useAtomValue(
    ref === null ? CONFIRMED_ATOM : unconfirmedEnvironmentAtom(ref.environmentId),
  );
  const waitsFor = isBot && live && !unconfirmed ? messageId : null;
  const [caughtUpFor, setCaughtUpFor] = useState<MessageId | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer gives the server time to send what is new
  useEffect(() => {
    if (waitsFor === null) return;
    const timer = setTimeout(() => setCaughtUpFor(waitsFor), CATCH_UP_MS);
    return () => clearTimeout(timer);
  }, [waitsFor]);
  return !isBot || (waitsFor !== null && caughtUpFor === waitsFor);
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

/** Where a message came from, under the message. */
export function BotMessageFooter(props: { readonly message: ThreadFeedMessage; end?: boolean }) {
  const chat = use(BotChatContext);
  const { message } = props;
  const { source } = message.chat ?? {};
  const place = source?.place ?? (source?.url === undefined ? undefined : source.app);
  if (chat === null || !place) return null;
  const url = source?.url;
  return (
    <View
      className={cn(
        "max-w-full flex-row flex-wrap items-center gap-x-2 gap-y-1",
        props.end ? "mt-1 justify-end pr-1" : "mt-1.5",
      )}
    >
      {url === undefined ? (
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
    </View>
  );
}

/** Left-aligned active-turn status and clickable worker links below a bot-chat message. */
export function BotWorkStatus(props: { readonly message: ThreadFeedMessage; end?: boolean }) {
  const chat = use(BotChatContext);
  const work = chat?.work.get(props.message.id);
  if (chat === null || work === undefined) return null;
  return work.state === "working" ? (
    <WorkingMark work={work} end={props.end} />
  ) : (
    <WaitingMark work={work} environmentId={chat.environmentId} end={props.end} />
  );
}

function WorkingMark({
  work,
  end,
}: {
  readonly work: Extract<BotWork, { state: "working" }>;
  readonly end?: boolean | undefined;
}) {
  const m = useMessages();
  const label = botWorkActivityLabel(work.activity, m);
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={label}
      className={cn("w-full flex-row items-center gap-1.5", end ? "mt-1.5 pl-0.5" : "mt-1.5")}
    >
      <ThreadActivityRing state="working" colorClassName="text-foreground-muted" />
      <Text numberOfLines={1} className="min-w-0 shrink text-xs text-foreground-muted">
        {label}
      </Text>
    </View>
  );
}

function WaitingMark({
  work,
  environmentId,
  end,
}: {
  readonly work: Extract<BotWork, { state: "waiting" }>;
  readonly environmentId: EnvironmentId;
  readonly end?: boolean | undefined;
}) {
  const gt = useGT();
  const openLinkedThread = useOpenLinkedThread();
  const serialized = useAtomValue(environmentThreadShells.quietThreadShellsAtom, (threads) =>
    serializeBotWaitingThreads(threads, environmentId, work.threads),
  );
  const resolved = parseBotWaitingThreads(serialized);
  const shown = resolved.slice(0, MAX_BOT_WAITING_LINKS);
  const overflow = resolved.length - shown.length;
  const untitledLabel = gt`Untitled thread`;
  const links = shown.map((worker, index) => (
    <Fragment key={worker.id}>
      {index > 0 ? ", " : null}
      <Text
        accessibilityRole="link"
        onPress={() =>
          openLinkedThread({
            environmentId: String(environmentId),
            threadId: String(worker.id),
          })
        }
        className="font-t3-medium text-xs text-foreground-muted underline"
      >
        {worker.title || untitledLabel}
      </Text>
    </Fragment>
  ));
  return (
    <View className={cn("w-full flex-row items-center gap-1.5", end ? "mt-1.5 pl-0.5" : "mt-1.5")}>
      <ThreadActivityRing state="waiting" colorClassName="text-foreground-muted" />
      <Text className="min-w-0 flex-1 text-xs text-foreground-muted">
        {shown.length === 0 ? (
          <T>Waiting for a thread it started</T>
        ) : overflow > 0 ? (
          <T>
            Waiting for <Var>{links}</Var> +<Var>{overflow}</Var> more
          </T>
        ) : (
          <T>
            Waiting for <Var>{links}</Var>
          </T>
        )}
      </Text>
    </View>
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

/**
 * Names a bot-launched worker's owning bot in its header and adds an "Open <bot>" title menu item
 * when that bot chat is loaded, non-deleted, visible, and on the same environment.
 */
export function useBotParent(thread: EnvironmentThreadShell | null): {
  readonly label: string;
  readonly openParentItem: AppBarMenuItem;
} | null {
  const gt = useGT();
  const openLinkedThread = useOpenLinkedThread();
  const hiddenPrimaryEnvs = useAtomValue(hiddenPrimaryBotEnvironmentIdsAtom);
  const serialized = useAtomValue(environmentThreadShells.quietThreadShellsAtom, (threads) => {
    if (thread === null || !isBotGroup(thread.group) || thread.group.launched !== true) return "";
    const parent = botParentChat(thread, threads);
    if (parent === undefined) return "";
    return `${parent.id}\0${isPrimaryBot(parent.group) ? "1" : "0"}\0${botThreadTitle(parent)}`;
  });
  if (thread === null || serialized === "") return null;
  const [parentId, primary, ...rest] = serialized.split("\0");
  if (!parentId || (primary === "1" && hiddenPrimaryEnvs.has(thread.environmentId))) return null;
  const title = rest.join("\0");
  return {
    label: gt`Started by ${{ title }}`,
    openParentItem: {
      id: "open-bot-parent",
      title: gt`Open ${{ title }}`,
      icon: "arrow.uturn.backward",
      onPress: () =>
        openLinkedThread({
          environmentId: String(thread.environmentId),
          threadId: parentId,
        }),
    },
  };
}
