import { useAtomValue } from "@effect/atom-react";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { type BotMarkState, resolveBotMark } from "@t3tools/client-runtime/state/bot-mark";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ContextMenuSource, EnvironmentId, ThreadGroup, ThreadId } from "@t3tools/contracts";
import type { ListedBot } from "@t3tools/shared/fork/threadBots";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useEffect, useEffectEvent, useRef, useState, type PointerEvent } from "react";

import { isElectron } from "~/env";
import { contextMenuSourceOf } from "../../contextMenuSource";
import ChatMarkdown from "../../components/ChatMarkdown";
import { resolveThreadLastVisitedAt } from "../../components/Sidebar.logic";
import { Button } from "../../components/ui/button";
import { SidebarInset } from "../../components/ui/sidebar";
import { Spinner } from "../../components/ui/spinner";
import { toastManager } from "../../components/ui/toast";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { useHandleNewThread } from "../../hooks/useHandleNewThread";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useMarkThreadVisited, useThreadActions } from "../../hooks/useThreadActions";
import { cn, randomUUID } from "../../lib/utils";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { readProject } from "../../state/entities";
import { environmentThreadShells, useEnvironmentThread } from "../../state/threads";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { useUiStateStore } from "../../uiStateStore";
import { BotMark, useBotMark } from "../SidebarBots";
import {
  botCardKey,
  boardBots as listBoardBots,
  personBots,
  topicBot,
  withCardRules,
} from "./boardBot";
import { useBotMenu } from "../botMenu";
import { useSetThreadGroups } from "../../components/ThreadGroupDialog";
import { hasDraft, Pin, type PinActions, PinView } from "./BoardPins";
import { answerSince, boardLayout, cardParts, latestReply, linkedThreads } from "./boardThread";
import { CardParts } from "./CardParts";
import { CardVisual } from "./CardVisual";
import { ThreadVisual } from "./ThreadVisual";

/** A card: a bot with the threads it runs, or a thread the Board bot started. */
interface Card {
  readonly key: string;
  readonly name: string;
  readonly icon?: ThreadGroup["icon"] | undefined;
  readonly main: EnvironmentThreadShell;
  readonly others: readonly EnvironmentThreadShell[];
  /** The bot it is, for its menu; none for a thread the Board bot started. */
  readonly bot?: ListedBot<EnvironmentThreadShell> | undefined;
}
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
  /** Cards the person moved, which the Board bot's arrangements leave where they are. */
  moved: Schema.optional(Schema.Array(Schema.String)),
  /** The Board bot's arrangement already applied here. */
  arranged: Schema.optional(Schema.String),
});

const CARD = { w: 380, h: 440 };
const MIN = { w: 260, h: 180 };
const GAP = 24;
const COLUMNS = 4;
const ZOOM = { min: 0.3, max: 2 };
const SHOWN_THREADS = 3;
const CARD_ATTR = "data-board-card";
const VIEW_KEY = "microcode:board-view:v1";
const FLASH = ["ring-4", "ring-primary/50"];
const FLASH_MS = 1600;
const ROW_ATTR = "data-board-thread";
const NEEDS = new Set<string>(["input", "action", "approval", "request"]);

const needsYou = (mark: BotMarkState | null) =>
  mark?.kind === "question" || (mark?.kind === "status" && NEEDS.has(mark.status));
const keyOf = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
const activityAt = (thread: EnvironmentThreadShell) =>
  thread.latestRun?.completedAt ?? thread.updatedAt;
const ownsInput = (target: EventTarget | null, controls = "button, a, ") =>
  target instanceof Element &&
  target.closest(`${controls}input, textarea, select, [contenteditable]`) !== null;
/** Shift or Cmd/Ctrl adds to or takes from the selection. */
const additive = (event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) =>
  event.shiftKey || event.metaKey || event.ctrlKey;
