import type { BotMarkState } from "@t3tools/client-runtime/state/bot-mark";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { BoardPiece, ContextMenuSource, ThreadGroup } from "@t3tools/contracts";
import { cardLines } from "@t3tools/shared/fork/cardLines";
import { latestTurn, type PieceBot, type PieceBotStatus } from "@t3tools/shared/fork/pieceBot";
import { defaultPiece } from "@t3tools/shared/fork/pieceRuntime";
import {
  type Frame,
  type LaidPiece,
  layoutSection,
  type Point,
  type Size,
} from "@t3tools/shared/fork/sectionLayout";
import { type ListedBot, openBotQuestion } from "@t3tools/shared/fork/threadBots";
import { HTML_RENDER_COLUMN_WIDTH } from "@t3tools/shared/htmlRender";
import { useGT } from "gt-react";
import * as Option from "effect/Option";
import { EllipsisIcon } from "lucide-react";
import {
  Fragment,
  type MouseEvent,
  type PointerEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { Button } from "../../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { useEnvironmentThread } from "../../state/threads";
import { BotMark } from "../SidebarBots";
import { anchorPoint, partProps, RENDER } from "./anchors";
import { type Pin, type PinActions, PinView } from "./BoardPins";
import { latestReply } from "./boardThread";
import { canvasDrag, CLICK_SLOP, followPointer, isHeld } from "./drag";
import { NEEDS_PERSON, needsPerson } from "./needs";
import {
  FINE,
  PieceControls,
  type PieceCondition,
  piecePageId,
  pieceSize,
  PieceView,
  useBotPieces,
  usePieceNotes,
  widerPage,
} from "./Pieces";
import { RenderView, useLatestRender } from "./ThreadVisual";

/** A section of the canvas: a bot with the threads it runs, or a thread the Board bot started. */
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

const activityAt = (thread: EnvironmentThreadShell) =>
  thread.latestRun?.completedAt ?? thread.updatedAt;
/** Whether a press is on something with its own use for it. */
export const ownsInput = (target: EventTarget | null, controls = "button, a, ") =>
  target instanceof Element &&
  target.closest(`${controls}input, textarea, select, [contenteditable]`) !== null;

const WORKING: ReadonlySet<string> = new Set([
  "working",
  "preparing",
  "connecting",
  "reconnecting",
]);
function statusOf(mark: BotMarkState | null): PieceBotStatus {
  if (mark?.kind === "question") return "waiting";
  if (mark?.kind !== "status") return "done";
  if (NEEDS_PERSON.has(mark.status)) return "waiting";
  if (WORKING.has(mark.status)) return "working";
  return mark.status === "failed" ? "failed" : "done";
}

const NOTHING: readonly BoardPiece[] = [];

/**
 * A bot's section of the canvas. What is in it, where, how large and on what background is the
 * bot's: its pieces run in sandboxed pages the app only puts in place. The app adds what the person
 * handles the section by, all of it outside those pages, where no code of a bot can draw: the name
 * with how the bot does, dragging, the menu and comments.
 */
export function BoardCard(props: {
  card: Card;
  mark: BotMarkState | null;
  frame: Frame;
  onMove: (to: Point) => void;
  onSize: (size: Size) => void;
  /** The comments that show; this section has the ones on it. */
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
  const gt = useGT();
  const { card: model, frame, actions, markOf } = props;
  const { main, key, name } = model;
  const section = useRef<HTMLElement>(null);
  const others = model.others.toSorted(
    (a, b) => Date.parse(activityAt(b)) - Date.parse(activityAt(a)),
  );
  const newest = useLatestRender({ environmentId: main.environmentId, threadId: main.id });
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
  const written = useBotPieces(main);
  const rendered = written?.length === 0 ? newest : null;
  const isDefault = written?.length === 0 && rendered === null;
  const pieces = isDefault ? [defaultPiece(main.id)] : (written ?? NOTHING);
  const statuses: Record<PieceBotStatus, string> = {
    working: gt`Working`,
    waiting: gt`Needs you`,
    failed: gt`Failed`,
    done: gt`Done`,
  };
  const statusWith = (mark: BotMarkState | null) => {
    const status = statusOf(mark);
    return { status, label: statuses[status] };
  };
  const hasFailed = main.runtime?.status === "failed" && !needsPerson(props.mark);
  const turn = projection ? latestTurn(projection) : { asked: null, steps: [], saying: null };
  const bot: PieceBot = {
    name,
    ...statusWith(props.mark),
    // The mark is about news, and forgets a failure once it was seen.
    ...(hasFailed ? { status: "failed" as const, label: statuses.failed } : {}),
    error: hasFailed ? (main.runtime?.lastError ?? null) : null,
    ...turn,
    // It changes with every word, and a section the bot wrote is not told of it.
    saying: isDefault ? turn.saying : null,
    answer: reply?.text ?? null,
    values: projection
      ? cardLines(projection.messages).map((line) => ({ name: line.key, value: line.value }))
      : [],
    threads: others.map((thread) => ({
      id: thread.id,
      title: thread.title,
      ...statusWith(markOf(thread)),
      startedAt: thread.createdAt,
      activeAt: activityAt(thread),
    })),
  };

  // A bot's pins start in its section; one saved anywhere is shown where it was saved.
  const starts = new Set([
    ...(reply?.botPins ?? []),
    ...(isDefault ? [] : (reply?.told ?? [])),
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
  /** The elements comments sit on. Every piece is asked, as the bot may move one to another. */
  const watched = placed.flatMap(({ at }) => (at?.element ? [at.element] : []));

  const [conditions, setConditions] = useState<ReadonlyMap<string, PieceCondition>>(new Map());
  const conditionOf = (piece: BoardPiece) => conditions.get(piecePageId(piece)) ?? FINE;
  const changeCondition =
    (piece: BoardPiece) => (change: (condition: PieceCondition) => PieceCondition) =>
      setConditions((known) => {
        const id = piecePageId(piece);
        const shown = new Set(pieces.map(piecePageId));
        return new Map([...known].filter(([page]) => shown.has(page))).set(
          id,
          change(known.get(id) ?? FINE),
        );
      });
  // Only says that a size changed; the sizes themselves are kept past this section.
  const [, setResized] = useState(0);
  const resized = () => setResized((times) => times + 1);
  const [widest, setWidest] = useState<{ page: string; width: number } | null>(null);
  const renderWidth =
    widest !== null && widest.page === rendered?.render.attachmentId
      ? widest.width
      : HTML_RENDER_COLUMN_WIDTH;
  const items: readonly LaidPiece[] = pieces;
  const byName = new Map(pieces.map((piece) => [piece.name, piece]));
  const laid = layoutSection(items, (piece) => pieceSize(byName.get(piece)!));

  // Comments follow what they are on: the browser lays the section out, then they are put in place.
  const placePins = () => {
    const element = section.current;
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a comment's place comes from the laid-out section, after every render that may have moved what it is on
  useLayoutEffect(placePins);
  const observeSection = (element: HTMLElement) => {
    section.current = element;
    return observeResize([element], () => {
      placePins();
      props.onSize({ w: element.offsetWidth, h: element.offsetHeight });
    });
  };

  const isSelected = props.selected.has(key);
  const move = (event: PointerEvent<HTMLElement>) => {
    const target = event.target as Element;
    // Held Space pans from anywhere, sections included. A popup's press arrives through React only.
    if (event.button !== 0 || isHeld(event.currentTarget)) return;
    if (!event.currentTarget.contains(target) || target.closest("[data-board-pin]")) return;
    event.stopPropagation();
    const travel = canvasDrag(event, actions.view);
    let by = { x: 0, y: 0 };
    followPointer(event, {
      // The name drags the section too, and a click on it still opens the thread.
      threshold: CLICK_SLOP,
      // Painted as a transform, so a drag never lays the canvas out again.
      onMove: (dx, dy) => {
        by = travel(dx, dy);
        section.current!.style.translate = `${by.x}px ${by.y}px`;
        // Over the pieces of others, which it would else slide under.
        section.current!.style.zIndex = "40";
      },
      onEnd: (moved) => {
        section.current!.style.translate = "";
        section.current!.style.zIndex = "";
        if (moved) props.onMove({ x: frame.x + by.x, y: frame.y + by.y });
      },
    });
  };
  const openMenu = (event: MouseEvent) => {
    // A popup's events arrive through React only.
    if (!model.bot || !event.currentTarget.contains(event.target as Element)) return;
    event.preventDefault();
    props.onMenu(model.bot, { x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
  };
  const openThread = (threadId: string) => {
    const thread = model.others.find(({ id }) => id === threadId);
    if (thread) actions.openThread(thread);
  };

  return (
    <article
      ref={observeSection}
      {...{ [CARD_ATTR]: key }}
      className={cn(
        // No z-index, so comments lie over every section and not only their own.
        "absolute w-max rounded-lg transition-shadow duration-700",
        "hover:ring-1 hover:ring-border",
        needsPerson(props.mark) && "ring-2 ring-primary hover:ring-2 hover:ring-primary",
        // A selected section can be dragged from anywhere, however interactive its pages are.
        isSelected &&
          "cursor-grab ring-2 ring-primary ring-offset-2 ring-offset-background hover:ring-2 hover:ring-primary [&_iframe]:pointer-events-none",
      )}
      style={{ left: frame.x, top: frame.y }}
      onPointerDown={move}
      onContextMenu={openMenu}
    >
      <SectionLabel
        card={model}
        mark={props.mark}
        pieces={isDefault ? NOTHING : pieces}
        conditionOf={conditionOf}
        onCondition={changeCondition}
        onOpen={() => actions.openThread(main)}
      />
      {rendered ? (
        <div className="relative" style={{ width: renderWidth }} {...partProps(RENDER)}>
          <RenderView
            found={rendered}
            onOverflow={(pixels, page) => {
              const width = widerPage(page, renderWidth, pixels);
              if (width !== null) setWidest({ page, width });
            }}
            watch={watched}
            onMoved={placePins}
          />
        </div>
      ) : (
        <div className="relative" style={{ width: laid.size.w, height: laid.size.h }}>
          {pieces.map((piece) => (
            <PieceView
              key={piecePageId(piece)}
              piece={piece}
              main={main}
              bot={bot}
              frame={laid.frames.get(piece.name)!}
              condition={conditionOf(piece)}
              onCondition={changeCondition(piece)}
              onSize={resized}
              watch={watched}
              onMoved={placePins}
              onOpenThread={openThread}
            />
          ))}
        </div>
      )}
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
        // A bot's comments have no point of their own until moved; they line up down the section's
        // edge, each below the last however long it is. The column itself is never what is pointed at.
        <div className="pointer-events-none absolute top-1 left-full flex flex-col gap-2 *:pointer-events-auto">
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

/** What the person handles a section by, above it: its name, how it does, and what runs in it. */
function SectionLabel(props: {
  card: Card;
  mark: BotMarkState | null;
  pieces: readonly BoardPiece[];
  conditionOf: (piece: BoardPiece) => PieceCondition;
  onCondition: (
    piece: BoardPiece,
  ) => (change: (condition: PieceCondition) => PieceCondition) => void;
  onOpen: () => void;
}) {
  const gt = useGT();
  const { card, pieces } = props;
  const { name } = card;
  const notesOf = usePieceNotes();
  const trouble = pieces.flatMap((piece) => {
    const texts = notesOf(piece, props.conditionOf(piece)).trouble;
    if (texts.length === 0) return [];
    return [`${pieces.length > 1 ? `${piece.name}: ` : ""}${texts.join(" · ")}`];
  });
  return (
    <header
      className="group/label flex w-max max-w-[28rem] cursor-grab select-none items-center gap-1.5 rounded-md py-0.5 pe-1 active:cursor-grabbing"
      {...partProps("label")}
      onDoubleClick={(event) => {
        if (event.currentTarget.contains(event.target as Element) && !ownsInput(event.target))
          props.onOpen();
      }}
    >
      <BotMark mark={props.mark} icon={card.icon} />
      <button
        type="button"
        className="min-w-0 cursor-pointer truncate text-left font-medium text-xs hover:underline"
        onClick={props.onOpen}
      >
        {name}
      </button>
      {needsPerson(props.mark) ? (
        <span className="shrink-0 rounded-full bg-primary px-1.5 text-3xs text-primary-foreground leading-4">
          {gt`Needs you`}
        </span>
      ) : null}
      {trouble.length > 0 ? (
        <span className="min-w-0 text-2xs text-warning wrap-anywhere">{trouble.join(" · ")}</span>
      ) : null}
      {pieces.length > 0 ? (
        <span className="opacity-0 transition-opacity focus-within:opacity-100 group-hover/label:opacity-100 has-aria-expanded:opacity-100 pointer-coarse:opacity-100">
          <Popover>
            <PopoverTrigger
              render={<Button size="icon-xs" variant="ghost" aria-label={gt`About ${{ name }}`} />}
            >
              <EllipsisIcon className="size-3.5" />
            </PopoverTrigger>
            <PopoverPopup side="bottom" align="start" width="lg" padding="compact">
              <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto">
                {pieces.map((piece, index) => (
                  <Fragment key={piece.name}>
                    {index > 0 ? <hr className="border-border" /> : null}
                    <PieceControls
                      piece={piece}
                      main={card.main}
                      condition={props.conditionOf(piece)}
                      onCondition={props.onCondition(piece)}
                    />
                  </Fragment>
                ))}
              </div>
            </PopoverPopup>
          </Popover>
        </span>
      ) : null}
    </header>
  );
}
