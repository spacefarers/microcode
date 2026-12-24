import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { IsoDateTime, MessageId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** How far a bot may go to reach the person: only in the app, one push, or a page that repeats. */
export const BotNotifyLevel = Schema.Literals(["nothing", "push", "page"]);
export type BotNotifyLevel = typeof BotNotifyLevel.Type;

const BotNotifyOverride = Schema.Struct({
  /** Null means the general level, as a missing key does. Patches merge, so clearing takes null. */
  level: Schema.optionalKey(Schema.NullOr(BotNotifyLevel)),
  mutedUntil: Schema.optionalKey(Schema.NullOr(IsoDateTime)),
});

const seconds = (minimum: number, maximum: number, fallback: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum })).pipe(
    Schema.withDecodingDefault(Effect.succeed(fallback)),
  );

/** Every choice about when a bot may reach the person's phone, with its default. */
export const BotNotificationSettings = Schema.Struct({
  /** Ordinary threads and the threads bots start send pushes of their own only with `all`. */
  pushFrom: Schema.Literals(["bots", "all"]).pipe(
    Schema.withDecodingDefault(Effect.succeed("bots" as const)),
  ),
  /** The level of a bot that has none of its own in `bots`. */
  level: BotNotifyLevel.pipe(Schema.withDecodingDefault(Effect.succeed("page" as const))),
  mutedUntil: Schema.NullOr(IsoDateTime).pipe(Schema.withDecodingDefault(Effect.succeed(null))),
  /** Pushes say only that a bot needs an answer, since their text passes through Apple. */
  hideDetails: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /** By bot, under its group id. */
  bots: Schema.Record(Schema.String, BotNotifyOverride).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  /** A computer without input for this long no longer counts as the person being there. */
  idleSeconds: seconds(30, 3_600, 180),
  /** After a restart, computers get this long to report before the server calls the person away. */
  reconnectSeconds: seconds(0, 600, 90),
  /** After the person leaves, open questions wait this long, so a short break sends nothing. */
  leaveGraceSeconds: seconds(0, 3_600, 60),
  /** A new question waits this long for others to join its push. */
  gatherSeconds: seconds(0, 600, 20),
  /** The shortest time between two pushes that are not pages. */
  pushGapSeconds: seconds(0, 86_400, 600),
  /** Pushes one bot may send, its reminder included, before the person answers it. */
  pushesPerBot: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 })).pipe(
    Schema.withDecodingDefault(Effect.succeed(3)),
  ),
  /** At a computer, a page shows there this long before the phone sounds. */
  computerFirstSeconds: seconds(0, 3_600, 90),
  /** The waits between a page's sends. It is sent once more than there are waits. */
  pageGapsSeconds: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 30, maximum: 3_600 })))
    .check(Schema.isMaxLength(10))
    .pipe(Schema.withDecodingDefault(Effect.succeed([60, 120, 240, 480]))),
  /** Pages that may sound in 24 hours, all bots together. More arrive as ordinary pushes. */
  pagesPerDay: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })).pipe(
    Schema.withDecodingDefault(Effect.succeed(6)),
  ),
  /** After a page sounds, the same bot's next one is an ordinary push for this long, unless the
      person answered. */
  pageCooldownSeconds: seconds(0, 86_400, 600),
});
export type BotNotificationSettings = typeof BotNotificationSettings.Type;

export const BotNotificationSettingsPatch = Schema.Struct({
  pushFrom: Schema.optionalKey(Schema.Literals(["bots", "all"])),
  level: Schema.optionalKey(BotNotifyLevel),
  mutedUntil: Schema.optionalKey(Schema.NullOr(IsoDateTime)),
  hideDetails: Schema.optionalKey(Schema.Boolean),
  bots: Schema.optionalKey(Schema.Record(Schema.String, BotNotifyOverride)),
});

const PAGE_TEXT_MAX = 300;
const PageText = TrimmedNonEmptyString.check(Schema.isMaxLength(PAGE_TEXT_MAX));
export const PAGE_ANSWER_MINUTES = { minimum: 5, maximum: 240 } as const;
const PAGE_CHOICES_MAX = 3;
/** A bot's open urgent ask, stamped on its main thread's group so every client can show it. */
export const BotPage = Schema.Struct({
  at: IsoDateTime,
  question: PageText,
  why: PageText,
  ifNoAnswer: PageText,
  answerBy: IsoDateTime,
  choices: Schema.optional(Schema.mutable(Schema.Array(PageText))),
  /** The person silenced it without answering. */
  seenAt: Schema.optional(IsoDateTime),
});
export type BotPage = typeof BotPage.Type;

