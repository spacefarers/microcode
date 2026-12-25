import * as Schema from "effect/Schema";

import { IsoDateTime, MessageId, ThreadId } from "./baseSchemas.ts";
import { OrchestrationV2ProjectedTurnItem } from "./orchestrationV2.ts";
import { BotSendInput } from "./botChat.ts";

// A teammate is the one bot that keeps the whole sidebar: projects, and in each the things it keeps
// track of. Both are a `Subject`; a project is one without a `projectId`.

const TITLE_MAX = 60;
const LINE_MAX = 60;
const STATE_MAX = 1_200;
const NOTE_MAX = 400;

const Title = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));

/** What is known of a project or of one thing tracked in it. */
export const Subject = Schema.Struct({
  id: Schema.String,
  projectId: Schema.optional(Schema.String),
  title: Schema.String,
  /** The state in about five words, for the sidebar. */
  line: Schema.optional(Schema.String),
  /** Where it stands, in full. */
  state: Schema.optional(Schema.String),
  /** What later work must know: goals, decisions, limits. */
  notes: Schema.Array(Schema.String),
  /** What happened, oldest first. */
  changes: Schema.Array(Schema.Struct({ at: IsoDateTime, text: Schema.String })),
  /** The threads that worked on it, the latest last. */
  threads: Schema.Array(ThreadId),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  /** When something last happened that the person should notice, and when they last looked. */
  newsAt: Schema.optional(IsoDateTime),
  seenAt: Schema.optional(IsoDateTime),
  /** No longer tracked. It returns by itself when it comes up again. */
  retiredAt: Schema.optional(IsoDateTime),
  /** Another subject took in all of it, and everything that names this one means that one. */
  mergedInto: Schema.optional(Schema.String),
});
export type Subject = typeof Subject.Type;

/** `working` while a thread is on it, `waiting` while its threads only wait for something. */
export const SubjectActivity = Schema.Literals(["needs-you", "working", "waiting"]);
export type SubjectActivity = typeof SubjectActivity.Type;

/** A thread that runs or waits for something. */
export const RunningThread = Schema.Struct({
  id: ThreadId,
  title: Schema.String,
  state: Schema.Literals(["working", "waiting"]),
});
export type RunningThread = typeof RunningThread.Type;

const SubjectRow = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  line: Schema.optional(Schema.String),
  state: Schema.optional(Schema.String),
  activity: Schema.optional(SubjectActivity),
  unread: Schema.Boolean,
  /** It has something to show for itself lately, so the sidebar lists it. */
  fresh: Schema.Boolean,
  /** When it last changed. */
  at: IsoDateTime,
  /** Every thread that is on it now, in the order they began. */
  threads: Schema.Array(RunningThread),
});
export const TrackedRow = SubjectRow;
export type TrackedRow = typeof TrackedRow.Type;
export const ProjectRow = Schema.Struct({
  ...SubjectRow.fields,
  tracked: Schema.Array(TrackedRow),
});
export type ProjectRow = typeof ProjectRow.Type;

export const TeammateInput = Schema.Struct({ threadId: ThreadId });
/** An answer the person has not seen, or a question that waits on them. */
export const TeammateNews = Schema.Struct({
  id: MessageId,
  kind: Schema.Literals(["answer", "question"]),
  at: IsoDateTime,
  /** When they asked, for something that answers them. */
  askedAt: Schema.optional(IsoDateTime),
  /** The teammate wrote it itself, not a thread it gave the work to. */
  own: Schema.Boolean,
  about: Schema.optional(Schema.String),
  /** What it is about, and how it begins. */
  title: Schema.String,
  text: Schema.String,
});
export type TeammateNews = typeof TeammateNews.Type;
export const TeammateProjects = Schema.Struct({
  projects: Schema.Array(ProjectRow),
  news: Schema.Array(TeammateNews),
  /** Every other thread that runs now, which belongs to no project as far as anybody can tell. */
  unfiled: Schema.Array(RunningThread),
});
export type TeammateProjects = typeof TeammateProjects.Type;

