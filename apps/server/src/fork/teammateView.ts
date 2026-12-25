import {
  type BotChatFields,
  isProviderNativeSubagentThread,
  type MessageId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItem,
  type ProjectRow,
  type RunId,
  type RunningThread,
  type Subject,
  type SubjectActivity,
  TeammateError,
  type TeammatePage,
  type TeammatePageInput,
  type TeammateNews,
  type TeammateProjects,
  type ThreadId,
  type TrackedRow,
} from "@t3tools/contracts";
import { botChat, isSilent, withoutChoices } from "@t3tools/shared/fork/botChat";
import {
  asksQuestion,
  botHighlight,
  plainLine,
  questionLine,
} from "@t3tools/shared/fork/botHighlight";
import {
  current,
  exchanges,
  isTeammate,
  type Said as Placed,
  scopeOf,
} from "@t3tools/shared/fork/teammate";
import { openBotQuestions } from "@t3tools/shared/fork/threadBots";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { projectTurnItemForWire } from "../orchestration-v2/WireProjection.ts";
import { answerPlace } from "./botChatPlaces.ts";
import { type Subjects, SubjectStore } from "./subjects.ts";
import { threadsWaitingToWake } from "./threadWakes.ts";

const ACTIVE: ReadonlyArray<OrchestrationV2Run["status"]> = [
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
];
/** How long a thing that changed stays in the sidebar after the person has seen it. */
const FRESH_MS = 12 * 3_600_000;

/** How long an answer nobody looked at is news, and how much of its words that takes. */
const NEWS_MS = 48 * 3_600_000;
const NEWS_READ = 2_000;

/** A message of a teammate's conversation that people read, with the start of its words. */
export type Said = Placed & {
  readonly id: MessageId;
  readonly role: "user" | "assistant";
  readonly runId: RunId | null;
  readonly text: string;
  readonly from?: ThreadId | undefined;
  readonly choices?: readonly string[] | undefined;
  /** It only says that work began, or is old. */
  readonly read: boolean;
};

/** What people read of a conversation, oldest first. What the bot wrote and sent to nobody is none. */
export const readSaid = Effect.fn("Teammate.readSaid")(function* (
  sql: SqlClient.SqlClient,
  threadId: ThreadId,
  textRead = 0,
) {
  const rows = yield* sql<{
    readonly id: MessageId;
    readonly type: "user_message" | "assistant_message";
    readonly runId: RunId | null;
    readonly text: string | null;
    readonly at: string;
    readonly chat: string | null;
    readonly quiet: number;
  }>`
    SELECT
      json_extract(payload_json, '$.messageId') AS "id",
      type AS "type",
      run_id AS "runId",
      substr(COALESCE(json_extract(payload_json, '$.chat.shown'), json_extract(payload_json, '$.text')), 1, ${Math.max(textRead, 12)}) AS "text",
      COALESCE(json_extract(payload_json, '$.startedAt'), updated_at) AS "at",
      json_extract(payload_json, '$.chat') AS "chat",
      type = 'user_message' AND json_extract(payload_json, '$.chat.mirrored') IS NOT 1 AND (
        json_extract(payload_json, '$.creationSource') = 'server'
        OR json_extract(payload_json, '$.createdBy') = 'agent'
        OR json_extract(payload_json, '$.scheduledTaskId') IS NOT NULL
        OR json_extract(payload_json, '$.idleCompaction') IS NOT NULL
        OR status = 'cancelled'
        OR lower(ltrim(json_extract(payload_json, '$.text'))) LIKE '/compact%'
      ) AS "quiet"
    FROM orchestration_v2_projection_turn_items
    WHERE thread_id = ${threadId} AND type IN ('user_message', 'assistant_message')
    ORDER BY ordinal, turn_item_id
  `;
  /** Turns in which the teammate spoke to the person itself. */
  const spoke = new Set(
    rows.flatMap(({ runId, chat: json }) => {
      const chat = json === null ? {} : (JSON.parse(json) as BotChatFields);
      return runId !== null && chat.sent === true && chat.from === undefined ? [runId] : [];
    }),
  );
  return rows.flatMap(({ id, type, runId, text, at, chat: json, quiet }): Said[] => {
    const chat = json === null ? {} : (JSON.parse(json) as BotChatFields);
    if (quiet === 1 || chat.deletedAt !== undefined || chat.copyOf !== undefined) return [];
    const role = type === "user_message" ? "user" : "assistant";
    // Words the bot did not send are given their place once its turn ends.
    if (role === "assistant" && !chat.sent && !chat.mirrored && chat.replyTo === undefined)
      return [];
    if (role === "assistant" && isSilent(text ?? "")) return [];
    // What it wrote beside that only sums it up, unless it asks something.
    if (
      role === "assistant" &&
      !chat.sent &&
      !chat.mirrored &&
      runId !== null &&
      spoke.has(runId) &&
      !(textRead > 0 && asksQuestion(text ?? ""))
    )
      return [];
    return [
      {
        id,
        role,
        runId,
        text: text ?? "",
        at,
        under: chat.replyTo,
        about: chat.about,
        typedIn: chat.typedIn,
        from: chat.from,
        choices: chat.choices,
        read: chat.read === true,
      },
    ];
  });
});

