import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  resolveThreadListStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentId, ProjectRow, RunningThread, TrackedRow } from "@t3tools/contracts";
import {
  initials,
  isTeammate,
  isTeammatesThread,
  listedThings,
} from "@t3tools/shared/fork/teammate";
import { isBotThread, type ListedBot } from "@t3tools/shared/fork/threadBots";
import { useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { Atom } from "effect/reactivity";

import { CollapsibleSectionHeader } from "../components/ui/collapsible-section-header";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../contextMenuSource";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { cn } from "../lib/utils";
import { environmentThreadShells } from "../state/threads";
import { teammateViewAtom } from "./teammateMode";
import { useBotMenu } from "./botMenu";
import {
  subjectFromUrl,
  useOpenSubject,
  useOpenThread,
  useTeammateProjects,
} from "./teammateState";
import { ASKING, SubjectIcon, TeammateMark, useRowLine } from "./Teammate";

const OWN_OPEN_KEY = "microcode:sidebar-own-threads-open:v1";

const refOf = (thread: EnvironmentThreadShell) => scopeThreadRef(thread.environmentId, thread.id);

const rowClass = (active: boolean) =>
  cn(
    "w-full cursor-pointer rounded-md text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
    active
      ? "bg-sidebar-row-active text-sidebar-foreground"
      : "text-sidebar-foreground/90 hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
  );

/** A thread that runs, by its own name. One that just ended keeps its place for a moment. */
type ShownThread = Pick<RunningThread, "id" | "title"> & {
  readonly state?: RunningThread["state"] | undefined;
};

function ThreadRow(props: {
  thread: ShownThread;
  active: boolean;
  indent: string;
  onOpen: () => void;
}) {
  const { thread, active } = props;
  return (
    <li className="list-none">
      <button
        type="button"
        data-running-thread={thread.state === undefined ? undefined : thread.id}
        aria-current={active ? "page" : undefined}
        className={cn(rowClass(active), "flex h-8 items-center gap-2 pe-2", props.indent)}
        onClick={props.onOpen}
      >
        <SubjectIcon
          row={thread.state === undefined ? { fresh: true } : { activity: thread.state }}
        />
        <span className="min-w-0 flex-1 truncate" dir="auto">
          {thread.title}
        </span>
      </button>
    </li>
  );
}

function TrackedThingRow(props: { row: TrackedRow; active: boolean; onOpen: () => void }) {
  const { row, active } = props;
  const line = useRowLine(row);
  return (
    <button
      type="button"
      data-running-thread={standsFor(row)?.id}
      aria-current={active ? "page" : undefined}
      className={cn(rowClass(active), "flex gap-2 py-1.5 ps-9 pe-2")}
      onClick={props.onOpen}
    >
      <SubjectIcon row={row} className="mt-0.5" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn("truncate", row.unread && !active && "font-semibold")} dir="auto">
          {row.title}
        </span>
        {line === undefined ? null : (
          <span
            className={cn(
              "truncate text-xs",
              row.activity === "needs-you" ? ASKING.className : "text-sidebar-muted-foreground",
            )}
            dir="auto"
          >
            {line}
          </span>
        )}
      </span>
    </button>
  );
}

/** The one thread a thing's own row stands for. Its ring shows, unless the thing needs the person. */
const standsFor = ({ threads, activity }: TrackedRow) =>
  threads.length === 1 && activity !== "needs-you" ? threads[0] : undefined;

type Held = {
  readonly things: ReadonlySet<string>;
  readonly threads: ReadonlyMap<string, readonly ShownThread[]>;
};

/**
 * What stands under each project. While the pointer is over the list nothing leaves it, so no row
 * moves from under a click; what ended is marked as done and goes once the pointer is away.
 */
