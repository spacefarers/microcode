import {
  CommandId,
  MessageId,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";
import { asShown, botHighlight } from "@t3tools/shared/fork/botHighlight";
import { cardLines } from "@t3tools/shared/fork/cardLines";
import { latestTurn, type PieceBot, type PieceBotStatus } from "@t3tools/shared/fork/pieceBot";
import {
  botMain,
  isBotGroup,
  keepsBoardCard,
  openBotQuestion,
} from "@t3tools/shared/fork/threadBots";
import { formatThreadLink } from "@t3tools/shared/threadLinks";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { runOutcome } from "../orchestration-v2/RestartBackgroundNote.ts";
import * as RuntimePolicy from "../orchestration-v2/RuntimePolicy.ts";
import { forkParked } from "../serverActivation.ts";
import { recordBotNotes } from "./botNotes.ts";
import { QUESTION_REMINDER_PREFIX, startQuestionReminders } from "./botQuestions.ts";
import { threadWakeId } from "./threadWakes.ts";

const ENDED: ReadonlySet<OrchestrationV2Run["status"]> = new Set([
  "completed",
  "failed",
  "interrupted",
  "cancelled",
]);
const RESULT_MAX_CHARS = 4_000;
const OPEN_THREADS_LISTED = 12;
/** How many bots a result may pass through on its way back, so a loop between bots ends. */
const CHAIN_MAX = 4;
const REPORT_MESSAGE_PREFIX = "message:bot-report:";
/** A server that stopped between a run's end and its report sends the report when it is back. */
const MISSED_REPORT_HOURS = 24;

type ReadError = ProjectionStore.ProjectionStoreV2Error | SqlError.SqlError;

type ShellReader<E> = {
  readonly getShellSnapshot: (options: {
    readonly location: "active";
    readonly groupId: string;
  }) => Effect.Effect<{ readonly threads: ReadonlyArray<OrchestrationV2ThreadShell> }, E>;
};

/** Whether `thread` is the conversation a bot runs from, not a thread the bot started. */
export const isBotMain = <E>(
  shells: ShellReader<E>,
  thread: Pick<OrchestrationV2ThreadShell, "id" | "group">,
) => {
  const { group } = thread;
  if (!isBotGroup(group) || group.launched === true) return Effect.succeed(false);
  return shells.getShellSnapshot({ location: "active", groupId: group.id }).pipe(
    Effect.map(({ threads }) => {
      const members = threads.map((member) => ({
        id: member.id,
        group: member.group,
        createdAt: DateTime.formatIso(member.createdAt),
      }));
      return botMain(members)?.id === thread.id;
    }),
  );
};

/** Whether the thread is a bot's main one with a card on the Board: every bot but the Board's own. */
export const hasBoardCard = (
  projections: ProjectionStore.ProjectionStoreV2["Service"],
  threadId: ThreadId,
) =>
  projections.getThreadShell(threadId).pipe(
    Effect.flatMap((thread) =>
      thread === null || !keepsBoardCard(thread.group)
        ? Effect.succeed(false)
        : isBotMain(projections, thread),
    ),
    Effect.orElseSucceed(() => false),
  );

const isAsking = ({ latestUserAuthoredMessageAt: at, ...thread }: OrchestrationV2ThreadShell) =>
  openBotQuestion({
    ...thread,
    latestUserAuthoredMessageAt: at ? DateTime.formatIso(at) : null,
  }) !== null;
const STATUS_LABELS: Record<PieceBotStatus, string> = {
  working: "Working",
  waiting: "Needs you",
  failed: "Failed",
  done: "Done",
};
/** What a bot's section can say of the bot, as far as the server knows it: enough for a picture. */
export const botState = Effect.fn("Bots.state")(function* (
  projections: ProjectionStore.ProjectionStoreV2["Service"],
  threadId: ThreadId,
) {
  const main = yield* projections.getThreadShell(threadId);
  const group = main?.group;
  const members = group
    ? (yield* projections.getShellSnapshot({
        location: "active",
        unsettledOnly: true,
        groupId: group.id,
      })).threads
    : [];
  const { messages, runs, plans } = yield* projections.getThreadRecords(threadId, [
    "messages",
    "runs",
    "plans",
  ]);
  const replies = new Map(
    messages.flatMap(({ role, runId, text }) =>
      role === "assistant" && runId && text.trim() !== "" ? [[runId, asShown(text)] as const] : [],
    ),
  );
  // The turn that asks for this has no answer yet, and a question shows as a comment.
  const answer = runs
    .toSorted((a, b) => b.ordinal - a.ordinal)
    .flatMap(({ id, completedAt }) => (completedAt === null ? [] : [replies.get(id)]))
    .find((reply) => reply !== undefined && !reply.question && reply.body !== "");
  const statusOf = (thread: OrchestrationV2ThreadShell | null) => {
    const status: PieceBotStatus =
      thread === null
        ? "done"
        : thread.pendingRuntimeRequest !== null || isAsking(thread)
          ? "waiting"
          : thread.activeRunId !== null
            ? "working"
            : thread.lastError
              ? "failed"
              : "done";
    return { status, label: STATUS_LABELS[status] };
  };
  return {
    name: group?.name ?? main?.title ?? "",
    ...statusOf(main),
    error: statusOf(main).status === "failed" ? (main?.lastError ?? null) : null,
    ...latestTurn({ messages, runs, plans }),
    answer: answer?.body ?? null,
    values: cardLines(messages).map(({ key, value }) => ({ name: key, value })),
    threads: members
      .filter(({ id }) => id !== threadId)
      .toSorted((a, b) => DateTime.toEpochMillis(b.updatedAt) - DateTime.toEpochMillis(a.updatedAt))
      .map((thread) => ({
        id: thread.id,
        title: thread.title,
        ...statusOf(thread),
        startedAt: DateTime.formatIso(thread.createdAt),
        activeAt: DateTime.formatIso(thread.updatedAt),
      })),
  } satisfies PieceBot;
});

/** Gives a bot's main thread its instructions, read again for each turn. */
export const layerRuntimePolicy = Layer.effect(
  RuntimePolicy.RuntimePolicyV2,
  Effect.gen(function* () {
    const base = yield* RuntimePolicy.RuntimePolicyV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    return RuntimePolicy.RuntimePolicyV2.of({
      resolve: Effect.fn("Bots.resolveRuntimePolicy")(function* (input) {
        const policy = yield* base.resolve(input);
        const { group } = input.thread;
        if (!group || input.includeWorkspace === false) return policy;
        const main = yield* isBotMain(projections, input.thread).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not tell whether a thread is a bot", cause).pipe(
              Effect.as(false),
            ),
          ),
        );
        if (!main) return policy;
        const { name, instructions } = group;
        return {
          ...policy,
          bot: {
            name,
            ...(instructions ? { instructions } : {}),
            ...(keepsBoardCard(group) ? { card: true } : {}),
          },
        };
      }),
    });
  }),
);