type Projections = ProjectionStore.ProjectionStoreV2Shape;

type Working = {
  readonly thread: OrchestrationV2ThreadShell;
  readonly state: "working" | "waiting";
  /** What it is about, or null when nobody can tell. */
  readonly about: string | null;
  /** The message that asked for it. */
  readonly ask: MessageId | null;
};

/** How many launches a thread may be away from the one that says what it is about. */
const LAUNCHES_MAX = 8;

/**
 * Which thread is about what. A thread is about the work it was given last; one that another thread
 * started is about what that one is about, unless somebody filed it otherwise.
 */
const readFiling = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  store: SubjectStore["Service"],
  bot: string,
  shells: ReadonlyMap<ThreadId, OrchestrationV2ThreadShell>,
) {
  const given = new Map((yield* store.handOffs(bot)).map((work) => [work.threadId, work]));
  const filed = yield* store.filedThreads(bot);
  const launched = yield* sql<{ readonly id: ThreadId; readonly by: ThreadId | null }>`
    SELECT message.thread_id AS "id",
      json_extract(message.payload_json, '$.senderThreadId') AS "by",
      MIN(message.created_at)
    FROM orchestration_v2_projection_messages AS message
    JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = message.thread_id
    WHERE message.role = 'user'
      AND json_extract(thread.payload_json, '$.group.id') = ${bot}
      AND json_extract(thread.payload_json, '$.group.launched') = 1
    GROUP BY message.thread_id
  `;
  const launchers = new Map(launched.map(({ id, by }) => [id, by]));
  const aboutOf = (id: ThreadId, steps = 0): string | null => {
    if (filed.has(id)) return filed.get(id)!;
    const work = given.get(id);
    if (work !== undefined) return work.about;
    const by = shells.get(id)?.lineage.parentThreadId ?? launchers.get(id) ?? null;
    return by === null || steps >= LAUNCHES_MAX ? null : aboutOf(by, steps + 1);
  };
  return { aboutOf, given, isAsked: (id: ThreadId) => filed.has(id) || given.has(id) };
});

/** Every thread people see as one: no subagent inside a turn, side chat or step of a workflow. */
const isThread = (shell: OrchestrationV2ThreadShell) =>
  !isProviderNativeSubagentThread(shell) &&
  shell.lineage.sideChat !== true &&
  shell.lineage.workflowStep !== true;

