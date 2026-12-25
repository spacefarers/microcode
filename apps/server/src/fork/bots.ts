import {
  CommandId,
  isListedThreadLineage,
  MessageId,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
  type RunId,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";
import { BOT_MESSAGE_PREFIX } from "@t3tools/shared/fork/botChat";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";
import { botMain, isBotGroup, isPrimaryBot } from "@t3tools/shared/fork/threadBots";
import { formatThreadLink } from "@t3tools/shared/threadLinks";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { runOutcome } from "../orchestration-v2/RestartBackgroundNote.ts";
import * as RuntimePolicy from "../orchestration-v2/RuntimePolicy.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";
import { answerOfRun, makeFollowBotChat } from "./botChatEvents.ts";
import * as BotChatMode from "./botChatMode.ts";
import { itemsOfRun, workPlace } from "./botChatPlaces.ts";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import { recordBotNotes } from "./botNotes.ts";
import { defaultOwner } from "./botDirectory.ts";
import { reportRecipients } from "./botThreadMoves.ts";
import { placeQuestions, QUESTION_REMINDER_PREFIX, startQuestions } from "./botQuestions.ts";
import { settleSecretCard } from "./botSecretCards.ts";
import { followsUnsettledWake, threadWakeId, wakesAgain } from "./threadWakes.ts";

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

/** Gives a bot's main thread its instructions, read again for each turn. */
export const layerRuntimePolicy = Layer.effect(
  RuntimePolicy.RuntimePolicyV2,
  Effect.gen(function* () {
    const base = yield* RuntimePolicy.RuntimePolicyV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const mode = yield* BotChatMode.BotChatMode;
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
        const chat = yield* mode.atTurnStart(input.thread);
        return {
          ...policy,
          bot: {
            name,
            ...(isPrimaryBot(group) && !input.thread.linkOrigin ? { primary: true as const } : {}),
            ...(instructions ? { instructions } : {}),
            ...(chat ? { chat: true as const } : {}),
          },
        };
      }),
    });
  }),
);

type Paused = "asleep" | "background";