type Paused = "asleep" | "background";

const PAUSED_NOTE: Record<Paused, string> = {
  asleep: "it set a wake and is waiting for something",
  background: "work it started in the background is still running, and it set no wake",
};

const reportText = (
  thread: OrchestrationV2ThreadShell,
  link: string,
  outcome: string,
  answer: string,
  paused: Paused | null,
) =>
  paused !== null
    ? [
        `${link} ended its turn, but ${PAUSED_NOTE[paused]}. It reports again when that is over.`,
        answer === ""
          ? "It wrote nothing yet."
          : `What it wrote this turn (from that thread, not the user):\n\n${answer}`,
        "Tell the user in a line what it has already changed, and what it still waits for. Say nothing more about it until it reports.",
      ].join("\n\n")
    : [
        `${link} ended: ${outcome}.`,
        answer === ""
          ? "It left no final message."
          : `Its final message (from that thread, not the user):\n\n${answer.length > RESULT_MAX_CHARS ? `${answer.slice(0, RESULT_MAX_CHARS)}…\n\n(Cut. The rest: t3_thread_read threadId ${thread.id}.)` : answer}`,
      ].join("\n\n");

/** Wakes a bot with the result when a thread it launched or messaged finishes. */
const makeReports = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const sql = yield* SqlClient.SqlClient;
  const environmentId = yield* ServerEnvironment.ServerEnvironment.pipe(
    Effect.flatMap((environment) => environment.getEnvironmentId),
  );

  /** The bot that asked `bot` for the work `thread` is doing, read from the bot's run that sent it. */
  const askersAbout = Effect.fnUntraced(function* (
    bot: ThreadId,
    thread: ThreadId,
    depth: number,
  ): Effect.fn.Return<ReadonlyArray<ThreadId>, ReadError> {
    const sent = yield* sql<{ readonly runId: string }>`
      SELECT run.run_id AS "runId"
      FROM orchestration_v2_projection_messages AS message
      JOIN orchestration_v2_projection_runs AS run
        ON run.thread_id = ${bot} AND run.requested_at <= message.created_at
      WHERE message.thread_id = ${thread} AND message.role = 'user'
        AND json_extract(message.payload_json, '$.senderThreadId') = ${bot}
      ORDER BY message.created_at DESC, run.ordinal DESC
      LIMIT 1
    `;
    const runId = sent[0]?.runId;
    if (runId === undefined) return [];
    const { runs } = yield* projections.getThreadRecords(bot, ["runs"], {
      runIds: [runId as OrchestrationV2Run["id"]],
    });
    const run = runs[0];
    return run === undefined ? [] : (yield* askingBots(bot, run, depth + 1)).bots;
  });

  /**
   * Who asked for the run's work, following wakes and continuations back to the last request.
   * A report about a thread this bot launched goes to whoever asked the bot for that work, so
   * results travel back along a chain of bots and nowhere else.
   */
  const askingBots = Effect.fnUntraced(function* (
    threadId: ThreadId,
    run: OrchestrationV2Run,
    depth = 0,
  ): Effect.fn.Return<{ direct: boolean; bots: ThreadId[]; compaction: boolean }, ReadError> {
    const none = { direct: false, bots: [] as ThreadId[], compaction: false };
    if (depth > CHAIN_MAX) return none;
    const askersOf = Effect.fnUntraced(function* (runId: OrchestrationV2Run["id"]) {
      const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
        messageRoles: ["user"],
        messageRunIds: [runId],
      });
      const compaction = messages.some(
        (message) =>
          message.idleCompaction !== undefined ||
          (message.createdBy !== "user" && message.text.trim().toLowerCase() === "/compact"),
      );
      const reportsAbout = messages.flatMap((message) => {
        const source = message.notification?.source;
        return message.id.startsWith(REPORT_MESSAGE_PREFIX) &&
          source?.kind === "system" &&
          source.launchedThreadId !== undefined
          ? [source.launchedThreadId]
          : [];
      });
      const requests = messages.filter(
        (message) =>
          message.scheduledTaskId !== threadWakeId(threadId) &&
          (message.createdBy === "user" ||
            message.senderThreadId !== undefined ||
            message.linkedSender !== undefined ||
            message.scheduledTaskId !== undefined),
      );
      const senders: ThreadId[] = [];
      for (const { senderThreadId: id } of requests)
        if (id !== undefined && id !== threadId) senders.push(id);
      for (const about of reportsAbout)
        senders.push(...(yield* askersAbout(threadId, about, depth)));
      return {
        compaction,
        // A reminder to ask again is the bot's own work, not a request to walk back from.
        asked:
          requests.length > 0 ||
          reportsAbout.length > 0 ||
          messages.some((message) => message.id.startsWith(QUESTION_REMINDER_PREFIX)),
        senders,
      };
    });
    let asked = yield* askersOf(run.id);
    // Idle compaction is not work, and the run it follows has already reported.
    if (asked.compaction) return { ...none, compaction: true };
    const direct = asked.asked;
    if (!direct) {
      const { runs } = yield* projections.getThreadRecords(threadId, ["runs"]);
      const earlier = runs
        .filter((candidate) => candidate.ordinal < run.ordinal)
        .sort((a, b) => b.ordinal - a.ordinal);
      for (const candidate of earlier) {
        asked = yield* askersOf(candidate.id);
        if (asked.asked) break;
      }
    }
    const bots: ThreadId[] = [];
    for (const id of asked.senders) {
      if (bots.includes(id)) continue;
      const asker = yield* projections.getThreadShell(id);
      if (asker !== null && asker.archivedAt === null && (yield* isBotMain(projections, asker)))
        bots.push(id);
    }
    return { direct, bots, compaction: false };
  });

  /** The bot's other open threads, so it can send follow-ups to the one that knows the area. */
  const openThreads = Effect.fnUntraced(function* (groupId: string, except: ThreadId) {
    const { threads } = yield* projections.getShellSnapshot({ location: "active", groupId });
    const open = threads
      .filter(
        (member) =>
          member.id !== except &&
          member.group?.launched === true &&
          member.settledAt === null &&
          member.archivedAt === null,
      )
      .sort((a, b) => DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt))
      .slice(0, OPEN_THREADS_LISTED);
    if (open.length === 0) return "";
    const lines = open.map(
      (member) =>
        `- ${formatThreadLink({ environmentId, threadId: member.id }, member.title)}: ${member.status}`,
    );
    return `\n\nYour other open threads, newest first. Send follow-ups in an area to its thread:\n${lines.join("\n")}`;
  });

  const tell = (
    bot: ThreadId,
    about: ThreadId,
    key: string,
    text: string,
    outcome: "completed" | "failed" | "cancelled" | "updated",
    summary: string,
  ) =>
    // Ids name what happened, so telling a bot twice changes nothing.
    engine.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`server:bot-report:${bot}:${key}`),
      threadId: bot,
      messageId: MessageId.make(`${REPORT_MESSAGE_PREFIX}${bot}:${key}`),
      text,
      notification: {
        source: { kind: "system", launchedThreadId: about },
        outcome,
        summary,
      },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
    });

  const report = Effect.fn("Bots.report")(
    function* (threadId: ThreadId, run: OrchestrationV2Run) {
      // A delegated task reports to its parent by itself.
      if (!ENDED.has(run.status) || run.delegatedTaskId !== undefined) return;
      const { direct, bots } = yield* askingBots(threadId, run);
      if (bots.length === 0) return;
      // Its own subagents or a restart start another run here, and that one reports.
      if (yield* engine.restartContinuationPending(run)) return;
      const thread = yield* projections.getThreadShell(threadId);
      if (thread === null) return;
      let paused: Paused | null = null;
      if (yield* engine.delegatedTaskResultPending(threadId)) {
        const background =
          (thread.pendingBackgroundTasks?.length ?? 0) > 0 ||
          (thread.runningSubagentCount ?? 0) > 0;
        if (thread.activeRunId !== null || !background) return;
        paused = "background";
      }
      const wakes = yield* sql`
        SELECT 1 FROM scheduled_tasks
        WHERE task_id = ${threadWakeId(threadId)} AND enabled = 1 AND next_run_at IS NOT NULL
      `;
      if (wakes.length > 0) paused ??= "asleep";
      // The bot heard about this work when the request's own run paused; the run that ends it reports.
      if (paused !== null && !direct) return;
      const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
        messageRoles: ["assistant"],
        messageRunIds: [run.id],
      });
      const outcome = runOutcome(run);
      const answer =
        paused === null
          ? (messages.at(-1)?.text.trim() ?? "")
          : messages
              .map((message) => message.text.trim())
              .filter((text) => text !== "")
              .join("\n\n")
              .slice(-RESULT_MAX_CHARS);
      // A later run that said nothing, such as a wake that found nothing new, has nothing to report.
      if (!direct && answer === "") return;
      if (paused === null && isBotGroup(thread.group))
        yield* recordBotNotes(thread.group, answer, thread.title).pipe(
          Effect.catchCause((cause) => Effect.logWarning("Could not save a bot's notes", cause)),
        );
      const open = isBotGroup(thread.group)
        ? yield* openThreads(thread.group.id, threadId).pipe(Effect.orElseSucceed(() => ""))
        : "";
      const text =
        reportText(
          thread,
          formatThreadLink({ environmentId, threadId }, thread.title),
          outcome,
          answer,
          paused,
        ) + open;
      for (const bot of bots)
        yield* tell(
          bot,
          threadId,
          `${threadId}:${run.id}`,
          text,
          paused !== null
            ? "updated"
            : outcome === "completed" || outcome === "failed"
              ? outcome
              : "cancelled",
          `${thread.title}: ${paused === null ? outcome : "still working"}`,
        );
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not report a thread's result to its bot", { threadId, cause }),
        ),
      ),
  );

  /** Nobody may be looking at a thread its bot started, so the bot hears that it is stuck. */
  const reportQuestion = Effect.fn("Bots.reportQuestion")(
    function* (threadId: ThreadId, requestId: RuntimeRequestId) {
      const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], {
        runStatuses: ["running", "waiting"],
      });
      const run = runs.at(-1);
      if (run === undefined || run.delegatedTaskId !== undefined) return;
      const { bots } = yield* askingBots(threadId, run);
      if (bots.length === 0) return;
      const request = yield* projections.getRuntimeRequest(threadId, requestId);
      const thread = yield* projections.getThreadShell(threadId);
      if (request?.status !== "pending" || thread === null) return;
      const link = formatThreadLink({ environmentId, threadId }, thread.title);
      for (const bot of bots)
        yield* tell(
          bot,
          threadId,
          `${threadId}:${requestId}`,
          request.kind === "user_input"
            ? `${link} asked a question and waits for the answer. Read it with t3_pending_request action read, threadId ${threadId}, requestId ${requestId}. Answer with action respond when the user's request already settles it; otherwise ask the user first.`
            : `${link} is stuck until the user approves something there. You cannot approve it: tell the user, with the link.`,
          "updated",
          `${thread.title}: needs an answer`,
        );
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not tell a bot that its thread is waiting", { threadId, cause }),
        ),
      ),
  );

  const reportMissed = Effect.gen(function* () {
    const since = DateTime.toEpochMillis(yield* DateTime.now) - MISSED_REPORT_HOURS * 3_600_000;
    const { threads } = yield* projections.getShellSnapshot({ location: "active" });
    for (const thread of threads) {
      if (!isBotGroup(thread.group) || thread.group.launched !== true) continue;
      const { runs } = yield* projections.getThreadRecords(thread.id, ["runs"], {
        latestRunLimit: 1,
      });
      const run = runs.at(-1);
      if (run?.completedAt && DateTime.toEpochMillis(run.completedAt) >= since)
        yield* report(thread.id, run);
    }
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not read bots' missed results", { cause }),
    ),
  );

  return { report, reportQuestion, reportMissed };
});

