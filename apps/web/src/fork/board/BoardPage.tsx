import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type {
  BoardAnswer,
  BoardComment,
  BoardFrame,
  BoardOwner,
  BoardTopic,
  EnvironmentId,
  ThreadId,
} from "@t3tools/contracts";
import { suggestBotFor, topicViewOf } from "@t3tools/shared/fork/board";
import { listBots, type ListedBot } from "@t3tools/shared/fork/threadBots";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import * as Schema from "effect/Schema";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
  type ReactNode,
} from "react";

import { isElectron } from "~/env";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { SidebarInset } from "../../components/ui/sidebar";
import { Spinner } from "../../components/ui/spinner";
import { toastManager } from "../../components/ui/toast";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn } from "../../lib/utils";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { environmentThreadShells } from "../../state/threads";
import { buildThreadRouteParams } from "../../threadRoutes";
import {
  boardAnchor,
  boardScope,
  boardTargetOf,
  type BoardTarget,
  isInteractive,
  keyed,
} from "./boardAnchors";
import { useBoardAskProgress, useSendBoardQuestion } from "./boardAsk";
import { BoardBlocks } from "./BoardBlocks";
import { type BoardStore, useBoardStore } from "./boardStore";

type Bot = ListedBot<EnvironmentThreadShell>;

const TOPIC_WIDTH = 360;
const COMMENT_WIDTH = 340;
const MIN_WIDTH = 240;
const GAP = 16;
const ZOOM_MIN = 0.3;
const ZOOM_MAX = 2;

// The pan and zoom are this device's; where items sit is the Board's, shared through the server.
const VIEW_KEY = "microcode:board-view:v1";
const BoardView = Schema.Struct({ x: Schema.Number, y: Schema.Number, zoom: Schema.Number });
type BoardView = typeof BoardView.Type;
const START_VIEW: BoardView = { x: 40, y: 40, zoom: 1 };

const ownerKey = (owner: BoardOwner) => `${owner.environmentId}\u0000${owner.botGroupId}`;
const ownerOf = (bot: Bot): BoardOwner => ({
  environmentId: bot.main.environmentId,
  botGroupId: bot.group.id,
});

const stateDot = {
  answered: "bg-success",
  needs_you: "bg-warning",
  cant_tell: "bg-muted-foreground",
} as const;

const transformOf = (view: BoardView) =>
  `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.zoom})`;

function useOpenThread() {
  const navigate = useNavigate();
  return (environmentId: string, threadId: string) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(
        scopeThreadRef(environmentId as EnvironmentId, threadId as ThreadId),
      ),
    });
}

/**
 * A card placed on the canvas. Dragging its header moves it and its corner resizes it; both only
 * touch the element's style until the pointer is released, then the Board saves the new frame.
 */
