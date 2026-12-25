import {
  type BotQuestion,
  BotQuestionsError,
  CommandId,
  MessageId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Command,
  type OrchestrationV2ThreadShell,
  type RunId,
  type ThreadGroup,
  type ThreadId,
} from "@t3tools/contracts";
import { withoutChoices } from "@t3tools/shared/fork/botChat";
import { asksQuestion, isBotConversation, questionLine } from "@t3tools/shared/fork/botHighlight";
import {
  BOT_STAMP_COMMAND,
  isBotGroup,
  openBotQuestion,
  openBotQuestions,
  withBotQuestions,
} from "@t3tools/shared/fork/threadBots";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { unsentMessages } from "./botChatEvents.ts";
import * as BotChatMode from "./botChatMode.ts";
import { closeSecretCards, sweepSecretCards } from "./botSecretCards.ts";
import { listQuestions, QUESTION_DISMISSED_PREFIX } from "./openQuestionsNote.ts";

// A bot's open questions live on its main thread's group, so every client shows the same list. A
// later message closes none of them: neither the bot's nor the person's says which one it settles.
// Only the bot can tell, so each message that reaches it names what is open, and it closes those.

/** Reminders double their wait each time and stop after this many, so a bot never nags. */
const REMINDERS_MAX = 3;
/** Older questions stay open, but belong to work the person has moved on from. */
const REMIND_MAX_AGE_MS = 72 * 3_600_000;
export const QUESTION_REMINDER_PREFIX = "message:bot-question-reminder:";
/** Messages this server has read, so a question closed since is not opened by a late update. */
const READ_KEPT = 1_000;
/** How far back a sweep looks for a question that a restart or an error kept off the list. */
const MISSED_MAX_AGE_MS = 24 * 3_600_000;

const ago = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  return minutes < 90 ? `${minutes} minutes` : `${Math.round(minutes / 60)} hours`;
};

type Threads<E, F> = {
  readonly getThreadShell: (
    threadId: ThreadId,
  ) => Effect.Effect<OrchestrationV2ThreadShell | null, E>;
  readonly dispatch: (command: {
    readonly type: "thread.group.set";
    readonly commandId: CommandId;
    readonly threadId: ThreadId;
    readonly group: ThreadGroup;
    readonly expectedGroup: ThreadGroup;
  }) => Effect.Effect<unknown, F>;
};

/** Handed to another machine, where the bot asks its open questions again. */
export const hasMoved = ({ handoff }: OrchestrationV2ThreadShell) => handoff?.state === "departed";
export const isMoving = ({ handoff }: OrchestrationV2ThreadShell) => handoff?.state === "departing";

/** Changes a bot's open questions, again when another stamp got in between. Returns what is open. */
export const changeQuestions = Effect.fn("BotQuestions.change")(function* <E, F>(
  threads: Threads<E, F>,
  threadId: ThreadId,
  change: (questions: readonly BotQuestion[], group: ThreadGroup) => readonly BotQuestion[],
  /** Up to when every message was read, for a bot that has asked nothing yet. */
  readTo?: string,
) {
  const random = yield* SecureRandom.SecureRandom;
  return yield* Effect.gen(function* () {
    const shell = yield* threads.getThreadShell(threadId);
    const group = shell?.group;
    if (!isBotConversation(group) || !group) return [];
    const open = openBotQuestions({ group });
    const next = change(open, group);
    if (next === open) return open;
    yield* threads.dispatch({
      type: "thread.group.set",
      commandId: CommandId.make(`${BOT_STAMP_COMMAND}${yield* random.uuidV4()}`),
      threadId,
      group: withBotQuestions(
        readTo === undefined ? group : { ...group, questionsReadTo: readTo },
        next,
      ),
      expectedGroup: group,
    });
    return next;
  }).pipe(Effect.retry({ times: 5 }));
});

/** Text a bot did not send may ask, and is filed only once its turn ends. */
export const placeQuestions =
  <E, F>(threads: Threads<E, F>, random: SecureRandom.SecureRandom["Service"]) =>
  (threadId: ThreadId, placed: ReadonlyMap<MessageId, MessageId | undefined>) =>
    placed.size === 0
      ? Effect.void
      : changeQuestions(threads, threadId, (questions) =>
          questions.some(
            ({ messageId, replyTo }) => replyTo !== placed.get(messageId) && placed.has(messageId),
          )
            ? questions.map((question) => {
                const replyTo = placed.get(question.messageId);
                return replyTo === undefined ? question : { ...question, replyTo };
              })
            : questions,
        ).pipe(
          Effect.provideService(SecureRandom.SecureRandom, random),
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not file a bot's question", { threadId, cause }),
          ),
        );

