import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type OrchestrationV2ProjectedTurnItem,
  type ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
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
import { botWork, type BotWork, flatBotChat, workByNewest } from "@t3tools/shared/fork/botChat";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";
import {
  botParentChat,
  botThreadTitle,
  isBotGroup,
  isPrimaryBot,
} from "@t3tools/shared/fork/threadBots";
import { T, useGT, useMessages, Var } from "gt-react";
import { MessagesSquareIcon } from "lucide-react";
import { createContext, type ReactNode, use } from "react";

import { TimelineRowCtx } from "../components/chat/timelineRowContext";
import { InlineButton } from "../components/ui/button";
import { cn } from "../lib/utils";
import {
  useQuietThreadProjection,
  useQuietThreadShellSelector,
  useTimelineVisibleTurnItems,
} from "../state/entities";
import { environmentThreadShells } from "../state/threads";
import type { ChatMessage } from "../types";
import { useActivityShown } from "./botActivity";
import { hiddenPrimaryBotEnvironmentIdsAtom } from "./primaryBotVisibility";
import { ThreadActivityRing } from "./ThreadActivityRing";

type Rows = ReadonlyArray<OrchestrationV2ProjectedTurnItem>;

/** Whether a view shows a bot's conversation as a chat, without the work behind it. */
function useIsBotChat(ref: ScopedThreadRef | null): boolean {
  const isBot = useQuietThreadShellSelector(ref, (shell) => isBotConversation(shell?.group));
  const activity = useActivityShown(({ keys }) => ref !== null && keys.has(scopedThreadKey(ref)));
  return isBot === true && !activity;
}

type Chat = {
  /** What still goes on, by the message it shows under. */
  readonly work: ReadonlyMap<string, BotWork>;
  readonly environmentId: EnvironmentId;
};
const ChatContext = createContext<Chat | null>(null);

const EMPTY: ReadonlySet<string> = new Set();

/** The rows a view shows, and what its messages say of the work they led to. */
export function useBotChatRows(
  ref: ScopedThreadRef | null,
  allRows: Rows,
  /** Messages the server has not confirmed yet. */
  sending: ReadonlyArray<ChatMessage> = [],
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
  const projection = useQuietThreadProjection(on ? ref : null)?.projection;
  const runs = projection?.runs;
  if (!on || ref === null) return { rows: allRows, chat: null };
  const running =
    runs === undefined
      ? EMPTY
      : new Set<string>(runs.flatMap((run) => (run.completedAt === null ? [run.id] : [])));
  const rows = flatBotChat(allRows, (runId) => !running.has(runId));
  const work = new Map(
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
      : [],
  );
  if (connected && ![...work.values()].some((entry) => entry.state === "working")) {
    const pending = sending.findLast(
      ({ id }) => !allRows.some(({ item }) => "messageId" in item && item.messageId === id),
    );
    if (pending !== undefined) work.set(pending.id, { state: "working" });
  }
  return { chat: { work, environmentId: ref.environmentId }, rows };
}

/** Each view of a thread remembers its own rows and scroll position. */
export const botChatViewKey = (threadKey: string | null, chat: Chat | null) =>
  threadKey === null || chat === null ? threadKey : `${threadKey}#chat`;

export function BotChatProvider(props: { chat: Chat | null; children: ReactNode }) {
  return <ChatContext value={props.chat}>{props.children}</ChatContext>;
}

/** Whether the row around is part of a bot's chat, where an answer follows its message closely. */
export const useInBotChat = () => use(ChatContext) !== null;