/**
 * Stamps a bot's main thread with when its reply asked the person something, and clears it when a
 * later reply asks nothing. The stamp rides on the thread's group, so every client shows it.
 */
const makeMarkAsking = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  return Effect.fn("Bots.markAsking")(
    function* (threadId: ThreadId, run: Pick<OrchestrationV2Run, "id">) {
      const thread = yield* projections.getThreadShell(threadId);
      if (thread === null || !isBotGroup(thread.group)) return;
      if (!(yield* isBotMain(projections, thread))) return;
      const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
        messageRoles: ["assistant"],
        messageRunIds: [run.id],
      });
      const last = messages.findLast((message) => message.text.trim() !== "");
      // A run that said nothing, such as a quiet wake, leaves an open question open.
      if (last === undefined) return;
      const askedAt =
        botHighlight(last.text, true)?.kind === "question"
          ? DateTime.formatIso(last.createdAt)
          : undefined;
      const { askedAt: current, ...group } = thread.group;
      if (askedAt === current) return;
      yield* engine.dispatch({
        type: "thread.group.set",
        commandId: CommandId.make(`server:bot-asking:${threadId}:${run.id}`),
        threadId,
        group: askedAt === undefined ? group : { ...group, askedAt },
        expectedGroup: thread.group,
      });
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not mark whether a bot asked a question", { threadId, cause }),
        ),
      ),
  );
});

