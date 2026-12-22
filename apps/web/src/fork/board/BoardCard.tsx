import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { BotMarkState } from "@t3tools/client-runtime/state/bot-mark";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ContextMenuSource, ThreadGroup } from "@t3tools/contracts";
import { cardLines } from "@t3tools/shared/fork/cardLines";
import { type ListedBot, openBotQuestion } from "@t3tools/shared/fork/threadBots";
import { T, useGT, useMessages } from "gt-react";
import * as Option from "effect/Option";
import { type PointerEvent, useLayoutEffect, useRef, useState } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import ChatMarkdown from "../../components/ChatMarkdown";
import { Spinner } from "../../components/ui/spinner";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { readProject } from "../../state/entities";
import { useEnvironmentThread } from "../../state/threads";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { BotMark, useBotMark } from "../SidebarBots";
import { anchorPoint, partProps } from "./anchors";
import { type Pin, type PinActions, PinView } from "./BoardPins";
import { answerSince, latestReply } from "./boardThread";
import { CardLines } from "./CardLines";
import { CardVisual, useNewestRender } from "./CardVisual";
import { canvasDrag, CLICK_SLOP, followPointer, isHeld } from "./drag";
import {
  CARD_COLUMNS,
  cardColumns,
  columnsWide,
  type Frame,
  type Point,
  type Size,
} from "./frames";
import { needsPerson } from "./needs";
import { ThreadVisual } from "./ThreadVisual";
import { piecePageId, PieceView, useBotPieces } from "./Pieces";

/** A card: a bot with the threads it runs, or a thread the Board bot started. */
export interface Card {
  readonly key: string;
  readonly name: string;
  readonly icon?: ThreadGroup["icon"] | undefined;
  readonly main: EnvironmentThreadShell;
  readonly others: readonly EnvironmentThreadShell[];
  /** The bot it is, for its menu; none for a thread the Board bot started. */
  readonly bot?: ListedBot<EnvironmentThreadShell> | undefined;
}

export const CARD_ATTR = "data-board-card";
export const ROW_ATTR = "data-board-thread";
const SHOWN_THREADS = 3;

const activityAt = (thread: EnvironmentThreadShell) =>
  thread.latestRun?.completedAt ?? thread.updatedAt;
/** Whether a press is on something with its own use for it. */
export const ownsInput = (target: EventTarget | null, controls = "button, a, ") =>
  target instanceof Element &&
  target.closest(`${controls}input, textarea, select, [contenteditable]`) !== null;

/** Each card's columns and the content they fit, so one that opens again starts as it was. */
const knownColumns = new Map<string, { content: string; columns: number }>();
/** The card width each visual's page first asked for; asking again would let one grow without end. */
const renderWidths = new Map<string, number>();

/** The card width its widest table needs, when one is wider than the card. */
function tableWidth(box: HTMLElement) {
  let needed = 0;
  for (const table of box.querySelectorAll("table")) {
    const spill = table.offsetWidth - table.parentElement!.clientWidth;
    if (spill > 1) needed = Math.max(needed, box.offsetWidth + spill);
  }
  return needed;
}

/**
 * A bot's card: what the bot wrote, all of it, straight on the canvas. The content sets the size;
 * the person only moves it.
 */
