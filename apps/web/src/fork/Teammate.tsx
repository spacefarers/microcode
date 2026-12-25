import { relativeDurationLabel, shortWhen } from "./teammateTime";
import type { ProjectRow, ThreadGroup, TrackedRow } from "@t3tools/contracts";
import { chatOf, withoutChoices, writtenAt } from "@t3tools/shared/fork/botChat";
import { botHighlight } from "@t3tools/shared/fork/botHighlight";
import { initials } from "@t3tools/shared/fork/teammate";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { CircleIcon } from "lucide-react";
import { createContext, type ReactNode, use, useState } from "react";

import ChatMarkdown from "../components/ChatMarkdown";
import { TimelineHistoryDivider } from "../components/chat/MessagesTimeline";
import { TopStatusIcon } from "../components/sidebar/SidebarThreadRow";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../components/WorkspaceBreadcrumb";
import { useClientSettings } from "../hooks/useSettings";
import { cn } from "../lib/utils";
import { buildThreadRouteParams } from "../threadRoutes";
import { formatDayAwareTimestamp } from "../timestampFormat";
import type { ChatMessage } from "../types";
import {
  findRow,
  showEarlierAsks,
  type Teammate,
  type TeammateTimeline,
  useOpenSubject,
} from "./teammateState";
import { ThreadActivityRing } from "./ThreadActivityRing";
import { VoiceCallMenu } from "./VoiceCall";

/** The teammate's own mark: its icon, or the first letter of its name. */
export function TeammateMark({ group }: { group: ThreadGroup }) {
  const { icon } = group;
  const letter =
    icon?.kind === "monogram"
      ? icon.text
      : icon?.kind === "emoji"
        ? icon.emoji
        : initials(group.name).slice(0, 1);
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-4.5 shrink-0 items-center justify-center rounded-full font-mono text-3xs font-bold",
        icon?.kind !== "emoji" && "bg-foreground text-background",
      )}
    >
      {letter}
    </span>
  );
}

/** The colour of what waits on the person, as threads show it. */
export const ASKING = { className: "text-indigo-600 dark:text-indigo-300" };

/** What is on with a project or a tracked thing. What is done and seen is a faint circle. */
export function SubjectIcon({
  row,
  className,
}: {
  row: Pick<TrackedRow, "activity"> & Partial<Pick<TrackedRow, "unread" | "fresh">>;
  className?: string;
}) {
  const gt = useGT();
  const shown =
    row.activity === "needs-you"
      ? {
          label: gt({ context: "a tracked thing's row: it waits on the user" })`Needs you`,
          mark: <TopStatusIcon icon="input" />,
          ...ASKING,
        }
      : row.activity === "working"
        ? {
            label: gt({ context: "thread status" })`Working`,
            mark: <TopStatusIcon icon="working" />,
            className: "text-info-foreground",
          }
        : row.activity === "waiting"
          ? {
              label: gt({ context: "thread status" })`Waiting`,
              mark: <TopStatusIcon icon="waiting" />,
              className: "text-sidebar-foreground/85",
            }
          : row.unread || row.fresh
            ? {
                label: row.unread
                  ? gt({
                      context: "a tracked thing's row: it changed and the user has not seen it",
                    })`New`
                  : gt({ context: "a tracked thing's row" })`Done`,
                mark: <TopStatusIcon icon="done" />,
                className: "text-success-foreground",
              }
            : {
                label: gt({ context: "a tracked thing's row: nothing goes on" })`Quiet`,
                mark: <CircleIcon aria-hidden className="size-3.5 stroke-1" />,
                className: "text-muted-foreground/70",
              };
  return (
    <span
      className={cn("flex size-4 shrink-0 items-center justify-center", shown.className, className)}
    >
      {shown.mark}
      <span className="sr-only">{shown.label}</span>
    </span>
  );
}

/** The short state under a row's title: only what needs the person, is new or was lately. */
export function useRowLine(row: TrackedRow): string | undefined {
  const gt = useGT();
  if (row.activity === "needs-you")
    return (
      row.line ??
      gt({ context: "a tracked thing's row: it asked the user something" })`Asked you something`
    );
  return row.unread || row.activity === undefined ? row.line : undefined;
}