/** What runs or waits now, on the whole server, and what each of it is about. */
const workOf = Effect.fn("Teammate.work")(function* (
  projections: Projections,
  sql: SqlClient.SqlClient,
  store: SubjectStore["Service"],
  bot: string,
) {
  const { threads } = yield* projections.getShellSnapshot({ location: "active" });
  const shells = new Map(threads.map((thread) => [thread.id, thread]));
  const asleep = yield* threadsWaitingToWake(sql);
  const filing = yield* readFiling(sql, store, bot, shells);
  const byAge = threads.toSorted(
    (a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt),
  );
  const work = byAge.flatMap((thread): Working[] => {
    // Another teammate lists its own.
    const isElsewhere = thread.group?.bot === true && thread.group.id !== bot;
    if (thread.archivedAt !== null || isElsewhere || isTeammate(thread.group) || !isThread(thread))
      return [];
    const state =
      thread.activeRunId !== null
        ? "working"
        : (thread.pendingBackgroundTasks?.length ?? 0) > 0 || asleep.has(thread.id)
          ? "waiting"
          : undefined;
    if (state === undefined) return [];
    return [
      {
        thread,
        state,
        about: filing.aboutOf(thread.id),
        ask: filing.given.get(thread.id)?.ask ?? null,
      },
    ];
  });
  return { shells, work, filing };
});

/** An answer the person has not seen where it is filed. A question that is closed was dealt with. */
const isNew = (subjects: Subjects, { read, role, about, at, text }: Said) => {
  const subject =
    read || role !== "assistant" || about === undefined ? undefined : current(subjects, about);
  return (
    subject !== undefined &&
    isUnread(subject) &&
    !asksQuestion(text) &&
    (subject.seenAt === undefined || at > subject.seenAt)
  );
};

const isUnread = ({ newsAt, seenAt }: Subject) =>
  newsAt !== undefined && (seenAt === undefined || newsAt > seenAt);

/** The projects of a teammate as people see them. */
function projectRows(
  subjects: Subjects,
  work: readonly Working[],
  /** What each open question is about. */
  asked: readonly string[],
  nowMs: number,
): readonly ProjectRow[] {
  const activity = new Map<string, SubjectActivity>();
  const running = new Map<string, RunningThread[]>();
  const mark = (id: string, state: SubjectActivity) => {
    const now = current(subjects, id)?.id;
    if (now !== undefined) activity.set(now, state);
  };
  for (const { about, state } of work) if (about && state === "waiting") mark(about, state);
  for (const { about, state } of work) if (about && state === "working") mark(about, state);
  for (const { about, state, thread } of work) {
    const now = about === null ? undefined : current(subjects, about)?.id;
    if (now === undefined) continue;
    running.set(now, [...(running.get(now) ?? []), { id: thread.id, title: thread.title, state }]);
  }
  for (const about of asked) mark(about, "needs-you");
  const rowOf = (subject: Subject): TrackedRow => {
    const doing = activity.get(subject.id);
    const unread = isUnread(subject);
    const news = subject.newsAt === undefined ? 0 : Date.parse(subject.newsAt);
    return {
      id: subject.id,
      title: subject.title,
      ...(subject.line === undefined ? {} : { line: subject.line }),
      ...(subject.state === undefined ? {} : { state: subject.state }),
      ...(doing === undefined ? {} : { activity: doing }),
      unread,
      fresh: doing !== undefined || unread || news > nowMs - FRESH_MS,
      at: subject.updatedAt,
      threads: running.get(subject.id) ?? [],
    };
  };
  // What is no longer tracked still shows for as long as a thread is on it.
  const inUse = new Set<string>();
  for (const id of running.keys()) {
    inUse.add(id);
    const project = subjects.get(id)?.projectId;
    if (project !== undefined) inUse.add(current(subjects, project)?.id ?? project);
  }
  const listed = [...subjects.values()].filter(
    ({ id, retiredAt, mergedInto }) =>
      mergedInto === undefined && (retiredAt === undefined || inUse.has(id)),
  );
  return listed
    .filter(({ projectId }) => projectId === undefined)
    .map((project) => ({
      ...rowOf(project),
      tracked: listed
        .filter(
          ({ projectId }) =>
            projectId !== undefined && current(subjects, projectId)?.id === project.id,
        )
        .map(rowOf),
    }));
}