export const startReports = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const { report, reportQuestion, reportMissed } = yield* makeReports;
  const markAsking = yield* makeMarkAsking;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  yield* forkParked(
    // Not awaited: one slow read must not hold up the others.
    Stream.runForEach(engine.streamDomainEvents, (event) => {
      if (event.type === "run.updated" && ENDED.has(event.payload.status))
        return Effect.forkChild(
          Effect.all(
            [report(event.threadId, event.payload), markAsking(event.threadId, event.payload)],
            {
              concurrency: "unbounded",
              discard: true,
            },
          ),
        );
      // A thread made a bot after it asked, as the Board does, still waits on the person.
      if (event.type === "thread.tags-updated") {
        const { group } = event.payload;
        if (!isBotGroup(group) || group.launched || group.askedAt) return Effect.void;
        return Effect.forkChild(
          projections.getThreadShell(event.threadId).pipe(
            Effect.flatMap((thread) =>
              // A run still going marks it when it ends.
              thread?.latestRunId && thread.activeRunId === null
                ? markAsking(event.threadId, { id: thread.latestRunId })
                : Effect.void,
            ),
            Effect.ignore,
          ),
        );
      }
      if (event.type === "runtime-request.updated" && event.payload.status === "pending")
        return Effect.forkChild(reportQuestion(event.threadId, event.payload.id));
      return Effect.void;
    }).pipe(Effect.catchCause((cause) => Effect.logWarning("Bot report stream failed", { cause }))),
  );
  yield* forkParked(reportMissed);
  yield* forkParked(startQuestionReminders);
});
