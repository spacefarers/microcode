import { useAtomValue } from "@effect/atom-react";
import {
  closestCenter,
  type CollisionDetection,
  DndContext,
  useDraggable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  applyPendingBotOrder,
  type BotMoveDestination,
  botOrderThreadKey,
  type PendingBotOrder,
  pendingBotOrder,
  planBotMove,
} from "@t3tools/client-runtime/state/bot-order";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { type BotMarkState, resolveBotMark } from "@t3tools/client-runtime/state/bot-mark";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ContextMenuSource, ScopedThreadRef, ThreadGroup } from "@t3tools/contracts";
import type { MouseEvent as ReactMouseEvent } from "react";
import {
  botGroup,
  botTier,
  isBotThread,
  listBots,
  type ListedBot,
} from "@t3tools/shared/fork/threadBots";
import { msg, part, plural, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";
import { ChevronRightIcon, PlusIcon } from "lucide-react";
import * as Schema from "effect/Schema";

import { openNewBot } from "./BotInstructionsDialog";
import { useBotMenu } from "./botMenu";
import { useSidebarTeammate } from "./SidebarTeammate";
import { ThreadGroupIcon } from "../components/ProjectFavicon";
import { canShareWithGuestAtom } from "../components/chat/guestShareAvailability";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../contextMenuSource";
import { useThreadActionMenu } from "../hooks/useThreadActionMenu";
import { useThreadActions } from "../hooks/useThreadActions";
import { SidebarPointerSensor } from "../components/Sidebar.pointer";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { endThreadContextDrag, moveThreadContextDrag } from "../components/chat/threadContextDrag";
import { useStableCallback } from "../hooks/useStableCallback";
import {
  botDropAt,
  botDropTargetProps,
  botRefusalMessage,
  showBotDropRow,
  useBotThreadMoves,
} from "./botThreadMoves";
import { readProject } from "../state/entities";
import { CollapsibleSectionHeader } from "../components/ui/collapsible-section-header";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import {
  JumpHintBadge,
  resolveThreadStatusPresentation,
  TopStatusIcon,
} from "../components/sidebar/SidebarThreadRow";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { resolveThreadLastVisitedAt } from "../components/Sidebar.logic";
import { cn } from "../lib/utils";
import { environmentThreadShells } from "../state/threads";
import { useUiStateStore } from "../uiStateStore";

const OPEN_KEY = "microcode:sidebar-bots-open:v1";
const EXPANDED_KEY = "microcode:sidebar-bots-expanded:v1";
const ExpandedBots = Schema.Array(Schema.String);

/**
 * The user's own threads, without those that run under a project of the teammate meanwhile. Search
 * keeps every thread, so a bot's stay findable.
 */
export function threadsOutsideBots(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  searching: boolean,
  filed: ReadonlySet<string>,
): ReadonlyArray<EnvironmentThreadShell> {
  return searching || (filed.size === 0 && !threads.some(isBotThread))
    ? threads
    : threads.filter((thread) => !isBotThread(thread) && !filed.has(keyOf(thread)));
}

/** Makes the thread a bot named after it, or lists a bot's thread among the user's own again. */
export const botToggle = (thread: EnvironmentThreadShell) => [
  { thread, group: isBotThread(thread) ? null : botGroup(thread.title) },
];

const refOf = (thread: EnvironmentThreadShell) => scopeThreadRef(thread.environmentId, thread.id);
const keyOf = (thread: EnvironmentThreadShell) => scopedThreadKey(refOf(thread));
/** Drag ids of a bot's threads; bots use their group id. */
const THREAD_DRAG_PREFIX = "thread:";
const draggedThreadId = (thread: EnvironmentThreadShell) => `${THREAD_DRAG_PREFIX}${keyOf(thread)}`;

/** The bots, and the main threads the sidebar's shortcuts reach before any other row. */
export function useSidebarBots(shown: boolean, activeThreadRef: ScopedThreadRef | null) {
  const threads = useAtomValue(environmentThreadShells.navigationThreadShellsAtom);
  const [open, setOpen] = useLocalStorage(OPEN_KEY, true, Schema.Boolean);
  const [pending, setPending] = useState<PendingBotOrder>(new Map());
  const { reorderActiveThread } = useThreadActions();
  const m = useMessages();
  // Moves on their way show at once, so rows and Cmd+number agree before the server answers.
  const bots = shown ? listBots(applyPendingBotOrder(threads, pending)) : [];
  const teammate = useSidebarTeammate(bots);
  const activeKey = activeThreadRef ? scopedThreadKey(activeThreadRef) : null;
  // Archived bots stay listed to unarchive, but give their shortcuts to the bots in use.
  const reachable = open ? bots.filter((bot) => !bot.archived) : [];
  const activeBot = reachable.find((bot) =>
    [bot.main, ...bot.others].some((thread) => keyOf(thread) === activeKey),
  );
  /** Saves the bot's new place; a move within its run (pinned or not) only. */
  const move = (botId: string, destination: BotMoveDestination) => {
    const writes = planBotMove(bots, botId, destination);
    if (writes === null) return;
    setPending((current) => pendingBotOrder(current, writes));
    void (async () => {
      for (const { main, orderKey } of writes) {
        const result = await reorderActiveThread(refOf(main), orderKey);
        if (result._tag === "Success" || isAtomCommandInterrupted(result)) continue;
        setPending((current) => {
          const next = new Map(current);
          for (const write of writes) next.delete(botOrderThreadKey(write.main));
          return next;
        });
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: m(msg("Failed to reorder bots")),
            description:
              thrownErrorMessage(squashAtomCommandFailure(result), m) ??
              m(msg("An error occurred.")),
          }),
        );
        return;
      }
    })();
  };
  return {
    shown,
    bots,
    teammate,
    move,
    open,
    setOpen,
    activeKey,
    mainByKey: new Map(reachable.map((bot) => [keyOf(bot.main), bot.main])),
    /** The row to step from while any of a bot's threads is open. */
    activeRowKey: activeBot ? keyOf(activeBot.main) : null,
  };
}

