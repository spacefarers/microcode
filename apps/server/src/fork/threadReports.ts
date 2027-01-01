import {
  CommandId,
  MessageId,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type {
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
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
import { forkParked } from "../serverActivation.ts";
import { followsUnsettledWake, threadWakeId, wakesAgain } from "./threadWakes.ts";

const ENDED: ReadonlySet<OrchestrationV2Run["status"]> = new Set([
  "completed",
  "failed",
  "interrupted",
  "cancelled",
]);
const RESULT_MAX_CHARS = 4_000;
/** Limits how many hops a report may travel across threads so loops terminate. */
const CHAIN_MAX = 4;
const REPORT_MESSAGE_PREFIX = "message:thread-report:";
const LEGACY_REPORT_MESSAGE_PREFIX = "message:bot-report:";
/** On restart, replay owed reports finished within this window. */
const MISSED_REPORT_HOURS = 24;

type ReadError = ProjectionStore.ProjectionStoreV2Error | SqlError.SqlError;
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

/**
 * Legacy S3 compat: pre-upgrade worker messages sent by a former bot main thread lack
 * `notifySenderOnCompletion`. Treat those senders as having opted in so in-flight work and
 * sleeping wakes at the upgrade still report back cleanly.
 */
const isLegacyFormerBotMain = (thread: Pick<OrchestrationV2ThreadShell, "group"> | null): boolean =>
  thread?.group?.bot === true && thread.group.launched !== true;

/** Universal restart-safe report-back reactor for threads that opted in with `notifyOnCompletion`. */
const makeThreadReports = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const sql = yield* SqlClient.SqlClient;
  const environmentId = yield* ServerEnvironment.ServerEnvironment.pipe(
    Effect.flatMap((environment) => environment.getEnvironmentId),
  );

  const askingRun = Effect.fnUntraced(function* (sender: ThreadId, target: ThreadId) {
    const sent = yield* sql<{ readonly runId: string }>`
      SELECT run.run_id AS "runId"
      FROM orchestration_v2_projection_messages AS message
      JOIN orchestration_v2_projection_runs AS run
        ON run.thread_id = ${sender}
        AND json_extract(run.payload_json, '$.startedAt') <= message.created_at
      WHERE message.thread_id = ${target} AND message.role = 'user'
        AND json_extract(message.payload_json, '$.senderThreadId') = ${sender}
      ORDER BY message.created_at DESC, run.ordinal DESC
      LIMIT 1
    `;
    return sent[0]?.runId;
  });

  const askersAbout = Effect.fnUntraced(function* (
    sender: ThreadId,
    target: ThreadId,
    depth: number,
  ): Effect.fn.Return<ReadonlyArray<ThreadId>, ReadError> {
    const runId = yield* askingRun(sender, target);
    if (runId === undefined) return [];
    const { runs } = yield* projections.getThreadRecords(sender, ["runs"], {
      runIds: [runId as OrchestrationV2Run["id"]],
    });
    const run = runs[0];
    return run === undefined ? [] : (yield* askingSenders(sender, run, depth + 1)).senders;
  });

  const shouldReportToSender = Effect.fnUntraced(function* (
    message: {
      readonly senderThreadId?: ThreadId | undefined;
      readonly notifySenderOnCompletion?: true | undefined;
    },
    targetId: ThreadId,
  ) {
    const id = message.senderThreadId;
    if (id === undefined || id === targetId) return false;
    const sender = yield* projections.getThreadShell(id);
    if (sender === null || sender.archivedAt !== null) return false;
    return message.notifySenderOnCompletion === true || isLegacyFormerBotMain(sender);
  });

  const askingSenders = Effect.fnUntraced(function* (
    threadId: ThreadId,
    run: OrchestrationV2Run,
    depth = 0,
  ): Effect.fn.Return<{ direct: boolean; senders: ThreadId[] }, ReadError> {
    if (depth > CHAIN_MAX) return { direct: false, senders: [] };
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
      if (compaction) return { compaction: true, asked: false, senders: [] as ThreadId[] };
      const reportsAbout = messages.flatMap((message) => {
        const source = message.notification?.source;
        return (message.id.startsWith(REPORT_MESSAGE_PREFIX) ||
          message.id.startsWith(LEGACY_REPORT_MESSAGE_PREFIX)) &&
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
      for (const message of requests) {
        if (yield* shouldReportToSender(message, threadId)) {
          senders.push(message.senderThreadId!);
        }
      }
      for (const about of reportsAbout) {
        senders.push(...(yield* askersAbout(threadId, about, depth)));
      }
      return {
        compaction: false,
        asked: requests.length > 0 || reportsAbout.length > 0,
        senders,
      };
    });

    let asked = yield* askersOf(run.id);
    if (asked.compaction) return { direct: false, senders: [] };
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
    const unique: ThreadId[] = [];
    for (const id of asked.senders) {
      if (!unique.includes(id)) unique.push(id);
    }
    return { direct, senders: unique };
  });

  const tell = Effect.fnUntraced(function* (
    sender: ThreadId,
    about: ThreadId,
    key: string,
    text: string,
    outcome: "completed" | "failed" | "cancelled" | "updated",
    summary: string,
  ) {
    yield* engine.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`server:thread-report:${sender}:${key}`),
      threadId: sender,
      messageId: MessageId.make(`${REPORT_MESSAGE_PREFIX}${sender}:${key}`),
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
  });

  const finalAnswer = Effect.fnUntraced(function* (
    threadId: ThreadId,
    run: OrchestrationV2Run,
    own: string,
  ) {
    const { runs } = yield* projections.getThreadRecords(threadId, ["runs"]);
    const earlier = runs
      .filter((candidate) => candidate.ordinal <= run.ordinal)
      .sort((a, b) => b.ordinal - a.ordinal);
    for (const candidate of earlier) {
      const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
        messageRunIds: [candidate.id],
      });
      const prompts = messages.filter((message) => message.role === "user");
      const wake = prompts.find((message) => message.scheduledTaskId === threadWakeId(threadId));
      const follows = wake === undefined ? null : followsUnsettledWake(wake.text);
      if (candidate.id === run.id) {
        if (follows === null || (follows === "retry" && own !== "")) return own;
        continue;
      }
      const written = prompts.some(
        (message) =>
          message.scheduledTaskId === undefined &&
          (message.createdBy === "user" || message.senderThreadId !== undefined),
      );
      if (written) continue;
      const said = yield* projections.getThreadRecords(threadId, ["messages"], {
        messageRoles: ["assistant"],
        messageRunIds: [candidate.id],
      });
      const text = said.messages.at(-1)?.text.trim() ?? "";
      if (text !== "") return own === "" ? text : `${text}\n\n${own}`;
      if (wake !== undefined && follows === null) return own;
    }
    return own;
  });

  const report = Effect.fn("ThreadReports.report")(
    function* (threadId: ThreadId, run: OrchestrationV2Run) {
      if (!ENDED.has(run.status) || run.delegatedTaskId !== undefined) return;
      const { direct, senders } = yield* askingSenders(threadId, run);
      if (senders.length === 0) return;
      const thread = yield* projections.getThreadShell(threadId);
      if (thread === null) return;
      if (yield* engine.restartContinuationPending(run)) return;
      let paused: Paused | null = null;
      if (yield* engine.delegatedTaskResultPending(threadId)) {
        const background =
          (thread.pendingBackgroundTasks?.length ?? 0) > 0 ||
          (thread.runningSubagentCount ?? 0) > 0;
        if (thread.activeRunId !== null || !background) return;
        paused = "background";
      }
      if (yield* wakesAgain(sql, threadId)) paused ??= "asleep";
      if (paused !== null && !direct) return;

      const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
        messageRoles: ["assistant"],
        messageRunIds: [run.id],
      });
      const outcome = runOutcome(run);
      const last = messages.at(-1)?.text.trim() ?? "";
      const answer =
        paused === null
          ? direct
            ? last
            : yield* finalAnswer(threadId, run, last)
          : messages
              .map((message) => message.text.trim())
              .filter((text) => text !== "")
              .join("\n\n")
              .slice(-RESULT_MAX_CHARS);
      if (!direct && answer === "") return;

      const text = reportText(
        thread,
        formatThreadLink({ environmentId, threadId }, thread.title),
        outcome,
        answer,
        paused,
      );
      for (const sender of senders) {
        yield* tell(
          sender,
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
      }
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not report a thread's result to its sender", {
            threadId,
            cause,
          }),
        ),
      ),
  );

  const reportQuestion = Effect.fn("ThreadReports.reportQuestion")(
    function* (threadId: ThreadId, requestId: RuntimeRequestId) {
      const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], {
        runStatuses: ["running", "waiting"],
      });
      const run = runs.at(-1);
      if (run === undefined || run.delegatedTaskId !== undefined) return;
      const { senders } = yield* askingSenders(threadId, run);
      if (senders.length === 0) return;
      const thread = yield* projections.getThreadShell(threadId);
      if (thread === null) return;
      const request = yield* projections.getRuntimeRequest(threadId, requestId);
      if (request?.status !== "pending") return;
      const link = formatThreadLink({ environmentId, threadId }, thread.title);
      const text =
        request.kind === "user_input"
          ? `${link} asked a question and waits for the answer. Read it with t3_pending_request action read, threadId ${threadId}, requestId ${requestId}. Answer with action respond when the user's request already settles it; otherwise ask the user first.`
          : `${link} is stuck until the user approves something there. You cannot approve it: tell the user, with the link.`;
      for (const sender of senders) {
        yield* tell(
          sender,
          threadId,
          `${threadId}:${requestId}`,
          text,
          "updated",
          `${thread.title}: needs an answer`,
        );
      }
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not tell a sender that its thread is waiting", {
            threadId,
            cause,
          }),
        ),
      ),
  );

  /**
   * Bounded startup catch-up: narrow to recently updated active threads with recently completed
   * runs first, then check whether any user message on that thread opted into report-back.
   */
  const reportMissed = Effect.gen(function* () {
    const sinceIso = DateTime.formatIso(
      DateTime.makeUnsafe(
        DateTime.toEpochMillis(yield* DateTime.now) - MISSED_REPORT_HOURS * 3_600_000,
      ),
    );
    const candidateThreads = yield* sql<{ readonly threadId: ThreadId }>`
      SELECT DISTINCT thread.thread_id AS "threadId"
      FROM orchestration_v2_projection_threads AS thread
      JOIN orchestration_v2_projection_runs AS run
        ON run.thread_id = thread.thread_id
        AND run.completed_at >= ${sinceIso}
      WHERE thread.deleted_at IS NULL
        AND thread.archived_at IS NULL
        AND thread.updated_at >= ${sinceIso}
        AND EXISTS (
          SELECT 1
          FROM orchestration_v2_projection_messages AS message
          WHERE message.thread_id = thread.thread_id
            AND message.role = 'user'
            AND json_extract(message.payload_json, '$.senderThreadId') IS NOT NULL
            AND (
              json_extract(message.payload_json, '$.notifySenderOnCompletion') = 1
              OR EXISTS (
                SELECT 1
                FROM orchestration_v2_projection_threads AS sender
                WHERE sender.thread_id = json_extract(message.payload_json, '$.senderThreadId')
                  AND json_extract(sender.payload_json, '$.group.bot') = 1
                  AND COALESCE(json_extract(sender.payload_json, '$.group.launched'), 0) != 1
              )
            )
        )
      LIMIT 200
    `;
    for (const { threadId } of candidateThreads) {
      const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], {
        latestRunLimit: 1,
      });
      const run = runs.at(-1);
      if (run?.completedAt && DateTime.formatIso(run.completedAt) >= sinceIso) {
        yield* report(threadId, run);
      }
    }
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not replay missed thread completion reports", { cause }),
    ),
  );

  return { report, reportQuestion, reportMissed };
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const engine = yield* Orchestrator.OrchestratorV2;
    const reports = yield* makeThreadReports;
    // Subscribe before startup catch-up and fork per event so slow wake polls never stall the stream.
    yield* forkParked(
      Stream.runForEach(engine.streamDomainEvents, (event) => {
        if (event.type === "run.updated" && ENDED.has(event.payload.status)) {
          return Effect.forkChild(reports.report(event.threadId, event.payload));
        }
        if (event.type === "runtime-request.updated" && event.payload.status === "pending") {
          return Effect.forkChild(reports.reportQuestion(event.threadId, event.payload.id));
        }
        return Effect.void;
      }).pipe(
        Effect.catchCause((cause) => Effect.logWarning("Thread report stream failed", { cause })),
      ),
    );
    yield* forkParked(reports.reportMissed);
  }),
);
