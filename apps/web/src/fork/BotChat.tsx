import { useAtomValue } from "@effect/atom-react";
import type { OrchestrationV2ProjectedTurnItem, ScopedThreadRef } from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { runningThreads } from "@t3tools/client-runtime/state/bot-mark";
import { resolveThreadConnectionStatus } from "@t3tools/client-runtime/state/models";
import { botWork, type BotWork, flatBotChat, workByNewest } from "@t3tools/shared/fork/botChat";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";
import { useGT } from "gt-react";
import { MessagesSquareIcon } from "lucide-react";
import { createContext, type ReactNode, use } from "react";

import { cn } from "../lib/utils";
import {
  useQuietThreadProjection,
  useQuietThreadShellSelector,
  useTimelineVisibleTurnItems,
} from "../state/entities";
import { environmentThreadShells } from "../state/threads";
import type { ChatMessage } from "../types";
import { useActivityShown } from "./botActivity";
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
  if (connected)
    for (const { id } of sending)
      if (!allRows.some(({ item }) => "messageId" in item && item.messageId === id))
        work.set(id, "working");
  return { chat: { work }, rows };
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
    <div
      className={cn(
        "flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground",
        props.end ? "justify-end pe-1" : "mt-1.5",
      )}
    >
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