/** A press that moved less than this (in pixels, width plus height) is a click: it clears. */
const DRAG_SELECT = 6;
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

/**
 * Saved frames, and the first free grid cell for each card that has none, so none overlap. Each
 * group starts on a new row, so cards that belong together sit together.
 */
function placeCards(
  groups: readonly (readonly string[])[],
  saved: Readonly<Record<string, Frame>>,
) {
  const keys = groups.flat();
  const frames = new Map(keys.flatMap((key) => (saved[key] ? [[key, saved[key]] as const] : [])));
  let row = 0;
  for (const group of groups) {
    let last = row * COLUMNS - 1;
    for (const key of group) {
      for (let cell = row * COLUMNS; !frames.has(key); cell++) {
        const spot = {
          x: (cell % COLUMNS) * (CARD.w + GAP),
          y: Math.floor(cell / COLUMNS) * (CARD.h + GAP),
          ...CARD,
        };
        if (![...frames.values()].some((frame) => overlaps(frame, spot))) {
          frames.set(key, spot);
          last = Math.max(last, cell);
        }
      }
    }
    row = Math.max(row, Math.floor(last / COLUMNS) + 1);
  }
  return frames;
}

/** Whether this device kept a view of the Board, so this is not its first open. */
function hasSavedView() {
  try {
    return window.localStorage.getItem(VIEW_KEY) !== null;
  } catch {
    return false;
  }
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
 * Every bot, and every thread the Board bot started, as a live card on a canvas. Space drops a
 * comment wherever the pointer is, even with no cards; the Board bot answers or routes it. Only the layout and pins stay on this device;
 * everything they show is read from the threads.
 */
export function BoardPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const threads = useAtomValue(environmentThreadShells.navigationThreadShellsAtom);
  const { defaultProjectRef } = useHandleNewThread();
  const visited = useUiStateStore((state) => state.threadLastVisitedAtById);
  const [layout, setLayout] = useLocalStorage(
    "microcode:board-layout:v3",
    { frames: {}, pins: [] },
    Layout,
  );
  const [view, setView] = useLocalStorage(VIEW_KEY, { x: 24, y: 24, zoom: 1 }, View);
  const [draft, setDraft] = useState<Pin | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  /** Selected card keys and pin ids. */
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const marquee = useRef<HTMLDivElement>(null);
  const { settleThread } = useThreadActions();
  const markThreadVisited = useMarkThreadVisited();
  const [jump, setJump] = useState(0);
  const { locate } = useSearch({ from: "/_chat/board" });
  /** No card is in view: the person panned or zoomed away from all of them. */
  const [lost, setLost] = useState(false);
  const savedView = useRef(hasSavedView());
  const openBotMenu = useBotMenu();
  const root = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const live = useRef(view);
  const pointer = useRef({ x: 0, y: 0 });
  const space = useRef({ held: false, panned: false });
  const wheelSave = useRef(0);

  // Archiving tidies the Board, but never before the person has seen what the work came to.
  const unseen = (thread: EnvironmentThreadShell) => {
    const done = thread.latestRun?.completedAt;
    const seen = resolveThreadLastVisitedAt(thread.lastVisitedAt, visited[keyOf(thread)]);
    return done != null && (seen === undefined || Date.parse(seen) < Date.parse(done));
  };
  const visitedAt = (thread: EnvironmentThreadShell) =>
    resolveThreadLastVisitedAt(thread.lastVisitedAt, visited[keyOf(thread)]);
  const markOf = (thread: EnvironmentThreadShell) => resolveBotMark([thread], thread, visitedAt);
  // The sidebar's bots, each one card; an archived one stays until its last result is seen.
  const bots = personBots(threads).filter((bot) => !bot.archived || unseen(bot.main));
  const boardBots = listBoardBots(threads).filter((bot) => !bot.archived);
  const startedBy = (bot: (typeof boardBots)[number]) =>
    threads.filter(
      (thread) =>
        thread.environmentId === bot.main.environmentId &&
        thread.group?.id === bot.group.id &&
        thread.id !== bot.main.id &&
        thread.archivedAt === null &&
        (thread.settledOverride !== "settled" || unseen(thread)),
    );
  // The Board bot has no card of its own; each thread it starts gets one.
  const cards = [
    ...bots.map((bot): Card => ({
      key: botCardKey(bot),
      name: bot.group.name,
      icon: bot.group.icon,
      main: bot.main,
      others: bot.others,
      bot,
    })),
    ...boardBots.flatMap((bot) =>
      startedBy(bot).map((thread): Card => ({
        key: keyOf(thread),
        name: thread.title,
        main: thread,
        others: [],
      })),
    ),
  ].map((card) => ({
    ...card,
    mark: resolveBotMark([card.main, ...card.others], card.main, visitedAt),
  }));
  const byKey = new Map(cards.map((card) => [card.key, card]));
  const frames = placeCards([cards.map((card) => card.key)], layout.frames);
  const boardMain = boardBots[0]?.main;
  const boardProjection = Option.getOrUndefined(
    useEnvironmentThread(boardMain?.environmentId ?? null, boardMain?.id ?? null).data,
  );
  const arrangement = boardProjection ? boardLayout(boardProjection) : null;
  const pendingArrangement = arrangement !== null && arrangement.id !== layout.arranged;
  const arrangeOnOpen = useRef(true);
  const setGroups = useSetThreadGroups();
  const adopted = useRef(new Set<string>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the Board bot's agent cannot group threads while Thread groups is off, so the Board makes each open thread it launched its own topic bot, keeping its card's place, and gives every bot on it the current card rules
  useEffect(() => {
    const changes = boardBots.flatMap((bot) =>
      startedBy(bot).flatMap((thread) => {
        const group = topicBot(thread.title);
        if (!group || thread.settledOverride === "settled" || adopted.current.has(keyOf(thread)))
          return [];
        adopted.current.add(keyOf(thread));
        return [{ thread, group, from: keyOf(thread), to: `${thread.environmentId}:${group.id}` }];
      }),
    );
    const refreshed = bots.flatMap((bot) => {
      const group = withCardRules(bot.group);
      const key = `${bot.main.environmentId}:${group?.instructions}`;
      if (!group || adopted.current.has(key)) return [];
      adopted.current.add(key);
      return [bot.main, ...bot.others].map((thread) => ({ thread, group }));
    });
    if (refreshed.length > 0) void setGroups(refreshed);
    if (changes.length === 0) return;
    setLayout((current) => ({
      ...current,
      frames: {
        ...current.frames,
        ...Object.fromEntries(
          changes.flatMap(({ from, to }) => {
            const frame = current.frames[from] ?? frames.get(from);
            return frame ? [[to, frame]] : [];
          }),
        ),
      },
    }));
    void setGroups(changes.map(({ thread, group }) => ({ thread, group })));
  });
  const pins = [...layout.pins, ...(draft ? [draft] : [])].filter(
    (pin) => !pin.resolved && (pin.card === null || byKey.has(pin.card)),
  );
  const savedIds = new Set(layout.pins.map((pin) => pin.id));
  const waiting = cards.filter(({ mark }) => needsYou(mark));

  /** Lays out the cards the person has not moved as the Board bot's latest arrangement groups them. */
  const arrange = () => {
    if (!arrangement) return;
    const moved = new Set(layout.moved ?? []);
    const named = arrangement.groups
      .map((names) =>
        names.flatMap((name) => {
          const card = cards.find(
            (entry) => entry.name.toLowerCase() === name.toLowerCase() || entry.main.id === name,
          );
          return card ? [card.key] : [];
        }),
      )
      .filter((group) => group.length > 0);
    const placed = new Set(named.flat());
    const next = placeCards(
      [...named, cards.flatMap(({ key }) => (placed.has(key) ? [] : [key]))],
      Object.fromEntries(Object.entries(layout.frames).filter(([key]) => moved.has(key))),
    );
    setLayout((current) => ({
      ...current,
      frames: Object.fromEntries(next),
      arranged: arrangement.id,
    }));
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a new arrangement from the Board bot lands once, as the Board opens, so cards never move while the person watches
  useEffect(() => {
    if (!arrangeOnOpen.current || boardMain === undefined) return;
    if (boardProjection === undefined) return;
    arrangeOnOpen.current = false;
    if (pendingArrangement) arrange();
  });

  const openThread = (thread: { environmentId: EnvironmentId; id: ThreadId }) =>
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
    if (pin.id !== draft?.id) return savePin(pin, (current) => ({ ...current, seen }));
    setDraft(null);
    // A new comment with unsent text stays where it was left.
    if (hasDraft(pin.id)) savePin(pin, (current) => current);
  };
  const actions: PinActions = {
    open,
    toggle: (pin, seen) => {
      if (open === pin.id) return closePin(pin, seen);
      setOpen(pin.id);
      if (pin.id !== draft?.id) savePin(pin, (current) => ({ ...current, seen }));
    },
    close: closePin,
    sent: (pin, { thread, messageId }) => {
      if (pin.id === draft?.id) setDraft(null);
      savePin(pin, (current) =>
        current.thread === null || current.thread === thread
          ? { ...current, thread, messageIds: [...current.messageIds, messageId] }
          : // Handed on: the conversation follows the bot that has the work.
            {
              ...current,
              before: [
                ...(current.before ?? []),
                { thread: current.thread, messageIds: current.messageIds, until: Date.now() },
              ],
              thread,
              messageIds: [messageId],
              seen: 0,
            },
      );
    },
    resolve: (pin) => {
      setOpen(null);
      savePin(pin, (current) => ({ ...current, resolved: true }));
    },
    openThread,
    routes: (reply) => {
      const linked = linkedThreads(reply);
      if (linked.length > 0) return linked;
      // Models do not always link it; the bot named in the note is enough.
      const text = reply.toLowerCase();
      const card = cards
        .filter((entry) => entry.name.length > 2 && text.includes(entry.name.toLowerCase()))
        .toSorted((a, b) => b.name.length - a.name.length)[0];
      return card ? [{ environmentId: card.main.environmentId, id: card.main.id }] : [];
    },
    zoom: () => live.current.zoom,
    move: (pin, at) => {
      const anchor = anchorAt(at);
      if (!anchor) return;
      const { on: _, quote, ...place } = anchor;
      // A bot's pin keeps quoting the bot's message; a person's quotes where it now sits.
      const moved = (current: Pin) => ({
        ...current,
        ...place,
        placed: true,
        ...(current.from ? {} : { quote }),
      });
      if (pin.id === draft?.id) setDraft(moved(pin));
      else savePin(pin, moved);
    },
  };

  const show = (next: View) => {
    live.current = next;
    const none = frames.size > 0 && !inView(next);
    if (none !== lost) setLost(none);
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
  /** Draws a box from the press; what it touches is selected, added to the selection with Shift. */
  const select = (event: PointerEvent) => {
    const box = root.current;
    const band = marquee.current;
    if (!box || !band) return;
    const origin = box.getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY };
    let rect = new DOMRect(start.x, start.y, 0, 0);
    dragFrom(
      event,
      (dx, dy) => {
        rect = new DOMRect(
          Math.min(start.x, start.x + dx),
          Math.min(start.y, start.y + dy),
          Math.abs(dx),
          Math.abs(dy),
        );
        Object.assign(band.style, {
          display: "block",
          left: `${rect.left - origin.left}px`,
          top: `${rect.top - origin.top}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
        });
      },
      () => {
        band.style.display = "none";
        const touched = [...box.querySelectorAll(`[${CARD_ATTR}], [data-board-pin]`)].flatMap(
          (element) => {
            // A pin's own box is its 0-size point; its bubble is what shows.
            const r = (
              element.firstElementChild && element.hasAttribute("data-board-pin")
                ? element.firstElementChild
                : element
            ).getBoundingClientRect();
            const hit =
              rect.width + rect.height > DRAG_SELECT &&
              r.left < rect.right &&
              rect.left < r.right &&
              r.top < rect.bottom &&
              rect.top < r.bottom;
            const id = element.getAttribute(CARD_ATTR) ?? element.getAttribute("data-board-pin");
            return hit && id ? [id] : [];
          },
        );
        setSelected((current) => new Set([...(additive(event) ? current : []), ...touched]));
      },
    );
  };
  /** Archives the selected bots and threads the way the sidebar does, and resolves selected comments. */
  const removeSelected = () => {
    const now = new Date().toISOString();
    // Keeps every card where it is now, so none shifts and an unarchived one comes back here.
    setLayout((current) => ({
      ...current,
      frames: { ...current.frames, ...Object.fromEntries(frames) },
    }));
    for (const id of selected) {
      const card = byKey.get(id);
      if (card) {
        const ref = scopeThreadRef(card.main.environmentId, card.main.id);
        // Seen, so the Board's keep-until-seen rule does not hold it on the canvas.
        markThreadVisited(ref, now);
        void settleThread(ref).then((result) => {
          if (result._tag === "Failure")
            toastManager.add({
              type: "error",
              title: gt`Failed to archive ${{ name: card.name }}`,
            });
        });
        continue;
      }
      const pin = pins.find((entry) => entry.id === id) ?? null;
      if (pin) savePin(pin, (current) => ({ ...current, resolved: true }));
    }
    setSelected(new Set());
  };
  /** Whether any card shows in this view of the canvas. */
  const inView = (at: View) => {
    const box = root.current;
    return (
      !box ||
      [...frames.values()].some(
        (f) =>
          at.x + (f.x + f.w) * at.zoom > 0 &&
          at.x + f.x * at.zoom < box.clientWidth &&
          at.y + (f.y + f.h) * at.zoom > 0 &&
          at.y + f.y * at.zoom < box.clientHeight,
      )
    );
  };
  /** Fits these cards in view, no larger than actual size. */
  const fitFrames = (fit: readonly Frame[]) => {
    const box = root.current;
    if (!box || fit.length === 0) return;
    const left = Math.min(...fit.map((f) => f.x));
    const top = Math.min(...fit.map((f) => f.y));
    const width = Math.max(...fit.map((f) => f.x + f.w)) - left + 2 * GAP;
    const height = Math.max(...fit.map((f) => f.y + f.h)) - top + 2 * GAP;
    const zoom = Math.max(
      ZOOM.min,
      Math.min(1, box.clientWidth / width, box.clientHeight / height),
    );
    const next = {
      zoom,
      x: (box.clientWidth - width * zoom) / 2 - (left - GAP) * zoom,
      y: (box.clientHeight - height * zoom) / 2 - (top - GAP) * zoom,
    };
    show(next);
    setView(next);
  };
  const fitAll = () => fitFrames([...frames.values()]);
  const jumpToWaiting = () => {
    const card = waiting[jump % waiting.length];
    const frame = card && frames.get(card.key);
    if (!frame) return;
    fitFrames([frame]);
    setJump(jump + 1);
  };

  const fitted = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the canvas is measured once cards exist: a first open, or a saved view with no card in it, shows them all
  useEffect(() => {
    if (fitted.current || frames.size === 0 || locate) return;
    fitted.current = true;
    if (!savedView.current || !inView(live.current)) fitAll();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a bot's Locate on canvas arrives in the URL; it pans once its card exists, then leaves the URL so going back does not pan again
  useEffect(() => {
    if (!locate || frames.size === 0) return;
    fitted.current = true;
    const frame = frames.get(locate);
    if (frame) {
      fitFrames([frame]);
      // A one-time cue that fades on its own through the card's shadow transition.
      const element = root.current?.querySelector(`[${CARD_ATTR}="${CSS.escape(locate)}"]`);
      element?.classList.add(...FLASH);
      window.setTimeout(() => element?.classList.remove(...FLASH), FLASH_MS);
    } else toastManager.add({ type: "info", title: gt`That bot has no card on the Board` });
    void navigate({ to: "/board", search: {}, replace: true });
  });

  /** Where a comment at this point sits: on the card under it, quoting what it is on, or on the canvas. */
  const anchorAt = (at: { x: number; y: number }) => {
    const box = root.current;
    const target = document.elementFromPoint(at.x, at.y);
    if (!box || !target || !box.contains(target)) return null;
    const { zoom } = live.current;
    const cardElement = target.closest(`[${CARD_ATTR}]`);
    const card = byKey.get(cardElement?.getAttribute(CARD_ATTR) ?? "");
    if (card && cardElement) {
      const rect = cardElement.getBoundingClientRect();
      const rowId = target.closest(`[${ROW_ATTR}]`)?.getAttribute(ROW_ATTR);
      const row = card.others.find((thread) => thread.id === rowId);
      const text = target.closest("p, li, tr, pre, h1, h2, h3, h4, h5, h6")?.textContent ?? "";
      const quoted = text.replace(/\s+/g, " ").trim().slice(0, 280);
      return {
        on: card,
        card: card.key,
        quote: [
          `On the card "${card.name}" (thread ${card.main.id})`,
          ...(row ? [`on its thread row "${row.title}" (thread ${row.id})`] : []),
          ...(quoted && !row ? [quoted] : []),
        ].join("\n"),
        x: (at.x - rect.left) / zoom,
        y: (at.y - rect.top) / zoom,
      };
    }
    const rect = box.getBoundingClientRect();
    const x = (at.x - rect.left - live.current.x) / zoom;
    const y = (at.y - rect.top - live.current.y) / zoom;
    const nearest = cards
      .map((entry) => ({ entry, d: distance(frames.get(entry.key)!, x, y) }))
      .toSorted((first, second) => first.d - second.d)[0];
    return {
      on: undefined,
      card: null,
      quote: nearest
        ? `On the open canvas, nearest the card "${nearest.entry.name}" (thread ${nearest.entry.main.id})`
        : "On the open canvas",
      x,
      y,
    };
  };

  /**
   * A new comment where the pointer is. It goes to the Board bot of the card's machine, or of the
   * one already running a Board bot, else the default project's.
   */
  const dropPin = () => {
    const anchor = anchorAt(pointer.current);
    if (!anchor) return;
    const { on, ...place } = anchor;
    const home = on?.main ?? boardBots[0]?.main;
    const environmentId = home?.environmentId ?? defaultProjectRef?.environmentId;
    const projectId = home?.projectId ?? defaultProjectRef?.projectId;
    if (!environmentId || !projectId) {
      toastManager.add({ type: "error", title: gt`Add a project to comment on the Board` });
      return;
    }
    const pin = {
      id: randomUUID(),
      environmentId,
      projectId,
      thread: null,
      messageIds: [],
      seen: 0,
      ...place,
    };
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
    if (
      event.type === "keydown" &&
      (event.key === "Backspace" || event.key === "Delete") &&
      selected.size > 0 &&
      !ownsInput(event.target, "")
    ) {
      event.preventDefault();
      removeSelected();
      return;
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
            // Space-drag, the middle button and touch pan; the wheel and trackpad pan too.
            if (
              event.button === 1 ||
              (event.button === 0 && (space.current.held || event.pointerType === "touch"))
            )
              return pan(event);
            if (event.button !== 0) return;
            if (!(event.target as Element).closest(`[${CARD_ATTR}], [data-board-pin]`))
              select(event);
          }}
          onClickCapture={(event) => {
            if (!additive(event)) return;
            const target = (event.target as Element).closest(`[${CARD_ATTR}], [data-board-pin]`);
            const id = target?.getAttribute(CARD_ATTR) ?? target?.getAttribute("data-board-pin");
            if (!id) return;
            event.preventDefault();
            event.stopPropagation();
            setSelected((current) => {
              const next = new Set(current);
              if (!next.delete(id)) next.add(id);
              return next;
            });
          }}
        >
          <div
            ref={marquee}
            className="pointer-events-none absolute z-30 hidden rounded-sm border border-primary bg-primary/10"
          />
          <div
            ref={layer}
            className="absolute top-0 left-0 origin-top-left will-change-transform"
            style={{ transform: transformOf(view) }}
          >
            {cards.map(({ mark, ...card }) => (
              <BoardCard
                key={card.key}
                card={card}
                mark={mark}
                frame={frames.get(card.key)!}
                onFrame={(frame) =>
                  setLayout((current) => ({
                    ...current,
                    frames: { ...Object.fromEntries(frames), [card.key]: frame },
                    moved: [...new Set([...(current.moved ?? []), card.key])],
                  }))
                }
                zoom={() => live.current.zoom}
                pins={pins}
                markOf={markOf}
                onMenu={(bot, at, source) => openBotMenu(bot, at, source, true)}
                saved={savedIds}
                selected={selected}
                actions={actions}
              />
            ))}
            {pins
              .filter((pin) => pin.card === null)
              .map((pin) => {
                const from = pin.from && cards.find(({ main }) => main.id === pin.thread)?.name;
                return (
                  <PinView
                    key={pin.id}
                    pin={pin}
                    {...(from ? { from } : {})}
                    actions={actions}
                    selected={selected.has(pin.id)}
                    left={pin.x}
                    top={pin.y}
                  />
                );
              })}
          </div>
          {lost && cards.length > 0 ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="pointer-events-auto flex items-center gap-3 rounded-lg border bg-popover px-3.5 py-2.5 text-muted-foreground text-sm shadow-sm">
                {gt`No cards in view`}
                <Button size="sm" onClick={fitAll}>
                  {gt`Fit all`}
                </Button>
              </div>
            </div>
          ) : null}
          <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-end justify-between gap-3 text-muted-foreground/80 text-xs">
            <p>
              <T>
                Tap Space to comment where the pointer is · drag to select, Backspace archives ·
                scroll, hold Space or middle-drag to pan · ⌘/Ctrl-scroll to zoom
              </T>
            </p>
            {pendingArrangement ? (
              <Button
                size="sm"
                variant="outline"
                className="pointer-events-auto ms-auto"
                onClick={arrange}
              >
                {gt`Arrange as the Board bot suggests`}
              </Button>
            ) : null}
            {cards.length > 0 ? (
              <Button
                size="sm"
                variant="outline"
                className={cn("pointer-events-auto", !pendingArrangement && "ms-auto")}
                onClick={fitAll}
              >
                {gt`Fit all`}
              </Button>
            ) : null}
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

function BoardCard(props: {
  card: Card;
  mark: BotMarkState | null;
  frame: Frame;
  onFrame: (frame: Frame) => void;
  zoom: () => number;
  /** Every comment on the Board; this card shows the ones on it. */
  pins: readonly Pin[];
  /** Comments saved on this device, resolved ones too, so a bot's is only started once. */
  saved: ReadonlySet<string>;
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
  const card = useRef<HTMLElement>(null);
  const { card: model, frame, actions } = props;
  const { main } = model;
  const projection = Option.getOrUndefined(useEnvironmentThread(main.environmentId, main.id).data);
  const reply = projection
    ? latestReply(
        projection,
        new Set(props.pins.flatMap((pin) => (pin.thread === main.id ? pin.messageIds : []))),
      )
    : null;
  // A bot that writes card parts gets them as its card; one that does not shows its latest answer.
  const parts = projection ? cardParts(projection) : [];
  // A bot's pins start on its card; one saved anywhere is shown where it was saved.
  const opened = new Set([
    ...(reply?.botPins ?? []),
    ...(parts.length > 0 ? (reply?.labeled ?? []) : []),
    ...(reply?.asking ? [reply.asking] : []),
  ]);
  const started = [...opened].flatMap((messageId): Pin[] => {
    const id = `bot:${messageId}`;
    if (props.saved.has(id)) return [];
    return [
      {
        id,
        environmentId: main.environmentId,
        projectId: main.projectId,
        thread: main.id,
        card: model.key,
        quote: null,
        x: 0,
        y: 0,
        messageIds: [],
        seen: 0,
        from: messageId,
      },
    ];
  });
  const shown = [...props.pins.filter((pin) => pin.card === model.key), ...started];
  const edge = shown.filter((pin) => pin.from && !pin.placed);
  const markdown = {
    cwd: readProject(scopeProjectRef(main.environmentId, main.projectId))?.workspaceRoot,
    environmentId: main.environmentId,
    threadRef: scopeThreadRef(main.environmentId, main.id),
  };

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
      {...{ [CARD_ATTR]: model.key }}
      className={cn(
        "absolute flex flex-col rounded-xl border bg-card shadow-sm",
        needsYou(props.mark) && "border-2 border-primary",
        props.selected.has(model.key) && "ring-2 ring-primary ring-offset-2 ring-offset-background",
        "transition-shadow duration-700",
        shown.some((pin) => pin.id === actions.open) && "z-20",
      )}
      style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }}
    >
      <header
        className="flex shrink-0 cursor-grab items-center gap-2 px-3.5 pt-3 pb-1 active:cursor-grabbing"
        onPointerDown={(event) =>
          reshape(event, (dx, dy) => ({ ...frame, x: frame.x + dx, y: frame.y + dy }))
        }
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
        <BotMark mark={props.mark} icon={model.icon} />
        <button
          type="button"
          className="min-w-0 cursor-pointer truncate text-left font-medium hover:underline"
          onClick={() => actions.openThread(main)}
        >
          {model.name}
        </button>
        <span className="ms-auto shrink-0 text-muted-foreground text-xs">
          {formatRelativeTimeLabel(activityAt(main), undefined, messages)}
        </span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 pb-2 text-sm">
        <CardVisual
          main={main}
          others={model.others.toSorted(
            (a, b) => Date.parse(activityAt(b)) - Date.parse(activityAt(a)),
          )}
          markOf={props.markOf}
          activityAt={activityAt}
          hasParts={parts.length > 0}
        >
          {parts.length > 0 ? (
            <CardParts parts={parts} markdown={markdown} />
          ) : reply?.text ? (
            <ChatMarkdown text={reply.text} {...markdown} />
          ) : projection === undefined ? (
            <Spinner className="my-3 size-4" />
          ) : null}
        </CardVisual>
      </div>
      {model.others.length > 0 ? (
        <BotThreads threads={model.others} onOpen={actions.openThread} />
      ) : null}
      {shown.map((pin) => (
        <PinView
          key={pin.id}
          pin={pin}
          {...(pin.from ? { from: model.name } : {})}
          actions={actions}
          selected={props.selected.has(pin.id)}
          // A bot's pin has no point of its own until moved; they line up down the card's edge.
          left={edge.includes(pin) ? "100%" : pin.x}
          top={edge.includes(pin) ? 48 + 28 * edge.indexOf(pin) : pin.y}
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
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        {...{ [ROW_ATTR]: thread.id }}
        className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-accent/50 hover:text-foreground"
        onClick={() => setOpen(!open)}
      >
        <BotMark mark={mark} />
        <span className="min-w-0 flex-1 truncate" dir="auto">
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
