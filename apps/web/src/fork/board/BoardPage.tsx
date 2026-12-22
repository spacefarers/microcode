import { useAtomValue } from "@effect/atom-react";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { type BotMarkState, resolveBotMark } from "@t3tools/client-runtime/state/bot-mark";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { listBots, type ListedBot } from "@t3tools/shared/fork/threadBots";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useEffect, useEffectEvent, useRef, useState, type PointerEvent } from "react";

import { isElectron } from "~/env";
import ChatMarkdown from "../../components/ChatMarkdown";
import { resolveThreadLastVisitedAt } from "../../components/Sidebar.logic";
import { Button } from "../../components/ui/button";
import { SidebarInset } from "../../components/ui/sidebar";
import { Spinner } from "../../components/ui/spinner";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn, randomUUID } from "../../lib/utils";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { readProject } from "../../state/entities";
import { environmentThreadShells, useEnvironmentThread } from "../../state/threads";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { useUiStateStore } from "../../uiStateStore";
import { BotMark, useBotMark } from "../SidebarBots";
import { MessageBox, Pin, type PinActions, PinMarker, PinThread } from "./BoardPins";
import { latestReply, quoteOf } from "./boardThread";

type Bot = ListedBot<EnvironmentThreadShell>;
const Frame = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  w: Schema.Number,
  h: Schema.Number,
});
type Frame = typeof Frame.Type;
const View = Schema.Struct({ x: Schema.Number, y: Schema.Number, zoom: Schema.Number });
type View = typeof View.Type;
/** What this device keeps: where cards sit and the comments pinned around them. */
const Layout = Schema.Struct({
  frames: Schema.Record(Schema.String, Frame),
  pins: Schema.Array(Pin),
});

const CARD = { w: 380, h: 440 };
const MIN = { w: 260, h: 180 };
const GAP = 24;
const COLUMNS = 4;
const ZOOM = { min: 0.3, max: 2 };
const SHOWN_THREADS = 3;
const CARD_ATTR = "data-board-card";
const BLOCK_ATTR = "data-board-block";
const NEEDS = new Set<string>(["input", "action", "approval", "request"]);

const needsYou = (mark: BotMarkState | null) =>
  mark?.kind === "question" || (mark?.kind === "status" && NEEDS.has(mark.status));
const keyOf = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
const botKey = (bot: Bot) => `${bot.main.environmentId}:${bot.group.id}`;
const activityAt = (thread: EnvironmentThreadShell) =>
  thread.latestRun?.completedAt ?? thread.updatedAt;
const ownsInput = (target: EventTarget | null, controls = "button, a, ") =>
  target instanceof Element &&
  target.closest(`${controls}input, textarea, select, [contenteditable]`) !== null;
const overlaps = (a: Frame, b: Frame) =>
  a.x < b.x + b.w + GAP && b.x < a.x + a.w + GAP && a.y < b.y + b.h + GAP && b.y < a.y + a.h + GAP;
const distance = (frame: Frame, x: number, y: number) =>
  Math.hypot(
    Math.max(frame.x - x, 0, x - frame.x - frame.w),
    Math.max(frame.y - y, 0, y - frame.y - frame.h),
  );
const transformOf = (view: View) => `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.zoom})`;
const dotsOf = (view: View) => ({
  backgroundImage: "radial-gradient(circle, var(--border) 1px, transparent 1.5px)",
  backgroundSize: `${GAP * view.zoom}px ${GAP * view.zoom}px`,
  backgroundPosition: `${view.x}px ${view.y}px`,
});

/** Saved frames, and the first free grid cell for each bot that has none, so none overlap. */
function placeCards(keys: readonly string[], saved: Readonly<Record<string, Frame>>) {
  const frames = new Map(keys.flatMap((key) => (saved[key] ? [[key, saved[key]] as const] : [])));
  for (const key of keys) {
    for (let cell = 0; !frames.has(key); cell++) {
      const spot = {
        x: (cell % COLUMNS) * (CARD.w + GAP),
        y: Math.floor(cell / COLUMNS) * (CARD.h + GAP),
        ...CARD,
      };
      if (![...frames.values()].some((frame) => overlaps(frame, spot))) frames.set(key, spot);
    }
  }
  return frames;
}

