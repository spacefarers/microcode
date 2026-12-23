import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { resolveBotMark } from "@t3tools/client-runtime/state/bot-mark";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";

import {
  type Frame,
  type Point,
  SECTION_GAP as GAP,
  type Size,
} from "@t3tools/shared/fork/sectionLayout";
import { isElectron } from "~/env";
import { resolveThreadLastVisitedAt } from "../../components/Sidebar.logic";
import { useSetThreadGroups } from "../../components/ThreadGroupDialog";
import { Button } from "../../components/ui/button";
import { SidebarInset } from "../../components/ui/sidebar";
import { toastManager } from "../../components/ui/toast";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { useHandleNewThread } from "../../hooks/useHandleNewThread";
import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "../../hooks/useLocalStorage";
import { useMarkThreadVisited, useThreadActions } from "../../hooks/useThreadActions";
import { randomUUID } from "../../lib/utils";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useAllEnvironmentShellsBootstrapped } from "../../state/entities";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { environmentThreadShells, useEnvironmentThread } from "../../state/threads";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useUiStateStore } from "../../uiStateStore";
import { useBotMenu } from "../botMenu";
import { lookAt, type Spot, spotAt, spotText } from "./anchors";
import { useFrameFocus } from "./frameFocus";
import {
  botCardKey,
  boardBots as listBoardBots,
  commentHome,
  type CommentHome,
  personBots,
  withoutOldCardRules,
} from "./boardBot";
import { BoardCard, type Card, CARD_ATTR, ownsInput } from "./BoardCard";
import { hasDraft, Pin, type PinActions, type PinBot, PinView, type ShownPin } from "./BoardPins";
import { boardLayout } from "./boardThread";
import { BOARD_ATTR, CLICK_SLOP, followPointer, holdBoard, scrollsInside } from "./drag";
import { fitView, placeCards, placeNewCards, READABLE, UNMEASURED_SIZE, ZOOM } from "./frames";
import { needsPerson } from "./needs";
import { ResolvedComments } from "./ResolvedComments";
import { BoardInput } from "./ThreadVisual";

/** Layouts saved while cards could be resized also hold sizes, which decoding drops. */
const Position = Schema.Struct({ x: Schema.Number, y: Schema.Number });
const View = Schema.Struct({ x: Schema.Number, y: Schema.Number, zoom: Schema.Number });
type View = typeof View.Type;
/** What this device keeps: where cards sit and the comments pinned around them. */
const Layout = Schema.Struct({
  frames: Schema.Record(Schema.String, Position),
  pins: Schema.Array(Pin),
  /** Cards the person moved, which the Board bot's arrangements leave where they are. */
  moved: Schema.optional(Schema.Array(Schema.String)),
  /** Card keys as the Board bot's arrangement groups them, for the cards the person has not moved. */
  groups: Schema.optional(Schema.Array(Schema.Array(Schema.String))),
  /** Main threads whose cards have had their place here. Any other is new, once the first are noted. */
  known: Schema.optional(Schema.Array(Schema.String)),
  /** Cards that came after those, oldest first, until the person or the Board bot places them. */
  late: Schema.optional(Schema.Array(Schema.String)),
  /** Late cards by the comment they were put below, while both are where they were put. */
  below: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  /** The Board bot's arrangement already applied here. */
  arranged: Schema.optional(Schema.String),
});

const LAYOUT_KEY = "microcode:board-layout:v3";
const VIEW_KEY = "microcode:board-view:v1";
const FIRST_VIEW: View = { x: GAP, y: GAP, zoom: 1 };
/** Comments this device remembers, resolved ones included. */
const PINS_KEPT = 500;
/** Cards whose place this device remembers, gone ones included. */
const CARDS_KNOWN = 2000;
/** The Board's own buttons, which lie over the canvas and take their presses. */
const CONTROLS_ATTR = "data-board-controls";
const FLASH = ["ring-4", "ring-primary/50"];
const FLASH_MS = 1600;
/** How long a fit keeps following cards that are still being measured, unless the person takes over. */
const AIM_MS = 5000;
/** How long sizes hold still before cards the person never moved keep their places. */
const SETTLE_MS = 3000;
/** Wheel distance that zooms by a factor of e. */
const ZOOM_WHEEL = 300;
const VIEW_SAVE_MS = 300;

const keyOf = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
/** Shift or Cmd/Ctrl adds to or takes from the selection. */
const additive = (event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) =>
  event.shiftKey || event.metaKey || event.ctrlKey;
/** A press that moved less than this (in pixels, width plus height) is a click: it clears. */
const DRAG_SELECT = 6;
const distance = (frame: Frame, x: number, y: number) =>
  Math.hypot(
    Math.max(frame.x - x, 0, x - frame.x - frame.w),
    Math.max(frame.y - y, 0, y - frame.y - frame.h),
  );
const only = (frames: ReadonlyMap<string, Frame>, keep: (key: string) => boolean) =>
  new Map([...frames].filter(([key]) => keep(key)));