export function BoardCard(props: {
  card: Card;
  mark: BotMarkState | null;
  frame: Frame;
  onMove: (to: Point) => void;
  onSize: (size: Size) => void;
  /** The comments that show; this card has the ones on it. */
  pins: readonly Pin[];
  /** Every comment, resolved ones too, so a bot's is started once and its answers stay in theirs. */
  known: readonly Pin[];
  selected: ReadonlySet<string>;
  actions: PinActions;
  markOf: (thread: EnvironmentThreadShell) => BotMarkState | null;
  onMenu: (
    bot: ListedBot<EnvironmentThreadShell>,
    at: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const messages = useMessages();
  const { card: model, frame, actions } = props;
  const { main, key } = model;
  const card = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(() => knownColumns.get(key)?.columns ?? 1);
  const others = model.others.toSorted(
    (a, b) => Date.parse(activityAt(b)) - Date.parse(activityAt(a)),
  );
  const rendered = useNewestRender(main, others);
  const projection = Option.getOrUndefined(useEnvironmentThread(main.environmentId, main.id).data);
  const reply = projection
    ? latestReply(
        projection,
        new Set(
          props.known.flatMap((pin) =>
            [pin, ...(pin.before ?? [])].flatMap((leg) =>
              leg.thread === main.id ? leg.messageIds : [],
            ),
          ),
        ),
        openBotQuestion(main),
      )
    : null;
  // A bot that writes its card gets that; one that does not shows its latest answer.
  const pieces = useBotPieces(main);
  // A page rendered in a thread stands in until the bot writes code after it.
  const codeSince = Math.max(0, ...pieces.map(({ createdAt }) => Date.parse(createdAt)));
  const found = rendered && rendered.at > codeSince ? rendered : null;
  const lines = projection
    ? cardLines(projection.messages, new Set(pieces.map(({ name }) => name)))
    : [];
  const written = lines.length > 0 || pieces.length > 0;
  // A bot's pins start on its card; one saved anywhere is shown where it was saved.
  const starts = new Set([
    ...(reply?.botPins ?? []),
    ...(written ? (reply?.told ?? []) : []),
    ...(reply?.asking ? [reply.asking] : []),
  ]);
  const started = [...starts].flatMap((messageId): Pin[] => {
    const id = `bot:${messageId}`;
    if (props.known.some((pin) => pin.id === id)) return [];
    return [
      {
        id,
        environmentId: main.environmentId,
        projectId: main.projectId,
        thread: main.id,
        card: key,
        quote: null,
        x: 0,
        y: 0,
        messageIds: [],
        seen: 0,
        from: messageId,
      },
    ];
  });
  const shown = [...props.pins.filter((pin) => pin.card === key), ...started];
  const placed = shown.filter((pin) => !pin.from || pin.placed);
  const order: readonly string[] = projection?.messages.map(({ id }) => id) ?? [];
  // Oldest first, so saving one as the person clicks into it does not move it.
  const incoming = shown
    .filter((pin) => pin.from && !pin.placed)
    .toSorted((a, b) => order.indexOf(a.from!) - order.indexOf(b.from!));
  /** The pages on the card, by what tells one from another. */
  const pages = [found?.render.attachmentId ?? "", ...pieces.map(piecePageId)];
  /** What the card shows; while it is the same the card only gets wider, so it cannot flip. */
  const shows = JSON.stringify([
    found?.render.attachmentId,
    pieces.map(({ name, code }) => [name, code]),
    written ? lines.map(({ key: name, value }) => [name, value]) : reply?.text,
  ]);
  const markdown = {
    cwd: readProject(scopeProjectRef(main.environmentId, main.projectId))?.workspaceRoot,
    environmentId: main.environmentId,
    threadRef: scopeThreadRef(main.environmentId, main.id),
  };

  // Comments on a component follow it: the browser lays the card out, then they are put in place.
  const placePins = () => {
    const element = card.current;
    if (!element) return;
    for (const pin of placed) {
      const point = pin.at && anchorPoint(element, pin.at);
      const view = element.querySelector<HTMLElement>(`[data-board-pin="${CSS.escape(pin.id)}"]`);
      if (!view) continue;
      const { x, y } = point ?? {
        x: Math.min(pin.x, element.offsetWidth),
        y: Math.min(pin.y, element.offsetHeight),
      };
      view.style.left = `${x}px`;
      view.style.top = `${y}px`;
    }
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a comment's place comes from the laid-out card, after every render that may have moved its component
  useLayoutEffect(placePins);
  const fitColumns = () => {
    const box = content.current;
    if (!box) return;
    const fits = cardColumns(
      columns,
      { w: box.offsetWidth, h: box.offsetHeight },
      Math.max(tableWidth(box), ...pages.map((page) => renderWidths.get(page) ?? 0)),
    );
    const next = knownColumns.get(key)?.content === shows ? Math.max(columns, fits) : fits;
    knownColumns.set(key, { content: shows, columns: next });
    setColumns(next);
  };
  /** Makes room for a page wider than its frame. */
  const widen = (pixels: number, page: string) => {
    if (renderWidths.has(page)) return;
    renderWidths.set(page, card.current!.offsetWidth + pixels);
    fitColumns();
  };
  const observeCard = (element: HTMLElement) => {
    card.current = element;
    return observeResize([element, content.current!], () => {
      fitColumns();
      placePins();
      props.onSize({ w: element.offsetWidth, h: element.offsetHeight });
    });
  };

  const move = (event: PointerEvent) => {
    // Held Space pans from anywhere, cards included.
    if (event.button !== 0 || isHeld(event.currentTarget)) return;
    event.stopPropagation();
    const travel = canvasDrag(event, actions.view);
    let by = { x: 0, y: 0 };
    followPointer(event, {
      // The name drags the card too, and a click on it still opens the thread.
      threshold: CLICK_SLOP,
      // Painted as a transform, so a drag never lays the canvas out again.
      onMove: (dx, dy) => {
        by = travel(dx, dy);
        card.current!.style.translate = `${by.x}px ${by.y}px`;
      },
      onEnd: (moved) => {
        card.current!.style.translate = "";
        if (moved) props.onMove({ x: frame.x + by.x, y: frame.y + by.y });
      },
    });
  };

  return (
    <article
      ref={observeCard}
      {...{ [CARD_ATTR]: key }}
      className={cn(
        // No z-index, so comments lie over every card and not only their own.
        "absolute rounded-xl bg-background transition-shadow duration-700",
        "hover:ring-1 hover:ring-border",
        needsPerson(props.mark) && "ring-2 ring-primary hover:ring-2 hover:ring-primary",
        props.selected.has(key) &&
          "ring-2 ring-primary ring-offset-2 ring-offset-background hover:ring-2 hover:ring-primary",
      )}
      style={{ left: frame.x, top: frame.y, width: columnsWide(columns) }}
    >
      <header
        className="flex cursor-grab select-none items-start gap-2 px-3.5 pt-3 pb-1 active:cursor-grabbing"
        {...partProps("header")}
        onPointerDown={move}
        onDoubleClick={(event) => {
          if (!ownsInput(event.target)) actions.openThread(main);
        }}
        onContextMenu={(event) => {
          if (!model.bot) return;
          event.preventDefault();
          props.onMenu(
            model.bot,
            { x: event.clientX, y: event.clientY },
            contextMenuSourceOf(event),
          );
        }}
      >
        <span className="flex h-6 items-center">
          <BotMark mark={props.mark} icon={model.icon} />
        </span>
        <button
          type="button"
          className="min-w-0 cursor-pointer text-left font-medium wrap-anywhere hover:underline"
          onClick={() => actions.openThread(main)}
        >
          {model.name}
        </button>
        <span className="ms-auto shrink-0 text-muted-foreground text-xs leading-6">
          {formatRelativeTimeLabel(activityAt(main), undefined, messages)}
        </span>
      </header>
      <div
        ref={content}
        // Everything shows: code wraps instead of scrolling.
        className={cn(
          "px-3.5 pb-3 text-sm [&_pre]:whitespace-pre-wrap! [&_pre_*]:whitespace-pre-wrap! [&_pre]:wrap-anywhere",
          // A table wider than the widest card wraps inside its cells.
          columns === CARD_COLUMNS && "[&_td]:wrap-anywhere [&_th]:wrap-anywhere",
        )}
      >
        {pieces.map((piece) => (
          <PieceView key={piecePageId(piece)} piece={piece} main={main} onOverflow={widen} />
        ))}
        <CardVisual
          main={main}
          found={found}
          others={others}
          markOf={props.markOf}
          activityAt={activityAt}
          written={written}
          onOverflow={widen}
        >
          {lines.length > 0 ? (
            <CardLines lines={lines} markdown={markdown} />
          ) : reply?.text && !written ? (
            <div {...partProps("answer")}>
              <ChatMarkdown text={reply.text} {...markdown} />
            </div>
          ) : projection === undefined ? (
            <Spinner className="my-3 size-4" />
          ) : null}
        </CardVisual>
      </div>
      {model.others.length > 0 ? (
        <BotThreads threads={model.others} onOpen={actions.openThread} />
      ) : null}
      {placed.map((pin) => (
        <PinView
          key={pin.id}
          pin={pin}
          actions={actions}
          selected={props.selected.has(pin.id)}
          at={pin}
        />
      ))}
      {incoming.length > 0 ? (
        // A bot's comments have no point of their own until moved; they line up down the card's
        // edge, each below the last however long it is. The column itself is never what is pointed at.
        <div className="pointer-events-none absolute top-3 left-full flex flex-col gap-2 *:pointer-events-auto">
          {incoming.map((pin) => (
            <PinView
              key={pin.id}
              pin={pin}
              actions={actions}
              selected={props.selected.has(pin.id)}
            />
          ))}
        </div>
      ) : null}
    </article>
  );
}

function BotThreads(props: {
  threads: readonly EnvironmentThreadShell[];
  onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  const more = all ? 0 : Math.max(0, props.threads.length - SHOWN_THREADS);
  return (
    <ul className="px-1.5 pb-1.5 text-muted-foreground text-xs">
      {props.threads.slice(0, all ? undefined : SHOWN_THREADS).map((thread) => (
        <BotThreadLine key={thread.id} thread={thread} onOpen={props.onOpen} />
      ))}
      {more > 0 ? (
        <li>
          <button
            type="button"
            className="w-full cursor-pointer rounded-md px-2 py-1 text-left hover:bg-accent/50 hover:text-foreground"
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
  const [open, setOpen] = useState(false);
  return (
    <li className="relative" {...partProps(`thread:${thread.id}`)}>
      <button
        type="button"
        aria-expanded={open}
        {...{ [ROW_ATTR]: thread.id }}
        className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-accent/50 hover:text-foreground"
        onClick={() => setOpen(!open)}
      >
        <BotMark mark={mark} />
        <span className="min-w-0 flex-1 wrap-anywhere" dir="auto">
          {thread.title}
        </span>
        <span className="shrink-0 font-mono text-3xs">
          {formatRelativeTimeLabel(activityAt(thread), undefined, messages)}
        </span>
      </button>
      {open ? <ThreadAnswer thread={thread} onOpen={props.onOpen} /> : null}
    </li>
  );
}

/** A thread's latest answer and visual, read in place so its result never needs the thread. */
function ThreadAnswer(props: {
  thread: EnvironmentThreadShell;
  onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  const { thread } = props;
  const projection = Option.getOrUndefined(
    useEnvironmentThread(thread.environmentId, thread.id).data,
  );
  const answer = projection ? answerSince(projection) : null;
  return (
    <div className="ms-6 mb-1 border-s-2 ps-2 text-foreground">
      <ThreadVisual environmentId={thread.environmentId} threadId={thread.id} />
      {answer !== null ? (
        <ChatMarkdown
          text={answer.body}
          cwd={undefined}
          environmentId={thread.environmentId}
          threadRef={scopeThreadRef(thread.environmentId, thread.id)}
        />
      ) : projection === undefined ? (
        <Spinner className="my-1 size-3" />
      ) : null}
      <button
        type="button"
        className="cursor-pointer text-muted-foreground hover:text-foreground"
        onClick={() => props.onOpen(thread)}
      >
        <T>Open in thread</T>
      </button>
    </div>
  );
}
