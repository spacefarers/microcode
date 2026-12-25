import { type MessageId, Subject, SUBJECT_LIMITS, type ThreadId } from "@t3tools/contracts";
import { plainLine } from "@t3tools/shared/fork/botHighlight";
import { closeTitles, current, sameTitle } from "@t3tools/shared/fork/teammate";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

// The projects of a teammate and what it tracks in them. They are notes about the work, not work, so
// they live beside the threads and not in their events. The tables are made here rather than by a
// migration: upstream numbers those.

const SubjectJson = Schema.fromJsonString(Subject);
const decode = Schema.decodeEffect(SubjectJson);
const encode = Schema.encodeEffect(SubjectJson);

const CHANGES_KEPT = 60;
const NOTES_KEPT = 24;

export type Subjects = ReadonlyMap<string, Subject>;
type StoreError = SqlError.SqlError | Schema.SchemaError;

/** Work the teammate gave a thread: for which ask, and what it is about. */
export type HandOff = {
  readonly threadId: ThreadId;
  /** The message that brought the work to the thread. */
  readonly messageId: MessageId;
  readonly ask: MessageId | null;
  readonly about: string;
  readonly at: string;
};

export type SubjectChange = {
  readonly title?: string | undefined;
  readonly projectId?: string | undefined;
  readonly line?: string | null | undefined;
  readonly state?: string | undefined;
  readonly note?: string | undefined;
  readonly dropNote?: string | undefined;
  /** Something happened: kept in the list of changes. */
  readonly changed?: string | undefined;
  /** The person should notice it. */
  readonly isNews?: boolean | undefined;
  readonly thread?: ThreadId | undefined;
  readonly seen?: boolean | undefined;
  readonly retired?: boolean | undefined;
  readonly mergedInto?: string | undefined;
};

export class SubjectStore extends Context.Service<
  SubjectStore,
  {
    /** Everything a teammate keeps, retired and merged ones too, in the order it began. */
    readonly read: (bot: string) => Effect.Effect<Subjects, StoreError>;
    readonly create: (
      bot: string,
      subject: { readonly title: string; readonly projectId?: string | undefined },
    ) => Effect.Effect<Subject, StoreError>;
    readonly change: (
      bot: string,
      id: string,
      change: SubjectChange,
    ) => Effect.Effect<Subject | undefined, StoreError>;
    readonly handOff: (bot: string, work: HandOff) => Effect.Effect<void, StoreError>;
    /** The latest work each thread of a teammate was given, or all of one thread's, latest first. */
    readonly handOffs: (
      bot: string,
      threadId?: ThreadId,
    ) => Effect.Effect<readonly HandOff[], StoreError>;
    /** Says which project or tracked thing a thread is about, or that it is about none. */
    readonly fileThread: (
      bot: string,
      threadId: ThreadId,
      about: string | null,
    ) => Effect.Effect<void, StoreError>;
    /** What `fileThread` said. The work the teammate gave a thread itself is in `handOffs`. */
    readonly filedThreads: (
      bot: string,
    ) => Effect.Effect<ReadonlyMap<ThreadId, string | null>, StoreError>;
    /** Names the teammate whose subjects changed. */
    readonly changes: Stream.Stream<string>;
  }
>()("t3/fork/subjects/SubjectStore") {}

const cut = (text: string, max: number) => {
  const plain = text.trim();
  return plain.length <= max ? plain : `${plain.slice(0, max - 1).trimEnd()}…`;
};