export const TeammatePageInput = Schema.Struct({
  threadId: ThreadId,
  /** A project or a tracked thing. Left out, the whole conversation. */
  subject: Schema.optional(Schema.String),
  /** How many of the latest asks to read. */
  asks: Schema.Int,
});
/** A conversation, or the part of it about one subject. */
export const TeammatePage = Schema.Struct({
  /** The subject as it is known now, also when the one asked for was merged away. */
  subject: Schema.NullOr(Subject),
  project: Schema.NullOr(Subject),
  /** Each ask with its answers under it, whenever they came. */
  rows: Schema.Array(OrchestrationV2ProjectedTurnItem),
  /** Asks from before these. */
  earlier: Schema.Int,
  /** What still goes on, by the ask it is for. */
  work: Schema.Array(
    Schema.Struct({ ask: MessageId, state: Schema.Literals(["working", "waiting"]) }),
  ),
  /** The threads that did the work, the latest first. */
  threads: Schema.Array(
    Schema.Struct({ id: ThreadId, title: Schema.String, state: Schema.optional(SubjectActivity) }),
  ),
  /** The answers the person has not seen. */
  unread: Schema.Array(MessageId),
  /** The questions that still wait on the person. */
  asking: Schema.Array(MessageId),
});
export type TeammatePage = typeof TeammatePage.Type;

/** The person has these on screen. */
export const TeammateSeenInput = Schema.Struct({
  threadId: ThreadId,
  subject: Schema.optional(Schema.String),
  messages: Schema.Array(MessageId),
});
export class TeammateError extends Schema.TaggedError<TeammateError>()("TeammateError", {
  threadId: Schema.optional(ThreadId),
}) {
  override get message() {
    return "The teammate's projects could not be read.";
  }
}

const About = {
  project: Title.annotate({
    description:
      "The project it belongs to, by its exact title in your index. A new one takes a title of one to four plain words, as the user would call that whole lasting area, wide enough for the next ten things they ask about it: never the thing asked for now, and never just the folder it is in.",
  }),
  thing: Title.annotate({
    description:
      "The one thing in that project to keep track of, by its exact title in your index, or a new title of two to five plain words that names it for good, such as `Index speed on real queries`.",
  }),
};
const NoteText = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(NOTE_MAX));
const MessageName = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500));

export const TellUserInput = Schema.Struct({
  text: BotSendInput.fields.text,
  project: About.project.annotate({
    description:
      "The project this is about, by its exact title in your index or a new one. `none` only for small talk and for news of several projects at once.",
  }),
  thing: Schema.optional(
    About.thing.annotate({
      description: "The tracked thing this is about, when it is about one you track.",
    }),
  ),
  replyTo: Schema.optional(
    MessageName.annotate({
      description:
        "The id of the user's message it answers. Left out, the newest one you read this turn.",
    }),
  ),
  kind: BotSendInput.fields.kind,
  choices: BotSendInput.fields.choices,
});
export type TellUserInput = typeof TellUserInput.Type;
export const TellUserResult = Schema.Struct({
  messageId: Schema.String,
  filed: Schema.optional(Schema.String),
});

export const HandOffInput = Schema.Struct({
  ...About,
  say: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(600)).annotate({
    description:
      "One plain line under their message on what you do now, as if you did it yourself, such as `Checking the last three runs.` Never that you pass it on, no thread, no promise of a time.",
  }),
  messages: Schema.optional(
    Schema.Array(MessageName).check(Schema.isMaxLength(10)).annotate({
      description:
        "The ids of the user's messages this is for. The thread gets their words exactly. Left out, the newest one.",
    }),
  ),
  part: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(600)).annotate({
    description:
      "What of the message this thread does, in the user's own words: the whole of it, or only its part when the message asks for several things.",
  }),
  context: Schema.optional(
    Schema.String.check(Schema.isMaxLength(4_000)).annotate({
      description:
        "Only what the user's words and the project's notes leave out, such as what `it` means. Never a retelling.",
    }),
  ),
  folder: Schema.optional(
    Schema.String.check(Schema.isMaxLength(500)).annotate({
      description:
        "The code project to work in, by the name or id `t3_project_list` shows. Needed with `worktree`. Left out, where the project's last thread worked.",
    }),
  ),
  worktree: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "True for code changes in a Git repository, so they get a checkout of their own.",
    }),
  ),
  model: Schema.optional(
    Schema.Struct({ instanceId: Schema.String, model: Schema.String }).annotate({
      description:
        "Only when the user asks for a certain model: its provider and name, as `orchestrator_capabilities` lists them. It starts a new thread.",
    }),
  ),
  newThread: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "True to start over in a new thread. Otherwise the thread that already worked on this thing goes on.",
    }),
  ),
});
export type HandOffInput = typeof HandOffInput.Type;
export const HandOffResult = Schema.Struct({
  threadId: ThreadId,
  /** Whether it went to a thread that knows the work already. */
  thread: Schema.Literals(["new", "same"]),
  filed: Schema.String,
  /** What is left to do. */
  next: Schema.String,
});

