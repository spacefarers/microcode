import { useAtomValue } from "@effect/atom-react";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { type BotMarkState, resolveBotMark } from "@t3tools/client-runtime/state/bot-mark";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ContextMenuSource, ScopedThreadRef, ThreadGroup } from "@t3tools/contracts";
import type { MouseEvent as ReactMouseEvent } from "react";
import { botGroup, isBotThread, listBots, type ListedBot } from "@t3tools/shared/fork/threadBots";
import { part, plural, useGT } from "gt-react";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, LayoutDashboardIcon, PlusIcon } from "lucide-react";
import * as Schema from "effect/Schema";

import { openNewBot } from "./BotInstructionsDialog";
import { boardBots, isBoardBot } from "./board/boardBot";
import { useBotMenu } from "./botMenu";
import { ThreadGroupIcon } from "../components/ProjectFavicon";
import { canShareWithGuestAtom } from "../components/chat/guestShareAvailability";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../contextMenuSource";
import { useThreadActionMenu } from "../hooks/useThreadActionMenu";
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
/** The Board row's place in the expanded list, beside bots' group ids, which all start `bot-`. */
const BOARD_ROW = "board";

/** The user's own threads. Search keeps every thread, so a bot's stay findable. */
export function threadsOutsideBots(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  searching: boolean,
): ReadonlyArray<EnvironmentThreadShell> {
  return searching || !threads.some(isBotThread)
    ? threads
    : threads.filter((thread) => !isBotThread(thread));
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
  const [open, setOpen] = useLocalStorage(OPEN_KEY, true, Schema.Boolean);
  const listed = shown ? listBots(threads) : [];
  // The Board bot works for the Board, so it lists under it rather than among the bots.
  const bots = listed.filter((bot) => !isBoardBot(bot.group));
  const activeKey = activeThreadRef ? scopedThreadKey(activeThreadRef) : null;
  // Archived bots stay listed to unarchive, but give their shortcuts to the bots in use.
  const reachable = open ? bots.filter((bot) => !bot.archived) : [];
  const activeBot = reachable.find((bot) =>
    [bot.main, ...bot.others].some((thread) => keyOf(thread) === activeKey),
  );
  return {
    shown,
    bots,
    boardBots: shown ? boardBots(threads) : [],
    open,
    setOpen,
    activeKey,
    mainByKey: new Map(reachable.map((bot) => [keyOf(bot.main), bot.main])),
    /** The row to step from while any of a bot's threads is open. */
    activeRowKey: activeBot ? keyOf(activeBot.main) : null,
  };
}

export function useBotMark(
  threads: readonly EnvironmentThreadShell[],
  own: EnvironmentThreadShell,
) {
  const visited = useUiStateStore((state) => state.threadLastVisitedAtById);
  return resolveBotMark(threads, own, (thread) =>
    resolveThreadLastVisitedAt(thread.lastVisitedAt, visited[keyOf(thread)]),
  );
}

/**
 * The leading mark of a bot row: whatever most needs the person, as an icon with the word in a
 * tooltip and read aloud. A quiet bot shows its own icon, or a faint dot that keeps names in line.
 */
export function BotMark(props: {
  mark: BotMarkState | null;
  icon?: ThreadGroup["icon"] | undefined;
}) {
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
  return (
    <li className="list-none">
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
  return (
    <li className="list-none">
      {/* One surface for the whole row, so hover and selection span the count too. */}
      <div
        className={cn(
          rowSurface(isActive(bot.main)),
          "group/bot flex h-8 items-center",
          bot.archived && "opacity-60",
        )}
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
  onOpen: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const { shown, bots, boardBots, open, setOpen, activeKey } = props.state;
  const [expanded, setExpanded] = useLocalStorage(EXPANDED_KEY, [], ExpandedBots);
  const openBotMenu = useBotMenu();
  if (!shown) return null;
  const toggle = (id: string) =>
    setExpanded(expanded.includes(id) ? expanded.filter((open) => open !== id) : [...expanded, id]);
  const botRow = (bot: ListedBot<EnvironmentThreadShell>) => (
    <BotRow
      key={`${bot.main.environmentId}:${bot.group.id}`}
      bot={bot}
      expanded={expanded.includes(bot.group.id)}
      onToggle={() => toggle(bot.group.id)}
      activeKey={activeKey}
      jumpLabel={props.jumpLabelByKey?.get(keyOf(bot.main)) ?? null}
      onOpen={props.onOpen}
      onMenu={(position, source) => openBotMenu(bot, position, source)}
    />
  );
  return (
    <section data-testid="sidebar-bots" className="shrink-0 pt-1 pb-2">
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
        <ul className="flex max-h-[40vh] flex-col gap-px overflow-y-auto">
          <li className="list-none">
            <div className="flex h-8 items-center">
              <Link
                to="/board"
                activeProps={{ "aria-current": "page" }}
                className={cn(
                  rowSurface(false),
                  focusRing,
                  "flex h-full min-w-0 flex-1 items-center gap-2 px-2 aria-[current=page]:bg-sidebar-row-active aria-[current=page]:text-sidebar-foreground",
                )}
              >
                <LayoutDashboardIcon aria-hidden className="size-4 shrink-0 opacity-70" />
                <span className="min-w-0 flex-1 truncate">
                  {gt({ context: "sidebar row: page with a live card for every bot" })`Board`}
                </span>
              </Link>
              {boardBots.length > 0 ? (
                <button
                  type="button"
                  aria-expanded={expanded.includes(BOARD_ROW)}
                  aria-label={gt`Show the Board bot`}
                  className={cn(
                    focusRing,
                    "flex h-full shrink-0 cursor-pointer items-center rounded-md px-2 text-sidebar-muted-foreground hover:text-sidebar-foreground",
                  )}
                  onClick={() => toggle(BOARD_ROW)}
                >
                  <ChevronRightIcon
                    aria-hidden
                    className={cn(
                      "size-3 transition-transform",
                      expanded.includes(BOARD_ROW) && "rotate-90",
                    )}
                  />
                </button>
              ) : null}
            </div>
            {expanded.includes(BOARD_ROW) && boardBots.length > 0 ? (
              <ul className="ms-4 mt-px flex flex-col gap-px border-s border-sidebar-border/50 ps-1">
                {boardBots.map((bot) => botRow(bot))}
              </ul>
            ) : null}
          </li>
          {bots.map((bot) => botRow(bot))}
        </ul>
      ) : null}
    </section>
  );
}