function useSteadyRows(projects: readonly ProjectRow[], steady: boolean) {
  const [held, setHeld] = useState<Held | null>(null);
  const things = new Set(projects.flatMap((project) => listedThings(project).map(({ id }) => id)));
  const threads = new Map<string, readonly ShownThread[]>();
  for (const row of projects.flatMap((project) => [project, ...project.tracked])) {
    const known = "tracked" in row || standsFor(row) === undefined ? row.threads : [];
    const before = steady ? (held?.threads.get(row.id) ?? []) : [];
    // A thing that keeps the rows of its threads keeps them all, the last one that runs too.
    const now: readonly ShownThread[] = before.length > 0 ? row.threads : known;
    const shown = [
      ...before.map(
        (one) => now.find(({ id }) => id === one.id) ?? { id: one.id, title: one.title },
      ),
      ...now.filter(({ id }) => !before.some((one) => one.id === id)),
    ];
    if (shown.length > 0) threads.set(row.id, shown);
  }
  if (steady) for (const id of held?.things ?? []) things.add(id);
  const next: Held | null = steady ? { things, threads } : null;
  if (JSON.stringify(flat(next)) !== JSON.stringify(flat(held))) setHeld(next);
  return { things, threads };
}
const flat = (held: Held | null) => held && [[...held.things], [...held.threads]];