// Plain strings: a trimmed one loses its description in the schema agents see.
const PageInput = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(PAGE_TEXT_MAX));
export const PageUserInput = Schema.Struct({
  question: Schema.optional(
    PageInput.annotate({ description: "One decision, readable on a lock screen on its own." }),
  ),
  why: Schema.optional(
    PageInput.annotate({
      description: "What is lost, and when, if this waits. Shown to the user.",
    }),
  ),
  ifNoAnswer: Schema.optional(
    PageInput.annotate({
      description: "The safe thing you will do if nobody answers in time. Shown to the user.",
    }),
  ),
  answerWithinMinutes: Schema.optional(
    Schema.Int.check(Schema.isBetween(PAGE_ANSWER_MINUTES)).annotate({
      description: "When you take that safe step. If it can wait longer, it is not urgent.",
    }),
  ),
  choices: Schema.optional(
    Schema.Array(PageInput)
      .check(Schema.isMinLength(2), Schema.isMaxLength(PAGE_CHOICES_MAX))
      .annotate({ description: "Short answers to offer as buttons, a few words each." }),
  ),
  stop: Schema.optional(
    Schema.Boolean.annotate({ description: "Withdraw your open page: it no longer matters." }),
  ),
});
export type PageUserInput = typeof PageUserInput.Type;

export const PageUserResult = Schema.Struct({
  status: Schema.Literals(["on_computer", "paging", "pushed", "not_sent", "stopped"]),
  message: Schema.String,
});
export type PageUserResult = typeof PageUserResult.Type;

/** Input on one computer, sent as an age so clocks need not agree. */
export const ComputerPresence = Schema.Struct({
  /** One per app installation, so two computers never overwrite each other. */
  clientId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  idleSeconds: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)),
  /** Locked, asleep or closed: the person is not there however recent the input was. */
  locked: Schema.Boolean,
});
export type ComputerPresence = typeof ComputerPresence.Type;

/** What a client needs to show and answer an open secret card. `messageId` names the card then. */
export const BotSecretCard = Schema.Struct({
  label: TrimmedNonEmptyString,
  reason: Schema.String,
  url: Schema.optional(Schema.String),
  placeholder: Schema.optional(Schema.String),
  delivery: Schema.optional(Schema.Literal("file")),
  fields: Schema.optional(
    Schema.mutable(
      Schema.Array(
        Schema.Struct({
          name: Schema.String,
          label: Schema.String,
          placeholder: Schema.optional(Schema.String),
          secret: Schema.optional(Schema.Boolean),
          optional: Schema.optional(Schema.Boolean),
        }),
      ),
    ),
  ),
});
export type BotSecretCard = typeof BotSecretCard.Type;

/** Something a bot asked and still waits on, stamped on its main thread's group for every client. */
export const BotQuestion = Schema.Struct({
  /** When it was asked, which also names it. */
  at: IsoDateTime,
  /** The message that asks it. */
  messageId: MessageId,
  /** One plain line of it, cut to fit a list. */
  text: Schema.String,
  /** The reply thread it stands in, by the message at its top. */
  replyTo: Schema.optional(MessageId),
  /** When it was asked before, oldest first, once a reminder had the bot ask again. */
  asked: Schema.optional(Schema.mutable(Schema.Array(IsoDateTime))),
  /** When the bot was reminded of it, oldest first. */
  reminders: Schema.optional(Schema.mutable(Schema.Array(IsoDateTime))),
  /** It is a secret card, which only its form answers. */
  card: Schema.optional(BotSecretCard),
});
export type BotQuestion = typeof BotQuestion.Type;

export const DismissBotQuestionsInput = Schema.Struct({
  threadId: ThreadId,
  /** The questions the person will not answer, by when each was asked. */
  questions: Schema.Array(IsoDateTime),
});

export class BotQuestionsError extends Schema.TaggedError<BotQuestionsError>()(
  "BotQuestionsError",
  { threadId: ThreadId },
) {
  override get message() {
    return `The questions of bot ${this.threadId} could not be changed.`;
  }
}

const QuestionId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));
export const CloseQuestionInput = Schema.Struct({
  ids: Schema.optional(
    Schema.Array(QuestionId).annotate({
      description: "The questions to close. Leave out to only list what is open.",
    }),
  ),
});
export type CloseQuestionInput = typeof CloseQuestionInput.Type;

export const CloseQuestionResult = Schema.Struct({
  open: Schema.Array(Schema.Struct({ id: Schema.String, question: Schema.String })),
});
export type CloseQuestionResult = typeof CloseQuestionResult.Type;

export const AcknowledgeBotPageInput = Schema.Struct({
  threadId: ThreadId,
  /** The page being silenced, so a late tap never silences a newer one. */
  at: IsoDateTime,
});