function useBotMark(threads: readonly EnvironmentThreadShell[], own: EnvironmentThreadShell) {
  const visited = useUiStateStore((state) => state.threadLastVisitedAtById);
  return resolveBotMark(threads, own, (thread) =>
    resolveThreadLastVisitedAt(thread.lastVisitedAt, visited[keyOf(thread)]),
  );
}

/**
 * The leading mark of a bot row: whatever most needs the person, as an icon with the word in a
 * tooltip and read aloud. A quiet bot shows its own icon, or a faint dot that keeps names in line.
 */
function BotMark(props: { mark: BotMarkState | null; icon?: ThreadGroup["icon"] | undefined }) {
  const gt = useGT();
  const { mark } = props;
  const shown =
    mark === null
      ? null
      : mark.kind === "question"
        ? {
            label: gt({ context: "a bot's sidebar row: it asked the user and waits" })`Asked you`,
            icon: "input" as const,
            className: "text-indigo-600 dark:text-indigo-300",
          }
        : mark.kind === "unread"
          ? {
              label: gt({
                context: "a bot's sidebar row: it replied and the user has not read it",
              })`Unread`,
              icon: "done" as const,
              className: "text-success-foreground",
            }
          : resolveThreadStatusPresentation(gt, { ...mark, woke: false, unread: false });
  return (
    <span className="flex size-4 shrink-0 items-center justify-center">
      {shown ? (
        <SharedTooltipTrigger
          render={<span className={cn("inline-flex", shown.className)} />}
          label={shown.label}
        >
          <TopStatusIcon icon={shown.icon} />
          <span className="sr-only">{shown.label}</span>
        </SharedTooltipTrigger>
      ) : props.icon ? (
        <ThreadGroupIcon icon={props.icon} className="size-4" />
      ) : (
        <span aria-hidden className="size-1.5 rounded-full bg-current opacity-25" />
      )}
    </span>
  );
}

/** A row's name stands out while the person has something to read or answer there. */
const nameEmphasis = (mark: BotMarkState | null) =>
  (mark?.kind === "question" || mark?.kind === "unread") && "font-medium text-sidebar-foreground";

/** The thread's usual menu (archive, pin, bot actions...) on right-click or the menu key. */
function useThreadMenuHandlers(thread: EnvironmentThreadShell) {
  const canShareWithGuest = useAtomValue(canShareWithGuestAtom(thread.environmentId));
  const { openMenu } = useThreadActionMenu({
    threadRef: refOf(thread),
    projectCwd:
      readProject(scopeProjectRef(thread.environmentId, thread.projectId))?.workspaceRoot ?? null,
    canShareWithGuest,
  });
  return {
    onContextMenu: (event: ReactMouseEvent) => {
      event.preventDefault();
      openMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
    },
    onKeyDown: openContextMenuFromKeyboard,
  };
}

const rowSurface = (active: boolean) =>
  cn(
    "rounded-md text-sm",
    active
      ? "bg-sidebar-row-active text-sidebar-foreground"
      : "text-sidebar-foreground/80 hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
  );

const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70";

