import * as Schema from "effect/Schema";

import { IsoDateTime, MessageId, TrimmedNonEmptyString } from "./baseSchemas.ts";

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** A command the server runs without a model. The agent wakes when what it prints changes. */
export const ThreadWakeCheck = Schema.Struct({
  command: TrimmedNonEmptyString,
  everyMinutes: Schema.Int.check(Schema.isGreaterThan(0)),
  /** What it printed when the agent went to sleep. */
  baseline: Schema.String,
  /** Runs in a row that printed the same. */
  quiet: Count,
  /** Runs in a row that failed. */
  failures: Count,
  nextAt: IsoDateTime,
});
export type ThreadWakeCheck = typeof ThreadWakeCheck.Type;

/**
 * A wake as the task tools of older conversations list it. Frozen: a field added here would change
 * the tools those conversations still send, and lose their prompt cache.
 */
export const ListedThreadWake = Schema.Struct({
  note: TrimmedNonEmptyString,
  /** Wakes in a row the agent said found nothing new. */
  quiet: Count,
  check: Schema.optional(ThreadWakeCheck),
});

/** Why a one-time task exists: an agent chose when it runs next. */
export const ThreadWake = Schema.Struct({
  ...ListedThreadWake.fields,
  /** What the user sees first: the trigger, in a few words. */
  waitingFor: Schema.optional(TrimmedNonEmptyString),
  /** Woken turns in a row that failed. The server tries again, later each time. */
  failures: Schema.optional(Count),
  /** The last woken turn set no next wake, so the server asked the agent for one. */
  reminded: Schema.optional(Schema.Boolean),
  /** The message whose reply thread a bot was working in, where what it finds belongs. */
  replyTo: Schema.optional(MessageId),
});
export type ThreadWake = typeof ThreadWake.Type;

export const MAX_WAKE_DAYS = 30;
/** `at` reaches further than `inMinutes`: work that repeats monthly or quarterly names a date. */
export const MAX_WAKE_AT_DAYS = 366;
export const DEFAULT_WAKE_CHECK_MINUTES = 5;

const MAX_WAKE_WAITING_FOR = 80;

export const WakeMeInput = Schema.Struct({
  waitingFor: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(MAX_WAKE_WAITING_FOR)).annotate({
      description: "For checks: visible trigger, at most five words, e.g. `All workers running`.",
    }),
  ),
  note: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(4_000)).annotate({
      description: "What to do on waking and what you know so far. Handed back to you.",
    }),
  ),
  inMinutes: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_WAKE_DAYS * 24 * 60 })).annotate({
      description: "Wake after this long. With `check`: wake by then even if nothing changed.",
    }),
  ),
  at: Schema.optional(
    TrimmedNonEmptyString.annotate({
      description: "Instead of `inMinutes`: ISO time with offset.",
    }),
  ),
  check: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(4_000)).annotate({
      description:
        "Shell command the server runs without a model; you wake when its output changes. Print only what matters, no timestamps, and exit 0. Runs once now. Needs full access.",
    }),
  ),
  checkEveryMinutes: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 24 * 60 })).annotate({
      description: `Default ${DEFAULT_WAKE_CHECK_MINUTES}. Slows down while nothing changes.`,
    }),
  ),
  nothingNew: Schema.optional(
    Schema.Boolean.annotate({ description: "True if this wake found nothing new." }),
  ),
  stop: Schema.optional(
    Schema.Boolean.annotate({
      description: "End the watch: done, no longer matters, or the user must act first.",
    }),
  ),
});
export type WakeMeInput = typeof WakeMeInput.Type;

export const WakeMeResult = Schema.Struct({
  status: Schema.Literals(["waiting", "stopped"]),
  /** With a check, the latest time it wakes. */
  wakeAt: Schema.optional(IsoDateTime),
  checkOutput: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
});
export type WakeMeResult = typeof WakeMeResult.Type;