/** What the person may need beside messages: forms, plans, errors and drawings. */
const SHOWN_TYPES: ReadonlyArray<OrchestrationV2TurnItem["type"]> = [
  "user_message",
  "assistant_message",
  "proposed_plan",
  "user_input_request",
  "approval_request",
  "error",
];

const NOTHING: TeammatePage = {
  subject: null,
  project: null,
  rows: [],
  earlier: 0,
  work: [],
  threads: [],
  unread: [],
  asking: [],
};

export class TeammateView extends Context.Service<
  TeammateView,
  {
    readonly projects: (threadId: ThreadId) => Stream.Stream<TeammateProjects, TeammateError>;
    readonly page: (
      input: typeof TeammatePageInput.Type,
    ) => Stream.Stream<TeammatePage, TeammateError>;
    readonly seen: (input: {
      readonly threadId: ThreadId;
      readonly subject?: string | undefined;
      readonly messages: readonly MessageId[];
    }) => Effect.Effect<void, TeammateError>;
  }
>()("t3/fork/teammateView") {}

export const layer = Layer.effect(
  TeammateView,
  Effect.gen(function* () {
    const engine = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sql = yield* SqlClient.SqlClient;
    const store = yield* SubjectStore;

    const teammateOf = (threadId: ThreadId) =>
      projections
        .getThreadShell(threadId)
        .pipe(Effect.map((shell) => (shell !== null && isTeammate(shell.group) ? shell : null)));

    /** The open questions that stand in the chat, and what each is about. */
    const asking = (shell: OrchestrationV2ThreadShell, said: readonly Said[]) =>
      openBotQuestions({ group: shell.group }).flatMap(({ messageId }) => {
        const message = said.find(({ id }) => id === messageId);
        return message === undefined ? [] : [message];
      });

    const list = Effect.fn("Teammate.projects")(function* (threadId: ThreadId) {
      const shell = yield* teammateOf(threadId);
      if (shell === null) return { projects: [], news: [], unfiled: [] };
      const bot = shell.group!.id;
      const subjects = yield* store.read(bot);
      const { work } = yield* workOf(projections, sql, store, bot);
      const said = yield* readSaid(sql, threadId, NEWS_READ);
      const asked = asking(shell, said);
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const open = new Set<string>(asked.map(({ id }) => id));
      const news = said.flatMap((one): TeammateNews[] => {
        const isQuestion = open.has(one.id);
        if (!isQuestion && !(isNew(subjects, one) && Date.parse(one.at) > nowMs - NEWS_MS))
          return [];
        const about = one.about === undefined ? undefined : current(subjects, one.about);
        const askedAt = said.find(({ id }) => id === one.under)?.at;
        const bare = withoutChoices(one.text, one.choices);
        const words = botHighlight(bare)?.body ?? bare;
        return [
          {
            id: one.id,
            kind: isQuestion ? "question" : "answer",
            at: one.at,
            ...(askedAt === undefined ? {} : { askedAt }),
            own: one.from === undefined,
            ...(about === undefined ? {} : { about: about.id }),
            title: about?.title ?? shell.group!.name,
            text: isQuestion ? questionLine(words) : plainLine(words, 300),
          },
        ];
      });
      return {
        projects: projectRows(
          subjects,
          work,
          asked.flatMap(({ about }) => (about === undefined ? [] : [about])),
          nowMs,
        ),
        news,
        unfiled: work.flatMap(({ about, state, thread }) =>
          about !== null && current(subjects, about) !== undefined
            ? []
            : [{ id: thread.id, title: thread.title, state }],
        ),
      };
    });

    /** The asks the teammate itself is on now. */
    const readingNow = Effect.fnUntraced(function* (threadId: ThreadId, said: readonly Said[]) {
      const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], {
        runStatuses: ACTIVE,
      });
      const asks = new Set<MessageId>();
      for (const { id, status } of runs) {
        if (!ACTIVE.includes(status)) continue;
        const place = yield* answerPlace(projections, threadId, id);
        if (place !== undefined) asks.add(place);
        for (const one of said) if (one.runId === id && one.role === "user") asks.add(one.id);
      }
      return asks;
    });

    const pageOf = Effect.fn("Teammate.page")(function* (input: typeof TeammatePageInput.Type) {
      const { threadId } = input;
      const shell = yield* teammateOf(threadId);
      if (shell === null) return NOTHING;
      const bot = shell.group!.id;
      const subjects = yield* store.read(bot);
      const subject = input.subject === undefined ? undefined : current(subjects, input.subject);
      if (input.subject !== undefined && subject === undefined) return NOTHING;
      const scope = subject === undefined ? undefined : scopeOf(subjects, subject.id);
      const said = yield* readSaid(sql, threadId, NEWS_READ);
      const all = exchanges(said, scope);
      const latest = all.slice(-Math.max(1, input.asks));
      const wanted = latest.flatMap(({ head, answers }) => [head, ...answers]);
      const runIds = [...new Set(wanted.flatMap(({ runId }) => (runId === null ? [] : [runId])))];
      const { turnItems } = yield* projections.getThreadRecords(threadId, ["turnItems"], {
        turnItemRunIds: runIds,
        turnItemTypes: SHOWN_TYPES,
      });
      const drawings = yield* sql<{ readonly id: OrchestrationV2TurnItem["id"] }>`
        SELECT turn_item_id AS "id" FROM orchestration_v2_projection_turn_items
        WHERE thread_id = ${threadId} AND type = 'dynamic_tool'
          AND run_id IN ${sql.in(runIds.length === 0 ? ["none"] : runIds)}
          AND json_extract(payload_json, '$.toolName') LIKE '%html_render'
      `;
      const drawn = yield* Effect.forEach(drawings, ({ id }) =>
        projections.getTurnItem({ threadId, itemId: id }),
      );
      const { main, replies } = botChat(
        [...turnItems, ...drawn.flatMap((item) => (item ? [item] : []))]
          .toSorted((a, b) => a.ordinal - b.ordinal)
          .map((item): OrchestrationV2ProjectedTurnItem => ({
            position: item.ordinal,
            visibility: "local",
            sourceThreadId: threadId,
            sourceItemId: item.id,
            item: projectTurnItemForWire(item),
          })),
        () => true,
      );
      const byMessage = new Map<string, OrchestrationV2ProjectedTurnItem>();
      /** What is no message stands after the last message of its turn. */
      const besides = new Map<string, OrchestrationV2ProjectedTurnItem[]>();
      for (const row of [...main, ...[...replies.values()].flat()]) {
        if ("messageId" in row.item) byMessage.set(row.item.messageId, row);
        else if (row.item.runId !== null)
          besides.set(row.item.runId, [...(besides.get(row.item.runId) ?? []), row]);
      }
      const lastOfRun = new Map(wanted.map(({ runId, id }) => [runId, id]));
      const rows = wanted.flatMap(({ id, runId }) => {
        const row = byMessage.get(id);
        return [
          ...(row === undefined ? [] : [row]),
          ...(runId !== null && lastOfRun.get(runId) === id ? (besides.get(runId) ?? []) : []),
        ];
      });

      const { shells, work, filing } = yield* workOf(projections, sql, store, bot);
      const shownAsks = new Set<string>(wanted.map(({ id }) => id));
      const states = new Map<MessageId, "working" | "waiting">();
      for (const { ask, state } of work)
        if (ask !== null && shownAsks.has(ask) && states.get(ask) !== "working")
          states.set(ask, state);
      for (const ask of yield* readingNow(threadId, said))
        if (shownAsks.has(ask)) states.set(ask, "working");

      const threadIds = new Set<ThreadId>();
      for (const id of scope ?? [])
        for (const thread of subjects.get(id)!.threads) threadIds.add(thread);
      for (const thread of shells.values()) {
        const about = isThread(thread) ? filing.aboutOf(thread.id) : null;
        if (about !== null && scope?.has(about)) threadIds.add(thread.id);
      }
      const doing = new Map(work.map(({ thread, state }) => [thread.id, state]));
      const threads = [];
      for (const id of threadIds) {
        const thread = shells.get(id) ?? (yield* projections.getThreadShell(id));
        if (thread === null) continue;
        const state = doing.get(id);
        threads.push({
          id,
          title: thread.title,
          ...(state === undefined ? {} : { state }),
          at: DateTime.toEpochMillis(thread.updatedAt),
        });
      }
      const byState = ({ state }: { readonly state?: SubjectActivity }) =>
        state === "working" ? 0 : state === "waiting" ? 1 : 2;
      const open = new Set<string>(asking(shell, said).map(({ id }) => id));
      return {
        subject: subject ?? null,
        project:
          subject?.projectId === undefined ? null : (current(subjects, subject.projectId) ?? null),
        rows,
        earlier: all.length - latest.length,
        work: [...states].map(([ask, state]) => ({ ask, state })),
        threads: threads
          .toSorted((a, b) => byState(a) - byState(b) || b.at - a.at)
          .map(({ at: _, ...thread }) => thread),
        unread: wanted
          .filter((one) => !open.has(one.id) && isNew(subjects, one))
          .map(({ id }) => id),
        asking: wanted.filter(({ id }) => open.has(id)).map(({ id }) => id),
      } satisfies TeammatePage;
    });

    /** Reads again after what may change it, and once a minute for what time changes. */
    const live = <A, E>(threadId: ThreadId, read: Effect.Effect<A, E>) =>
      Stream.mergeAll(
        [
          engine.streamDomainEvents.pipe(
            Stream.filter(
              (event) =>
                event.type === "run.updated" ||
                (event.threadId === threadId &&
                  (event.type === "turn-item.updated"
                    ? event.payload.type.endsWith("_message") &&
                      !(event.payload.type === "assistant_message" && event.payload.streaming)
                    : event.type.startsWith("thread."))),
            ),
            Stream.map(() => undefined),
          ),
          store.changes.pipe(Stream.map(() => undefined)),
          Stream.fromSchedule(Schedule.spaced("1 minute")).pipe(Stream.map(() => undefined)),
        ],
        { concurrency: "unbounded" },
      ).pipe(
        Stream.debounce("80 millis"),
        (changes) => Stream.concat(Stream.succeed(undefined), changes),
        Stream.mapEffect(() => read),
        Stream.changesWith((a, b) => JSON.stringify(a) === JSON.stringify(b)),
        Stream.catchCause((cause) =>
          Stream.fromEffect(
            Effect.logWarning("Could not read a teammate's projects", { threadId, cause }).pipe(
              Effect.andThen(new TeammateError({ threadId })),
            ),
          ),
        ),
      );

    return TeammateView.of({
      projects: (threadId) => live(threadId, list(threadId)),
      page: (input) => live(input.threadId, pageOf(input)),
      seen: Effect.fn("Teammate.seen")(
        function* ({ threadId, subject, messages }) {
          const shell = yield* teammateOf(threadId);
          if (shell === null) return;
          const bot = shell.group!.id;
          const subjects = yield* store.read(bot);
          const seen = new Set<string>();
          const onPage = subject === undefined ? undefined : current(subjects, subject);
          if (onPage !== undefined) seen.add(onPage.id);
          // Read where the answer stands: whatever else is new about it waits elsewhere.
          for (const { id, at, about } of yield* readSaid(sql, threadId)) {
            const one =
              about !== undefined && messages.includes(id) ? current(subjects, about) : undefined;
            if (one?.newsAt !== undefined && Date.parse(one.newsAt) <= Date.parse(at) + 5_000)
              seen.add(one.id);
          }
          for (const id of seen)
            if (isUnread(subjects.get(id)!)) yield* store.change(bot, id, { seen: true });
        },
        (effect, { threadId }) =>
          effect.pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not mark a teammate's news as seen", {
                threadId,
                cause,
              }).pipe(Effect.andThen(new TeammateError({ threadId }))),
            ),
          ),
      ),
    });
  }),
);