function BotThreadRow(props: {
  thread: EnvironmentThreadShell;
  active: boolean;
  onOpen: (ref: ScopedThreadRef) => void;
}) {
  const { thread } = props;
  const menu = useThreadMenuHandlers(thread);
  const mark = useBotMark([thread], thread);
  // It stays in place; a ghost follows the pointer out of the bot or onto another one.
  const { isDragging, listeners, setNodeRef } = useDraggable({ id: draggedThreadId(thread) });
  return (
    <li ref={setNodeRef} className={cn("list-none", isDragging && "opacity-60")} {...listeners}>
      <button
        type="button"
        aria-current={props.active ? "page" : undefined}
        className={cn(
          rowSurface(props.active),
          focusRing,
          "flex h-8 w-full cursor-pointer items-center gap-2 px-2 text-left",
        )}
        onClick={() => props.onOpen(refOf(thread))}
        {...menu}
      >
        <BotMark mark={mark} />
        <span className={cn("min-w-0 flex-1 truncate", nameEmphasis(mark))} dir="auto">
          {thread.title}
        </span>
      </button>
    </li>
  );
}

function BotRow(props: {
  bot: ListedBot<EnvironmentThreadShell>;
  expanded: boolean;
  onToggle: () => void;
  activeKey: string | null;
  jumpLabel: string | null;
  onOpen: (ref: ScopedThreadRef) => void;
  onMenu: (position: { x: number; y: number }, source: ContextMenuSource) => void;
}) {
  const gt = useGT();
  const { bot, expanded, activeKey } = props;
  const isActive = (thread: EnvironmentThreadShell) => keyOf(thread) === activeKey;
  const listed = expanded ? [bot.main] : [bot.main, ...bot.others];
  const count = bot.others.length;
  const mark = useBotMark(listed, bot.main);
  // The whole item moves, so an expanded bot carries its threads; only its own row picks it up.
  const { isDragging, listeners, setNodeRef, transform, transition } = useSortable({
    id: bot.group.id,
    disabled: botTier(bot) === null,
  });
  return (
    <li
      ref={setNodeRef}
      className={cn("list-none", isDragging && "relative z-10")}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
      }}
    >
      {/* One surface for the whole row, so hover and selection span the count too. */}
      <div
        className={cn(
          rowSurface(isActive(bot.main)),
          "group/bot flex h-8 items-center",
          bot.archived && "opacity-60",
          isDragging && "bg-sidebar-row-active shadow-sm",
          "data-thread-move-over:bg-sidebar-row-hover data-thread-move-over:ring-1 data-thread-move-over:ring-inset data-thread-move-over:ring-primary/70",
        )}
        {...botDropTargetProps(bot)}
        {...listeners}
      >
        <button
          type="button"
          aria-current={isActive(bot.main) ? "page" : undefined}
          className={cn(
            focusRing,
            "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md ps-2 pe-1 text-left",
          )}
          onClick={() => props.onOpen(refOf(bot.main))}
          onContextMenu={(event) => {
            event.preventDefault();
            props.onMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
          }}
          onKeyDown={openContextMenuFromKeyboard}
        >
          <BotMark mark={mark} icon={bot.group.icon} />
          <span className={cn("min-w-0 flex-1 truncate", nameEmphasis(mark))} dir="auto">
            {bot.group.name}
          </span>
          {props.jumpLabel ? <JumpHintBadge label={props.jumpLabel} /> : null}
        </button>
        {count > 0 ? (
          <SharedTooltipTrigger
            render={
              <button
                type="button"
                aria-expanded={expanded}
                aria-label={gt`Threads started by ${{ bot: bot.group.name }}`}
                className={cn(
                  focusRing,
                  "flex h-full shrink-0 cursor-pointer items-center gap-0.5 rounded-md ps-1 pe-2 text-xs tabular-nums text-sidebar-muted-foreground hover:text-sidebar-foreground",
                )}
                onClick={props.onToggle}
              />
            }
            label={gt`${plural(
              { count },
              {
                one: part`1 thread it started`,
                other: part`${{ count }} threads it started`,
              },
            )}`}
          >
            <ChevronRightIcon
              aria-hidden
              className={cn(
                "size-3 transition-transform",
                expanded ? "rotate-90" : "opacity-0 group-hover/bot:opacity-100",
              )}
            />
            {count}
          </SharedTooltipTrigger>
        ) : null}
      </div>
      {expanded && count > 0 ? (
        <ul className="ms-4 mt-px flex flex-col gap-px border-s border-sidebar-border/50 ps-1">
          {bot.others.map((thread) => (
            <BotThreadRow
              key={keyOf(thread)}
              thread={thread}
              active={isActive(thread)}
              onOpen={props.onOpen}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** Automations' threads, apart from the user's own and above them. */
export function SidebarBots(props: {
  state: ReturnType<typeof useSidebarBots>;
  jumpLabelByKey: ReadonlyMap<string, string> | null;
  /** How far a press travels before it drags, as in the thread list. */
  dragDistance: number;
  onOpen: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { shown, open, setOpen, activeKey } = props.state;
  const bots = props.state.bots.filter((bot) => !props.state.teammate.teammates.includes(bot));
  const [expanded, setExpanded] = useLocalStorage(EXPANDED_KEY, [], ExpandedBots);
  const openBotMenu = useBotMenu();
  const moves = useBotThreadMoves();
  const sectionRef = useRef<HTMLElement | null>(null);
  // The bot thread being dragged, if the drag is one; a bot drag reorders instead.
  const draggedRef = useRef<ScopedThreadRef | null>(null);
  const dropAt = (point: { x: number; y: number }) =>
    draggedRef.current && botDropAt(point, [draggedRef.current], { outOfBots: sectionRef.current });
  const onMove = useStableCallback((point: { x: number; y: number }) => {
    if (!draggedRef.current) return false;
    const drop = dropAt(point);
    showBotDropRow(drop?.row ?? null);
    if (!drop) endThreadContextDrag();
    else
      moveThreadContextDrag(point, {
        title:
          drop.refusal !== null
            ? botRefusalMessage(drop.refusal, messages)
            : drop.changes[0]!.thread.title.trim() || gt`Thread`,
        count: 1,
      });
    return true;
  });
  const onDrop = useStableCallback((point: { x: number; y: number }) => {
    if (!draggedRef.current) return false;
    const drop = dropAt(point);
    if (drop) void moves.apply(drop);
    return true;
  });
  const onFinish = useStableCallback(() => {
    draggedRef.current = null;
    showBotDropRow(null);
    endThreadContextDrag();
  });
  const sensors = useSensors(
    useSensor(SidebarPointerSensor, {
      distance: props.dragDistance,
      onAttach: () => {},
      onFinish,
      onMove,
      onDrop,
      commitReleasePosition: true,
    }),
  );
  if (!shown) return null;
  // The teammate lists by itself (SidebarTeammate.tsx), and with it alone there is no list of bots.
  if (bots.length === 0 && props.state.bots.length > 0) return null;
  const tierById = new Map(bots.map((bot) => [bot.group.id, botTier(bot)]));
  // A bot moves among its own run: pinned bots stay first and archived ones last.
  const collision: CollisionDetection = (args) =>
    closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter(
        (container) => tierById.get(String(container.id)) === tierById.get(String(args.active.id)),
      ),
    });
  return (
    <section ref={sectionRef} data-testid="sidebar-bots" className="shrink-0 pt-1 pb-2">
      <div className="flex items-center gap-0.5">
        <CollapsibleSectionHeader expanded={open} onClick={() => setOpen(!open)}>
          {gt({ context: "sidebar section: automations with their own threads" })`Bots`}
        </CollapsibleSectionHeader>
        <button
          type="button"
          aria-label={gt`New bot`}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground/70 hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
          onClick={openNewBot}
        >
          <PlusIcon aria-hidden className="size-3.5" />
        </button>
      </div>
      {open ? (
        <DndContext
          sensors={sensors}
          collisionDetection={collision}
          modifiers={[restrictToVerticalAxis, restrictToFirstScrollableAncestor]}
          onDragStart={({ active }) => {
            const id = String(active.id);
            draggedRef.current = id.startsWith(THREAD_DRAG_PREFIX)
              ? parseScopedThreadKey(id.slice(THREAD_DRAG_PREFIX.length))
              : null;
          }}
          onDragEnd={({ active, over }) => {
            if (!over || over.id === active.id || draggedRef.current) return;
            const ids = bots.map((bot) => bot.group.id);
            props.state.move(String(active.id), {
              targetId: String(over.id),
              placement:
                ids.indexOf(String(over.id)) > ids.indexOf(String(active.id)) ? "after" : "before",
            });
          }}
        >
          <SortableContext
            items={bots.map((bot) => bot.group.id)}
            strategy={verticalListSortingStrategy}
          >
            <ul className="flex max-h-[40vh] flex-col gap-px overflow-y-auto">
              {bots.map((bot) => (
                <BotRow
                  key={bot.group.id}
                  bot={bot}
                  expanded={expanded.includes(bot.group.id)}
                  onToggle={() =>
                    setExpanded(
                      expanded.includes(bot.group.id)
                        ? expanded.filter((id) => id !== bot.group.id)
                        : [...expanded, bot.group.id],
                    )
                  }
                  activeKey={activeKey}
                  jumpLabel={props.jumpLabelByKey?.get(keyOf(bot.main)) ?? null}
                  onOpen={props.onOpen}
                  onMenu={(position, source) => openBotMenu(bot, position, source)}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      ) : null}
    </section>
  );
}
