import { CommandId, MessageId, type OrchestrationV2ThreadShell } from "@t3tools/contracts";
import { asksQuestion, questionText } from "@t3tools/shared/fork/botHighlight";
import { botMain, isBotGroup } from "@t3tools/shared/fork/threadBots";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ServerSettings from "../serverSettings.ts";

/** Reminders double their wait each time and stop after this many, so a bot never nags. */
const REMINDERS_MAX = 3;
/** Older questions belong to work the person has moved on from. */
const QUESTION_MAX_AGE_HOURS = 72;
const QUESTION_SNIPPET_CHARS = 300;
export const QUESTION_REMINDER_PREFIX = "message:bot-question-reminder:";

type Row = {
  readonly id: string;
  readonly role: string;
  readonly createdAt: string;
  readonly runId: string | null;
  readonly text: string | null;
  readonly createdBy: string | null;
  readonly creationSource: string | null;
  readonly notified: number;
  readonly scheduledTaskId: string | null;
  readonly idleCompaction: string | null;
};

/** Anything the person or a bridge sent counts as an answer, even "drop it". Automation does not. */
const answers = (row: Row) =>
  row.role === "user" &&
  !row.id.startsWith(QUESTION_REMINDER_PREFIX) &&
  row.notified === 0 &&
  row.scheduledTaskId === null &&
  row.idleCompaction === null &&
  row.creationSource !== "server";

const ago = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  return minutes < 90 ? `${minutes} minutes` : `${Math.round(minutes / 60)} hours`;
};

/**
 * What a bot's unanswered questions need next: nothing, or a reminder that wakes the bot to ask
 * again. Read from the thread itself each time, so restarts and answers need no stored state.
 */
export function questionReminder(rows: ReadonlyArray<Row>, minutes: number, nowMs: number) {
  const pending: Row[] = [];
  for (const row of rows) {
    if (answers(row)) break;
    pending.push(row);
  }
  const reminders = pending.filter((row) => row.id.startsWith(QUESTION_REMINDER_PREFIX));
  const reminderRuns = new Set(reminders.flatMap((row) => (row.runId === null ? [] : [row.runId])));
  const questions = pending.filter(
    (row) => row.role === "assistant" && row.text !== null && asksQuestion(row.text),
  );
  const open = questions.filter((row) => row.runId === null || !reminderRuns.has(row.runId));
  const count = reminders.length;
  if (open.length === 0 || count >= REMINDERS_MAX) return null;
  const latest = reminders[0];
  // A reminder the bot answered without asking again means nothing waits on the person now.
  if (latest !== undefined && !questions.some((row) => row.createdAt > latest.createdAt))
    return null;
  const oldest = open.at(-1)!;
  const since = Date.parse(latest?.createdAt ?? oldest.createdAt);
  if (nowMs < since + minutes * 60_000 * 2 ** count) return null;
  const asked = open
    .toReversed()
    .map((row) => `- ${questionText(row.text!).slice(0, QUESTION_SNIPPET_CHARS)}`);
  const one = open.length === 1;
  return {
    key: `${oldest.id}:${count}`,
    text: [
      `${one ? "Your question" : `Your ${open.length} questions`} to the user ${one ? "has" : "have"} gone unanswered for ${ago(nowMs - Date.parse(oldest.createdAt))}:`,
      asked.join("\n"),
      `You own the work that waits on ${one ? "it" : "them"}. If it still waits, ask again now in one short message that starts with \`Question:\`, every open question together, each in a line with the link to the thread that waits. If nothing waits any more, end your turn without a message. This is reminder ${count + 1} of ${REMINDERS_MAX}.`,
    ].join("\n\n"),
  };
}

/** Wakes a bot whose question to the person sat unanswered, so its blocked work moves again. */
export const startQuestionReminders = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const sql = yield* SqlClient.SqlClient;

  const remind = Effect.fn("BotQuestions.remind")(function* (
    thread: OrchestrationV2ThreadShell,
    minutes: number,
    nowMs: number,
  ) {
    const since = DateTime.formatIso(
      DateTime.makeUnsafe(nowMs - QUESTION_MAX_AGE_HOURS * 3_600_000),
    );
    const rows = yield* sql<Row>`
        SELECT
          message_id AS "id",
          role,
          created_at AS "createdAt",
          run_id AS "runId",
          json_extract(payload_json, '$.text') AS "text",
          json_extract(payload_json, '$.createdBy') AS "createdBy",
          json_extract(payload_json, '$.creationSource') AS "creationSource",
          json_type(payload_json, '$.notification') IS NOT NULL AS "notified",
          json_extract(payload_json, '$.scheduledTaskId') AS "scheduledTaskId",
          json_extract(payload_json, '$.idleCompaction') AS "idleCompaction"
        FROM orchestration_v2_projection_messages
        WHERE thread_id = ${thread.id} AND streaming = 0 AND created_at >= ${since}
        ORDER BY created_at DESC, message_id DESC
        LIMIT 500
      `;
    const reminder = questionReminder(rows, minutes, nowMs);
    if (reminder === null) return;
    const key = `${thread.id}:${reminder.key}`;
    yield* engine.dispatch({
      type: "message.dispatch",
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
  });

  const sweep = Effect.gen(function* () {
    const minutes = (yield* settings.getSettings).botQuestionReminderMinutes;
    if (minutes === null) return;
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    const { threads } = yield* projections.getShellSnapshot({ location: "active" });
    const groups = new Map<string, OrchestrationV2ThreadShell[]>();
    for (const thread of threads)
      if (isBotGroup(thread.group) && thread.archivedAt === null)
        groups.set(thread.group.id, [...(groups.get(thread.group.id) ?? []), thread]);
    for (const members of groups.values()) {
      const main = botMain(
        members.map((member) => ({
          id: member.id,
          group: member.group,
          createdAt: DateTime.formatIso(member.createdAt),
        })),
      );
      const thread = members.find((member) => member.id === main?.id);
      // A busy bot is already working; its question waits until it is idle again.
      if (thread === undefined || thread.activeRunId !== null) continue;
      yield* remind(thread, minutes, nowMs).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not remind a bot of its question", {
            threadId: thread.id,
            cause,
          }),
        ),
      );
    }
  }).pipe(Effect.catchCause((cause) => Effect.logWarning("Bot question sweep failed", { cause })));

  yield* sweep.pipe(Effect.repeat(Schedule.spaced("5 minutes")));
});
