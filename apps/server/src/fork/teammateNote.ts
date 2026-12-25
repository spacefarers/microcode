import type {
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
  Subject,
  ThreadId,
} from "@t3tools/contracts";
import { isReadByBot, threadUnder, unsentAnswers } from "@t3tools/shared/fork/botChat";
import { plainLine } from "@t3tools/shared/fork/botHighlight";
import { current, isTeammate } from "@t3tools/shared/fork/teammate";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { handleOf } from "./botChatRecord.ts";
import { withChatNote } from "./botChatNote.ts";
import { itemsOfRun } from "./botChatPlaces.ts";
import { type Subjects, SubjectStore } from "./subjects.ts";
import { type Said, readSaid } from "./teammateView.ts";

const QUOTE_MAX = 160;
const TIMES = {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
} as const;

export const when = (iso: string) =>
  new Intl.DateTimeFormat("en-US", TIMES).format(Date.parse(iso));

/** The things of a project, still tracked. */
export const thingsOf = (subjects: Subjects, projectId: string) =>
  [...subjects.values()].filter(
    (subject) =>
      subject.projectId !== undefined &&
      subject.retiredAt === undefined &&
      subject.mergedInto === undefined &&
      current(subjects, subject.projectId)?.id === projectId,
  );
export const projectsOf = (subjects: Subjects) =>
  [...subjects.values()].filter(
    (subject) =>
      subject.projectId === undefined &&
      subject.retiredAt === undefined &&
      subject.mergedInto === undefined,
  );

const lineOf = (subject: Subject) =>
  `"${subject.title}"${subject.line === undefined ? "" : ` (${subject.line})`}`;

/** What the teammate keeps, by title alone, so it names each the same way every time. */
export const indexOf = (subjects: Subjects) =>
  projectsOf(subjects)
    .map((project) => {
      const things = thingsOf(subjects, project.id);
      return `- ${project.title}${things.length === 0 ? "" : `: ${things.map(lineOf).join("; ")}`}`;
    })
    .join("\n");

/** A subject's notes as an agent reads them. */
export function describe(subject: Subject, changes = 6): readonly string[] {
  return [
    `Where it stands (${when(subject.updatedAt)}): ${subject.state ?? subject.line ?? "nothing noted yet"}`,
    ...(subject.notes.length === 0
      ? []
      : [`Goals, decisions and limits:\n${subject.notes.map((note) => `- ${note}`).join("\n")}`]),
    ...(subject.changes.length === 0
      ? []
      : [
          `What happened, latest first:\n${subject.changes
            .slice(-changes)
            .toReversed()
            .map(({ at, text }) => `- ${when(at)}: ${text}`)
            .join("\n")}`,
        ]),
  ];
}

export const titleOf = (subjects: Subjects, id: string | undefined) => {
  const subject = id === undefined ? undefined : current(subjects, id);
  if (subject === undefined) return undefined;
  const project =
    subject.projectId === undefined ? undefined : current(subjects, subject.projectId);
  return project === undefined ? subject.title : `${project.title} / ${subject.title}`;
};

/**
 * When each teammate was last told what it keeps. Lost with the server, and too old after a
 * compaction: then it is told everything again, which costs less than what a lost title does.
 */
const told = new Map<ThreadId, string>();

const compactedAt = Effect.fnUntraced(function* (sql: SqlClient.SqlClient, threadId: ThreadId) {
  const [row] = yield* sql<{ readonly at: string | null }>`
    SELECT MAX(updated_at) AS "at" FROM orchestration_v2_projection_turn_items
    WHERE thread_id = ${threadId} AND type IN ('compaction', 'handoff')
  `;
  return row?.at ?? "";
});

const newsSince = (subjects: Subjects, said: readonly Said[], since: string) => {
  const passed = said.filter(({ from, at }) => from !== undefined && at > since);
  const lines = passed.map(
    ({ id, about, text }) =>
      `- ${titleOf(subjects, about) ?? "A thread"} answered them (${handleOf(id)}): "${plainLine(text, QUOTE_MAX)}"`,
  );
  const answered = new Set(passed.map(({ about }) => about && current(subjects, about)?.id));
  for (const subject of subjects.values()) {
    const change = subject.changes.at(-1);
    if (change === undefined || change.at <= since || answered.has(subject.id)) continue;
    lines.push(`- ${titleOf(subjects, subject.id)}: ${change.text}`);
  }
  return lines;
};