type Telling = Pick<
  ThreadManagementService.ThreadManagementServiceShape,
  "dispatch" | "getThreadRecords"
>;

export const wasTold = (threads: Telling, threadId: ThreadId, messageId: MessageId) =>
  threads
    .getThreadRecords(threadId, ["messages"], { messageIds: [messageId] })
    .pipe(Effect.map(({ messages }) => messages.length > 0));

/**
 * Tells the bot something once. A refused command is refused for good under its id, so a later
 * attempt needs another, unless one of those got the message through already.
 */
export const tellOnce = Effect.fnUntraced(function* (
  threads: Telling,
  command: Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>,
) {
  const random = yield* SecureRandom.SecureRandom;
  if (yield* wasTold(threads, command.threadId, command.messageId)) return;
  yield* threads.dispatch(command).pipe(
    Effect.catch(() =>
      Effect.flatMap(random.uuidV4(), (attempt) =>
        threads.dispatch({
          ...command,
          commandId: CommandId.make(`${command.commandId}:${attempt}`),
        }),
      ),
    ),
  );
});

/** The questions without those `closes` picks, or the same list when it picks none. */
export const without = (
  questions: readonly BotQuestion[],
  closes: (question: BotQuestion) => boolean,
) => (questions.some(closes) ? questions.filter((question) => !closes(question)) : questions);

/**
 * The questions once the bot asked something. Asked again after a `reminder`, it stands for every
 * question that one listed, and keeps their count of reminders. Any other stays.
 */
export function withAsked(
  questions: readonly BotQuestion[],
  { text, ...asked }: Pick<BotQuestion, "at" | "messageId" | "text" | "replyTo">,
  reminder: string | null,
): readonly BotQuestion[] {
  if (questions.some(({ messageId }) => messageId === asked.messageId)) return questions;
  const replaced = questions.filter((one) => reminder?.includes(listQuestions([one])));
  if (replaced.length === 0) return [...questions, { ...asked, text: questionLine(text) }];
  const reminders = replaced
    .map((one) => one.reminders ?? [])
    .reduce((most, own) => (own.length > most.length ? own : most));
  const before = replaced.flatMap((one) => [...(one.asked ?? []), one.at]).toSorted();
  return [
    ...questions.filter((one) => !replaced.includes(one)),
    {
      ...asked,
      text: questionLine(text, before.length),
      asked: before,
      reminders,
    },
  ];
}

const firstAskedAt = ({ at, asked = [] }: BotQuestion) => Date.parse(asked[0] ?? at);

/**
 * What a bot's unanswered questions need next: nothing, or a reminder that wakes the bot to ask
 * again.
 */
export function questionReminder(
  questions: readonly BotQuestion[],
  minutes: number,
  nowMs: number,
) {
  const due = questions.find((question) => {
    const { reminders = [] } = question;
    const askedAt = firstAskedAt(question);
    const last = reminders.length === 0 ? askedAt : Date.parse(reminders.at(-1)!);
    return (
      reminders.length < REMINDERS_MAX &&
      askedAt >= nowMs - REMIND_MAX_AGE_MS &&
      nowMs >= last + minutes * 60_000 * 2 ** reminders.length
    );
  });
  if (due === undefined) return null;
  const count = due.reminders?.length ?? 0;
  const oldest = Math.min(...questions.map(firstAskedAt));
  const one = questions.length === 1;
  return {
    key: `${due.at}:${count}`,
    text: [
      `${one ? "Your question" : `Your ${questions.length} questions`} to the user ${one ? "has" : "have"} gone unanswered for ${ago(nowMs - oldest)}:`,
      listQuestions(questions),
      `You own the work that waits on ${one ? "it" : "them"}. First close with \`close_question\` whatever the user has answered or no longer matters. If any still waits, ask again now in one short message that starts with \`Question:\`, each in a line with the link to the thread that waits. That message takes the place of ${one ? "the one" : "all those"} above, so leave none out that still waits. If nothing does, end your turn without a message. This is reminder ${count + 1} of ${REMINDERS_MAX}.`,
    ].join("\n\n"),
  };
}