export const cleanTitle = (title: string) => {
  const plain = title
    .replaceAll(/\s+/g, " ")
    .replace(/^[\s"'“”‘’`*#]+|[\s"'“”‘’`*.]+$/g, "")
    .trim();
  const short =
    plain.length <= SUBJECT_LIMITS.title
      ? plain
      : plain.slice(0, SUBJECT_LIMITS.title).replace(/\s+\S*$/, "");
  // A name such as iPhone keeps its small letter.
  return /^\p{Ll}+(?:\s|$)/u.test(short) ? short.charAt(0).toUpperCase() + short.slice(1) : short;
};

/** The words a note is known by, so the same one is kept once. */
const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

function changed(subject: Subject, change: SubjectChange, at: string): Subject {
  const notes = subject.notes.filter(
    (note) => change.dropNote === undefined || !wordsOf(note).startsWith(wordsOf(change.dropNote)),
  );
  if (change.note !== undefined && !notes.some((note) => wordsOf(note) === wordsOf(change.note!)))
    notes.push(cut(change.note.replaceAll(/\s+/g, " "), SUBJECT_LIMITS.note));
  const { line: _, retiredAt: __, ...rest } = subject;
  const line = change.line === undefined ? subject.line : (change.line ?? undefined);
  const isRetired = change.retired === undefined ? subject.retiredAt !== undefined : change.retired;
  const saysMore =
    change.state !== undefined || change.changed !== undefined || change.isNews === true;
  return {
    ...rest,
    ...(change.title === undefined ? {} : { title: cleanTitle(change.title) }),
    ...(change.projectId === undefined ? {} : { projectId: change.projectId }),
    ...(line === undefined ? {} : { line: plainLine(line, SUBJECT_LIMITS.line) }),
    ...(change.state === undefined ? {} : { state: cut(change.state, SUBJECT_LIMITS.state) }),
    notes: notes.slice(-NOTES_KEPT),
    changes:
      change.changed === undefined
        ? subject.changes
        : [...subject.changes, { at, text: plainLine(change.changed, 200) }].slice(-CHANGES_KEPT),
    threads:
      change.thread === undefined
        ? subject.threads
        : [...subject.threads.filter((id) => id !== change.thread), change.thread],
    updatedAt: saysMore ? at : subject.updatedAt,
    ...(change.isNews === true ? { newsAt: at } : {}),
    ...(change.seen === true ? { seenAt: at } : {}),
    ...(isRetired ? { retiredAt: subject.retiredAt ?? at } : {}),
    ...(change.mergedInto === undefined ? {} : { mergedInto: change.mergedInto }),
  };
}

type HandOffRow = {
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  readonly ask: MessageId | null;
  readonly about: string;
  readonly at: string;
};

export const layer = Layer.effect(
  SubjectStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const random = yield* SecureRandom.SecureRandom;
    const hub = yield* PubSub.unbounded<string>();
    // Reads what it changes, so two threads that report at once lose nothing.
    const writing = yield* Semaphore.make(1);
    yield* sql`
      CREATE TABLE IF NOT EXISTS microcode_subjects (
        bot TEXT NOT NULL, id TEXT NOT NULL, created_at TEXT NOT NULL, payload_json TEXT NOT NULL,
        PRIMARY KEY (bot, id)
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS microcode_hand_offs (
        bot TEXT NOT NULL, thread_id TEXT NOT NULL, message_id TEXT NOT NULL PRIMARY KEY,
        ask_id TEXT, about TEXT NOT NULL, at TEXT NOT NULL
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS microcode_filed_threads (
        bot TEXT NOT NULL, thread_id TEXT NOT NULL, about TEXT, PRIMARY KEY (bot, thread_id)
      )
    `;
    const now = Effect.map(DateTime.now, DateTime.formatIso);
    const save = Effect.fnUntraced(function* (bot: string, subject: Subject) {
      const payload = yield* encode(subject);
      yield* sql`
        INSERT INTO microcode_subjects (bot, id, created_at, payload_json)
        VALUES (${bot}, ${subject.id}, ${subject.createdAt}, ${payload})
        ON CONFLICT (bot, id) DO UPDATE SET payload_json = excluded.payload_json
      `;
      yield* PubSub.publish(hub, bot);
      return subject;
    });
    const read = Effect.fn("Subjects.read")(function* (bot: string) {
      const rows = yield* sql<{ readonly payload: string }>`
        SELECT payload_json AS "payload" FROM microcode_subjects
        WHERE bot = ${bot} ORDER BY created_at, id
      `;
      const subjects = yield* Effect.forEach(rows, ({ payload }) => decode(payload));
      return new Map(subjects.map((subject) => [subject.id, subject]));
    });
    return SubjectStore.of({
      read,
      create: Effect.fn("Subjects.create")(function* (bot, { title, projectId }) {
        const at = yield* now;
        const id = (yield* random.uuidV4()).slice(0, 13);
        return yield* save(bot, {
          id,
          ...(projectId === undefined ? {} : { projectId }),
          title: cleanTitle(title),
          notes: [],
          changes: [],
          threads: [],
          createdAt: at,
          updatedAt: at,
        });
      }),
      change: Effect.fn("Subjects.change")(function* (bot, id, change) {
        const subject = (yield* read(bot)).get(id);
        if (subject === undefined) return undefined;
        return yield* save(bot, changed(subject, change, yield* now));
      }, writing.withPermits(1)),
      handOff: Effect.fn("Subjects.handOff")(function* (bot, work) {
        yield* sql`
          INSERT OR REPLACE INTO microcode_hand_offs (bot, thread_id, message_id, ask_id, about, at)
          VALUES (${bot}, ${work.threadId}, ${work.messageId}, ${work.ask}, ${work.about}, ${work.at})
        `;
        yield* PubSub.publish(hub, bot);
      }),
      handOffs: Effect.fn("Subjects.handOffs")(function* (bot, threadId) {
        const rows = yield* sql<HandOffRow>`
          SELECT thread_id AS "threadId", message_id AS "messageId", ask_id AS "ask",
            about AS "about", at AS "at"
          FROM microcode_hand_offs
          WHERE bot = ${bot} AND ${threadId === undefined ? sql`TRUE` : sql`thread_id = ${threadId}`}
          ORDER BY at DESC
        `;
        if (threadId !== undefined) return rows;
        const seen = new Set<string>();
        return rows.filter((row) => !seen.has(row.threadId) && seen.add(row.threadId));
      }),
      fileThread: Effect.fn("Subjects.fileThread")(function* (bot, threadId, about) {
        yield* sql`
          INSERT OR REPLACE INTO microcode_filed_threads (bot, thread_id, about)
          VALUES (${bot}, ${threadId}, ${about})
        `;
        yield* PubSub.publish(hub, bot);
      }),
      filedThreads: Effect.fn("Subjects.filedThreads")(function* (bot) {
        const rows = yield* sql<{ readonly id: ThreadId; readonly about: string | null }>`
          SELECT thread_id AS "id", about AS "about" FROM microcode_filed_threads WHERE bot = ${bot}
        `;
        return new Map(rows.map(({ id, about }) => [id, about]));
      }),
      changes: Stream.fromPubSub(hub),
    });
  }),
);