/** A message to the teammate with where it was written and what changed since its last turn. */
const makeTeammateNote = Effect.gen(function* () {
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);
  const store = yield* Effect.serviceOption(SubjectStore);
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  return Effect.fn("Teammate.note")(
    function* (
      text: string,
      message: Pick<
        OrchestrationV2ConversationMessage,
        "id" | "text" | "attachments" | "creationSource" | "scheduledTaskId" | "chat" | "runId"
      >,
      thread: Pick<OrchestrationV2AppThread, "id" | "group">,
    ) {
      if (Option.isNone(sql) || Option.isNone(store) || !isTeammate(thread.group)) return text;
      // A command's text goes to the provider as it is, and a turn that goes on has no words.
      if (
        message.text.trimStart().startsWith("/") ||
        (text === "" && message.attachments.length === 0)
      )
        return text;
      const subjects = yield* store.value.read(thread.group.id);
      const said = yield* readSaid(sql.value, thread.id, QUOTE_MAX * 2);
      const now = DateTime.formatIso(yield* DateTime.now);
      const last = told.get(thread.id);
      const isFresh = last !== undefined && last > (yield* compactedAt(sql.value, thread.id));
      told.set(thread.id, now);
      const index = indexOf(subjects);
      const isWritten =
        message.creationSource !== "server" && message.scheduledTaskId === undefined;
      const pages = new Set<string>();
      const typedIn =
        message.chat?.typedIn === undefined ? undefined : current(subjects, message.chat.typedIn);
      if (typedIn !== undefined) {
        pages.add(typedIn.id);
        for (const { id } of thingsOf(subjects, typedIn.id)) pages.add(id);
      }
      const lastThere = said.findLast(
        ({ role, about, at }) =>
          role === "assistant" &&
          about !== undefined &&
          at < now &&
          pages.has(current(subjects, about)?.id ?? ""),
      );
      const items =
        message.runId === null ? [] : yield* itemsOfRun(projections, thread.id, message.runId);
      const unanswered = items.filter(
        (item, index) =>
          isReadByBot(item) &&
          "messageId" in item &&
          item.messageId !== message.id &&
          !items
            .slice(index)
            .some(
              (later) =>
                later.type === "assistant_message" &&
                later.chat?.sent === true &&
                later.chat.replyTo === threadUnder(item),
            ),
      );
      const { runs } = yield* projections.getThreadRecords(thread.id, ["runs"], {
        latestRunLimit: 3,
      });
      const before = runs.findLast(
        ({ id, status }) => id !== message.runId && status === "completed",
      );
      const lastTurn =
        before === undefined ? [] : yield* itemsOfRun(projections, thread.id, before.id);
      const forgot =
        isFresh &&
        unsentAnswers(lastTurn, true).size > 0 &&
        !lastTurn.some((item) => item.type === "assistant_message" && item.chat?.sent);
      const news = isFresh ? newsSince(subjects, said, last) : [];
      const note = [
        ...(isWritten
          ? [`This message's id: ${handleOf(message.chat?.copyOf ?? message.id)}`]
          : []),
        ...(isFresh
          ? news.length === 0
            ? []
            : [`Since your last turn, seen by the user already:\n${news.slice(-12).join("\n")}`]
          : [
              index === ""
                ? "You keep no project yet."
                : `Your index of projects and what you track in each. \`look_up\` tells more of any:\n${index}`,
            ]),
        ...unanswered.map(
          (item) =>
            `You have not answered ${"messageId" in item ? handleOf(item.messageId) : ""}, "${item.type === "user_message" ? plainLine(item.text, QUOTE_MAX) : ""}", yet.`,
        ),
        ...(forgot
          ? ["Your last turn ended in plain text, so it was shown for you. Use `tell_user`."]
          : []),
      ];
      // Before the words, since it decides what a short message such as "revert that" is about.
      const onScreen =
        typedIn === undefined
          ? ""
          : `<on_screen>\nThe user wrote this on the page of ${titleOf(subjects, typedIn.id)}${lastThere === undefined ? "" : `, where the last answer was: "${plainLine(lastThere.text, QUOTE_MAX)}"`}. Words that mean nothing alone, such as "why?", "is it done?" or "revert that", are about this. Anything else is about what it says, whichever project that is.\n</on_screen>\n\n`;
      return `${onScreen}${text}${note.length === 0 ? "" : `\n\n<chat_note>\nAdded by Microcode, not by the sender.\n${note.join("\n")}\n</chat_note>`}`;
    },
    // The note helps; the message itself must arrive whatever happens to it.
    (effect, text, message) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not add the note to a teammate's message", {
            messageId: message.id,
            cause,
          }).pipe(Effect.as(text)),
        ),
      ),
  );
});

/** Adds what a bot is told beside a message: the teammate's note, or any other bot's. */
export const makeChatNote = Effect.gen(function* () {
  const withTeammateNote = yield* makeTeammateNote;
  return (...input: Parameters<typeof withChatNote>) => {
    const [, text, message, thread] = input;
    return thread !== null && isTeammate(thread.group)
      ? withTeammateNote(text, message, thread)
      : withChatNote(...input);
  };
});