/** Leads a report about work the bot did not ask for, from a thread moved under it mid-turn. */
const MOVED_NOTE =
  "You did not start this thread: it was moved under you while it was working, so this is about work you did not ask for.\n\n";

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

  /** The bot's run that last sent work to `thread`. */
  const askingRun = Effect.fnUntraced(function* (bot: ThreadId, thread: ThreadId) {
    const sent = yield* sql<{ readonly runId: string }>`
      SELECT run.run_id AS "runId"
      FROM orchestration_v2_projection_messages AS message
      JOIN orchestration_v2_projection_runs AS run
        ON run.thread_id = ${bot}
        -- Started by then: a message queued meanwhile asked for nothing yet.
        AND json_extract(run.payload_json, '$.startedAt') <= message.created_at
      WHERE message.thread_id = ${thread} AND message.role = 'user'
        AND json_extract(message.payload_json, '$.senderThreadId') = ${bot}
      ORDER BY message.created_at DESC, run.ordinal DESC
      LIMIT 1
    `;
    return sent[0]?.runId;
  });

  /** The bot that asked `bot` for the work `thread` is doing, read from the bot's run that sent it. */
  const askersAbout = Effect.fnUntraced(function* (
    bot: ThreadId,
    thread: ThreadId,
    depth: number,
  ): Effect.fn.Return<ReadonlyArray<ThreadId>, ReadError> {
    const runId = yield* askingRun(bot, thread);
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
  ): Effect.fn.Return<
    {
      direct: boolean;
      bots: ThreadId[];
      compaction: boolean;
      requestedAt: DateTime.Utc;
      relay?: { sender: ThreadId; replyTo: MessageId | undefined } | undefined;
    },
    ReadError
  > {
    const none = {
      direct: false,
      bots: [] as ThreadId[],
      compaction: false,
      requestedAt: run.requestedAt,
    };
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
      const request = requests.find((message) => message.chat?.relay && message.senderThreadId);
      const relay = request?.senderThreadId
        ? { sender: request.senderThreadId, replyTo: request.chat?.relayReplyTo }
        : undefined;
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
        relay,
      };
    });
    let asked = yield* askersOf(run.id);
    // Idle compaction is not work, and the run it follows has already reported.
    if (asked.compaction) return { ...none, compaction: true };
    const direct = asked.asked;
    // When the work was asked for: a continuation after a restart carries on the request before it.
    let requestedAt = run.requestedAt;
    if (!direct) {
      const { runs } = yield* projections.getThreadRecords(threadId, ["runs"]);
      const earlier = runs
        .filter((candidate) => candidate.ordinal < run.ordinal)
        .sort((a, b) => b.ordinal - a.ordinal);
      for (const candidate of earlier) {
        asked = yield* askersOf(candidate.id);
        if (!asked.asked) continue;
        requestedAt = candidate.requestedAt;
        break;
      }
    }
    const bots: ThreadId[] = [];
    for (const id of asked.senders) {
      if (bots.includes(id)) continue;
      const asker = yield* projections.getThreadShell(id);
      if (asker !== null && asker.archivedAt === null && (yield* isBotMain(projections, asker)))
        bots.push(id);
    }
    return { direct, bots, compaction: false, requestedAt, relay: asked.relay };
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

  const tell = Effect.fnUntraced(function* (
    bot: ThreadId,
    about: ThreadId,
    key: string,
    text: string,
    outcome: "completed" | "failed" | "cancelled" | "updated",
    summary: string,
    topic?: MessageId,
  ) {
    const asked = topic === undefined ? yield* askingRun(bot, about) : undefined;
    const replyTo =
      topic ??
      (asked === undefined ? undefined : yield* workPlace(projections, bot, asked as RunId, about));
    // Ids name what happened, so telling a bot twice changes nothing.
    yield* engine.dispatch({
      ...(replyTo === undefined ? {} : { chat: { replyTo } }),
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
  });

  /**
   * What a run that nobody asked for ended with. A wake that only asked the agent for its next wake,
   * or to try again, may say nothing because the turn before it wrote the result.
   */
  const finalAnswer = Effect.fnUntraced(function* (
    threadId: ThreadId,
    run: OrchestrationV2Run,
    own: string,
    /** What anybody read of a run: a bot's own words are more than its last text. */
    saidIn: (
      run: OrchestrationV2Run,
    ) => Effect.Effect<string, ProjectionStore.ProjectionStoreV2Error>,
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
      // Whoever wrote to the thread in between has had their own answer.
      const written = prompts.some(
        (message) =>
          message.scheduledTaskId === undefined &&
          (message.createdBy === "user" || message.senderThreadId !== undefined),
      );
      if (written) continue;
      const text = yield* saidIn(candidate);
      if (text !== "") return own === "" ? text : `${text}\n\n${own}`;
      if (wake !== undefined && follows === null) return own;
    }
    return own;
  });

  const report = Effect.fn("Bots.report")(
    function* (threadId: ThreadId, run: OrchestrationV2Run) {
      // A delegated task reports to its parent by itself.
      if (!ENDED.has(run.status) || run.delegatedTaskId !== undefined) return;
      const { direct, bots: asked, requestedAt, relay } = yield* askingBots(threadId, run);
      const thread = yield* projections.getThreadShell(threadId);
      if (thread === null) return;
      // .34 could have already posted the worker's answer in the owner's chat.
      // A restart must not also wake the owner to report that same answer.
      if (thread.group?.teammate && thread.group.launched) {
        for (const bot of asked) {
          const { messages } = yield* projections.getThreadRecords(bot, ["messages"], {
            messageIds: [MessageId.make(`${BOT_MESSAGE_PREFIX}answer:${run.id}`)],
          });
          if (messages.some(({ chat }) => chat?.from === threadId)) return;
        }
      }
      const { bots, handedOver } = yield* reportRecipients(
        projections,
        thread,
        { requestedAt, completedAt: run.completedAt },
        asked,
      );
      if (bots.length === 0) return;
      // Its own subagents or a restart start another run here, and that one reports.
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
      // The bot heard about this work when the request's own run paused; the run that ends it reports.
      if (paused !== null && (!direct || relay)) return;
      // A bot's acknowledgement is not the answer. Its worker will wake it with the result.
      if (relay && run.status === "completed") {
        const items = yield* itemsOfRun(projections, threadId, run.id);
        if (
          items.some(
            (item) =>
              item.type === "thread_created" ||
              (item.type === "dynamic_tool" &&
                item.status === "completed" &&
                /^t3_thread_(?:launch|send)$/.test(resolveT3McpToolId(item.toolName) ?? "")),
          )
        )
          return;
      }
      const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
        messageRoles: ["assistant"],
        messageRunIds: [run.id],
      });
      const outcome = runOutcome(run);
      const saidIn = Effect.fnUntraced(function* ({ id }: OrchestrationV2Run) {
        if (isBotConversation(thread.group)) return yield* answerOfRun(projections, threadId, id);
        const said = yield* projections.getThreadRecords(threadId, ["messages"], {
          messageRoles: ["assistant"],
          messageRunIds: [id],
        });
        return said.messages.at(-1)?.text.trim() ?? "";
      });
      const last = yield* saidIn(run);
      const answer =
        paused === null
          ? direct
            ? last
            : yield* finalAnswer(threadId, run, last, saidIn)
          : (isBotConversation(thread.group)
              ? last
              : messages
                  .map((message) => message.text.trim())
                  .filter((text) => text !== "")
                  .join("\n\n")
            ).slice(-RESULT_MAX_CHARS);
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
        (handedOver ? MOVED_NOTE : "") +
        reportText(
          thread,
          formatThreadLink({ environmentId, threadId }, thread.title),
          outcome,
          answer,
          paused,
        ) +
        open;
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
          relay?.sender === bot ? relay.replyTo : undefined,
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
      const { bots: asked, requestedAt, relay } = yield* askingBots(threadId, run);
      const thread = yield* projections.getThreadShell(threadId);
      if (thread === null) return;
      const { bots, handedOver } = yield* reportRecipients(
        projections,
        thread,
        { requestedAt, completedAt: run.completedAt },
        asked,
      );
      if (bots.length === 0) return;
      const request = yield* projections.getRuntimeRequest(threadId, requestId);
      if (request?.status !== "pending") return;
      const link = formatThreadLink({ environmentId, threadId }, thread.title);
      for (const bot of bots)
        yield* tell(
          bot,
          threadId,
          `${threadId}:${requestId}`,
          (handedOver ? MOVED_NOTE : "") +
            (request.kind === "user_input"
              ? `${link} asked a question and waits for the answer. Read it with t3_pending_request action read, threadId ${threadId}, requestId ${requestId}. Answer with action respond when the user's request already settles it; otherwise ask the user first.`
              : `${link} is stuck until the user approves something there. You cannot approve it: tell the user, with the link.`),
          "updated",
          `${thread.title}: needs an answer`,
          relay?.sender === bot ? relay.replyTo : undefined,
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
      if (!isBotGroup(thread.group) || (!thread.group.launched && isPrimaryBot(thread.group)))
        continue;
      const { runs } = yield* projections.getThreadRecords(thread.id, ["runs"], {
        latestRunLimit: 1,
      });
      const run = runs.at(-1);
      if (run?.completedAt && DateTime.toEpochMillis(run.completedAt) >= since) {
        if (!thread.group.launched) {
          const { messages } = yield* projections.getThreadRecords(thread.id, ["messages"], {
            messageIds: [run.userMessageId],
          });
          if (!messages.some(({ chat }) => chat?.relay)) continue;
        }
        yield* report(thread.id, run);
      }
    }
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not read bots' missed results", { cause }),
    ),
  );

  return { report, reportQuestion, reportMissed };
});

