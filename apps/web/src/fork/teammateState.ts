import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type MessageId,
  type OrchestrationV2ProjectedTurnItem,
  type ProjectRow,
  type ScopedThreadRef,
  type TeammatePage,
  type TeammateProjects,
  type ThreadGroup,
  type TrackedRow,
  WS_METHODS,
} from "@t3tools/contracts";
import { chatOf, isWrittenToBot, writtenAt } from "@t3tools/shared/fork/botChat";
import { isTeammate } from "@t3tools/shared/fork/teammate";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import { create } from "zustand";

import {
  readTimelinePosition,
  rememberTimelinePosition,
} from "../components/chat/timelineScrollAnchoring";
import { connectionAtomRuntime } from "../connection/runtime";
import { getDocumentActivity, subscribeDocumentActivity } from "../lib/documentActivity";
import { useOwnerWindow } from "../lib/ownerWindow";
import { useQuietThreadShellSelector } from "../state/entities";
import { environmentQueryDataAtom, useEnvironmentQueryData } from "../state/query";
import { useEnvironmentScope } from "../state/session";
import { environmentThreadShells } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";
import type { ChatMessage } from "../types";
import { supportsTeammate, teammateViewAtom, useTeammateView } from "./teammateMode";
import { useActivityShown } from "./botActivity";

export const projectsLive = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "web:teammate:projects",
  tag: WS_METHODS.teammateProjects,
});
const pageLive = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "web:teammate:page",
  tag: WS_METHODS.teammatePage,
});
const markSeen = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "web:teammate:seen",
  tag: WS_METHODS.teammateSeen,
});

type Rows = ReadonlyArray<OrchestrationV2ProjectedTurnItem>;

/** What the route may name of a teammate's thread: the project or tracked thing on screen. */
export type SubjectSearch = {
  readonly subject?: string | undefined;
  /** The message to open it at, when a notification leads there. */
  readonly at?: string | undefined;
};
const named = (value: unknown) => typeof value === "string" && value !== "";
export const subjectFromUrl = (search: Record<string, unknown>): SubjectSearch => ({
  ...(named(search.subject) ? { subject: search.subject as string } : {}),
  ...(named(search.at) ? { at: search.at as string } : {}),
});

const useRouteSearch = () =>
  subjectFromUrl(useSearch({ strict: false }) as Record<string, unknown>);
const useSubjectOnScreen = (): string | undefined => useRouteSearch().subject;

/** Opens a page of the teammate, or with no subject its whole conversation. */
export function useOpenSubject() {
  const navigate = useNavigate();
  return (ref: ScopedThreadRef, subject?: string) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(ref),
      search: subject === undefined ? {} : { subject },
    });
}

export function useOpenThread() {
  const navigate = useNavigate();
  return (ref: ScopedThreadRef) =>
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
}

/** What the sidebar shows of a teammate, or null while it is not known. */
export const useTeammateProjects = (ref: ScopedThreadRef | null): TeammateProjects | null =>
  useEnvironmentQueryData(
    ref === null
      ? null
      : projectsLive({ environmentId: ref.environmentId, input: { threadId: ref.threadId } }),
  );

/** Threads that run and stand under a project, so no other list shows them meanwhile. */
export const filedRunningAtom = Atom.make((get): ReadonlySet<string> => {
  const filed = new Set<string>();
  for (const { environmentId, id: threadId, group } of get(
    environmentThreadShells.visibleThreadShellsAtom,
  )) {
    if (!isTeammate(group) || !get(teammateViewAtom(environmentId))) continue;
    const known = get(
      environmentQueryDataAtom(projectsLive({ environmentId, input: { threadId } })),
    );
    for (const project of known?.projects ?? [])
      for (const { threads } of [project, ...project.tracked])
        for (const { id } of threads) filed.add(scopedThreadKey(scopeThreadRef(environmentId, id)));
  }
  return filed;
});

export type Teammate = {
  readonly threadRef: ScopedThreadRef;
  readonly group: ThreadGroup;
  /** The project or thing on screen, or undefined for the whole conversation. */
  readonly subject: string | undefined;
  readonly projects: readonly ProjectRow[];
};

