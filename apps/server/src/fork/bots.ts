import {
  CommandId,
  MessageId,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";
import { botMain, isBotGroup } from "@t3tools/shared/fork/threadBots";
import { formatThreadLink } from "@t3tools/shared/threadLinks";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { runOutcome } from "../orchestration-v2/RestartBackgroundNote.ts";
import * as RuntimePolicy from "../orchestration-v2/RuntimePolicy.ts";
import { forkParked } from "../serverActivation.ts";
import { recordBotNotes } from "./botNotes.ts";
import { threadWakeId } from "./threadWakes.ts";

const ENDED: ReadonlySet<OrchestrationV2Run["status"]> = new Set([
  "completed",
  "failed",
  "interrupted",
  "cancelled",
]);
const RESULT_MAX_CHARS = 4_000;
const OPEN_THREADS_LISTED = 12;
/** A server that stopped between a run's end and its report sends the report when it is back. */
const MISSED_REPORT_HOURS = 24;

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
        return { ...policy, bot: { name, ...(instructions ? { instructions } : {}) } };
      }),
    });
  }),
);

const reportText = (
  thread: OrchestrationV2ThreadShell,
  link: string,
  outcome: string,
  answer: string,
  asleep: boolean,
) =>
  [
    `${link} ended: ${outcome}.${asleep ? " It is waiting for something and will report again when that is over." : ""}`,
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

  /** Who asked for the run's work, following wakes and continuations back to the last request. */
  const askingBots = Effect.fnUntraced(function* (threadId: ThreadId, run: OrchestrationV2Run) {
    const requestsOf = Effect.fnUntraced(function* (runId: OrchestrationV2Run["id"]) {
      const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
        messageRoles: ["user"],
        messageRunIds: [runId],
      });
      return messages.filter(
        (message) =>
          message.scheduledTaskId !== threadWakeId(threadId) &&
          (message.createdBy === "user" ||
            message.senderThreadId !== undefined ||
            message.linkedSender !== undefined ||
            message.scheduledTaskId !== undefined),
      );
    });
    let requests = yield* requestsOf(run.id);
    const direct = requests.length > 0;
    if (!direct) {
      const { runs } = yield* projections.getThreadRecords(threadId, ["runs"]);
      const earlier = runs
        .filter((candidate) => candidate.ordinal < run.ordinal)
        .sort((a, b) => b.ordinal - a.ordinal);
      for (const candidate of earlier) {
        requests = yield* requestsOf(candidate.id);
        if (requests.length > 0) break;
      }
    }
    const bots: ThreadId[] = [];
    for (const { senderThreadId: id } of requests) {
      if (id === undefined || id === threadId || bots.includes(id)) continue;
      const asker = yield* projections.getThreadShell(id);
      if (asker !== null && asker.archivedAt === null && (yield* isBotMain(projections, asker)))
        bots.push(id);
    }
    return { direct, bots };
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
      messageId: MessageId.make(`message:bot-report:${bot}:${key}`),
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
      if (yield* engine.delegatedTaskResultPending(threadId)) return;
      const wakes = yield* sql`
        SELECT 1 FROM scheduled_tasks
        WHERE task_id = ${threadWakeId(threadId)} AND enabled = 1 AND next_run_at IS NOT NULL
      `;
      const asleep = wakes.length > 0;
      if (asleep && !direct) return;
      const thread = yield* projections.getThreadShell(threadId);
      if (thread === null) return;
      const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
        messageRoles: ["assistant"],
        messageRunIds: [run.id],
      });
      const outcome = runOutcome(run);
      const answer = messages.at(-1)?.text.trim() ?? "";
      if (isBotGroup(thread.group))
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
          asleep,
        ) + open;
      for (const bot of bots)
        yield* tell(
          bot,
          threadId,
          `${threadId}:${run.id}`,
          text,
          outcome === "completed" || outcome === "failed" ? outcome : "cancelled",
          `${thread.title}: ${outcome}`,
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

export const startReports = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const { report, reportQuestion, reportMissed } = yield* makeReports;
  yield* forkParked(
    // Not awaited: one slow read must not hold up the others.
    Stream.runForEach(engine.streamDomainEvents, (event) => {
      if (event.type === "run.updated" && ENDED.has(event.payload.status))
        return Effect.forkChild(report(event.threadId, event.payload));
      if (event.type === "runtime-request.updated" && event.payload.status === "pending")
        return Effect.forkChild(reportQuestion(event.threadId, event.payload.id));
      return Effect.void;
    }).pipe(Effect.catchCause((cause) => Effect.logWarning("Bot report stream failed", { cause }))),
  );
  yield* forkParked(reportMissed);
});
