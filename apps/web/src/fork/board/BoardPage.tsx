import { useAtomValue } from "@effect/atom-react";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { type BotMarkState, resolveBotMark } from "@t3tools/client-runtime/state/bot-mark";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { CommandId, type MessageId, ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts";
import { listBots, type ListedBot } from "@t3tools/shared/fork/threadBots";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { CircleHelpIcon } from "lucide-react";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";

import { isElectron } from "~/env";
import ChatMarkdown from "../../components/ChatMarkdown";
import { resolveThreadLastVisitedAt } from "../../components/Sidebar.logic";
import { Button } from "../../components/ui/button";
import { SidebarInset } from "../../components/ui/sidebar";
import { Spinner } from "../../components/ui/spinner";
import { Textarea } from "../../components/ui/textarea";
import { toastManager } from "../../components/ui/toast";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { connectionAtomRuntime } from "../../connection/runtime";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn, newMessageId, randomUUID } from "../../lib/utils";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { readProject } from "../../state/entities";
import { environmentThreadShells, useEnvironmentThread } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { useUiStateStore } from "../../uiStateStore";
import { BotMark, useBotMark } from "../SidebarBots";
import { type BoardComment, boardReplyOf, quotedComment, type ReplyBlock } from "./boardThread";

type Bot = ListedBot<EnvironmentThreadShell>;
type Lane = "needs" | "working" | "done";
type Composing = { readonly bot: string; readonly block: string };

const RESOLVED_KEY = "microcode:board-resolved:v1";
const RESOLVED_LIMIT = 200;
const Resolved = Schema.Array(Schema.String);
const COLLAPSED_BLOCKS = 6;
const COLLAPSED_THREADS = 3;
const BLOCK_ATTR = "data-board-block";

const boardSend = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "microcode:board:send",
  tag: ORCHESTRATION_V2_WS_METHODS.dispatchCommand,
});

/** Sends an ordinary message in its own turn, so that turn's reply is the answer to it. */
function useSendToThread() {
  const dispatch = useOrchestrationCommand(boardSend);
  return async (thread: EnvironmentThreadShell, text: string) => {
    const result = await dispatch({
      environmentId: thread.environmentId,
      input: {
        type: "message.dispatch",
        commandId: CommandId.make(randomUUID()),
        threadId: thread.id,
        messageId: newMessageId(),
        text,
        attachments: [],
        createdBy: "user",
        creationSource: "web",
        dispatchMode: { type: "queue_after_active" },
      },
    });
    return result._tag === "Success";
  };
}

const NEEDS: ReadonlySet<string> = new Set(["input", "action", "approval", "request"]);
const WORKING: ReadonlySet<string> = new Set(["preparing", "working", "waiting"]);

const laneOf = (mark: BotMarkState | null): Lane =>
  mark?.kind === "question" || (mark?.kind === "status" && NEEDS.has(mark.status))
    ? "needs"
    : mark?.kind === "status" && WORKING.has(mark.status)
      ? "working"
      : "done";

const keyOfThread = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
const keyOfBot = (bot: Bot) => keyOfThread(bot.main);
const activityAt = (thread: EnvironmentThreadShell) =>
  thread.latestRun?.completedAt ?? thread.updatedAt;

/** The block a Space press or click points at, from the marks on what is shown. */
function blockAt(element: Element | null): Composing | null {
  const value = element?.closest(`[${BLOCK_ATTR}]`)?.getAttribute(BLOCK_ATTR);
  if (!value) return null;
  const split = value.lastIndexOf("|");
  return { bot: value.slice(0, split), block: value.slice(split + 1) };
}

const keepsItsOwnInput = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest(
    "button, a, input, textarea, select, [contenteditable=''], [contenteditable='true']",
  ) !== null;

function useOpenThread() {
  const navigate = useNavigate();
  return (thread: EnvironmentThreadShell) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
}

/**
 * Every bot as a live card: what its own conversation last answered, the threads it runs, and
 * comments on any part of that answer. Nothing is stored apart from the threads themselves.
 */