function TeammateSection(props: {
  bot: ListedBot<EnvironmentThreadShell>;
  activeKey: string | null;
}) {
  const { bot } = props;
  const gt = useGT();
  const open = useOpenSubject();
  const openThread = useOpenThread();
  const openBotMenu = useBotMenu();
  const threadRef = refOf(bot.main);
  const projects = useTeammateProjects(threadRef)?.projects ?? [];
  const [hovered, setHovered] = useState(false);
  const rows = useSteadyRows(projects, hovered);
  const onScreen = subjectFromUrl(useSearch({ strict: false }) as Record<string, unknown>).subject;
  const isHere = scopedThreadKey(threadRef) === props.activeKey;
  const isActive = (subject?: string) => isHere && onScreen === subject;
  const threadRows = (subject: string, indent: string) =>
    rows.threads.get(subject)?.map((thread) => {
      const ref = scopeThreadRef(threadRef.environmentId, thread.id);
      return (
        <ThreadRow
          key={thread.id}
          thread={thread}
          indent={indent}
          active={scopedThreadKey(ref) === props.activeKey}
          onOpen={() => openThread(ref)}
        />
      );
    });
  return (
    <div onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}>
      <button
        type="button"
        aria-current={isActive() ? "page" : undefined}
        className={cn(rowClass(isActive()), "flex h-8 items-center gap-2 px-2")}
        onClick={() => open(threadRef)}
        onContextMenu={(event) => {
          event.preventDefault();
          openBotMenu(bot, { x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
        }}
        onKeyDown={openContextMenuFromKeyboard}
      >
        <TeammateMark group={bot.group} />
        <span className="min-w-0 flex-1 truncate" dir="auto">
          {bot.group.name}
        </span>
      </button>
      {projects.length === 0 ? null : (
        <>
          <h2 className="mt-2 flex h-8 items-center gap-2 px-2 text-xs font-medium text-sidebar-muted-foreground">
            <T>Projects</T>
            <span aria-hidden className="h-px flex-1 bg-sidebar-border/50" />
          </h2>
          <ul
            aria-label={gt({ context: "sidebar: the areas a teammate keeps track of" })`Projects`}
            className="flex flex-col gap-px"
          >
            {projects.map((project) => {
              const things = project.tracked.filter(({ id }) => rows.things.has(id));
              const isQuiet =
                things.length === 0 && !project.unread && project.activity === undefined;
              return (
                <li key={project.id} className="list-none">
                  <button
                    type="button"
                    aria-current={isActive(project.id) ? "page" : undefined}
                    className={cn(
                      rowClass(isActive(project.id)),
                      "flex h-8 items-center gap-2 px-2",
                    )}
                    onClick={() => open(threadRef, project.id)}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "flex size-4.5 shrink-0 items-center justify-center rounded-sm font-mono text-4xs font-bold",
                        isQuiet
                          ? "bg-sidebar-foreground/30 text-sidebar"
                          : "bg-sidebar-foreground/90 text-sidebar",
                      )}
                    >
                      {initials(project.title)}
                    </span>
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate",
                        isQuiet && !isActive(project.id) && "text-sidebar-muted-foreground",
                        project.unread && !isActive(project.id) && "font-semibold",
                      )}
                      dir="auto"
                    >
                      {project.title}
                    </span>
                  </button>
                  <ul className="flex flex-col gap-px empty:hidden">
                    {threadRows(project.id, "ps-9")}
                    {things.map((row) => (
                      <li key={row.id} className="list-none">
                        <TrackedThingRow
                          row={row}
                          active={isActive(row.id)}
                          onOpen={() => open(threadRef, row.id)}
                        />
                        <ul className="flex flex-col gap-px empty:hidden">
                          {threadRows(row.id, "ps-15")}
                        </ul>
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

const RUNS: ReadonlySet<ThreadListStatus> = new Set(["preparing", "working", "waiting"]);

/**
 * Threads that run, belong to no project and would show nowhere: what a working thread started by
 * itself or on another machine, and with the person's own threads folded away, those too.
 */
function UnlistedThreads(props: {
  bot: ListedBot<EnvironmentThreadShell>;
  ownOpen: boolean;
  activeKey: string | null;
}) {
  const threadRef = refOf(props.bot.main);
  const openThread = useOpenThread();
  const unfiled = useTeammateProjects(threadRef)?.unfiled ?? [];
  const shells = useAtomValue(environmentThreadShells.navigationThreadShellsAtom);
  const isListed = (id: string) =>
    props.ownOpen &&
    shells.some(
      (shell) =>
        shell.environmentId === threadRef.environmentId && shell.id === id && !isBotThread(shell),
    );
  const elsewhere = shells.filter(
    (shell) =>
      shell.environmentId !== threadRef.environmentId &&
      RUNS.has(resolveThreadListStatus(shell)) &&
      (isBotThread(shell) ? isTeammatesThread(shell.group) : !props.ownOpen),
  );
  const missing: readonly (ShownThread & { readonly environmentId: EnvironmentId })[] = [
    ...unfiled
      .filter(({ id }) => !isListed(id))
      .map((thread) => ({ ...thread, environmentId: threadRef.environmentId })),
    ...elsewhere.map((shell) => ({
      id: shell.id,
      title: shell.title,
      environmentId: shell.environmentId,
      state:
        resolveThreadListStatus(shell) === "waiting" ? ("waiting" as const) : ("working" as const),
    })),
  ];
  if (missing.length === 0) return null;
  return (
    <ul className="flex flex-col gap-px">
      {missing.map((thread) => {
        const ref = scopeThreadRef(thread.environmentId, thread.id);
        return (
          <ThreadRow
            key={scopedThreadKey(ref)}
            thread={thread}
            indent="ps-2"
            active={scopedThreadKey(ref) === props.activeKey}
            onOpen={() => openThread(ref)}
          />
        );
      })}
    </ul>
  );
}

export const shownTeammatesAtom = Atom.make(
  (get) =>
    new Set(
      get(environmentThreadShells.navigationThreadShellsAtom)
        .filter(
          ({ group, environmentId }) => isTeammate(group) && get(teammateViewAtom(environmentId)),
        )
        .map((shell) => scopedThreadKey(refOf(shell))),
    ),
);

/** The teammate, what it keeps track of, and whether the person's own threads show below. */
export function useSidebarTeammate(bots: readonly ListedBot<EnvironmentThreadShell>[]) {
  const active = useAtomValue(shownTeammatesAtom);
  const teammates = bots.filter(({ main }) => active.has(scopedThreadKey(refOf(main))));
  const [ownOpen, setOwnOpen] = useLocalStorage(OWN_OPEN_KEY, true, Schema.Boolean);
  return {
    teammates,
    /** Hides the person's own threads. Only a sidebar with a teammate has the switch. */
    ownHidden: teammates.length > 0 && !ownOpen,
    ownOpen,
    setOwnOpen,
  };
}

export function SidebarTeammate(props: {
  state: ReturnType<typeof useSidebarTeammate>;
  activeKey: string | null;
}) {
  const gt = useGT();
  const { teammates, ownOpen, setOwnOpen } = props.state;
  if (teammates.length === 0) return null;
  return (
    <section data-testid="sidebar-teammate" className="shrink-0 pt-1 pb-1">
      {teammates.map((bot) => (
        <TeammateSection key={bot.group.id} bot={bot} activeKey={props.activeKey} />
      ))}
      <div className="mt-3">
        <CollapsibleSectionHeader expanded={ownOpen} onClick={() => setOwnOpen(!ownOpen)}>
          {gt({
            context: "sidebar section: the user's own threads, below a teammate's projects",
          })`Your threads`}
        </CollapsibleSectionHeader>
        <UnlistedThreads bot={teammates[0]!} ownOpen={ownOpen} activeKey={props.activeKey} />
      </div>
    </section>
  );
}
