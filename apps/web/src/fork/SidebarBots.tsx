import { useAtomValue } from "@effect/atom-react";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ContextMenuSource, ScopedThreadRef } from "@t3tools/contracts";
import type { MouseEvent as ReactMouseEvent } from "react";
import { botGroup, isBotThread, listBots, type ListedBot } from "@t3tools/shared/fork/threadBots";
import { useGT } from "gt-react";
import { BotIcon, ChevronRightIcon, PencilIcon, PlusIcon } from "lucide-react";
import * as Schema from "effect/Schema";

import { openBotInstructions, openNewBot } from "./BotInstructionsDialog";
import { useBotMenu } from "./botMenu";
import { ThreadGroupIcon } from "../components/ProjectFavicon";
import { canShareWithGuestAtom } from "../components/chat/guestShareAvailability";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../contextMenuSource";
import { useThreadActionMenu } from "../hooks/useThreadActionMenu";
import { readProject } from "../state/entities";
import { CollapsibleSectionHeader } from "../components/ui/collapsible-section-header";
import { resolveHeadingStatus } from "../components/sidebar/SidebarThreadGroup";
import {
  JumpHintBadge,
  resolveThreadStatusPresentation,
  TopStatusIcon,
} from "../components/sidebar/SidebarThreadRow";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { cn } from "../lib/utils";
import { environmentThreadShells } from "../state/threads";
import { useUiStateStore } from "../uiStateStore";

const OPEN_KEY = "microcode:sidebar-bots-open:v1";
const EXPANDED_KEY = "microcode:sidebar-bots-expanded:v1";
const ExpandedBots = Schema.Array(Schema.String);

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
  const bots = shown ? listBots(threads) : [];
  const activeKey = activeThreadRef ? scopedThreadKey(activeThreadRef) : null;
  // Archived bots stay listed to unarchive, but give their shortcuts to the bots in use.
  const reachable = open ? bots.filter((bot) => !bot.archived) : [];
  const activeBot = reachable.find((bot) =>
    [bot.main, ...bot.others].some((thread) => keyOf(thread) === activeKey),
  );
  return {
    shown,
    bots,
    open,
    setOpen,
    activeKey,
    mainByKey: new Map(reachable.map((bot) => [keyOf(bot.main), bot.main])),
    /** The row to step from while any of a bot's threads is open. */
    activeRowKey: activeBot ? keyOf(activeBot.main) : null,
  };
}

function BotStatus({ threads }: { threads: readonly EnvironmentThreadShell[] }) {
  const gt = useGT();
  const visited = useUiStateStore((state) => state.threadLastVisitedAtById);
  const urgent = resolveHeadingStatus(threads, visited);
  const shown = urgent && resolveThreadStatusPresentation(gt, { ...urgent, woke: false });
  if (!shown) return null;
  return (
    <span className={cn("flex shrink-0 items-center gap-1 text-xs", shown.className)}>
      <TopStatusIcon icon={shown.icon} />
      {shown.label}
    </span>
  );
}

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

const rowClass = (active: boolean) =>
  cn(
    "flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
    active
      ? "bg-sidebar-row-active text-sidebar-foreground"
      : "text-sidebar-foreground/80 hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
  );

function BotThreadRow(props: {
  thread: EnvironmentThreadShell;
  active: boolean;
  onOpen: (ref: ScopedThreadRef) => void;
}) {
  const { thread } = props;
  const menu = useThreadMenuHandlers(thread);
  return (
    <li className="flex list-none">
      <button
        type="button"
        aria-current={props.active ? "page" : undefined}
        className={rowClass(props.active)}
        onClick={() => props.onOpen(refOf(thread))}
        {...menu}
      >
        <span className="min-w-0 flex-1 truncate">{thread.title}</span>
        <BotStatus threads={[thread]} />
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
  return (
    <li className="list-none">
      <div className="group/bot flex items-center gap-0.5">
        <button
          type="button"
          aria-current={isActive(bot.main) ? "page" : undefined}
          className={cn(rowClass(isActive(bot.main)), bot.archived && "opacity-60")}
          onClick={() => props.onOpen(refOf(bot.main))}
          onContextMenu={(event) => {
            event.preventDefault();
            props.onMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
          }}
          onKeyDown={openContextMenuFromKeyboard}
        >
          {bot.group.icon ? (
            <ThreadGroupIcon icon={bot.group.icon} className="size-4 shrink-0" />
          ) : (
            <BotIcon aria-hidden className="size-4 shrink-0 text-(--sidebar-icon-color)" />
          )}
          <span className="min-w-0 flex-1 truncate">{bot.group.name}</span>
          {props.jumpLabel ? (
            <JumpHintBadge label={props.jumpLabel} />
          ) : (
            <BotStatus threads={listed} />
          )}
        </button>
        <button
          type="button"
          aria-label={gt`Instructions for ${{ bot: bot.group.name }}`}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground opacity-0 group-hover/bot:opacity-100 hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
          onClick={() => openBotInstructions(bot.main)}
        >
          <PencilIcon aria-hidden className="size-3.5" />
        </button>
        {bot.others.length > 0 ? (
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={gt`Threads started by ${{ bot: bot.group.name }}`}
            className="flex h-8 shrink-0 cursor-pointer items-center gap-0.5 rounded-md px-1.5 text-xs tabular-nums text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
            onClick={props.onToggle}
          >
            {bot.others.length}
            <ChevronRightIcon
              aria-hidden
              className={cn("size-3 transition-transform", expanded && "rotate-90")}
            />
          </button>
        ) : null}
      </div>
      {expanded && bot.others.length > 0 ? (
        <ul className="ms-4 border-s border-sidebar-border/50 ps-1">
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
  const { shown, bots, open, setOpen, activeKey } = props.state;
  const [expanded, setExpanded] = useLocalStorage(EXPANDED_KEY, [], ExpandedBots);
  const openBotMenu = useBotMenu();
  if (!shown) return null;
  return (
    <section data-testid="sidebar-bots" className="shrink-0 pt-1">
      <div className="group/bots flex items-center gap-0.5">
        <CollapsibleSectionHeader
          expanded={open}
          onClick={() => setOpen(!open)}
          accessory={
            bots.length > 0 ? (
              <span className="font-normal tabular-nums">{bots.length}</span>
            ) : undefined
          }
        >
          {gt({ context: "sidebar section: automations with their own threads" })`Bots`}
        </CollapsibleSectionHeader>
        <button
          type="button"
          aria-label={gt`New bot`}
          // With no bots yet, the + is the section's only content, so it always shows.
          className={cn(
            "flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground group-hover/bots:opacity-100 any-pointer-coarse:opacity-100 hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
            bots.length > 0 && "opacity-0",
          )}
          onClick={openNewBot}
        >
          <PlusIcon aria-hidden className="size-3.5" />
        </button>
      </div>
      {open ? (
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
      ) : null}
    </section>
  );
}