const positionsOf = (frames: ReadonlyMap<string, Frame>) =>
  Object.fromEntries([...frames].map(([key, { x, y }]) => [key, { x, y }]));
const transformOf = (view: View) => `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.zoom})`;
const dotsOf = (view: View) => ({
  backgroundImage: "radial-gradient(circle, var(--border) 1px, transparent 1.5px)",
  backgroundSize: `${GAP * view.zoom}px ${GAP * view.zoom}px`,
  backgroundPosition: `${view.x}px ${view.y}px`,
});

/** The comments to keep: all that still show, and the latest resolved ones. */
function keptPins(pins: readonly Pin[]) {
  let extra = pins.length - PINS_KEPT;
  return extra <= 0 ? pins : pins.filter((pin) => !pin.resolved || extra-- <= 0);
}

/** Sizes cards had, so the Board opens again laid out as it was. */
const knownSizes = new Map<string, Size>();

/** Cards sit where their frames say; a stable order in the page keeps live visuals from reloading. */
const inStableOrder = <T extends { readonly key: string }>(cards: readonly T[]) =>
  cards.toSorted((a, b) => (a.key < b.key ? -1 : 1));

/** Whether this device kept a view of the Board, so this is not its first open. */
function hasSavedView() {
  try {
    return window.localStorage.getItem(VIEW_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * Every bot, and every thread the Board bot started, as a live card on a canvas. Space drops a
 * comment wherever the pointer is: on a section it goes to that section's bot, elsewhere to the Board
 * bot, which routes it. Only the layout and pins stay on this device;
 * everything they show is read from the threads.
 */
export function BoardPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const threads = useAtomValue(environmentThreadShells.navigationThreadShellsAtom);
  const { defaultProjectRef } = useHandleNewThread();
  const visited = useUiStateStore((state) => state.threadLastVisitedAtById);
  const [layout, setLayout] = useLocalStorage(LAYOUT_KEY, { frames: {}, pins: [] }, Layout);
  // Each window keeps its own view; the last one saved is where the next opens.
  const [view, setShownView] = useState(() => readLocalStorageValue(VIEW_KEY, FIRST_VIEW, View));
  const setView = (next: View) => {
    setShownView(next);
    writeLocalStorageValue(VIEW_KEY, next, FIRST_VIEW, View);
  };
  const [draft, setDraft] = useState<Pin | null>(null);
  const latestDraft = useRef(draft);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a send that ends later saves the comment as it is by then
  useEffect(() => void (latestDraft.current = draft), [draft]);
  const connected = useConnectedEnvironmentIds();
  const [open, setOpen] = useState<string | null>(null);
  /** Each card's measured size, which its content decides. */
  const [sizes, setSizes] = useState<ReadonlyMap<string, Size>>(() => new Map(knownSizes));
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
  const space = useRef({ held: false, panned: false, release: () => {} });
  /** What the view is fitted to while cards are still being measured: one card, or all of them. */
  const aim = useRef<{ card: string | null; until: number } | null>(null);
  const wheelSave = useRef(0);
  const shownPins = useRef(new Map<string, ShownPin>());
  /** When a card last changed size. */
  const sizedAt = useRef(0);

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
  const arranged = (layout.groups ?? [])
    .map((group) => group.filter((key) => byKey.has(key)))
    .filter((group) => group.length > 0);
  const groups = [
    ...arranged,
    cards.flatMap(({ key }) => (arranged.some((group) => group.includes(key)) ? [] : [key])),
  ];
  const sizeOf = (key: string) => sizes.get(key) ?? UNMEASURED_SIZE;
  const { below = {}, late = [] } = layout;
  const rules = { groups, sizeOf, late, below };
  const frames = placeCards({ ...rules, saved: layout.frames, moved: layout.moved });
  // Comments on the canvas go to it and its arrangement is the one that counts, so it is one at hand.
  const boardMain = (
    boardBots.find((bot) => connected.includes(bot.main.environmentId)) ?? boardBots[0]
  )?.main;
  const boardProjection = Option.getOrUndefined(
    useEnvironmentThread(boardMain?.environmentId ?? null, boardMain?.id ?? null).data,
  );
  const arrangement = boardProjection ? boardLayout(boardProjection) : null;
  const pendingArrangement = arrangement !== null && arrangement.id !== layout.arranged;
  const arrangeOnOpen = useRef(true);
  const setGroups = useSetThreadGroups();
  const cleaned = useRef(new Set<string>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- takes out the card rules an earlier Board wrote into bots' own instructions, once each
  useEffect(() => {
    const changes = bots.flatMap(({ main, group }) => {
      const clean = withoutOldCardRules(group);
      if (!clean || cleaned.current.has(main.id)) return [];
      cleaned.current.add(main.id);
      return [{ thread: main, group: clean }];
    });
    if (changes.length > 0) void setGroups(changes);
  });
  const pins = [...layout.pins, ...(draft ? [draft] : [])].filter(
    (pin) => !pin.resolved && (pin.card === null || byKey.has(pin.card)),
  );
  const known = [...layout.pins, ...(draft ? [draft] : [])];
  const botOf = ({ environmentId, thread }: CommentHome): PinBot | undefined => {
    const card = cards.find(
      ({ main }) => main.id === thread && main.environmentId === environmentId,
    );
    return card && { ...card, visitedAt: visitedAt(card.main) };
  };
  const waiting = cards.filter(({ mark }) => needsPerson(mark));
  /** Where comments on the open canvas go: the machine with a Board bot, or the default project's. */
  const canvasHome = boardMain ?? defaultProjectRef;
  const homeOf = (pin: Pin) =>
    commentHome(pin, pin.card === null ? undefined : byKey.get(pin.card)?.main, canvasHome);

  /** Lays out the cards the person has not moved as the Board bot's latest arrangement groups them. */
  const arrange = () => {
    if (!arrangement) return;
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
    setLayout((current) => {
      // A card stays below its comment for as long as that shows.
      const stay = Object.fromEntries(
        Object.entries(current.below ?? {}).filter(([, comment]) =>
          pins.some(({ id }) => id === comment),
        ),
      );
      return {
        ...current,
        below: stay,
        late: current.late?.filter((key) => key in stay),
        groups: named,
        frames: Object.fromEntries(
          [...(current.moved ?? []), ...Object.keys(stay)].flatMap((key) =>
            current.frames[key] ? [[key, current.frames[key]]] : [],
          ),
        ),
        arranged: arrangement.id,
      };
    });
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a new arrangement from the Board bot lands once, as the Board opens, so cards never move while the person watches
  useEffect(() => {
    if (!arrangeOnOpen.current || boardMain === undefined) return;
    if (boardProjection === undefined) return;
    arrangeOnOpen.current = false;
    if (pendingArrangement) arrange();
  });

  /**
   * Puts a card where it was dropped. Every other stays where it shows, unless it was landed on;
   * one that only gave way to a grown card keeps the place it goes back to.
   */
  const dropCard = (key: string, at: Point) => {
    // It is no longer in the row it is taken from, nor are those below a comment that sits on it.
    const free = {
      ...rules,
      late: late.filter((other) => other !== key),
      below: Object.fromEntries(
        Object.entries(below).filter(
          ([other, comment]) =>
            other !== key && known.find(({ id }) => id === comment)?.card !== key,
        ),
      ),
    };
    const next = placeCards({
      ...free,
      saved: { ...positionsOf(frames), [key]: at },
      moved: layout.moved,
      dropped: key,
    });
    const moved = [...new Set([...(layout.moved ?? []), key])];
    const same = (a: Point | undefined, b: Point | undefined) => a?.x === b?.x && a?.y === b?.y;
    const kept = Object.fromEntries(
      [...next].map(([other, frame]) => {
        const own = layout.frames[other];
        const isSameRow = (below[other] === undefined) === (free.below[other] === undefined);
        const place =
          other !== key && isSameRow && own && same(frame, frames.get(other)) ? own : frame;
        return [other, { x: place.x, y: place.y }];
      }),
    );
    const again = placeCards({ ...free, saved: kept, moved });
    const saved = [...next].every(([other, frame]) => same(frame, again.get(other)))
      ? kept
      : positionsOf(next);
    setLayout((current) => ({
      ...current,
      frames: { ...current.frames, ...saved },
      moved,
      late: free.late,
      below: free.below,
    }));
  };

  const openThread = (thread: { environmentId: EnvironmentId; id: ThreadId }) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  // Bot-started pins and drafts are saved the first time anything about them changes.
  const savePin = (pin: Pin, change: (pin: Pin) => Pin) =>
    setLayout((current) => ({
      ...current,
      pins: keptPins(
        current.pins.some(({ id }) => id === pin.id)
          ? current.pins.map((saved) => (saved.id === pin.id ? change(saved) : saved))
          : [...current.pins, change(pin)],
      ),
    }));
  /** Changes a comment wherever it is kept: a new one is not saved until it is sent. */
  const changePin = (id: string, pin: Pin | null, change: (pin: Pin) => Pin) => {
    setDraft((current) => (current?.id === id ? change(current) : current));
    if (pin && pin.id !== draft?.id) savePin(pin, change);
    else
      setLayout((current) =>
        current.pins.some((saved) => saved.id === id)
          ? {
              ...current,
              pins: current.pins.map((saved) => (saved.id === id ? change(saved) : saved)),
            }
          : current,
      );
  };
  /** The last of a bot's comments read here is read everywhere, like opening its thread. */
  const markRead = (pin: Pin) => {
    const bot = pin.from === undefined ? undefined : botOf(pin);
    const more = [...shownPins.current.values()].some(
      (other) => other.unread && other.pin.id !== pin.id && other.pin.thread === pin.thread,
    );
    if (bot && !more)
      markThreadVisited(
        scopeThreadRef(bot.main.environmentId, bot.main.id),
        new Date().toISOString(),
      );
  };
  const leavePins = () => {
    if (document.activeElement?.closest("[data-board-pin]"))
      root.current?.focus({ preventScroll: true });
  };
  const resolvePin = (pin: Pin, about: string) => {
    // Another comment the person is typing in keeps the keyboard.
    if (document.activeElement?.closest(`[data-board-pin="${CSS.escape(pin.id)}"]`)) leavePins();
    shownPins.current.delete(pin.id);
    markRead(pin);
    savePin(pin, (current) => ({
      ...current,
      resolved: true,
      resolvedAt: Date.now(),
      ...(about ? { about } : {}),
    }));
  };
  /** Puts a resolved comment back, open, and for good: it was wanted again. */
  const reopenPin = (pin: Pin) => {
    savePin(pin, ({ resolved: _, resolvedAt: __, collapsed: ___, ...current }) => ({
      ...current,
      stay: true,
    }));
    setOpen(pin.id);
    const frame = pin.card ? frames.get(pin.card) : { x: pin.x, y: pin.y, w: 0, h: 0 };
    if (!frame || inView(live.current, [frame])) return;
    if (pin.card) return aimAt(pin.card);
    const { zoom } = live.current;
    const next = { zoom, x: GAP * 2 - pin.x * zoom, y: GAP * 2 - pin.y * zoom };
    show(next);
    setView(next);
  };
  const closePin = (pin: Pin, seen: number) => {
    leavePins();
    setOpen(null);
    markRead(pin);
    if (pin.id !== draft?.id)
      return savePin(pin, (current) => ({
        ...current,
        seen,
        ...(current.from ? { collapsed: true } : {}),
      }));
    setDraft(null);
    // A new comment with unsent text stays where it was left.
    if (hasDraft(pin.id)) savePin(pin, (current) => current);
  };
  /** What shows of an element on the canvas, in canvas pixels. */
  const onCanvas = (element: Element): Frame => {
    const origin = root.current!.getBoundingClientRect();
    const { left, top, width, height } = element.getBoundingClientRect();
    const { x, y, zoom } = live.current;
    return {
      x: (left - origin.left - x) / zoom,
      y: (top - origin.top - y) / zoom,
      w: width / zoom,
      h: height / zoom,
    };
  };
  /** A comment's box while it is open, or else its bubble. */
  const boxOf = (pin: string) =>
    root.current?.querySelector(`[data-board-pin="${CSS.escape(pin)}"]`)?.lastElementChild ?? null;
  const actions: PinActions = {
    open,
    toggle: (pin, seen, shown) => {
      if (shown) return closePin(pin, seen);
      setOpen(pin.id);
      if (pin.id !== draft?.id) savePin(pin, (current) => ({ ...current, seen }));
    },
    close: closePin,
    homeOf,
    sentElsewhere: (pin) =>
      new Set(known.flatMap(({ id, messageIds }) => (id === pin.id ? [] : messageIds))),
    sent: (was, { environmentId, projectId, thread, messageId }) => {
      // It may have been moved while it was on its way.
      const pin = latestDraft.current?.id === was.id ? latestDraft.current : was;
      // Another may have been started since.
      setDraft((current) => (current?.id === was.id ? null : current));
      // It stays open for the answer, unless the person went on to another comment meanwhile.
      const typing = document.activeElement?.closest("[data-board-pin]");
      if (!typing || typing.getAttribute("data-board-pin") === pin.id)
        setOpen((current) => current ?? pin.id);
      savePin(pin, (current) =>
        current.thread === null || current.messageIds.length === 0 || current.thread === thread
          ? {
              ...current,
              environmentId,
              projectId,
              thread,
              messageIds: [...current.messageIds, messageId],
            }
          : // Handed on: the conversation follows the bot that has the work.
            {
              ...current,
              before: [
                ...(current.before ?? []),
                {
                  environmentId: current.environmentId,
                  thread: current.thread,
                  messageIds: current.messageIds,
                  until: Date.now(),
                },
              ],
              environmentId,
              projectId,
              thread,
              messageIds: [messageId],
              seen: 0,
            },
      );
    },
    resolve: (pin, about) => {
      if (open === pin.id) setOpen(null);
      resolvePin(pin, about);
    },
    keep: (pin, stay) => savePin(pin, (current) => ({ ...current, stay })),
    openThread,
    view: () => live.current,
    botOf,
    touch: (pin) => {
      if (!known.some(({ id }) => id === pin.id)) savePin(pin, (current) => current);
    },
    shown: shownPins,
    move: (pin, at) => {
      const place = placeAt(at);
      if (!place) return;
      changePin(pin.id, pin, ({ at: _, ...current }) => ({
        ...current,
        ...place.saved,
        placed: true,
        // A bot's pin keeps quoting the bot's message; a person's quotes where it now sits.
        ...(current.from ? {} : { quote: whereIs(current, place) }),
      }));
      void refine(pin.id, place);
      // What was put below it stays where it shows, and is no longer pushed by it.
      setLayout((current) => {
        const links = Object.entries(current.below ?? {});
        const left = new Set(links.flatMap(([key, comment]) => (comment === pin.id ? [key] : [])));
        return {
          ...current,
          frames: { ...current.frames, ...positionsOf(only(frames, (key) => left.has(key))) },
          below: Object.fromEntries(links.filter(([key]) => !left.has(key))),
        };
      });
    },
    grew: (id) => {
      const box = boxOf(id);
      // Not while it is dragged: its row does not come along.
      if (!box || box.parentElement?.style.transform) return;
      const comment = onCanvas(box);
      const least = comment.y + comment.h + GAP;
      const lower = Object.entries(below).flatMap(([key, pin]) => {
        const frame = pin === id ? frames.get(key) : undefined;
        // Those beside it too, so the row stays one.
        return !frame || frame.y >= least ? [] : [[key, { x: frame.x, y: least }] as const];
      });
      if (lower.length > 0)
        setLayout((current) => ({
          ...current,
          frames: { ...current.frames, ...Object.fromEntries(lower) },
        }));
    },
    locate: (environmentId, thread) => {
      const card = cards.find(
        ({ main }) => main.id === thread && main.environmentId === environmentId,
      );
      return card && (() => pointTo(card.key));
    },
  };

  const show = (next: View) => {
    live.current = next;
    setLost(frames.size > 0 && !inView(next));
    if (layer.current) layer.current.style.transform = transformOf(next);
    if (root.current) Object.assign(root.current.style, dotsOf(next));
  };
  /** The person moved the view, so no fit takes it back. */
  const takeOver = () => {
    aim.current = null;
  };
  const pan = (press: Parameters<typeof followPointer>[0], threshold = 0) => {
    let last = { dx: 0, dy: 0 };
    followPointer(press, {
      onMove: (dx, dy) => {
        space.current.panned = true;
        // From where the canvas is now, as the wheel may move it during the drag.
        const now = live.current;
        show({ ...now, x: now.x + dx - last.dx, y: now.y + dy - last.dy });
        last = { dx, dy };
      },
      onEnd: () => setView(live.current),
      threshold,
    });
  };
  /** Draws a box from the press; what it touches is selected, added to the selection with Shift. */
  const select = (event: PointerEvent) => {
    const box = root.current;
    const band = marquee.current;
    if (!box || !band) return;
    const origin = box.getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY };
    let rect = new DOMRect(start.x, start.y, 0, 0);
    followPointer(event, {
      onMove: (dx, dy) => {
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
      onEnd: () => {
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
    });
  };
  /** Archives the selected bots and threads the way the sidebar does, and resolves selected comments. */
  const removeSelected = () => {
    const now = new Date().toISOString();
    // Keeps every card where it is now, so none shifts and an unarchived one comes back here.
    setLayout((current) => ({
      ...current,
      frames: { ...positionsOf(frames), ...current.frames },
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
      const shown = shownPins.current.get(id);
      if (shown) resolvePin(shown.pin, shown.about);
    }
    setSelected(new Set());
  };
  /** Whether any of these, or any card at all, shows in this view of the canvas. */
  const inView = (at: View, some?: readonly Frame[]) => {
    const box = root.current;
    const of = some ?? [...frames.values()];
    return (
      !box ||
      of.some(
        (f) =>
          at.x + (f.x + f.w) * at.zoom >= 0 &&
          at.x + f.x * at.zoom <= box.clientWidth &&
          at.y + (f.y + f.h) * at.zoom >= 0 &&
          at.y + f.y * at.zoom <= box.clientHeight,
      )
    );
  };
  /** Fits the view to one card, never too small to read, or to all of them. */
  const fit = (card: string | null) => {
    const box = root.current;
    const frame = card === null ? undefined : frames.get(card);
    const next =
      box &&
      fitView(
        frame ? [frame] : [...frames.values()],
        { width: box.clientWidth, height: box.clientHeight },
        frame ? READABLE : ZOOM.min,
      );
    const now = live.current;
    if (!next || (next.x === now.x && next.y === now.y && next.zoom === now.zoom)) return;
    show(next);
    setView(next);
  };
  /** Fits, and keeps the fit while cards are still being measured. */
  const aimAt = (card: string | null) => {
    aim.current = { card, until: performance.now() + AIM_MS };
    fit(card);
  };
  const fitAll = () => aimAt(null);
  /** Brings a card into view, with a one-time cue that fades through the card's shadow transition. */
  const pointTo = (card: string) => {
    aimAt(card);
    const element = root.current?.querySelector(`[${CARD_ATTR}="${CSS.escape(card)}"]`);
    element?.classList.add(...FLASH);
    window.setTimeout(() => element?.classList.remove(...FLASH), FLASH_MS);
  };
  const jumpToWaiting = () => {
    const card = waiting[jump % waiting.length];
    if (!card) return;
    aimAt(card.key);
    setJump(jump + 1);
  };

  const measured = cards.every(({ key }) => sizes.has(key));
  const unplaced = cards.some(({ key }) => !layout.frames[key]);
  const settle = useEffectEvent(() => {
    if (performance.now() - sizedAt.current < SETTLE_MS) return;
    setLayout((current) => ({
      ...current,
      frames: { ...positionsOf(frames), ...current.frames },
    }));
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- once their content stops loading, cards keep the places they were given, so one that changes later moves only what it covers
  useEffect(() => {
    if (!measured || !unplaced) return;
    const timer = window.setInterval(settle, SETTLE_MS / 3);
    return () => window.clearInterval(timer);
  }, [measured, unplaced]);

  const loaded = useAllEnvironmentShellsBootstrapped();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a new card is placed by the measured comment and window, before it is ever painted elsewhere
  useLayoutEffect(() => {
    const box = root.current;
    // A machine that is away only matters to what is there from the start.
    if (!box || (layout.known === undefined && !loaded)) return;
    const isKnown = new Set(layout.known);
    const added = cards.filter(({ main }) => !isKnown.has(keyOf(main)));
    if (layout.known !== undefined && added.length === 0) return;
    const all = [...isKnown, ...added.map(({ main }) => keyOf(main))].slice(-CARDS_KNOWN);
    if (layout.known === undefined) return setLayout((current) => ({ ...current, known: all }));
    // Where the others are is settled only once they have their sizes.
    if (cards.some((card) => !added.includes(card) && !sizes.has(card.key))) return;
    const led = new Map(
      added.flatMap(({ key, main }) => {
        const message = main.group?.startedBy;
        const pin =
          message &&
          known.find(({ messageIds, before = [] }) =>
            [messageIds, ...before.map((leg) => leg.messageIds)].some((ids) =>
              ids.includes(message),
            ),
          );
        return pin && boxOf(pin.id) ? [[key, pin.id] as const] : [];
      }),
    );
    // One that a comment led to is new, though a bot of that name may have been here before.
    const fresh = added
      .filter(({ key }) => layout.frames[key] === undefined || led.has(key))
      .toSorted((a, b) => a.main.createdAt.localeCompare(b.main.createdAt));
    const isFresh = new Set(fresh.map(({ key }) => key));
    // As they were without the new ones, which must not shift any of them.
    const there = placeCards({
      ...rules,
      groups: groups.map((group) => group.filter((key) => !isFresh.has(key))),
      saved: layout.frames,
      moved: layout.moved,
    });
    const { x, y, zoom } = live.current;
    const places = placeNewCards({
      cards: fresh.map(({ key }) => {
        const pin = led.get(key);
        return {
          key,
          size: UNMEASURED_SIZE,
          comment: pin ? { id: pin, frame: onCanvas(boxOf(pin)!) } : null,
        };
      }),
      rows: new Map(
        [...new Set(Object.values(below))].map((pin) => [
          pin,
          Object.entries(below).flatMap(([key, of]) => (of === pin && there.get(key)) || []),
        ]),
      ),
      // Comments are in the way too.
      placed: [
        ...there.values(),
        ...[...box.querySelectorAll("[data-board-pin]")].flatMap((pin) =>
          pin.lastElementChild ? [onCanvas(pin.lastElementChild)] : [],
        ),
      ],
      seen: { x: -x / zoom, y: -y / zoom, w: box.clientWidth / zoom, h: box.clientHeight / zoom },
    });
    const others = (keys: readonly string[] | undefined) =>
      (keys ?? []).filter((key) => !isFresh.has(key));
    setLayout((current) => ({
      ...current,
      known: all,
      frames: { ...positionsOf(there), ...current.frames, ...Object.fromEntries(places) },
      moved: others(current.moved),
      late: [...others(current.late), ...isFresh],
      below: { ...current.below, ...Object.fromEntries(led) },
    }));
  });

  const opened = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the canvas is measured once cards exist: a first open, or a saved view with no card in it, shows them all, and a fit follows cards as their content loads
  useEffect(() => {
    if (frames.size === 0) {
      // The person is on an empty canvas, and the first card to come must not move it.
      if (loaded) opened.current = true;
      return;
    }
    if (!opened.current && !locate) {
      // Whether the saved view shows a card is known once every card has its size.
      if (savedView.current && !measured) return;
      opened.current = true;
      if (!savedView.current || !inView(live.current)) fitAll();
      return;
    }
    if (aim.current === null) return setLost(!inView(live.current));
    if (performance.now() > aim.current.until) takeOver();
    else fit(aim.current.card);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a bot's Locate on canvas arrives in the URL; it pans once its card exists, then leaves the URL so going back does not pan again
  useEffect(() => {
    if (!locate || frames.size === 0) return;
    opened.current = true;
    if (frames.has(locate)) {
      pointTo(locate);
    } else toastManager.add({ type: "info", title: gt`That bot has no card on the Board` });
    void navigate({ to: "/board", search: {}, replace: true });
  });

  /** What a comment at this window point sits on: the section under it, or the canvas. */
  const placeAt = (at: { x: number; y: number }) => {
    const box = root.current;
    const target = document.elementFromPoint(at.x, at.y);
    if (!box || !target || !box.contains(target)) return null;
    const { zoom } = live.current;
    const cardElement = target.closest(`[${CARD_ATTR}]`);
    const card = byKey.get(cardElement?.getAttribute(CARD_ATTR) ?? "");
    if (card && cardElement) {
      const rect = cardElement.getBoundingClientRect();
      const spot = spotAt(cardElement, target, at);
      return {
        card,
        nearest: undefined,
        spot,
        saved: {
          card: card.key,
          x: (at.x - rect.left) / zoom,
          y: (at.y - rect.top) / zoom,
          ...(spot ? { at: spot.anchor } : {}),
        },
      };
    }
    const rect = box.getBoundingClientRect();
    const x = (at.x - rect.left - live.current.x) / zoom;
    const y = (at.y - rect.top - live.current.y) / zoom;
    const nearest = cards
      .map((entry) => ({ entry, d: distance(frames.get(entry.key)!, x, y) }))
      .toSorted((first, second) => first.d - second.d)[0]?.entry;
    return { card: undefined, nearest, spot: undefined, saved: { card: null, x, y } };
  };
  type Place = NonNullable<ReturnType<typeof placeAt>>;
  const whereIs = (pin: Pin, { card, nearest, spot }: Place, text = "") => {
    const section = card ?? nearest;
    return spotText({
      section: section && { name: section.name, thread: section.main.id },
      isOn: card !== undefined,
      isOwn: commentHome(pin, card?.main, canvasHome).thread === card?.main.id,
      anchor: spot?.anchor,
      text,
    });
  };
  /** Adds what only the page under a comment can say of its spot, unless it was moved on since. */
  const refine = async (id: string, place: Place) => {
    const found = place.spot && (await lookAt(place.spot));
    if (!found) return;
    const spot: Spot = { ...place.spot!, anchor: found.anchor };
    changePin(id, null, (pin) =>
      pin.x === place.saved.x && pin.y === place.saved.y && pin.card === place.saved.card
        ? {
            ...pin,
            at: found.anchor,
            ...(pin.from ? {} : { quote: whereIs(pin, { ...place, spot }, found.text) }),
          }
        : pin,
    );
  };

  /** A new comment where the pointer is. */
  const dropPin = () => {
    const place = placeAt(pointer.current);
    if (!place) return;
    const home = place.card?.main ?? canvasHome;
    if (!home) {
      toastManager.add({ type: "error", title: gt`Add a project to comment on the Board` });
      return;
    }
    const pin: Pin = {
      id: randomUUID(),
      environmentId: home.environmentId,
      projectId: home.projectId,
      thread: null,
      messageIds: [],
      seen: 0,
      quote: null,
      ...place.saved,
    };
    setDraft({ ...pin, quote: whereIs(pin, place) });
    setOpen(pin.id);
    void refine(pin.id, place);
  };

  /** Pans or zooms around a window point; every wheel on the Board ends here, a visual's too. */
  const wheel = (by: { dx: number; dy: number; zoom: boolean; x: number; y: number }) => {
    takeOver();
    const current = live.current;
    if (by.zoom) {
      const rect = root.current!.getBoundingClientRect();
      const zoom = Math.min(
        ZOOM.max,
        Math.max(ZOOM.min, current.zoom * Math.exp(-by.dy / ZOOM_WHEEL)),
      );
      const px = by.x - rect.left;
      const py = by.y - rect.top;
      show({
        zoom,
        x: px - ((px - current.x) * zoom) / current.zoom,
        y: py - ((py - current.y) * zoom) / current.zoom,
      });
    } else show({ ...current, x: current.x - by.dx, y: current.y - by.dy });
    window.clearTimeout(wheelSave.current);
    wheelSave.current = window.setTimeout(() => setView(live.current), VIEW_SAVE_MS);
  };
  const onWheel = useEffectEvent((event: WheelEvent) => {
    const { deltaX: dx, deltaY: dy, clientX: x, clientY: y } = event;
    const zoom = event.ctrlKey || event.metaKey;
    if (!zoom && scrollsInside(event.target as Element, root.current!, dx, dy)) return;
    event.preventDefault();
    wheel({ dx, dy, zoom, x, y });
  });
  const pressSpace = (down: boolean, repeat: boolean) => {
    if (down) {
      if (repeat || space.current.held) return;
      space.current = { held: true, panned: false, release: holdBoard(root.current!) };
      return;
    }
    // A tap drops a comment; a hold that dragged only panned.
    const { held, panned, release } = space.current;
    if (!held) return;
    // Dropped first: live visuals let the pointer through until Space is released.
    if (!panned) dropPin();
    release();
    space.current = { held: false, panned: false, release: () => {} };
  };
  useFrameFocus(root);
  const letGo = useEffectEvent(() => {
    space.current.release();
    space.current = { held: false, panned: false, release: () => {} };
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a window that loses the keyboard, or a Board that closes, never hears Space let go
  useEffect(() => {
    const blur = () => letGo();
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("blur", blur);
      blur();
    };
  }, []);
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
    if (event.key !== " ") return;
    if (event.type === "keyup") {
      // Whatever else is down by then, letting go of Space ends the hold.
      if (!space.current.held) return;
      event.preventDefault();
      return pressSpace(false, false);
    }
    if (event.metaKey || event.ctrlKey || event.altKey || ownsInput(event.target, "")) return;
    event.preventDefault();
    pressSpace(true, event.repeat);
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
          {...{ [BOARD_ATTR]: "" }}
          // Takes focus from a comment that goes, which the app would move into the next one's box.
          tabIndex={-1}
          // Clipped, not hidden: a hidden overflow still scrolls when something in it takes focus.
          className="relative min-h-0 flex-1 touch-none overflow-clip outline-none data-board-held:[&_iframe]:pointer-events-none"
          style={dotsOf(view)}
          onPointerMove={(event) => {
            pointer.current = { x: event.clientX, y: event.clientY };
          }}
          // Any press means the person has the view: a fit still following card sizes stops.
          onPointerDownCapture={takeOver}
          onPointerDown={(event) => {
            // A popup's press arrives through React, not from the canvas.
            const target = event.target as Element;
            if (!event.currentTarget.contains(target) || target.closest(`[${CONTROLS_ATTR}]`))
              return;
            // Space-drag, the middle button and touch pan; the wheel and trackpad pan too.
            if (event.button === 1 || (event.button === 0 && space.current.held)) return pan(event);
            if (event.button !== 0) return;
            // A finger pans from anywhere, and a tap still reaches what is under it.
            if (event.pointerType === "touch") return pan(event, CLICK_SLOP);
            if (target.closest(`[${CARD_ATTR}], [data-board-pin]`)) return;
            // Keys now mean the canvas, not the comment or visual that had them.
            event.currentTarget.focus({ preventScroll: true });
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
            <BoardInput
              value={(message) => {
                if (message.type === "wheel") wheel(message);
                else if (message.type === "space") pressSpace(message.down, message.repeat);
                else {
                  pointer.current = message;
                  if (message.type !== "press") return;
                  takeOver();
                  pan({
                    currentTarget: root.current!,
                    clientX: message.x,
                    clientY: message.y,
                  });
                }
              }}
            >
              {inStableOrder(cards).map(({ mark, ...card }) => (
                <BoardCard
                  key={card.key}
                  card={card}
                  mark={mark}
                  frame={frames.get(card.key)!}
                  onMove={(to) => dropCard(card.key, to)}
                  onSize={(size) => {
                    const before = knownSizes.get(card.key);
                    if (before?.w !== size.w || before.h !== size.h)
                      sizedAt.current = performance.now();
                    knownSizes.set(card.key, size);
                    setSizes((current) => {
                      const known = current.get(card.key);
                      return known?.w === size.w && known.h === size.h
                        ? current
                        : new Map(current).set(card.key, size);
                    });
                  }}
                  pins={pins}
                  markOf={markOf}
                  onMenu={(bot, at, source) => openBotMenu(bot, at, source, true)}
                  known={known}
                  selected={selected}
                  actions={actions}
                />
              ))}
              {pins
                .filter((pin) => pin.card === null)
                .map((pin) => (
                  <PinView
                    key={pin.id}
                    pin={pin}
                    actions={actions}
                    selected={selected.has(pin.id)}
                    at={pin}
                  />
                ))}
            </BoardInput>
          </div>
          {lost && cards.length > 0 ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div
                {...{ [CONTROLS_ATTR]: "" }}
                className="pointer-events-auto flex items-center gap-3 rounded-lg border bg-popover px-3.5 py-2.5 text-muted-foreground text-sm shadow-sm"
              >
                {gt`No cards in view`}
                <Button size="sm" onClick={fitAll}>
                  {gt`Fit all`}
                </Button>
              </div>
            </div>
          ) : null}
          <div
            {...{ [CONTROLS_ATTR]: "" }}
            className="pointer-events-none absolute inset-x-3 bottom-3 flex items-end gap-3 text-muted-foreground/80 text-xs"
          >
            <p className="me-auto rounded-md bg-background/90 px-1.5 py-0.5">
              <T>
                Tap Space to comment where the pointer is · drag to select, Backspace archives ·
                scroll, hold Space or middle-drag to pan · ⌘/Ctrl-scroll to zoom
              </T>
            </p>
            <ResolvedComments
              pins={layout.pins.filter(
                (pin) => pin.resolved && (pin.card === null || byKey.has(pin.card)),
              )}
              nameOf={(pin) => botOf(pin)?.name}
              onReopen={reopenPin}
            />
            {pendingArrangement ? (
              <Button size="sm" variant="outline" className="pointer-events-auto" onClick={arrange}>
                {gt`Arrange as the Board bot suggests`}
              </Button>
            ) : null}
            {cards.length > 0 ? (
              <Button size="sm" variant="outline" className="pointer-events-auto" onClick={fitAll}>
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