const crumbButton =
  "inline-flex min-w-0 max-w-full cursor-pointer items-center gap-2 rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** Where the person is: the teammate, or a project or tracked thing under it. */
export function TeammateHeader({ teammate }: { teammate: Teammate }) {
  const gt = useGT();
  const open = useOpenSubject();
  const { group, projects, subject, threadRef } = teammate;
  const found = findRow(projects, subject);
  const steps = found === null ? [] : [found.project, ...(found.thing ? [found.thing] : [])];
  const name = (
    <>
      <TeammateMark group={group} />
      <WorkspaceBreadcrumbText>{group.name}</WorkspaceBreadcrumbText>
    </>
  );
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 pr-24 sm:gap-3">
      <WorkspaceBreadcrumb
        ariaLabel={gt`Thread breadcrumb`}
        className="flex-1 overflow-clip [overflow-clip-margin:2px]"
      >
        <WorkspaceBreadcrumbItem current={steps.length === 0} className="shrink-0">
          {steps.length === 0 ? (
            <h2 className="inline-flex min-w-0 items-center gap-2">{name}</h2>
          ) : (
            <button type="button" className={crumbButton} onClick={() => open(threadRef)}>
              {name}
            </button>
          )}
        </WorkspaceBreadcrumbItem>
        {steps.map((step, index) => {
          const isLast = index === steps.length - 1;
          return (
            <Crumb key={step.id} isLast={isLast}>
              {isLast ? (
                <h2 className="min-w-0" dir="auto">
                  <WorkspaceBreadcrumbText>{step.title}</WorkspaceBreadcrumbText>
                </h2>
              ) : (
                <button
                  type="button"
                  className={crumbButton}
                  onClick={() => open(threadRef, step.id)}
                >
                  <WorkspaceBreadcrumbText>{step.title}</WorkspaceBreadcrumbText>
                </button>
              )}
            </Crumb>
          );
        })}
      </WorkspaceBreadcrumb>
      <VoiceCallMenu environmentId={threadRef.environmentId} />
    </div>
  );
}

const Crumb = (props: { isLast: boolean; children: ReactNode }) => (
  <>
    <WorkspaceBreadcrumbSeparator>
      <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
    </WorkspaceBreadcrumbSeparator>
    <WorkspaceBreadcrumbItem current={props.isLast} className="shrink">
      {props.children}
    </WorkspaceBreadcrumbItem>
  </>
);

/** What the composer invites to on a page, or null for its usual words. */
export function useSubjectPlaceholder(teammate: Teammate | null): string | null {
  const gt = useGT();
  const found = teammate === null ? null : findRow(teammate.projects, teammate.subject);
  if (found === null) return null;
  return gt`Ask about ${{ subject: (found.thing ?? found.project).title }}, or anything`;
}

type Chat = {
  readonly timeline: TeammateTimeline;
  /** What still goes on, by the message it shows under. */
  readonly work: ReadonlyMap<string, "working" | "waiting">;
  /** How long after its ask an answer came, for those that came late. */
  readonly later: ReadonlyMap<string, number>;
  readonly asking: ReadonlySet<string>;
  readonly answer: ((text: string) => Promise<void>) | undefined;
};
const TeammateContext = createContext<Chat | null>(null);
export const useInTeammateChat = () => use(TeammateContext) !== null;

/** An answer that came at least this long after its ask says so. */
const LATE_MS = 3_600_000;

