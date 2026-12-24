import { useAtomValue } from "@effect/atom-react";
import { runningThreads } from "@t3tools/client-runtime/state/bot-mark";
import { resolveThreadConnectionStatus } from "@t3tools/client-runtime/state/models";
import type { ThreadFeedMessage } from "@t3tools/client-runtime/work-log/thread-feed";
import type {
  MessageId,
  OrchestrationV2ProjectedTurnItem,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { botWork, type BotWork, flatBotChat, workByNewest } from "@t3tools/shared/fork/botChat";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { createContext, use, useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import type { ThreadStatusLineModel } from "../features/threads/thread-context-divider";
import type { ThreadContentPresentation } from "../features/threads/threadContentPresentation";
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
  return { chat: { work }, rows };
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

/** Where a message came from, and whether the bot is still on it, under the message. */
export function BotMessageFooter(props: { readonly message: ThreadFeedMessage; end?: boolean }) {
  const chat = use(BotChatContext);
  const { message } = props;
  const work = chat?.work.get(message.id);
  const { source } = message.chat ?? {};
  const place = source?.place ?? (source?.url === undefined ? undefined : source.app);
  if (chat === null || (!place && !work)) return null;
  const url = source?.url;
  return (
    <View
      className={cn(
        "max-w-full flex-row flex-wrap items-center gap-x-2 gap-y-1",
        props.end ? "mt-1 justify-end pr-1" : "mt-1.5",
      )}
    >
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
      {work ? <WorkMark work={work} /> : null}
    </View>
  );
}

function WorkMark({ work }: { readonly work: BotWork }) {
  const gt = useGT();
  return (
    <View
      accessible
      accessibilityLabel={work === "working" ? gt`Working` : gt`Waiting for a thread it started`}
    >
      <ThreadActivityRing state={work} colorClassName="text-foreground-muted" />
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