/**
 * Keeps bots' questions: opens one for each message a bot asks in, and wakes a bot whose questions
 * sat unanswered, so its blocked work moves again.
 */
export const startQuestions = Effect.fnUntraced(function* <E>(
  isBotMain: (thread: OrchestrationV2ThreadShell) => Effect.Effect<boolean, E>,
) {
  const engine = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const sql = yield* SqlClient.SqlClient;
  const read = new Set<string>();
  const startedAt = yield* DateTime.now;
  const isChatOn = yield* BotChatMode.readIsOn;
  const random = yield* SecureRandom.SecureRandom;

  /** The reminder a message answers, if that is all its turn was about. */
  const reminderOf = Effect.fnUntraced(function* (message: OrchestrationV2ConversationMessage) {
    let runId = message.runId;
    while (runId !== null) {
      const { messages } = yield* projections.getThreadRecords(message.threadId, ["messages"], {
        messageRoles: ["user"],
        messageRunIds: [runId],
      });
      const [only, ...others] = messages;
      if (only === undefined || others.length > 0) return null;
      if (only.id.startsWith(QUESTION_REMINDER_PREFIX)) return only.text;
      // A turn that was cut off goes on in a later run.
      const { runs } = yield* projections.getThreadRecords(message.threadId, ["runs"], {
        runIds: [runId],
      });
      const [run] = runs;
      runId =
        run?.restartContinuationOfRunId ??
        run?.manualContinuationOfRunId ??
        run?.usageLimitContinuationOfRunId ??
        null;
    }
    return null;
  });

  const open = Effect.fn("BotQuestions.open")(function* (
    message: OrchestrationV2ConversationMessage,
    missed: boolean,
  ) {
    const at = DateTime.formatIso(message.createdAt);
    const reminder = yield* reminderOf(message);
    yield* changeQuestions(engine, message.threadId, (questions, group) =>
      // One that was listed while a sweep read it may be closed by now.
      missed && (group.questionsReadTo ?? at) >= at
        ? questions
        : withAsked(
            questions,
            {
              at,
              messageId: message.id,
              // Its choices end the text, and are not what it asks.
              text: group.teammate
                ? withoutChoices(message.text, message.chat?.choices)
                : message.text,
              ...(message.chat?.replyTo === undefined ? {} : { replyTo: message.chat.replyTo }),
            },
            reminder,
          ),
    );
  });

  // Imported history was asked, and maybe answered, somewhere else.
  const asks = (message: OrchestrationV2ConversationMessage) =>
    message.role === "assistant" &&
    (message.creationSource === "provider" || message.chat?.sent === true) &&
    !message.streaming &&
    message.chat?.deletedAt === undefined &&
    asksQuestion(message.text);
  /** A message filed, described, edited or taken back later: it asked, if at all, when it came. */
  const isRewrite = ({ chat }: OrchestrationV2ConversationMessage) =>
    chat !== undefined &&
    (chat.sent !== true || chat.editedAt !== undefined || chat.deletedAt !== undefined);
  /** Asked before this server ran, which the sweep lists if it was missed. It may be closed by now. */
  const isEarlier = ({ createdAt }: OrchestrationV2ConversationMessage) =>
    DateTime.isLessThan(createdAt, startedAt);
  /** Text a bot with chat tools wrote beside them. Whether anybody reads it shows as the turn ends. */
  const isAside = (message: OrchestrationV2ConversationMessage) =>
    message.chat?.sent !== true && isChatOn(message.threadId);

  const readMessage = Effect.fn("BotQuestions.readMessage")(
    function* (message: OrchestrationV2ConversationMessage) {
      const thread = yield* projections.getThreadShell(message.threadId);
      if (thread !== null && (yield* isBotMain(thread))) yield* open(message, false);
    },
    (effect, { threadId }) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not keep a bot's questions", { threadId, cause }),
        ),
      ),
  );

  const readAsides = Effect.fn("BotQuestions.readAsides")(
    function* (threadId: ThreadId, runId: RunId) {
      for (const message of yield* unsentMessages(projections, threadId, runId)) {
        if (!asks(message) || read.has(message.id)) continue;
        read.add(message.id);
        yield* readMessage(message);
      }
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not read a bot's unsent questions", { threadId, cause }),
        ),
      ),
  );

  yield* forkParked(
    Stream.runForEach(engine.streamDomainEvents, (event) => {
      if (event.type !== "message.updated") return Effect.void;
      const message = event.payload;
      if (
        !asks(message) ||
        isAside(message) ||
        isRewrite(message) ||
        isEarlier(message) ||
        read.has(message.id)
      )
        return Effect.void;
      read.add(message.id);
      if (read.size > READ_KEPT) read.delete(read.values().next().value!);
      return readMessage(message);
    }).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Bot question stream failed", { cause })),
    ),
  );

  /** Lists what the stream missed, or the one question an older version stamped by its time. */
  const catchUp = Effect.fn("BotQuestions.catchUp")(function* (
    thread: OrchestrationV2ThreadShell,
    now: DateTime.Utc,
  ) {
    const { questions, questionsReadTo } = thread.group ?? {};
    const askedAt =
      questions === undefined
        ? openBotQuestion({
            group: thread.group,
            latestUserAuthoredMessageAt: thread.latestUserAuthoredMessageAt
              ? DateTime.formatIso(thread.latestUserAuthoredMessageAt)
              : null,
          })
        : null;
    if (askedAt === null && questionsReadTo === undefined) {
      // From here on, what is newer was missed. What is older belongs to the older version's rule.
      yield* changeQuestions(engine, thread.id, (open) => [...open], DateTime.formatIso(now));
      return;
    }
    const oldest = DateTime.formatIso(DateTime.subtract(now, { milliseconds: MISSED_MAX_AGE_MS }));
    const rows = yield* sql<{ readonly id: MessageId }>`
      SELECT message_id AS "id"
      FROM orchestration_v2_projection_messages
      WHERE thread_id = ${thread.id} AND role = 'assistant' AND streaming = 0
        AND ${
          askedAt === null
            ? sql`created_at > ${questionsReadTo!} AND created_at >= ${oldest}`
            : sql`created_at = ${askedAt}`
        }
      ORDER BY created_at, message_id
    `;
    if (rows.length === 0) return;
    const { messages } = yield* projections.getThreadRecords(thread.id, ["messages"], {
      messageIds: rows.map(({ id }) => id),
    });
    for (const message of messages) {
      if (!asks(message)) continue;
      if (
        isAside(message) &&
        (message.runId === null ||
          message.runId === thread.activeRunId ||
          !(yield* unsentMessages(projections, thread.id, message.runId)).some(
            ({ id }) => id === message.id,
          ))
      )
        continue;
      yield* open(message, questionsReadTo !== undefined);
    }
  });

  const remind = Effect.fn("BotQuestions.remind")(function* (
    thread: OrchestrationV2ThreadShell,
    minutes: number,
    now: DateTime.Utc,
  ) {
    // A card stays in front of the person as it is. To ask again would only open another.
    const questions = openBotQuestions({ group: thread.group }).filter(
      ({ card }) => card === undefined,
    );
    const reminder = questionReminder(questions, minutes, DateTime.toEpochMillis(now));
    if (reminder === null) return;
    const key = `${thread.id}:${reminder.key}`;
    const { messages } = yield* projections.getThreadRecords(thread.id, ["messages"], {
      messageIds: questions.map(({ messageId }) => messageId),
    });
    // Asked again where it was asked, unless the questions stand in several places.
    const [place, ...others] = new Set(messages.map(({ chat }) => chat?.replyTo));
    yield* tellOnce(threads, {
      type: "message.dispatch",
      ...(place === undefined || others.length > 0 ? {} : { chat: { replyTo: place } }),
      commandId: CommandId.make(`server:bot-question-reminder:${key}`),
      threadId: thread.id,
      messageId: MessageId.make(`${QUESTION_REMINDER_PREFIX}${key}`),
      text: reminder.text,
      notification: {
        source: { kind: "system" },
        outcome: "updated",
        summary: "Unanswered question",
      },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
    });
    const reminded = new Set(questions.map(({ at }) => at));
    yield* changeQuestions(engine, thread.id, (open) =>
      open.map((question) =>
        reminded.has(question.at)
          ? { ...question, reminders: [...(question.reminders ?? []), DateTime.formatIso(now)] }
          : question,
      ),
    );
  });

  const sweep = Effect.gen(function* () {
    const minutes = (yield* settings.getSettings).botQuestionReminderMinutes;
    const now = yield* DateTime.now;
    const { threads: active } = yield* projections.getShellSnapshot({ location: "active" });
    for (const thread of active) {
      if (!isBotGroup(thread.group) || thread.group.launched === true || thread.archivedAt !== null)
        continue;
      if (isMoving(thread) || hasMoved(thread)) continue;
      yield* Effect.gen(function* () {
        if (!(yield* isBotMain(thread))) return;
        yield* catchUp(thread, now);
        // A busy bot is already working, and a message would bring back one the person archived.
        // The sidebar shows a teammate's questions until they are answered, so nothing asks again.
        if (
          minutes === null ||
          thread.group?.teammate === true ||
          thread.activeRunId !== null ||
          thread.settledOverride === "settled"
        )
          return;
        yield* remind(thread, minutes, now);
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not go through a bot's questions", {
            threadId: thread.id,
            cause,
          }),
        ),
      );
    }
    // The person may have made a bot a plain thread since, and its cards still wait on them.
    yield* sweepSecretCards(
      threads,
      active.filter((thread) => !isMoving(thread) && !hasMoved(thread)),
      DateTime.toEpochMillis(now),
    );
  }).pipe(Effect.catchCause((cause) => Effect.logWarning("Bot question sweep failed", { cause })));

  yield* forkParked(sweep.pipe(Effect.repeat(Schedule.spaced("5 minutes"))));

  return {
    /** Call once what a turn left unsent is filed, so its questions are listed where they stand. */
    readAsides: (threadId: ThreadId, runId: RunId) =>
      isChatOn(threadId)
        ? readAsides(threadId, runId).pipe(Effect.provideService(SecureRandom.SecureRandom, random))
        : Effect.void,
  };
});