export function TeammateProvider(props: {
  timeline: TeammateTimeline | null;
  answer: Chat["answer"];
  children: ReactNode;
}) {
  const { timeline } = props;
  if (timeline === null) return props.children;
  const newest = new Map<string, string>();
  const asked = new Map<string, number>();
  const later = new Map<string, number>();
  for (const row of timeline.rows) {
    const { item } = row;
    if (!("messageId" in item)) continue;
    const ask = chatOf(item)?.replyTo ?? item.messageId;
    newest.set(ask, item.messageId);
    if (ask === item.messageId) asked.set(ask, writtenAt(row));
    const waited = writtenAt(row) - (asked.get(ask) ?? Number.POSITIVE_INFINITY);
    if (waited >= LATE_MS) later.set(item.messageId, waited);
  }
  const work = new Map(
    (timeline.page?.work ?? []).map(({ ask, state }) => [newest.get(ask) ?? ask, state] as const),
  );
  const known = new Set(
    timeline.page?.rows.map(({ item }) => ("messageId" in item ? item.messageId : "")),
  );
  // The teammate reads it now, as far as this app knows.
  for (const { item } of timeline.rows)
    if (item.type === "user_message" && !known.has(item.messageId))
      work.set(item.messageId, "working");
  for (const { id } of timeline.sending) work.set(id, "working");
  return (
    <TeammateContext
      value={{
        timeline,
        work,
        later,
        asking: new Set(timeline.page?.asking),
        answer: props.answer,
      }}
    >
      {props.children}
    </TeammateContext>
  );
}

/** The words of an answer without its label, and without the choices that stand under it. */
export function useTeammateText(message: ChatMessage, text: string): string | null {
  const chat = use(TeammateContext);
  if (chat === null || message.role !== "assistant") return null;
  const words = withoutChoices(botHighlight(text)?.body ?? text, message.chat?.choices);
  // The sidebar and the page say that it asks, so the label a thread ends its answer with is noise.
  // Nor is the word it ends its turns with meant for anybody.
  return words
    .replace(/\s*[`*_]*\(done\)[`*_.]*\s*$/i, "")
    .replace(/(^|\n[ \t]*\n)[ \t]*(?:\*\*|__)?Question:(?:\*\*|__)?[ \t]*/g, "$1");
}

/** Stands above the first answer that was new when the page was opened. */
export function NewAnswerMark({ message }: { message: ChatMessage }) {
  const gt = useGT();
  const chat = use(TeammateContext);
  if (chat === null || chat.timeline.teammate.subject === undefined) return null;
  if (chat.timeline.newFrom !== message.id) return null;
  const late = chat.later.get(message.id);
  return (
    <div className="mb-2 flex items-center gap-3 text-xs text-primary">
      <span className="shrink-0">
        {late === undefined
          ? gt({ context: "above an answer the user has not seen" })`New`
          : gt`New · ${{ time: relativeDurationLabel(gt, late) }}`}
      </span>
      <span aria-hidden className="h-px flex-1 bg-primary/35" />
    </div>
  );
}

/** The answers an open question offers. Anything else is typed, as always. */
export function TeammateChoices({ message }: { message: ChatMessage }) {
  const chat = use(TeammateContext);
  const [sending, setSending] = useState(false);
  const choices = message.chat?.choices;
  if (chat === null || choices === undefined || !chat.asking.has(message.id)) return null;
  const { answer } = chat;
  return (
    <ol className="mt-2 flex flex-col items-start gap-0.5 ps-3">
      {choices.map((choice, index) => (
        <li key={choice} className="list-none">
          <button
            type="button"
            disabled={sending || answer === undefined}
            className="flex cursor-pointer items-center gap-2.5 rounded-md px-1.5 py-1 text-left hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-60"
            onClick={() => {
              setSending(true);
              void answer?.(choice).catch(() => setSending(false));
            }}
          >
            <span
              aria-hidden
              className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded border border-border bg-card px-1 text-xs text-muted-foreground"
            >
              {index + 1}
            </span>
            {choice}
          </button>
        </li>
      ))}
    </ol>
  );
}