export function BoardPage() {
  const gt = useGT();
  const threads = useAtomValue(environmentThreadShells.navigationThreadShellsAtom);
  const visited = useUiStateStore((state) => state.threadLastVisitedAtById);
  const [composing, setComposing] = useState<Composing | null>(null);
  const [resolved, setResolved] = useLocalStorage(RESOLVED_KEY, [], Resolved);
  const pointer = useRef<{ x: number; y: number } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Space is caught on the window so it works wherever focus is, and must not scroll the page
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== " " || event.repeat || event.metaKey || event.ctrlKey || event.altKey)
        return;
      if (keepsItsOwnInput(event.target)) return;
      const at = pointer.current;
      const target =
        blockAt(document.activeElement) ??
        (at ? blockAt(document.elementFromPoint(at.x, at.y)) : null);
      if (target === null) return;
      event.preventDefault();
      setComposing(target);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const cards = listBots(threads)
    .filter((bot) => !bot.archived)
    .map((bot) => {
      const mark = resolveBotMark([bot.main, ...bot.others], bot.main, (thread) =>
        resolveThreadLastVisitedAt(thread.lastVisitedAt, visited[keyOfThread(thread)]),
      );
      return { bot, mark, lane: laneOf(mark) };
    });
  const lanes: { lane: Lane; title: string }[] = [
    { lane: "needs", title: gt({ context: "Board section: bots waiting on the user" })`Needs you` },
    { lane: "working", title: gt({ context: "Board section: bots busy right now" })`Working` },
    { lane: "done", title: gt({ context: "Board section: bots with nothing running" })`Done` },
  ];
  const resolve = (messageId: MessageId) =>
    setResolved((current) => [...current, messageId].slice(-RESOLVED_LIMIT));

  return (
    <SidebarInset
      {...workspaceAreaProps("board", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <h1 className="flex-1 truncate">{gt`Board`}</h1>
        </WorkspacePageHeader>
        <div
          className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-10"
          onPointerMove={(event) => {
            pointer.current = { x: event.clientX, y: event.clientY };
          }}
        >
          {cards.length === 0 ? (
            <p className="mx-auto mt-16 max-w-md text-center text-muted-foreground text-sm">
              <T>
                Each bot shows up here as a card with its latest answer and the threads it runs.
              </T>
            </p>
          ) : null}
          {lanes.map(({ lane, title }) => {
            const shown = cards.filter((card) => card.lane === lane);
            if (shown.length === 0) return null;
            return (
              <section key={lane} aria-label={title} className="mb-2">
                <h2 className="mb-2 font-mono text-2xs text-muted-foreground uppercase tracking-wider">
                  {title} · {shown.length}
                </h2>
                <div className="columns-sm gap-4">
                  {shown.map(({ bot, mark }) => (
                    <BotCard
                      key={keyOfBot(bot)}
                      bot={bot}
                      mark={mark}
                      needsYou={lane === "needs"}
                      composing={composing?.bot === keyOfBot(bot) ? composing.block : null}
                      onCompose={(block) =>
                        setComposing(block === null ? null : { bot: keyOfBot(bot), block })
                      }
                      resolved={resolved}
                      onResolve={resolve}
                    />
                  ))}
                </div>
              </section>
            );
          })}
          {cards.length > 0 ? (
            <p className="mt-2 text-center text-muted-foreground/70 text-xs">
              <T>Press Space over any part of an answer, or click it, to comment there.</T>
            </p>
          ) : null}
        </div>
      </div>
    </SidebarInset>
  );
}

function BotCard(props: {
  bot: Bot;
  mark: BotMarkState | null;
  needsYou: boolean;
  composing: string | null;
  onCompose: (block: string | null) => void;
  resolved: readonly string[];
  onResolve: (messageId: MessageId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const openThread = useOpenThread();
  const { bot, composing } = props;
  const main = bot.main;
  const state = useEnvironmentThread(main.environmentId, main.id);
  const projection = Option.getOrUndefined(state.data);
  const reply = projection ? boardReplyOf(projection) : null;
  const [expanded, setExpanded] = useState(false);
  const cwd = readProject(scopeProjectRef(main.environmentId, main.projectId))?.workspaceRoot;
  const commentsOn = (block: ReplyBlock) =>
    (reply?.comments ?? []).filter(
      (comment) => comment.blockKey === block.key && !props.resolved.includes(comment.messageId),
    );
  const blocks = reply?.blocks ?? [];
  const shownBlocks = expanded
    ? blocks
    : blocks.filter(
        (block, index) =>
          index < COLLAPSED_BLOCKS || block.key === composing || commentsOn(block).length > 0,
      );
  const hidden = blocks.length - shownBlocks.length;

  const onBlockClick = (event: MouseEvent, block: ReplyBlock) => {
    if (keepsItsOwnInput(event.target)) return;
    if ((window.getSelection()?.toString() ?? "") !== "") return;
    props.onCompose(block.key);
  };

  return (
    <article className="mb-4 break-inside-avoid overflow-hidden rounded-xl border bg-card">
      <header className="flex items-center gap-2 px-3.5 pt-3 pb-1">
        <BotMark mark={props.mark} icon={bot.group.icon} />
        <button
          type="button"
          className="min-w-0 flex-1 cursor-pointer truncate text-left font-medium hover:underline"
          onClick={() => openThread(main)}
        >
          {bot.group.name}
        </button>
        <span className="shrink-0 text-muted-foreground text-xs">
          {formatRelativeTimeLabel(activityAt(main), undefined, messages)}
        </span>
      </header>
      <div className="px-3.5 pb-2 text-sm">
        {reply === null ? (
          projection === undefined ? (
            <Spinner className="my-3 size-4" />
          ) : (
            <p className="my-2 text-muted-foreground">
              <T>No answer yet.</T>
            </p>
          )
        ) : (
          <>
            {reply.kind === "question" && props.needsYou ? (
              <div className="mt-1 flex items-center gap-1.5 font-mono text-2xs text-primary uppercase tracking-wider">
                <CircleHelpIcon aria-hidden className="size-3.5 stroke-2" />
                <T>Needs you</T>
              </div>
            ) : null}
            {shownBlocks.map((block) => (
              <div key={`${reply.messageId}:${block.key}`}>
                <div
                  {...{ [BLOCK_ATTR]: `${keyOfBot(bot)}|${block.key}` }}
                  tabIndex={0}
                  className={cn(
                    "-mx-1.5 cursor-text rounded-md px-1.5 outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60",
                    composing === block.key && "bg-accent/40 ring-1 ring-inset ring-primary/60",
                  )}
                  onClick={(event) => onBlockClick(event, block)}
                >
                  <ChatMarkdown
                    text={block.source}
                    cwd={cwd}
                    environmentId={main.environmentId}
                    threadRef={scopeThreadRef(main.environmentId, main.id)}
                  />
                </div>
                {commentsOn(block).map((comment) => (
                  <CommentView
                    key={comment.messageId}
                    comment={comment}
                    cwd={cwd}
                    bot={bot}
                    onOpen={() => openThread(main)}
                    onResolve={() => props.onResolve(comment.messageId)}
                  />
                ))}
                {composing === block.key ? (
                  <Composer
                    bot={bot}
                    text={(comment) => quotedComment(block.source, comment)}
                    placeholder={gt`Comment on this for ${{ bot: bot.group.name }}…`}
                    onDone={() => props.onCompose(null)}
                  />
                ) : null}
              </div>
            ))}
            {hidden > 0 ? (
              <button
                type="button"
                className="mt-1 cursor-pointer text-muted-foreground text-xs hover:text-foreground"
                onClick={() => setExpanded(true)}
              >
                {gt`Show all (${{ count: hidden }} more)`}
              </button>
            ) : null}
          </>
        )}
        {props.needsYou ? (
          <ReplyBox bot={bot} placeholder={gt`Reply to ${{ bot: bot.group.name }}…`} />
        ) : null}
      </div>
      {bot.others.length > 0 ? <BotThreads bot={bot} onOpen={openThread} /> : null}
    </article>
  );
}

function CommentView(props: {
  comment: BoardComment;
  cwd: string | undefined;
  bot: Bot;
  onOpen: () => void;
  onResolve: () => void;
}) {
  const { comment } = props;
  const main = props.bot.main;
  return (
    <div className="my-1.5 ms-2 border-primary/70 border-s-2 ps-2.5">
      <p className="whitespace-pre-wrap">
        <span className="me-1.5 font-mono text-2xs text-muted-foreground uppercase">
          <T>You</T>
        </span>
        {comment.comment}
      </p>
      {comment.reply !== null ? (
        <div className="mt-1">
          <ChatMarkdown
            text={comment.reply}
            cwd={props.cwd}
            environmentId={main.environmentId}
            threadRef={scopeThreadRef(main.environmentId, main.id)}
            isStreaming={!comment.done}
          />
        </div>
      ) : (
        <p className="mt-1 flex items-center gap-1.5 text-muted-foreground text-xs">
          {comment.done ? (
            <T>Ended without a reply.</T>
          ) : comment.runStatus === "queued" ? (
            <T>Waits for the bot's current turn.</T>
          ) : (
            <>
              <Spinner className="size-3" />
              <T>Answering…</T>
            </>
          )}
        </p>
      )}
      <div className="mt-1 flex gap-3 text-muted-foreground text-xs">
        <button
          type="button"
          className="cursor-pointer hover:text-foreground"
          onClick={props.onOpen}
        >
          <T>Open in thread</T>
        </button>
        <button
          type="button"
          className="cursor-pointer hover:text-foreground"
          onClick={props.onResolve}
        >
          <T>Resolve</T>
        </button>
      </div>
    </div>
  );
}

function Composer(props: {
  bot: Bot;
  text: (comment: string) => string;
  placeholder: string;
  onDone: () => void;
}) {
  const gt = useGT();
  const send = useSendToThread();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const submit = async () => {
    if (draft.trim() === "" || sending) return;
    setSending(true);
    const sent = await send(props.bot.main, props.text(draft));
    setSending(false);
    if (sent) {
      setDraft("");
      props.onDone();
    } else toastManager.add({ type: "error", title: gt`Couldn't send the comment.` });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      props.onDone();
    } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };
  return (
    <div className="my-1.5 ms-2 border-primary/70 border-s-2 ps-2.5">
      <Textarea
        autoFocus
        size="sm"
        value={draft}
        disabled={sending}
        placeholder={props.placeholder}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <p className="mt-1 text-muted-foreground text-xs">
        <T>Enter sends it to the bot's thread · Esc cancels</T>
      </p>
    </div>
  );
}

function ReplyBox(props: { bot: Bot; placeholder: string }) {
  const gt = useGT();
  const send = useSendToThread();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const submit = async () => {
    if (draft.trim() === "" || sending) return;
    setSending(true);
    const sent = await send(props.bot.main, draft.trim());
    setSending(false);
    if (sent) setDraft("");
    else toastManager.add({ type: "error", title: gt`Couldn't send the reply.` });
  };
  return (
    <form
      className="mt-2 flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Textarea
        size="sm"
        value={draft}
        disabled={sending}
        placeholder={props.placeholder}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void submit();
          }
        }}
      />
      <Button type="submit" size="sm" disabled={sending || draft.trim() === ""}>
        <T>Send</T>
      </Button>
    </form>
  );
}