const isProject = ({ projectId }: Subject) => projectId === undefined;

/** The projects or, with `projectId`, the things in one, that go by a title. Latest first. */
const kindOf = (subjects: Subjects, projectId: string | undefined) =>
  [...subjects.values()]
    .filter(
      (subject) =>
        subject.mergedInto === undefined &&
        (projectId === undefined
          ? isProject(subject)
          : !isProject(subject) && current(subjects, subject.projectId!)?.id === projectId),
    )
    .toReversed();

/** What a title names, also one that is no longer tracked. */
export function findSubject(
  subjects: Subjects,
  title: string,
  projectId?: string,
): Subject | undefined {
  const known = kindOf(subjects, projectId);
  const wanted = cleanTitle(title);
  const named =
    known.find((subject) => subject.title === wanted) ??
    known.find((subject) => sameTitle(subject.title, wanted));
  if (named !== undefined) return named;
  // A title that was merged away still means what took it in.
  const merged = [...subjects.values()].findLast(
    (subject) =>
      subject.mergedInto !== undefined &&
      isProject(subject) === (projectId === undefined) &&
      sameTitle(subject.title, wanted),
  );
  const now = merged && current(subjects, merged.id);
  return now !== undefined && known.includes(now) ? now : undefined;
}

/** One a new title would be mistaken for. */
export const likelySubject = (subjects: Subjects, title: string, projectId?: string) =>
  kindOf(subjects, projectId).find(
    (subject) => subject.retiredAt === undefined && closeTitles(subject.title, cleanTitle(title)),
  );