/** What an answer is about, when it came and whether more is on its way. */
export function TeammateFooter(props: {
  message: ChatMessage;
  end?: boolean;
  children?: ReactNode;
}) {
  const chat = use(TeammateContext);
  const gt = useGT();
  const m = useMessages();
  const open = useOpenSubject();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { message } = props;
  if (chat === null) return null;
  const { projects, subject, threadRef } = chat.timeline.teammate;
  const work = chat.work.get(message.id);
  if (props.end) {
    if (work === undefined) return null;
    return (
      <div className="flex justify-end pe-1 text-info-foreground">
        <ThreadActivityRing state={work} className="size-3.5" />
        <span className="sr-only">{gt({ context: "thread status" })`Working`}</span>
      </div>
    );
  }
  const filed = findRow(projects, message.chat?.about);
  const here = findRow(projects, subject);
  // A page says only what is filed elsewhere.
  const label =
    filed === null
      ? null
      : here === null || here.project.id !== filed.project.id
        ? filed.project
        : here.thing !== undefined && filed.thing !== undefined && filed.thing.id !== here.thing.id
          ? filed.thing
          : null;
  const late =
    chat.timeline.newFrom === message.id && subject !== undefined
      ? undefined
      : chat.later.get(message.id);
  const parts = [
    work === undefined ? null : (
      <span
        key="work"
        className={cn(
          "inline-flex items-center gap-1.5",
          work === "working" ? "text-info-foreground" : "text-muted-foreground",
        )}
      >
        <ThreadActivityRing state={work} className="size-3.5" />
        {work === "working"
          ? gt({ context: "thread status" })`Working`
          : gt({ context: "thread status" })`Waiting`}
      </span>
    ),
    label === null ? null : (
      <button
        key="about"
        type="button"
        className="min-w-0 cursor-pointer truncate rounded-sm border-b border-border text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        dir="auto"
        onClick={() => open(threadRef, label.id)}
      >
        {label.title}
      </button>
    ),
    <span key="time" className="shrink-0 tabular-nums">
      {formatDayAwareTimestamp(message.createdAt, timestampFormat, undefined, undefined, m)}
    </span>,
    late === undefined ? null : (
      <span key="late" className="shrink-0 text-primary">
        {relativeDurationLabel(gt, late)}
      </span>
    ),
  ].filter((part) => part !== null);
  return (
    <div className="mt-1.5 flex min-h-6 max-w-full items-center gap-2 text-xs text-muted-foreground/80">
      {parts.map((part, index) => (
        <span key={part.key} className="contents">
          {index === 0 ? null : <span aria-hidden>·</span>}
          {part}
        </span>
      ))}
      {props.children}
    </div>
  );
}

const Heading = ({ children }: { children: ReactNode }) => (
  <h2 className="mt-6 mb-2 text-xs font-medium text-muted-foreground">{children}</h2>
);

function TrackedThing({ row, onOpen }: { row: TrackedRow; onOpen: () => void }) {
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return (
    <li className="list-none">
      <button
        type="button"
        className="-mx-3 grid w-[calc(100%+1.5rem)] cursor-pointer grid-cols-[1rem_minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 rounded-lg px-3 py-2.5 text-left hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-ring"
        onClick={onOpen}
      >
        <SubjectIcon row={row} className="mt-0.5" />
        <span className="truncate text-sm font-medium" dir="auto">
          {row.title}
        </span>
        <span className="text-xs tabular-nums text-muted-foreground">
          {shortWhen(row.at, timestampFormat)}
        </span>
        {(row.state ?? row.line) ? (
          <span
            className="col-span-2 col-start-2 truncate text-sm text-muted-foreground"
            dir="auto"
          >
            {row.state ?? row.line}
          </span>
        ) : null}
      </button>
    </li>
  );
}

/** What needs the person, then what is new or lately changed, then the rest, each by latest news. */
const byInterest = (rows: readonly TrackedRow[]) => {
  const rank = (row: TrackedRow) =>
    row.activity === "needs-you" ? 0 : row.unread ? 1 : row.fresh ? 2 : 3;
  return rows.toSorted((a, b) => rank(a) - rank(b) || b.at.localeCompare(a.at));
};