/** The person will not answer these. The bot hears it, since it owns the work that waited. */
export const makeDismissQuestions = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const random = yield* SecureRandom.SecureRandom;
  return Effect.fn("BotQuestions.dismiss")(
    function* (threadId: ThreadId, questions: ReadonlyArray<string>) {
      const shell = yield* threads.getThreadShell(threadId);
      const picked = openBotQuestions({ group: shell?.group }).filter(({ at }) =>
        questions.includes(at),
      );
      // A declined card tells the bot itself, and leaves the list once it did.
      yield* closeSecretCards(threads, threadId, picked, "declined");
      const dismissed = picked.filter(({ card }) => card === undefined);
      if (shell === null || dismissed.length === 0) return;
      const key = `${threadId}:${dismissed.map(({ at }) => at).join(",")}`;
      const one = dismissed.length === 1;
      const [place, ...others] = new Set(dismissed.map(({ replyTo }) => replyTo));
      // Told first: were only that to fail, the work would wait on a question nobody sees.
      // A message would bring back a bot the person archived, and cannot reach one that moved.
      if (shell.settledOverride !== "settled" && !hasMoved(shell))
        yield* tellOnce(threads, {
          type: "message.dispatch",
          commandId: CommandId.make(`server:bot-question-dismissed:${key}`),
          threadId,
          messageId: MessageId.make(`${QUESTION_DISMISSED_PREFIX}${key}`),
          text: [
            `The user dismissed ${one ? "your question" : `${dismissed.length} of your questions`} without an answer:`,
            listQuestions(dismissed),
            `Don't ask ${one ? "it" : "them"} again. Drop the work that waited on ${one ? "it" : "them"}, or go on without the answer where that is safe. End your turn without a message unless the user must know something.`,
          ].join("\n\n"),
          ...(place === undefined || others.length > 0 ? {} : { chat: { replyTo: place } }),
          notification: {
            source: { kind: "system" },
            outcome: "updated",
            summary: one ? "Question dismissed" : "Questions dismissed",
          },
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          createdBy: "agent",
          creationSource: "server",
        });
      yield* changeQuestions(threads, threadId, (open) =>
        without(open, (one) => one.card === undefined && questions.includes(one.at)),
      );
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.provideService(SecureRandom.SecureRandom, random),
        Effect.tapCause((cause) =>
          Effect.logWarning("Could not dismiss a bot's question", { threadId, cause }),
        ),
        Effect.mapError(() => new BotQuestionsError({ threadId })),
      ),
  );
});