/** Where a message came from, and whether the bot is still on it, under the message. */
export function BotMessageFooter(props: { message: ChatMessage; end?: boolean }) {
  const chat = use(ChatContext);
  const { message } = props;
  const work = chat?.work.get(message.id);
  const { source } = message.chat ?? {};
  const place = source?.place ?? (source?.url === undefined ? undefined : source.app);
  if (chat === null || (!place && !work)) return null;
  return (
    <>
      {place === undefined ? null : (
        <div
          className={cn(
            "flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground",
            props.end ? "justify-end pe-1" : "mt-1.5",
          )}
        >
          {source?.url ? (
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
        </div>
      )}
      {work ? <WorkMark work={work} environmentId={chat.environmentId} end={props.end} /> : null}
    </>
  );
}

function WorkMark({
  work,
  environmentId,
  end,
}: {
  work: BotWork;
  environmentId: EnvironmentId;
  end?: boolean | undefined;
}) {
  return work.state === "working" ? (
    <WorkingMark work={work} end={end} />
  ) : (
    <WaitingMark work={work} environmentId={environmentId} end={end} />
  );
}

function WorkingMark({
  work,
  end,
}: {
  work: Extract<BotWork, { state: "working" }>;
  end?: boolean | undefined;
}) {
  const m = useMessages();
  const label = botWorkActivityLabel(work.activity, m);
  return (
    <div
      role="status"
      data-bot-work="working"
      className={cn(
        "flex w-full max-w-full items-center gap-1.5 text-xs text-muted-foreground",
        end ? "mt-1 ps-1" : "mt-1.5",
      )}
    >
      <ThreadActivityRing state="working" className="size-3.5" />
      <span className="min-w-0 truncate">{label}</span>
    </div>
  );
}

function WaitingMark({
  work,
  environmentId,
  end,
}: {
  work: Extract<BotWork, { state: "waiting" }>;
  environmentId: EnvironmentId;
  end?: boolean | undefined;
}) {
  const gt = useGT();
  const rowCtx = use(TimelineRowCtx);
  const serialized = useAtomValue(environmentThreadShells.quietThreadShellsAtom, (threads) =>
    serializeBotWaitingThreads(threads, environmentId, work.threads),
  );
  const resolved = parseBotWaitingThreads(serialized);
  const shown = resolved.slice(0, MAX_BOT_WAITING_LINKS);
  const overflow = resolved.length - shown.length;
  const untitledLabel = gt`Untitled thread`;
  const links = shown.map((worker, index) => (
    <span key={worker.id} className="inline-flex min-w-0 items-center">
      <InlineButton tone="muted" onClick={() => rowCtx?.onOpenThread(worker.id, environmentId)}>
        <span className="max-w-44 truncate">{worker.title || untitledLabel}</span>
      </InlineButton>
      {index < shown.length - 1 ? <span aria-hidden>,</span> : null}
    </span>
  ));
  return (
    <div
      role="status"
      data-bot-work="waiting"
      className={cn(
        "flex w-full max-w-full flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground",
        end ? "mt-1 ps-1" : "mt-1.5",
      )}
    >
      <ThreadActivityRing state="waiting" className="size-3.5" />
      {shown.length === 0 ? (
        <span>
          <T>Waiting for a thread it started</T>
        </span>
      ) : (
        <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5">
          {overflow > 0 ? (
            <T>
              Waiting for <Var>{links}</Var> +<Var>{overflow}</Var> more
            </T>
          ) : (
            <T>
              Waiting for <Var>{links}</Var>
            </T>
          )}
        </span>
      )}
    </div>
  );
}

/** What stands below a bot's conversation, or null for any other view. */
export function useBotChatFooter(ref: ScopedThreadRef | null) {
  const { rows, chat } = useBotChatRows(ref, useTimelineVisibleTurnItems(ref));
  if (chat === null) return null;
  const last = rows.findLast(({ item }) => "messageId" in item)?.item;
  return {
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

/**
 * The owning bot's conversation for a bot-launched worker thread in the same environment, or null
 * when the bot chat is not loaded, deleted, hidden, or lives on another environment.
 */
export function useBotParentLink(
  thread: EnvironmentThreadShell | null,
): { readonly ref: ScopedThreadRef; readonly title: string } | null {
  const hiddenPrimaryEnvs = useAtomValue(hiddenPrimaryBotEnvironmentIdsAtom);
  const serialized = useAtomValue(environmentThreadShells.quietThreadShellsAtom, (threads) => {
    if (thread === null || !isBotGroup(thread.group) || thread.group.launched !== true) return "";
    const parent = botParentChat(thread, threads);
    if (parent === undefined) return "";
    return `${parent.id}\0${isPrimaryBot(parent.group) ? "1" : "0"}\0${botThreadTitle(parent)}`;
  });
  if (thread === null || serialized === "") return null;
  const [id, primary, ...rest] = serialized.split("\0");
  if (!id || (primary === "1" && hiddenPrimaryEnvs.has(thread.environmentId))) return null;
  return {
    ref: scopeThreadRef(thread.environmentId, ThreadId.make(id)),
    title: rest.join("\0"),
  };
}