function BoardItem(props: {
  frame: BoardFrame;
  zoom: () => number;
  onFrame: (frame: BoardFrame) => void;
  header: ReactNode;
  className?: string;
  scope: Record<string, string>;
  anchor: ReturnType<typeof boardAnchor>;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { frame } = props;

  const track = (event: PointerEvent, apply: (dx: number, dy: number) => BoardFrame) => {
    if (event.button !== 0 || isInteractive(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    const element = ref.current;
    if (!element) return;
    const startX = event.clientX;
    const startY = event.clientY;
    let next = frame;
    const move = (moveEvent: globalThis.PointerEvent) => {
      const zoom = props.zoom();
      next = apply((moveEvent.clientX - startX) / zoom, (moveEvent.clientY - startY) / zoom);
      element.style.transform = `translate3d(${next.x - frame.x}px, ${next.y - frame.y}px, 0)`;
      element.style.width = `${next.w}px`;
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      element.style.transform = "";
      if (next !== frame) props.onFrame(next);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  return (
    <div
      ref={ref}
      data-board-item=""
      {...props.scope}
      {...props.anchor}
      className={cn(
        "absolute flex flex-col rounded-xl border bg-card shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60",
        props.className,
      )}
      style={{ left: frame.x, top: frame.y, width: frame.w }}
    >
      <div
        className="flex cursor-grab items-baseline gap-2 px-4 pt-3 pb-1 active:cursor-grabbing"
        onPointerDown={(event) =>
          track(event, (dx, dy) => ({
            ...frame,
            x: Math.round(frame.x + dx),
            y: Math.round(frame.y + dy),
          }))
        }
      >
        {props.header}
      </div>
      <div className="flex flex-col gap-2.5 px-4 pb-3">{props.children}</div>
      <div
        aria-hidden
        data-board-no-comment=""
        className="absolute end-0 bottom-0 size-3 cursor-nwse-resize"
        onPointerDown={(event) => {
          event.stopPropagation();
          track(event, (dx) => ({ ...frame, w: Math.max(MIN_WIDTH, Math.round(frame.w + dx)) }));
        }}
      />
    </div>
  );
}

function TopicCard(props: {
  topic: BoardTopic;
  owner: Bot | undefined;
  store: BoardStore;
  zoom: () => number;
  onAsk: (element: Element) => void;
}) {
  const gt = useGT();
  const { topic, owner, store } = props;
  const current = topic.versions.at(-1)?.view ?? null;
  return (
    <BoardItem
      frame={topic.frame}
      zoom={props.zoom}
      onFrame={(frame) => store.move(topic.id, frame)}
      scope={boardScope(topic.id)}
      anchor={boardAnchor(`topic: ${topic.title}`)}
      className={current?.state === "needs_you" ? "border-warning/60" : "border-border"}
      header={
        <>
          {current ? (
            <span
              className={cn("size-1.5 shrink-0 self-center rounded-full", stateDot[current.state])}
            />
          ) : null}
          <h2 className="min-w-0 flex-1 text-sm font-semibold">{topic.title}</h2>
          <span className="font-mono text-2xs whitespace-nowrap text-muted-foreground">
            {owner?.group.name ?? gt`Owner not found`}
          </span>
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label={gt`Remove topic`}
            onClick={() => store.removeTopic(topic.id)}
          >
            <XIcon />
          </Button>
        </>
      }
    >
      {current ? (
        <>
          <p className="text-sm" {...boardAnchor(`headline: ${current.headline}`)}>
            {current.headline}
          </p>
          <BoardBlocks blocks={current.blocks} />
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{gt`Nothing saved yet. Ask something, then save the answer.`}</p>
      )}
      <div>
        <Button
          size="compact"
          variant="outline"
          onClick={(event) => props.onAsk(event.currentTarget.closest("[data-board-item]")!)}
        >
          {gt`Ask`}
        </Button>
      </div>
    </BoardItem>
  );
}

function AnswerBody(props: {
  comment: BoardComment;
  answer: BoardAnswer;
  store: BoardStore;
  onFollowUp: (question: string, element: Element) => void;
}) {
  const gt = useGT();
  const openThread = useOpenThread();
  const { comment, answer, store } = props;
  return (
    <>
      <p className="text-sm font-medium" {...boardAnchor(`answer: ${answer.headline}`)}>
        <span
          className={cn(
            "me-2 inline-block size-1.5 rounded-full align-middle",
            stateDot[answer.state],
          )}
        />
        {answer.headline}
      </p>
      <BoardBlocks blocks={answer.blocks} />
      {keyed(answer.steered).map(({ key: index, item: steer }) => (
        <button
          key={index}
          type="button"
          className="cursor-pointer text-start text-xs text-muted-foreground hover:text-foreground"
          onClick={() => openThread(comment.environmentId, steer.threadId)}
        >
          {gt`Steered a worker:`} {steer.text}
        </button>
      ))}
      {answer.sources.length > 0 ? (
        <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-2xs text-muted-foreground">
          {keyed(answer.sources).map(({ key: index, item: source }) => (
            <button
              key={index}
              type="button"
              className="cursor-pointer hover:text-foreground"
              onClick={() => openThread(comment.environmentId, source.threadId)}
            >
              {source.label}
            </button>
          ))}
        </div>
      ) : null}
      {answer.suggestions.length > 0 ? (
        <div className="flex flex-col items-start gap-1">
          {keyed(answer.suggestions).map(({ key, item: suggestion }) => (
            <button
              key={key}
              type="button"
              className="cursor-pointer rounded-md border border-border px-2 py-1 text-start text-xs hover:bg-accent"
              onClick={(event) =>
                props.onFollowUp(suggestion, event.currentTarget.closest("[data-board-item]")!)
              }
            >
              {suggestion}
            </button>
          ))}
        </div>
      ) : null}
      <div className="flex items-center justify-end gap-1.5">
        {comment.topicId === null ? null : comment.savedAt ? (
          <span className="font-mono text-2xs text-muted-foreground">{gt`Saved`}</span>
        ) : (
          <Button
            size="compact"
            variant="ghost"
            onClick={() => store.saveComment(comment.id, topicViewOf(answer))}
          >
            {gt`Save to topic`}
          </Button>
        )}
      </div>
    </>
  );
}

function CommentCard(props: {
  comment: BoardComment;
  store: BoardStore;
  zoom: () => number;
  onFollowUp: (question: string, element: Element) => void;
}) {
  const gt = useGT();
  const openThread = useOpenThread();
  const progress = useBoardAskProgress(props.comment);
  const { comment, store } = props;
  return (
    <BoardItem
      frame={comment.frame}
      zoom={props.zoom}
      onFrame={(frame) => store.move(comment.id, frame)}
      scope={boardScope(comment.topicId)}
      anchor={boardAnchor(`your question: ${comment.question}`)}
      className="border-border"
      header={
        <>
          <span className="font-mono text-2xs text-muted-foreground">{gt`YOU`}</span>
          <span className="min-w-0 flex-1 text-xs">{comment.question}</span>
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label={gt`Dismiss`}
            onClick={() => store.dismissComment(comment.id)}
          >
            <XIcon />
          </Button>
        </>
      }
    >
      {comment.anchor.length > 0 ? (
        <p className="truncate font-mono text-2xs text-muted-foreground">{comment.anchor.at(-1)}</p>
      ) : null}
      {progress.phase === "answered" ? (
        <AnswerBody
          comment={comment}
          answer={progress.answer}
          store={store}
          onFollowUp={props.onFollowUp}
        />
      ) : (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {progress.phase === "waiting" ? <Spinner className="size-3" /> : null}
          <span className="flex-1">
            {progress.phase === "waiting"
              ? progress.status === "queued" || progress.status === null
                ? gt`Waiting for the bot to pick it up`
                : gt`The bot is working on it`
              : gt`The bot ended without an answer (${progress.status}).`}
          </span>
          <Button
            size="compact"
            variant="ghost-muted"
            onClick={() => openThread(comment.environmentId, comment.threadId)}
          >
            {gt`Open thread`}
          </Button>
        </div>
      )}
    </BoardItem>
  );
}

interface Draft {
  readonly x: number;
  readonly y: number;
  readonly target: BoardTarget;
}

function Composer(props: {
  draft: Draft;
  onSend: (text: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const gt = useGT();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const send = async () => {
    if (text.trim() === "" || sending) return;
    setSending(true);
    const sent = await props.onSend(text.trim());
    setSending(false);
    if (sent) props.onCancel();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void send();
  };
  return (
    <form
      data-board-no-comment=""
      onSubmit={submit}
      onPointerDown={(event) => event.stopPropagation()}
      className="absolute flex flex-col gap-2 rounded-xl border border-primary/50 bg-popover p-3 shadow-lg"
      style={{ left: props.draft.x, top: props.draft.y, width: COMMENT_WIDTH }}
    >
      <p className="truncate font-mono text-2xs text-muted-foreground">
        {props.draft.target.anchor.at(-1) ?? gt`The whole Board`}
      </p>
      <textarea
        autoFocus
        rows={2}
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") props.onCancel();
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            void send();
          }
        }}
        placeholder={gt`Ask or give direction…`}
        className="resize-none rounded-md border border-input bg-background px-2 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60"
      />
      <div className="flex justify-end gap-1.5">
        <Button type="button" size="compact" variant="ghost-muted" onClick={props.onCancel}>
          {gt`Cancel`}
        </Button>
        <Button type="submit" size="compact" disabled={text.trim() === "" || sending}>
          {gt`Send`}
        </Button>
      </div>
    </form>
  );
}

function AddTopic(props: {
  bots: readonly Bot[];
  onAdd: (title: string, owner: BoardOwner) => void;
}) {
  const gt = useGT();
  const [title, setTitle] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const suggested = suggestBotFor(
    title,
    props.bots.map((bot) => ({
      name: bot.group.name,
      instructions: bot.group.instructions ?? "",
      bot,
    })),
  )?.bot;
  const key = chosen ?? (suggested ? ownerKey(ownerOf(suggested)) : "");
  const owner = props.bots.find((bot) => ownerKey(ownerOf(bot)) === key);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (title.trim() === "" || owner === undefined) return;
    props.onAdd(title.trim(), ownerOf(owner));
    setTitle("");
    setChosen(null);
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
      <Input
        className="min-w-48 flex-1"
        value={title}
        onChange={(event) => setTitle(event.currentTarget.value)}
        placeholder={gt`New topic`}
      />
      <BotSelect
        label={gt`Owning bot`}
        placeholder={gt`Choose a bot`}
        bots={props.bots}
        value={key}
        onChange={setChosen}
      />
      <Button type="submit" size="compact" disabled={title.trim() === "" || owner === undefined}>
        {gt`Add topic`}
      </Button>
    </form>
  );
}

function BotSelect(props: {
  label: string;
  placeholder: string;
  bots: readonly Bot[];
  value: string;
  onChange: (key: string) => void;
}) {
  return (
    <select
      aria-label={props.label}
      className="h-7 rounded-md border border-input bg-background px-2 text-xs"
      value={props.value}
      onChange={(event) => props.onChange(event.currentTarget.value)}
    >
      <option value="">{props.placeholder}</option>
      {props.bots.map((bot) => (
        <option key={ownerKey(ownerOf(bot))} value={ownerKey(ownerOf(bot))}>
          {bot.group.name}
        </option>
      ))}
    </select>
  );
}

/**
 * Bot-owned topics on a canvas. Space, a click on anything shown, or a double click on empty
 * canvas starts a comment there; it goes to the owning bot, or the Board's desk bot, as a question
 * whose answer comes back as data and lands beside it.
 */
export function BoardPage() {
  const gt = useGT();
  const store = useBoardStore();
  const send = useSendBoardQuestion();
  const threads = useAtomValue(environmentThreadShells.navigationThreadShellsAtom);
  const bots = listBots(threads).filter((bot) => !bot.archived);
  const botFor = (owner: BoardOwner | null | undefined) =>
    owner ? bots.find((bot) => ownerKey(ownerOf(bot)) === ownerKey(owner)) : undefined;
  const { board } = store;

  const [savedView, setSavedView] = useLocalStorage(VIEW_KEY, START_VIEW, BoardView);
  const view = useRef(savedView);
  const viewport = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const wheelSave = useRef(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [adding, setAdding] = useState(false);

  const applyView = (next: BoardView) => {
    view.current = next;
    if (layer.current) layer.current.style.transform = transformOf(next);
  };
  const toCanvas = (clientX: number, clientY: number) => {
    const rect = viewport.current!.getBoundingClientRect();
    return {
      x: Math.round((clientX - rect.left - view.current.x) / view.current.zoom),
      y: Math.round((clientY - rect.top - view.current.y) / view.current.zoom),
    };
  };
  const zoomNow = () => view.current.zoom;

  /** Moves a new item down past the cards it would cover, so nothing lands on top of another. */
  const freeSpot = (frame: BoardFrame): BoardFrame => {
    const root = viewport.current;
    if (!root) return frame;
    const taken = [...root.querySelectorAll("[data-board-item]")].map((element) => {
      const rect = element.getBoundingClientRect();
      const start = toCanvas(rect.left, rect.top);
      const end = toCanvas(rect.right, rect.bottom);
      return { left: start.x, top: start.y, right: end.x, bottom: end.y };
    });
    let y = frame.y;
    for (let moved = true; moved;) {
      moved = false;
      for (const box of taken) {
        const overlaps =
          frame.x < box.right &&
          frame.x + frame.w > box.left &&
          y < box.bottom &&
          y + 120 > box.top;
        if (overlaps) {
          y = box.bottom + GAP;
          moved = true;
        }
      }
    }
    return { ...frame, y };
  };

  /** Opens the composer for what was hit: beside its card, or at the point on empty canvas. */
  const startComment = (hit: Element | null, clientX: number, clientY: number) => {
    const root = viewport.current;
    if (!root) return;
    const target = boardTargetOf(hit, root);
    const card = target.element?.closest("[data-board-item]");
    if (card) {
      const rect = card.getBoundingClientRect();
      const itemRect = (target.element ?? card).getBoundingClientRect();
      const at = toCanvas(rect.right, itemRect.top);
      setDraft({ x: at.x + GAP, y: at.y, target });
    } else {
      setDraft({ ...toCanvas(clientX, clientY), target });
    }
  };

  const ask = async (question: string, target: BoardTarget, frame: BoardFrame) => {
    const topic = board.topics.find((candidate) => candidate.id === target.topicId) ?? null;
    const bot = botFor(topic ? topic.owner : board.desk);
    if (!bot) {
      toastManager.add({
        type: "warning",
        title: topic
          ? gt`This topic's bot is not available.`
          : gt`Choose a desk bot for questions about the whole Board.`,
      });
      return false;
    }
    const messageId = await send({
      environmentId: bot.main.environmentId,
      threadId: bot.main.id,
      topic: topic?.title ?? null,
      current: topic?.versions.at(-1)?.view.headline ?? null,
      anchor: target.anchor,
      question,
    });
    if (messageId === null) {
      toastManager.add({ type: "error", title: gt`Could not send the question.` });
      return false;
    }
    store.addComment({
      question,
      topicId: topic?.id ?? null,
      anchor: target.anchor,
      environmentId: bot.main.environmentId,
      threadId: bot.main.id,
      messageId,
      frame: freeSpot(frame),
    });
    return true;
  };

  const followUp = (question: string, card: Element) => {
    const root = viewport.current;
    if (!root) return;
    const rect = card.getBoundingClientRect();
    const at = toCanvas(rect.left, rect.bottom);
    void ask(question, boardTargetOf(card, root), { x: at.x, y: at.y + GAP, w: COMMENT_WIDTH });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- wheel and Space need non-passive window listeners to stop the page scrolling
  useEffect(() => {
    const root = viewport.current;
    if (!root) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const current = view.current;
      if (event.ctrlKey || event.metaKey) {
        const rect = root.getBoundingClientRect();
        const zoom = Math.min(
          ZOOM_MAX,
          Math.max(ZOOM_MIN, current.zoom * Math.exp(-event.deltaY / 300)),
        );
        const px = event.clientX - rect.left;
        const py = event.clientY - rect.top;
        applyView({
          zoom,
          x: px - ((px - current.x) * zoom) / current.zoom,
          y: py - ((py - current.y) * zoom) / current.zoom,
        });
      } else {
        applyView({ ...current, x: current.x - event.deltaX, y: current.y - event.deltaY });
      }
      window.clearTimeout(wheelSave.current);
      wheelSave.current = window.setTimeout(() => setSavedView(view.current), 300);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDraft(null);
      if (event.key !== " " || event.repeat || isInteractive(event.target)) return;
      const focused = document.activeElement;
      const focusInside = focused instanceof Element && focused !== root && root.contains(focused);
      const spot = pointer.current;
      if (!focusInside && spot === null) return;
      event.preventDefault();
      if (focusInside) {
        const rect = focused.getBoundingClientRect();
        startComment(focused, rect.right, rect.top);
      } else if (spot) {
        startComment(document.elementFromPoint(spot.x, spot.y), spot.x, spot.y);
      }
    };
    root.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("keydown", key);
    return () => {
      root.removeEventListener("wheel", wheel);
      window.removeEventListener("keydown", key);
    };
  });

  const pan = (event: PointerEvent<HTMLDivElement>) => {
    if (
      event.button !== 0 ||
      (event.target as Element).closest("[data-board-item], [data-board-no-comment]")
    )
      return;
    const startX = event.clientX;
    const startY = event.clientY;
    const start = view.current;
    const move = (moveEvent: globalThis.PointerEvent) =>
      applyView({
        ...start,
        x: start.x + moveEvent.clientX - startX,
        y: start.y + moveEvent.clientY - startY,
      });
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      setSavedView(view.current);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
  };

  const addTopic = (title: string, owner: BoardOwner) => {
    const rect = viewport.current?.getBoundingClientRect();
    const at = rect
      ? toCanvas(rect.left + rect.width / 2 - TOPIC_WIDTH / 2, rect.top + 80)
      : { x: 0, y: 0 };
    store.addTopic(title, owner, freeSpot({ ...at, w: TOPIC_WIDTH }));
    setAdding(false);
  };

  const deskKey = board.desk ? ownerKey(board.desk) : "";

  return (
    <SidebarInset
      {...workspaceAreaProps("board", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <h1 className="flex-1 truncate">{gt`Board`}</h1>
          <BotSelect
            label={gt`Desk bot`}
            placeholder={gt`No desk bot`}
            bots={bots}
            value={deskKey}
            onChange={(key) => {
              const bot = bots.find((candidate) => ownerKey(ownerOf(candidate)) === key);
              store.setDesk(bot ? ownerOf(bot) : null);
            }}
          />
          <Button size="compact" variant="ghost" onClick={() => setAdding(!adding)}>
            {adding ? gt`Cancel` : gt`Add topic`}
          </Button>
          <Button
            size="compact"
            variant="ghost-muted"
            onClick={() => {
              applyView(START_VIEW);
              setSavedView(START_VIEW);
            }}
          >
            {gt`Reset view`}
          </Button>
        </WorkspacePageHeader>
        {adding || board.topics.length === 0 ? <AddTopic bots={bots} onAdd={addTopic} /> : null}
        <div
          ref={viewport}
          role="application"
          aria-label={gt`Board canvas`}
          tabIndex={-1}
          {...boardScope(null)}
          className="relative min-h-0 flex-1 touch-none overflow-hidden select-none [background-image:radial-gradient(var(--color-border)_1px,transparent_1px)] [background-size:24px_24px]"
          onPointerDown={pan}
          onPointerMove={(event) => {
            pointer.current = { x: event.clientX, y: event.clientY };
          }}
          onPointerLeave={() => {
            pointer.current = null;
          }}
          onClick={(event) => {
            if (isInteractive(event.target) || draft) return;
            const target = boardTargetOf(event.target as Element, event.currentTarget);
            if (target.element && !target.element.hasAttribute("data-board-item")) {
              startComment(event.target as Element, event.clientX, event.clientY);
            }
          }}
          onDoubleClick={(event) => {
            if ((event.target as Element).closest("[data-board-item], [data-board-no-comment]"))
              return;
            startComment(null, event.clientX, event.clientY);
          }}
        >
          <div
            ref={layer}
            className="absolute start-0 top-0 origin-top-left"
            style={{ transform: transformOf(savedView) }}
          >
            {board.topics.map((topic) => (
              <TopicCard
                key={topic.id}
                topic={topic}
                owner={botFor(topic.owner)}
                store={store}
                zoom={zoomNow}
                onAsk={(card) => {
                  const rect = card.getBoundingClientRect();
                  startComment(card, rect.right, rect.top);
                }}
              />
            ))}
            {board.comments.map((comment) => (
              <CommentCard
                key={comment.id}
                comment={comment}
                store={store}
                zoom={zoomNow}
                onFollowUp={followUp}
              />
            ))}
            {draft ? (
              <Composer
                draft={draft}
                onCancel={() => setDraft(null)}
                onSend={(text) =>
                  ask(text, draft.target, { x: draft.x, y: draft.y, w: COMMENT_WIDTH })
                }
              />
            ) : null}
          </div>
          <p className="pointer-events-none absolute start-3 bottom-2 font-mono text-2xs text-muted-foreground">
            {gt`Space or click to comment · double-click empty space for the whole Board · drag to pan · ⌘/Ctrl + scroll to zoom`}
          </p>
        </div>
      </div>
    </SidebarInset>
  );
}
