import { useAtomValue } from "@effect/atom-react";
import {
  closestCenter,
  type CollisionDetection,
  DndContext,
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
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type BotMarkState, resolveBotMark } from "@t3tools/client-runtime/state/bot-mark";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ContextMenuSource, ScopedThreadRef, ThreadGroup } from "@t3tools/contracts";
import {
  botGroup,
  botTier,
  isBotThread,
  isBotChat,
  isHiddenPrimaryBot,
  isPrimaryBot,
  PRIMARY_BOT_NAME,
  listBots,
  type ListedBot,
} from "@t3tools/shared/fork/threadBots";
import { msg, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";
import { PlusIcon } from "lucide-react";
import * as Schema from "effect/Schema";

import { hiddenPrimaryBotEnvironmentIdsAtom } from "./primaryBotVisibility";
import { openNewBot } from "./BotInstructionsDialog";
import { useBotMenu } from "./botMenu";
import { ThreadGroupIcon } from "../components/ProjectFavicon";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../contextMenuSource";
import { useThreadActions } from "../hooks/useThreadActions";
import { SidebarPointerSensor } from "../components/Sidebar.pointer";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { botDropTargetProps } from "./botThreadMoves";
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

/** The flat list excludes only the bot conversations. Search keeps every thread. */
export function threadsOutsideBots(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  searching: boolean,
): ReadonlyArray<EnvironmentThreadShell> {
  return searching || !threads.some(isBotChat)
    ? threads
    : threads.filter((thread) => !isBotChat(thread));
}

/** Makes the thread a bot named after it, or lists a bot's thread among the user's own again. */
export const botToggle = (thread: EnvironmentThreadShell) => [
  { thread, group: isBotThread(thread) ? null : botGroup(thread.title) },
];

const refOf = (thread: EnvironmentThreadShell) => scopeThreadRef(thread.environmentId, thread.id);
const keyOf = (thread: EnvironmentThreadShell) => scopedThreadKey(refOf(thread));
/** The bots, and the main threads the sidebar's shortcuts reach before any other row. */
export function useSidebarBots(shown: boolean, activeThreadRef: ScopedThreadRef | null) {
  const threads = useAtomValue(environmentThreadShells.navigationThreadShellsAtom);
  const hiddenPrimaryEnvs = useAtomValue(hiddenPrimaryBotEnvironmentIdsAtom);
  const [open, setOpen] = useLocalStorage(OPEN_KEY, true, Schema.Boolean);
  const [pending, setPending] = useState<PendingBotOrder>(new Map());
  const { reorderActiveThread } = useThreadActions();
  const m = useMessages();
  // Moves on their way show at once, so rows and Cmd+number agree before the server answers.
  const workers = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of threads) {
    if (!isBotThread(thread) || isBotChat(thread)) continue;
    const key = `${thread.environmentId}:${thread.group!.id}`;
    const others = workers.get(key) ?? [];
    others.push(thread);
    workers.set(key, others);
  }

  const bots = shown
    ? listBots(
        applyPendingBotOrder(threads, pending).filter(
          (thread) =>
            isBotChat(thread) &&
            !isHiddenPrimaryBot(thread, hiddenPrimaryEnvs.has(thread.environmentId)),
        ),
      ).map((bot) => ({
        ...bot,
        others: workers.get(`${bot.main.environmentId}:${bot.group.id}`) ?? [],
      }))
    : [];
  const activeKey = activeThreadRef ? scopedThreadKey(activeThreadRef) : null;
  // Archived bots stay listed to unarchive, but give their shortcuts to the bots in use.
  const primary = bots.find((bot) => !bot.archived && isPrimaryBot(bot.group));
  const reachable = bots.filter((bot) => !bot.archived && (open || bot === primary));
  const activeBot = reachable.find((bot) => keyOf(bot.main) === activeKey);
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
    primary,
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

const rowSurface = (active: boolean) =>
  cn(
    "rounded-md text-sm",
    active
      ? "bg-sidebar-row-active text-sidebar-foreground"
      : "text-sidebar-foreground/80 hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
  );

const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70";

function BotRow(props: {
  bot: ListedBot<EnvironmentThreadShell>;
  activeKey: string | null;
  jumpLabel: string | null;
  onOpen: (ref: ScopedThreadRef) => void;
  onMenu: (position: { x: number; y: number }, source: ContextMenuSource) => void;
}) {
  const { bot, activeKey } = props;
  const isActive = (thread: EnvironmentThreadShell) => keyOf(thread) === activeKey;
  const listed = [bot.main, ...bot.others];
  const mark = useBotMark(listed, bot.main);
  const { setNodeRef, isDragging, transform, transition, listeners } = useSortable({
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
            {isPrimaryBot(bot.group) ? PRIMARY_BOT_NAME : bot.group.name}
          </span>
          {props.jumpLabel ? <JumpHintBadge label={props.jumpLabel} /> : null}
        </button>
      </div>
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
  const { shown, bots, primary, open, setOpen, activeKey } = props.state;
  const openBotMenu = useBotMenu();
  const sectionRef = useRef<HTMLElement | null>(null);
  const sensors = useSensors(
    useSensor(SidebarPointerSensor, {
      distance: props.dragDistance,
      onAttach: () => {},
      onFinish: () => {},
      commitReleasePosition: true,
    }),
  );
  if (!shown) return null;
  const tierById = new Map(bots.map((bot) => [bot.group.id, botTier(bot)]));
  // A bot moves among its own run: pinned bots stay first and archived ones last.
  const collision: CollisionDetection = (args) =>
    closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter(
        (container) => tierById.get(String(container.id)) === tierById.get(String(args.active.id)),
      ),
    });
  const renderBot = (bot: ListedBot<EnvironmentThreadShell>) => (
    <BotRow
      key={bot.group.id}
      bot={bot}
      activeKey={activeKey}
      jumpLabel={props.jumpLabelByKey?.get(keyOf(bot.main)) ?? null}
      onOpen={props.onOpen}
      onMenu={(position, source) => openBotMenu(bot, position, source)}
    />
  );
  return (
    <section ref={sectionRef} data-testid="sidebar-bots" className="shrink-0 pt-1 pb-2">
      {primary ? <ul className="pb-1">{renderBot(primary)}</ul> : null}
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
          onDragEnd={({ active, over }) => {
            if (!over || over.id === active.id) return;
            const ids = bots.map((bot) => bot.group.id);
            props.state.move(String(active.id), {
              targetId: String(over.id),
              placement:
                ids.indexOf(String(over.id)) > ids.indexOf(String(active.id)) ? "after" : "before",
            });
          }}
        >
          <SortableContext
            items={bots.filter((bot) => bot !== primary).map((bot) => bot.group.id)}
            strategy={verticalListSortingStrategy}
          >
            <ul className="flex max-h-[40vh] flex-col gap-px overflow-y-auto">
              {bots.filter((bot) => bot !== primary).map(renderBot)}
            </ul>
          </SortableContext>
        </DndContext>
      ) : null}
    </section>
  );
}