/** The teammate a view shows, or null for any other thread and for the work behind its messages. */
export function useTeammate(ref: ScopedThreadRef | null): Teammate | null {
  const found = useQuietThreadShellSelector(ref, (shell) =>
    shell !== null && isTeammate(shell.group) ? shell.group : null,
  );
  const activity = useActivityShown(({ keys }) => ref !== null && keys.has(scopedThreadKey(ref)));
  const subject = useSubjectOnScreen();
  const enabled = useTeammateView(ref?.environmentId ?? null);
  const group = activity || !enabled ? null : (found ?? null);
  const projects = useTeammateProjects(group === null ? null : ref);
  if (ref === null || group === null || projects === null) return null;
  return { threadRef: ref, group, subject, projects: projects.projects };
}

/** A project or a tracked thing by its id, with the project it is in. */
export function findRow(
  projects: readonly ProjectRow[],
  id: string | undefined,
): { readonly project: ProjectRow; readonly thing?: TrackedRow } | null {
  if (id === undefined) return null;
  for (const project of projects) {
    if (project.id === id) return { project };
    const thing = project.tracked.find((row) => row.id === id);
    if (thing !== undefined) return { project, thing };
  }
  return null;
}

/** What the composer adds to a message written on a page. */
export function useTypedIn(ref: ScopedThreadRef | null) {
  const subject = useSubjectOnScreen();
  const teammate = useTeammate(ref);
  return teammate && findRow(teammate.projects, subject) ? { chat: { typedIn: subject } } : {};
}

const off = Atom.make(false);
const ASKS_FIRST = 30;
/** A page begins with where things stand, so only the latest asks follow until more are wanted. */
const ASKS_ON_PAGE = 6;
const ASKS_MORE = 100;
const useAsks = create<{ readonly byView: Readonly<Record<string, number>> }>(() => ({
  byView: {},
}));
export const showEarlierAsks = (view: string) =>
  useAsks.setState(({ byView }) => ({
    byView: { ...byView, [view]: (byView[view] ?? 0) + ASKS_MORE },
  }));

const messageOf = ({ item }: Rows[number]) => ("messageId" in item ? item.messageId : null);

/** The ask an answer stands under, so a page opens where its context is. */
const rowToOpenAt = (rows: Rows, messageId: MessageId | undefined) => {
  if (messageId === undefined) return undefined;
  const at = rows.findIndex((row) => messageOf(row) === messageId);
  if (at === -1) return undefined;
  const ask = chatOf(rows[at]!.item)?.replyTo;
  return ask !== undefined && rows.some((row) => messageOf(row) === ask) ? ask : messageId;
};

export type TeammateTimeline = {
  readonly teammate: Teammate;
  readonly page: TeammatePage | null;
  readonly rows: Rows;
  readonly sending: readonly ChatMessage[];
  /** Names the list, which remembers where each page was scrolled to. */
  readonly viewKey: string;
  readonly earlier: number;
  /** The first answer that was new when the page was opened. */
  readonly newFrom: MessageId | null;
};