// File the old, unowned work once, without a handover stamp or a new message.
const fileExisting = Effect.fn("Bots.fileExisting")(function* (
  store: ProjectionStore.ProjectionStoreV2Shape,
  threads: ThreadManagementService.ThreadManagementService["Service"],
) {
  const primary = yield* defaultOwner(store);
  if (!primary) return;
  const sql = yield* SqlClient.SqlClient;
  const { threads: existing } = yield* store.getShellSnapshot({ location: "active" });
  for (const thread of existing) {
    if (isBotGroup(thread.group) || thread.linkOrigin || !isListedThreadLineage(thread.lineage))
      continue;
    // A later follow-up from a bot is not the launch. Check only the first message.
    const sender =
      thread.lineage.parentThreadId ??
      (yield* sql<{ sender: ThreadId | null }>`
      SELECT json_extract(payload_json, '$.senderThreadId') AS sender
      FROM orchestration_v2_projection_messages
      WHERE thread_id = ${thread.id} AND role = 'user'
      ORDER BY created_at ASC LIMIT 1
    `)[0]?.sender;
    const group = sender ? ((yield* defaultOwner(store, sender)) ?? primary) : primary;
    yield* threads
      .dispatch({
        type: "thread.group.set",
        commandId: CommandId.make(`bot-owner:${thread.id}:${group.id}`),
        threadId: thread.id,
        group,
        expectedGroup: thread.group ?? null,
      })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not file existing thread", { cause }),
        ),
      );
  }
});

export const startReports = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagementService.ThreadManagementService;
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
  yield* forkParked(
    Stream.runForEach(engine.streamDomainEvents, (event) => settleSecretCard(threads, event)).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Bot secret card stream failed", { cause })),
    ),
  );
  const { readAsides } = yield* startQuestions((thread) => isBotMain(projections, thread));
  const place = placeQuestions(threads, yield* SecureRandom.SecureRandom);
  const { follow, catchUp } = yield* makeFollowBotChat(
    projections,
    threads,
    (threadId, runId, placed, isCatchUp) =>
      // The sweep lists questions a restart kept off the list, and knows which were closed.
      isCatchUp
        ? place(threadId, placed)
        : Effect.andThen(place(threadId, placed), readAsides(threadId, runId)),
  );
  yield* forkParked(
    Stream.runForEach(engine.streamDomainEvents, (event) => {
      const followed = follow(event);
      return followed === null ? Effect.void : Effect.forkChild(followed);
    }).pipe(Effect.catchCause((cause) => Effect.logWarning("Bot chat stream failed", { cause }))),
  );
  yield* forkParked(
    fileExisting(projections, threads).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Could not file existing threads", { cause })),
    ),
  );
  yield* forkParked(reportMissed);
  yield* forkParked(catchUp);
});