/** Follows one pointer drag; `onMove` gets the distance from where it started. */
function dragFrom(
  event: PointerEvent,
  onMove: (dx: number, dy: number) => void,
  onEnd: () => void,
) {
  event.preventDefault();
  const start = { x: event.clientX, y: event.clientY };
  const move = (next: globalThis.PointerEvent) =>
    onMove(next.clientX - start.x, next.clientY - start.y);
  const end = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    onEnd();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
}

/**
 * Every bot as a live card on a canvas: its conversation's latest answer and the threads it runs.
 * Space drops a comment pin wherever the pointer is. Only the layout and pins stay on this device;
 * everything they show is read from the threads.
 */
export function BoardPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const threads = useAtomValue(environmentThreadShells.navigationThreadShellsAtom);
  const visited = useUiStateStore((state) => state.threadLastVisitedAtById);
  const [layout, setLayout] = useLocalStorage(
    "microcode:board-layout:v1",
    { frames: {}, pins: [] },
    Layout,
  );
  const [view, setView] = useLocalStorage(
    "microcode:board-view:v1",
    { x: 24, y: 24, zoom: 1 },
    View,
  );
  const [draft, setDraft] = useState<Pin | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [jump, setJump] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const live = useRef(view);
  const pointer = useRef({ x: 0, y: 0 });
  const space = useRef({ held: false, panned: false });
  const wheelSave = useRef(0);

  const cards = listBots(threads)
    .filter((bot) => !bot.archived)
    .map((bot) => ({
      bot,
      key: botKey(bot),
      mark: resolveBotMark([bot.main, ...bot.others], bot.main, (thread) =>
        resolveThreadLastVisitedAt(thread.lastVisitedAt, visited[keyOf(thread)]),
      ),
    }));
  const byKey = new Map(cards.map((card) => [card.key, card]));
  const frames = placeCards(
    cards.map((card) => card.key),
    layout.frames,
  );
  const pins = [...layout.pins, ...(draft ? [draft] : [])].filter(
    (pin) => byKey.has(pin.bot) && !pin.resolved,
  );
  const waiting = cards.filter(({ mark }) => needsYou(mark));

  const openThread = (thread: EnvironmentThreadShell) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  // Bot-started pins and drafts are saved the first time anything about them changes.
  const savePin = (pin: Pin, change: (pin: Pin) => Pin) =>
    setLayout((current) => ({
      ...current,
      pins: current.pins.some(({ id }) => id === pin.id)
        ? current.pins.map((saved) => (saved.id === pin.id ? change(saved) : saved))
        : [...current.pins, change(pin)].slice(-200),
    }));
  const closePin = (pin: Pin, seen: number) => {
    setOpen(null);
    if (pin.id === draft?.id) setDraft(null);
    else savePin(pin, (current) => ({ ...current, seen }));
  };
  const actions: PinActions = {
    open,
    toggle: (pin, seen) => {
      if (open === pin.id) return closePin(pin, seen);
      setOpen(pin.id);
      if (pin.id !== draft?.id) savePin(pin, (current) => ({ ...current, seen }));
    },
    close: closePin,
    sent: (pin, messageId) => {
      if (pin.id === draft?.id) setDraft(null);
      savePin(pin, (current) => ({ ...current, messageIds: [...current.messageIds, messageId] }));
    },
    resolve: (pin) => {
      setOpen(null);
      savePin(pin, (current) => ({ ...current, resolved: true }));
    },
    openThread,
  };

  const show = (next: View) => {
    live.current = next;
    if (layer.current) layer.current.style.transform = transformOf(next);
    if (root.current) Object.assign(root.current.style, dotsOf(next));
  };
  const pan = (event: PointerEvent) => {
    const start = live.current;
    dragFrom(
      event,
      (dx, dy) => {
        space.current.panned = true;
        show({ ...start, x: start.x + dx, y: start.y + dy });
      },
      () => setView(live.current),
    );
  };
  const jumpToWaiting = () => {
    const card = waiting[jump % waiting.length];
    const frame = card && frames.get(card.key);
    const box = root.current;
    if (!frame || !box) return;
    const { zoom } = live.current;
    const next = {
      zoom,
      x: box.clientWidth / 2 - (frame.x + frame.w / 2) * zoom,
      y: box.clientHeight / 2 - (frame.y + frame.h / 2) * zoom,
    };
    show(next);
    setView(next);
    setJump(jump + 1);
  };

  /** A new pin where the pointer is, or on the focused block: on a card's block, the card, or the canvas. */
  const dropPin = () => {
    const box = root.current;
    if (!box) return;
    const { zoom } = live.current;
    const focused = document.activeElement?.closest(`[${BLOCK_ATTR}]`);
    const focusedRect = focused?.getBoundingClientRect();
    const at = focusedRect
      ? { x: focusedRect.right - 12, y: focusedRect.top + 12 }
      : pointer.current;
    const target = focused ?? document.elementFromPoint(at.x, at.y);
    if (!target || !box.contains(target)) return;
    const card = target.closest(`[${CARD_ATTR}]`);
    const block = target.closest(`[${BLOCK_ATTR}]`);
    const base = { id: randomUUID(), messageIds: [], seen: 0, bx: 0, by: 0 };
    let pin: Pin;
    if (card) {
      const cardRect = card.getBoundingClientRect();
      const blockRect = block?.getBoundingClientRect();
      pin = {
        ...base,
        bot: card.getAttribute(CARD_ATTR)!,
        card: true,
        block: block?.getAttribute(BLOCK_ATTR) ?? null,
        x: (at.x - cardRect.left) / zoom,
        y: (at.y - cardRect.top) / zoom,
        ...(blockRect && {
          bx: (at.x - blockRect.left) / zoom,
          by: (at.y - blockRect.top) / zoom,
        }),
      };
    } else {
      const rect = box.getBoundingClientRect();
      const x = (at.x - rect.left - live.current.x) / zoom;
      const y = (at.y - rect.top - live.current.y) / zoom;
      // On open canvas, the comment goes to the nearest card's bot; its bubble says which.
      const nearest = cards
        .map((entry) => ({ key: entry.key, d: distance(frames.get(entry.key)!, x, y) }))
        .toSorted((a, b) => a.d - b.d)[0];
      if (!nearest) return;
      pin = { ...base, bot: nearest.key, card: false, block: null, x, y };
    }
    setDraft(pin);
    setOpen(pin.id);
  };

  const onWheel = useEffectEvent((event: WheelEvent) => {
    const zooming = event.ctrlKey || event.metaKey;
    // Over a card or comment, the wheel scrolls it.
    if (!zooming && (event.target as Element).closest(`[${CARD_ATTR}], [data-board-pin]`)) return;
    event.preventDefault();
    const current = live.current;
    if (zooming) {
      const rect = root.current!.getBoundingClientRect();
      const zoom = Math.min(
        ZOOM.max,
        Math.max(ZOOM.min, current.zoom * Math.exp(-event.deltaY / 300)),
      );
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      show({
        zoom,
        x: px - ((px - current.x) * zoom) / current.zoom,
        y: py - ((py - current.y) * zoom) / current.zoom,
      });
    } else show({ ...current, x: current.x - event.deltaX, y: current.y - event.deltaY });
    window.clearTimeout(wheelSave.current);
    wheelSave.current = window.setTimeout(() => setView(live.current), 300);
  });
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape" && open !== null) {
      setOpen(null);
      setDraft(null);
    }
    // Space is the Board's comment key even on a focused button; only text fields keep it.
    if (event.key !== " " || event.metaKey || event.ctrlKey || event.altKey) return;
    if (ownsInput(event.target, "")) return;
    event.preventDefault();
    if (event.type === "keydown") {
      if (!event.repeat) space.current = { held: true, panned: false };
      return;
    }
    // A tap drops a comment; a hold that dragged only panned.
    const tapped = space.current.held && !space.current.panned;
    space.current = { held: false, panned: false };
    if (tapped) dropPin();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the wheel needs a non-passive listener to stop browser zoom, and Space is caught wherever focus is
  useEffect(() => {
    const box = root.current;
    if (!box) return;
    const wheel = (event: WheelEvent) => onWheel(event);
    const key = (event: KeyboardEvent) => onKey(event);
    box.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    return () => {
      box.removeEventListener("wheel", wheel);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
    };
  });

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
          ref={root}
          className="relative min-h-0 flex-1 touch-none overflow-hidden"
          style={dotsOf(view)}
          onPointerMove={(event) => {
            pointer.current = { x: event.clientX, y: event.clientY };
          }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            if (space.current.held || !(event.target as Element).closest(`[${CARD_ATTR}]`))
              pan(event);
          }}
        >
          <div
            ref={layer}
            className="absolute top-0 left-0 origin-top-left will-change-transform"
            style={{ transform: transformOf(view) }}
          >
            {cards.map(({ bot, key, mark }) => (
              <BotCard
                key={key}
                bot={bot}
                cardKey={key}
                mark={mark}
                frame={frames.get(key)!}
                onFrame={(frame) =>
                  setLayout((current) => ({
                    ...current,
                    frames: { ...Object.fromEntries(frames), [key]: frame },
                  }))
                }
                zoom={() => live.current.zoom}
                pins={pins.filter((pin) => pin.bot === key)}
                actions={actions}
              />
            ))}
            {pins
              .filter((pin) => !pin.card)
              .map((pin) => {
                const { bot } = byKey.get(pin.bot)!;
                return (
                  <div key={pin.id}>
                    <PinMarker
                      pin={pin}
                      thread={bot.main}
                      actions={actions}
                      style={{ left: pin.x, top: pin.y }}
                    />
                    {open === pin.id ? (
                      <PinThread
                        pin={pin}
                        thread={bot.main}
                        botName={bot.group.name}
                        actions={actions}
                        className="absolute w-80"
                        style={{ left: pin.x + 18, top: pin.y - 12 }}
                      />
                    ) : null}
                  </div>
                );
              })}
          </div>
          <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-end justify-between gap-3 text-muted-foreground/80 text-xs">
            <p>
              <T>
                Tap Space to comment where the pointer is · hold Space or drag the background to pan
                · ⌘/Ctrl-scroll to zoom
              </T>
            </p>
            {waiting.length > 0 ? (
              <Button size="sm" className="pointer-events-auto" onClick={jumpToWaiting}>
                {gt`${{ count: waiting.length }} need you`}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}

function BotCard(props: {
  bot: Bot;
  cardKey: string;
  mark: BotMarkState | null;
  frame: Frame;
  onFrame: (frame: Frame) => void;
  zoom: () => number;
  pins: readonly Pin[];
  actions: PinActions;
}) {
  const gt = useGT();
  const messages = useMessages();
  const card = useRef<HTMLElement>(null);
  const { bot, frame, actions } = props;
  const main = bot.main;
  const projection = Option.getOrUndefined(useEnvironmentThread(main.environmentId, main.id).data);
  const reply = projection
    ? latestReply(projection, new Set(props.pins.flatMap((pin) => pin.messageIds)))
    : null;
  const quotes = new Set(reply?.blocks.map((block) => quoteOf(block.source)));
  const saved = (id: string) => props.pins.find((pin) => pin.id === id);
  const botPins = (reply?.botPins ?? []).flatMap(({ messageId, block }): Pin[] => {
    const id = `bot:${messageId}`;
    const pin = saved(id) ?? {
      id,
      bot: props.cardKey,
      card: true,
      block,
      x: 0,
      y: 0,
      bx: 0,
      by: 0,
      messageIds: [],
      seen: 0,
      from: messageId,
    };
    return pin.resolved ? [] : [pin];
  });
  const onCard = [...props.pins.filter((pin) => pin.card && !pin.from), ...botPins];
  const loose = onCard.filter((pin) => pin.block === null || !quotes.has(pin.block));
  const markdown = {
    cwd: readProject(scopeProjectRef(main.environmentId, main.projectId))?.workspaceRoot,
    environmentId: main.environmentId,
    threadRef: scopeThreadRef(main.environmentId, main.id),
  };
  const thread = (pin: Pin) =>
    actions.open === pin.id ? (
      <PinThread
        pin={pin}
        thread={main}
        botName={bot.group.name}
        actions={actions}
        stale={pin.block !== null && !quotes.has(pin.block)}
      />
    ) : null;

  // Moves and resizes paint straight to the card and are saved when the pointer lifts.
  const reshape = (event: PointerEvent, change: (dx: number, dy: number) => Frame) => {
    if (event.button !== 0 || ownsInput(event.target)) return;
    event.stopPropagation();
    let next = frame;
    dragFrom(
      event,
      (dx, dy) => {
        next = change(dx / props.zoom(), dy / props.zoom());
        Object.assign(card.current!.style, {
          left: `${next.x}px`,
          top: `${next.y}px`,
          width: `${next.w}px`,
          height: `${next.h}px`,
        });
      },
      () => props.onFrame(next),
    );
  };

  return (
    <article
      ref={card}
      {...{ [CARD_ATTR]: props.cardKey }}
      className={cn(
        "absolute flex flex-col rounded-xl border bg-card shadow-sm",
        needsYou(props.mark) && "border-2 border-primary",
      )}
      style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }}
    >
      <header
        className="flex shrink-0 cursor-grab items-center gap-2 px-3.5 pt-3 pb-1 active:cursor-grabbing"
        onPointerDown={(event) =>
          reshape(event, (dx, dy) => ({ ...frame, x: frame.x + dx, y: frame.y + dy }))
        }
      >
        <BotMark mark={props.mark} icon={bot.group.icon} />
        <button
          type="button"
          className="min-w-0 cursor-pointer truncate text-left font-medium hover:underline"
          onClick={() => actions.openThread(main)}
        >
          {bot.group.name}
        </button>
        <span className="ms-auto shrink-0 text-muted-foreground text-xs">
          {formatRelativeTimeLabel(activityAt(main), undefined, messages)}
        </span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 pb-2 text-sm">
        {projection === undefined ? <Spinner className="my-3 size-4" /> : null}
        {loose.map(thread)}
        {reply?.blocks.map((block) => {
          const quote = quoteOf(block.source);
          const here = onCard.filter((pin) => pin.block === quote);
          return (
            <div key={`${reply.messageId}:${block.key}`}>
              <div
                {...{ [BLOCK_ATTR]: quote }}
                tabIndex={0}
                className="relative -mx-1.5 rounded-md px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60"
              >
                <ChatMarkdown text={block.source} {...markdown} />
                {here.map((pin) => (
                  <PinMarker
                    key={pin.id}
                    pin={pin}
                    thread={main}
                    actions={actions}
                    // A bot's pin has no point of its own; it sits at the block's corner.
                    style={
                      pin.from
                        ? {
                            left: "100%",
                            top: 12 + 26 * here.filter((other) => other.from).indexOf(pin),
                          }
                        : { left: pin.bx, top: pin.by }
                    }
                  />
                ))}
              </div>
              {here.map(thread)}
            </div>
          );
        })}
        {needsYou(props.mark) ? (
          <MessageBox thread={main} placeholder={gt`Reply to ${{ bot: bot.group.name }}…`} />
        ) : null}
      </div>
      {bot.others.length > 0 ? (
        <BotThreads threads={bot.others} onOpen={actions.openThread} />
      ) : null}
      {loose.map((pin) => (
        <PinMarker
          key={pin.id}
          pin={pin}
          thread={main}
          actions={actions}
          stale={pin.block !== null}
          style={{ left: pin.x, top: pin.y }}
        />
      ))}
      <div
        aria-hidden
        className="absolute right-0 bottom-0 size-4 cursor-nwse-resize"
        onPointerDown={(event) =>
          reshape(event, (dx, dy) => ({
            ...frame,
            w: Math.max(MIN.w, frame.w + dx),
            h: Math.max(MIN.h, frame.h + dy),
          }))
        }
      />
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
    <ul className="max-h-1/3 shrink-0 overflow-y-auto border-t px-1.5 py-1.5 text-muted-foreground text-xs">
      {props.threads.slice(0, all ? undefined : SHOWN_THREADS).map((thread) => (
        <BotThreadLine key={keyOf(thread)} thread={thread} onOpen={props.onOpen} />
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
  return (
    <li>
      <button
        type="button"
        className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-accent/50 hover:text-foreground"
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