/** What the timeline shows of a teammate: each ask with its answers, on the page or in all. */
export function useTeammateTimeline(
  ref: ScopedThreadRef | null,
  loaded: Rows,
  sending: readonly ChatMessage[],
): TeammateTimeline | null {
  const teammate = useTeammate(ref);
  const { at } = useRouteSearch();
  const view =
    teammate === null
      ? ""
      : `${scopedThreadKey(teammate.threadRef)}#${teammate.subject ?? "conversation"}${at === undefined ? "" : `@${at}`}`;
  const asks = useAsks(
    ({ byView }) => byView[view] ?? (teammate?.subject === undefined ? ASKS_FIRST : ASKS_ON_PAGE),
  );
  const live = useEnvironmentQueryData(
    teammate === null
      ? null
      : pageLive({
          environmentId: teammate.threadRef.environmentId,
          input: {
            threadId: teammate.threadRef.threadId,
            asks,
            ...(teammate.subject === undefined ? {} : { subject: teammate.subject }),
          },
        }),
  );
  // More asks are another subscription, which must not empty the page meanwhile.
  const [kept, setKept] = useState<{ readonly view: string; readonly page: TeammatePage } | null>(
    null,
  );
  if (live !== null && (kept?.view !== view || kept.page !== live)) setKept({ view, page: live });
  const page = live ?? (kept?.view === view ? kept.page : null);
  const [opened, setOpened] = useState<{
    readonly view: string;
    readonly newFrom: MessageId | null;
  } | null>(null);
  const isOpened = opened !== null && opened.view === view;
  if (page !== null && !isOpened) {
    const target = rowToOpenAt(
      page.rows,
      (at as MessageId | undefined) ?? page.asking[0] ?? page.unread[0],
    );
    // The conversation opens at its end; a page at what needs the person or is new, or at its top.
    if (
      (teammate?.subject !== undefined || at !== undefined) &&
      (target !== undefined || readTimelinePosition(view) === undefined)
    )
      rememberTimelinePosition(
        view,
        {
          rowId: target ?? "top",
          offsetWithinRow: -OPENED_BELOW_TOP,
          scrollOffset: 0,
          atEnd: false,
        },
        false,
      );
    setOpened({ view, newFrom: page.unread[0] ?? null });
  }
  if (teammate === null || page === null) return null;
  const shown = new Set(page.rows.map(messageOf));
  const inPage = ({ item }: Rows[number]) =>
    teammate.subject === undefined || chatOf(item)?.typedIn === teammate.subject;
  const last = page.rows.at(-1);
  // Sent a moment ago, and not in what the server gave yet.
  const newer = loaded.filter(
    (row) =>
      isWrittenToBot(row.item) &&
      row.item.type === "user_message" &&
      row.item.createdBy === "user" &&
      !shown.has(messageOf(row)) &&
      inPage(row) &&
      (last === undefined || writtenAt(row) > writtenAt(last)) &&
      row.item.status !== "cancelled",
  );
  return {
    teammate,
    page,
    rows: [...page.rows, ...newer],
    sending: sending.filter(
      ({ chat }) => teammate.subject === undefined || chat?.typedIn === teammate.subject,
    ),
    viewKey: isOpened ? view : `${view}#opening`,
    earlier: page.earlier,
    newFrom: isOpened ? opened.newFrom : null,
  };
}

/** Room above the message a page opens at, for what stands before it. */
const OPENED_BELOW_TOP = 76;

/** Tells the server what of the news is on screen, once somebody looks. */
export function useMarkSeen(
  timeline: TeammateTimeline | null,
  isAtEnd: boolean,
  threadRef: ScopedThreadRef | null,
  rows: Rows,
) {
  const view = useOwnerWindow();
  const viewed = useSyncExternalStore(
    (listener) => subscribeDocumentActivity(listener, view),
    () => {
      const { visible, focused } = getDocumentActivity(view);
      return visible && focused;
    },
  );
  // The same answer can be read in the flat conversation, even with the projects closed.
  const classic = useQuietThreadShellSelector(
    threadRef,
    (shell) => shell !== null && isTeammate(shell.group),
  );
  const supported = useAtomValue(
    threadRef === null ? off : supportsTeammate(threadRef.environmentId),
  );
  const ref = timeline?.teammate.threadRef ?? (classic && supported ? threadRef : null);
  const news = useTeammateProjects(timeline === null ? ref : null)?.news;
  const canOperate = useEnvironmentScope(ref?.environmentId ?? null, AuthOrchestrationOperateScope);
  const seen = useAtomCommand(markSeen, { reportFailure: false });
  const page = timeline?.page ?? null;
  const subject = timeline?.teammate.subject;
  // In the whole conversation only the last exchange is surely on screen: anything else that is new
  // stands further up, and its row in the sidebar leads there.
  const lastAsk =
    page === null ? -1 : page.rows.findLastIndex(({ item }) => item.type === "user_message");
  const inSight =
    page === null
      ? isAtEnd
        ? (news ?? []).flatMap(({ id, kind }) =>
            kind === "answer" && rows.some((row) => messageOf(row) === id) ? [id] : [],
          )
        : []
      : subject !== undefined
        ? page.unread
        : isAtEnd
          ? page.unread.filter(
              (id) => page.rows.findIndex((row) => messageOf(row) === id) > lastAsk,
            )
          : [];
  const { newsAt, seenAt } = page?.subject ?? {};
  const isNews = newsAt !== undefined && (seenAt === undefined || newsAt > seenAt);
  const due =
    ref !== null && canOperate && viewed && (inSight.length > 0 || isNews)
      ? `${subject ?? ""} ${newsAt ?? ""} ${inSight.join(" ")}`
      : null;
  const mark = useEffectEvent(() => {
    if (ref === null) return;
    void seen({
      environmentId: ref.environmentId,
      input: {
        threadId: ref.threadId,
        messages: inSight,
        ...(subject === undefined ? {} : { subject }),
      },
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the server which news is on screen
  useEffect(() => {
    if (due !== null) mark();
  }, [due]);
}
