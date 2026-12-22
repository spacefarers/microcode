import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { BotMarkState } from "@t3tools/client-runtime/state/bot-mark";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ContextMenuSource, ThreadGroup } from "@t3tools/contracts";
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
import { answerSince, cardParts, isUnread, latestReply } from "./boardThread";
import { CardParts } from "./CardParts";
import { CardVisual } from "./CardVisual";
import { CLICK_SLOP, followPointer, isHeld } from "./drag";
import { cardColumns, columnsWide, type Frame, type Point, type Size } from "./frames";
import { needsPerson } from "./needs";
import { ThreadVisual } from "./ThreadVisual";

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

export const activityAt = (thread: EnvironmentThreadShell) =>
  thread.latestRun?.completedAt ?? thread.updatedAt;
/** Whether a press is on something with its own use for it. */
export const ownsInput = (target: EventTarget | null, controls = "button, a, ") =>
  target instanceof Element &&
  target.closest(`${controls}input, textarea, select, [contenteditable]`) !== null;

/** Each card's columns, so one that opens again starts at the width its content needed. */
const knownColumns = new Map<string, number>();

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
  zoom: () => number;
  /** Every comment on the Board; this card shows the ones on it. */
  pins: readonly Pin[];
  /** Comments saved on this device, resolved ones too, so a bot's is only started once. */
  saved: ReadonlySet<string>;
  selected: ReadonlySet<string>;
  actions: PinActions;
  markOf: (thread: EnvironmentThreadShell) => BotMarkState | null;
  visitedAt: (thread: EnvironmentThreadShell) => string | null | undefined;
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
  const [columns, setColumns] = useState(() => knownColumns.get(key) ?? 1);
  /** The width a visual's page asked for before the card made room, by render. */
  const needed = useRef<{ render: string; width: number } | null>(null);
  const projection = Option.getOrUndefined(useEnvironmentThread(main.environmentId, main.id).data);
  const reply = projection
    ? latestReply(
        projection,
        new Set(props.pins.flatMap((pin) => (pin.thread === main.id ? pin.messageIds : []))),
        openBotQuestion(main),
      )
    : null;
  // A bot that writes card parts gets them as its card; one that does not shows its latest answer.
  const parts = projection ? cardParts(projection) : [];
  // A bot's pins start on its card; one saved anywhere is shown where it was saved.
  const starts = new Set([
    ...(reply?.botPins ?? []),
    ...(parts.length > 0 ? (reply?.labeled ?? []) : []),
    ...(reply?.asking ? [reply.asking] : []),
  ]);
  const started = [...starts].flatMap((messageId): Pin[] => {
    const id = `bot:${messageId}`;
    if (props.saved.has(id)) return [];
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
  const incoming = shown.filter((pin) => pin.from && !pin.placed);
  // A request only the person can answer holds every comment; a question holds its own.
  const blocked = props.mark?.kind === "status" && needsPerson(props.mark);
  const waits = (pin: Pin) => blocked || pin.from === reply?.asking;
  /** A bot's comment shows its text until the person has read it, for good while it waits on them. */
  const expanded = (pin: Pin) =>
    pin.from !== undefined &&
    !pin.collapsed &&
    (pin.stay === true ||
      pin.from === reply?.asking ||
      (projection !== undefined &&
        isUnread(projection, pin.from, [props.visitedAt(main), main.latestUserAuthoredMessageAt])));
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
    const next = cardColumns(
      columns,
      { w: box.offsetWidth, h: box.offsetHeight },
      needed.current?.width,
    );
    knownColumns.set(key, next);
    setColumns(next);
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
    let by = { x: 0, y: 0 };
    followPointer(event, {
      // The name drags the card too, and a click on it still opens the thread.
      threshold: CLICK_SLOP,
      // Painted as a transform, so a drag never lays the canvas out again.
      onMove: (dx, dy) => {
        by = { x: dx / props.zoom(), y: dy / props.zoom() };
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
        "absolute rounded-xl bg-background transition-shadow duration-700",
        "hover:ring-1 hover:ring-border",
        needsPerson(props.mark) && "ring-2 ring-primary hover:ring-2 hover:ring-primary",
        props.selected.has(key) &&
          "ring-2 ring-primary ring-offset-2 ring-offset-background hover:ring-2 hover:ring-primary",
        shown.some((pin) => pin.id === actions.open || expanded(pin)) && "z-20",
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
        className="px-3.5 pb-3 text-sm [&_pre]:whitespace-pre-wrap! [&_pre_*]:whitespace-pre-wrap! [&_pre]:wrap-anywhere"
      >
        <CardVisual
          main={main}
          others={model.others.toSorted(
            (a, b) => Date.parse(activityAt(b)) - Date.parse(activityAt(a)),
          )}
          markOf={props.markOf}
          activityAt={activityAt}
          hasParts={parts.length > 0}
          onOverflow={(pixels, render) => {
            // Only the first ask counts: a page always wider than its frame would grow without end.
            if (needed.current?.render === render) return;
            needed.current = { render, width: card.current!.offsetWidth + pixels };
            fitColumns();
          }}
        >
          {parts.length > 0 ? (
            <CardParts parts={parts} markdown={markdown} />
          ) : reply?.text ? (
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
          {...(pin.from ? { from: model.name } : {})}
          actions={actions}
          selected={props.selected.has(pin.id)}
          expanded={expanded(pin)}
          waits={waits(pin)}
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
              from={model.name}
              actions={actions}
              selected={props.selected.has(pin.id)}
              expanded={expanded(pin)}
              waits={waits(pin)}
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