/** What stands above the asks of a page: where the project or thing stands, and what is in it. */
function PageHeader({ timeline }: { timeline: TeammateTimeline }) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const open = useOpenSubject();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { page, teammate } = timeline;
  const { projects, threadRef } = teammate;
  const found = findRow(projects, page?.subject?.id);
  if (page === null) return null;
  const { subject } = page;
  if (subject === null)
    return (
      <p className="py-6 text-sm text-muted-foreground">
        <T>This is no longer here.</T>
      </p>
    );
  const at = (iso: string) =>
    formatDayAwareTimestamp(iso, timestampFormat, undefined, undefined, m);
  const project: ProjectRow | undefined = found?.thing === undefined ? found?.project : undefined;
  const updatedAt = (project?.tracked ?? []).reduce(
    (latest, { at: changed }) => (changed > latest ? changed : latest),
    subject.updatedAt,
  );
  const filedHere = new Set(project?.threads.map(({ id }) => id));
  // A project's page lists the threads of its things on theirs.
  const threads =
    subject.projectId === undefined
      ? page.threads.filter(({ id }) => filedHere.has(id))
      : page.threads;
  return (
    <section className="pb-1">
      <h1 className="text-xl font-semibold text-foreground" dir="auto">
        {subject.title}
      </h1>
      <p className="mt-1 text-xs text-muted-foreground">
        {page.project === null ? (
          gt`${{ name: teammate.group.name }} keeps this up to date · ${{ time: at(updatedAt) }}`
        ) : (
          <>
            <button
              type="button"
              className="cursor-pointer rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => open(threadRef, page.project!.id)}
            >
              {page.project.title}
            </button>{" "}
            {gt`· updated ${{ time: at(updatedAt) }}`}
          </>
        )}
      </p>
      {subject.state ? (
        <div className="mt-3">
          <ChatMarkdown text={subject.state} cwd={undefined} threadRef={threadRef} />
        </div>
      ) : null}
      {project !== undefined && project.tracked.length > 0 ? (
        <>
          <Heading>
            {gt({ context: "heading over the things kept track of in a project" })`Tracked`}
          </Heading>
          <ul className="flex flex-col">
            {byInterest(project.tracked).map((row) => (
              <TrackedThing key={row.id} row={row} onOpen={() => open(threadRef, row.id)} />
            ))}
          </ul>
        </>
      ) : null}
      {subject.projectId !== undefined && subject.changes.length > 0 ? (
        <>
          <Heading>
            <T>What changed</T>
          </Heading>
          <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-5 gap-y-1.5 text-sm">
            {subject.changes
              .slice(-CHANGES_SHOWN)
              .toReversed()
              .map(({ at: changed, text }) => (
                <div key={`${changed} ${text}`} className="contents">
                  <dt className="pt-px font-mono text-xs text-muted-foreground tabular-nums">
                    {shortWhen(changed, timestampFormat)}
                  </dt>
                  <dd dir="auto">{text}</dd>
                </div>
              ))}
          </dl>
        </>
      ) : null}
      {threads.length > 0 ? (
        <>
          <Heading>{gt({
            context: "heading over the threads that work on a thing",
          })`Work`}</Heading>
          <ul className="flex flex-col">
            {threads.map((thread) => (
              <li key={thread.id} className="list-none">
                <button
                  type="button"
                  className="-mx-3 flex w-[calc(100%+1.5rem)] cursor-pointer items-center gap-2.5 rounded-lg px-3 py-1.5 text-left text-sm hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() =>
                    void navigate({
                      to: "/$environmentId/$threadId",
                      params: buildThreadRouteParams({
                        environmentId: threadRef.environmentId,
                        threadId: thread.id,
                      }),
                    })
                  }
                >
                  <SubjectIcon
                    row={thread.state === undefined ? { fresh: true } : { activity: thread.state }}
                  />
                  <span className="min-w-0 flex-1 truncate" dir="auto">
                    {thread.title}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {gt({ context: "at the end of a row that opens a thread" })`thread ›`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {timeline.rows.length > 0 ? (
        <Heading>
          <T>Your asks</T>
        </Heading>
      ) : null}
    </section>
  );
}

const CHANGES_SHOWN = 8;

/** Everything above the first ask in a timeline of the teammate. */
export function TeammateListHeader({ timeline }: { timeline: TeammateTimeline }) {
  const gt = useGT();
  const { earlier, teammate, viewKey } = timeline;
  const isPage = teammate.subject !== undefined;
  if (!isPage && earlier === 0) return null;
  return (
    <div className="messages-timeline-row-frame">
      <div className="chat-content-lane px-1">
        {isPage ? <PageHeader timeline={timeline} /> : null}
        {earlier > 0 ? (
          <div className="py-2">
            <TimelineHistoryDivider disabled={false} onClick={() => showEarlierAsks(viewKey)}>
              {gt`Show earlier`}
            </TimelineHistoryDivider>
          </div>
        ) : null}
      </div>
    </div>
  );
}