const busyFirst = (a: EnvironmentThreadShell, b: EnvironmentThreadShell) =>
  Number(b.latestRun?.completedAt === null && b.latestRun !== null) -
    Number(a.latestRun?.completedAt === null && a.latestRun !== null) ||
  activityAt(b).localeCompare(activityAt(a));

function BotThreads(props: { bot: Bot; onOpen: (thread: EnvironmentThreadShell) => void }) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  const sorted = props.bot.others.toSorted(busyFirst);
  const shown = all ? sorted : sorted.slice(0, COLLAPSED_THREADS);
  const more = sorted.length - shown.length;
  return (
    <ul className="border-t px-1.5 py-1.5">
      {shown.map((thread) => (
        <BotThreadLine key={keyOfThread(thread)} thread={thread} onOpen={props.onOpen} />
      ))}
      {more > 0 ? (
        <li className="list-none">
          <button
            type="button"
            className="w-full cursor-pointer rounded-md px-2 py-1 text-left text-muted-foreground text-xs hover:bg-accent/50 hover:text-foreground"
            onClick={() => setAll(true)}
          >
            {gt`${{ count: more }} more`}
          </button>
        </li>
      ) : null}
    </ul>
  );
}

function BotThreadLine(props: {
  thread: EnvironmentThreadShell;
  onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  const messages = useMessages();
  const { thread } = props;
  const mark = useBotMark([thread], thread);
  return (
    <li className="list-none">
      <button
        type="button"
        className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-muted-foreground text-xs hover:bg-accent/50 hover:text-foreground"
        onClick={() => props.onOpen(thread)}
      >
        <BotMark mark={mark} />
        <span className="min-w-0 flex-1 truncate" dir="auto">
          {thread.title}
        </span>
        <span className="shrink-0 font-mono text-3xs">
          {formatRelativeTimeLabel(activityAt(thread), undefined, messages)}
        </span>
      </button>
    </li>
  );
}