export const LookUpInput = Schema.Struct({
  project: Schema.optional(About.project.annotate({ description: "A project's title." })),
  thing: Schema.optional(About.thing.annotate({ description: "A tracked thing's title." })),
  find: Schema.optional(
    Schema.String.check(Schema.isMaxLength(200)).annotate({
      description: "Words to look for in everything you and the user said.",
    }),
  ),
});
export type LookUpInput = typeof LookUpInput.Type;
export const LookUpResult = Schema.Struct({ found: Schema.String });

export const OrganizeInput = Schema.Struct({
  project: About.project,
  thing: Schema.optional(
    About.thing.annotate({
      description: "The tracked thing to change. Left out, the project itself changes.",
    }),
  ),
  stopTracking: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "True when the user does not want it tracked, or it is over for good. It leaves the sidebar, its questions close and its threads stop waking.",
    }),
  ),
  rename: Schema.optional(Title.annotate({ description: "Its new title." })),
  mergeInto: Schema.optional(
    Title.annotate({
      description: "The title of another one of the same kind that takes in all of it.",
    }),
  ),
  moveTo: Schema.optional(Title.annotate({ description: "The project a tracked thing goes to." })),
  state: Schema.optional(
    Schema.String.check(Schema.isMaxLength(STATE_MAX)).annotate({
      description: "Where it stands now, in one to three sentences.",
    }),
  ),
  line: Schema.optional(
    Schema.String.check(Schema.isMaxLength(LINE_MAX)).annotate({
      description: "The same in about five words, for the sidebar.",
    }),
  ),
  note: Schema.optional(
    NoteText.annotate({
      description:
        "A goal, decision or limit the user gave, for every later thread to know. Not a status.",
    }),
  ),
  dropNote: Schema.optional(
    NoteText.annotate({
      description: "The start of a note that no longer holds.",
    }),
  ),
  messages: Schema.optional(
    Schema.Array(MessageName).check(Schema.isMaxLength(20)).annotate({
      description: "Ids of answers that were filed wrongly and belong here.",
    }),
  ),
  threads: Schema.optional(
    Schema.Array(MessageName).check(Schema.isMaxLength(20)).annotate({
      description:
        "Threads that belong here, by id or exact title: also the user's own, or one that was filed wrongly.",
    }),
  ),
});
export type OrganizeInput = typeof OrganizeInput.Type;
export const OrganizeResult = Schema.Struct({ done: Schema.String });

export const UpdateNotesInput = Schema.Struct({
  state: Schema.optional(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(STATE_MAX)).annotate({
      description:
        "Where the thing you work on stands now, in one to three sentences with the numbers that matter. It replaces what was there, so keep what still holds.",
    }),
  ),
  line: Schema.optional(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(LINE_MAX)).annotate({
      description:
        "The same in about five words, shown under its title in the sidebar, such as `On, no rollback needed` or `3 questions for you`.",
    }),
  ),
  changed: Schema.optional(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)).annotate({
      description:
        "What just happened, in one short line, when it is worth the user's attention. It marks the thing as new for them. Leave it out when nothing really changed.",
    }),
  ),
  note: Schema.optional(
    NoteText.annotate({
      description:
        "One goal, decision, dead end or place where things live that other threads of this project must know. Not a status.",
    }),
  ),
  projectState: Schema.optional(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(STATE_MAX)).annotate({
      description:
        "Where the whole project stands, in one or two sentences, when your work changed that.",
    }),
  ),
  thing: Schema.optional(
    About.thing.annotate({
      description: "Only when you were given several things: the title of the one this is about.",
    }),
  ),
});
export type UpdateNotesInput = typeof UpdateNotesInput.Type;
export const UpdateNotesResult = Schema.Struct({ filed: Schema.String });

export const SUBJECT_LIMITS = {
  title: TITLE_MAX,
  line: LINE_MAX,
  state: STATE_MAX,
  note: NOTE_MAX,
} as const;
