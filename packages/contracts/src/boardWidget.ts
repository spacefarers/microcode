import * as Schema from "effect/Schema";

import { IsoDateTime, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** Every limit on what a bot's widgets hold and cost, in one place. */
export const BOARD_WIDGET_LIMITS = {
  perBot: 12,
  keyChars: 40,
  viewChars: 32_000,
  scriptChars: 4_000,
  /** What one run may print. */
  outputBytes: 16_000,
  timeoutSeconds: 30,
  minSeconds: 5,
  defaultSeconds: 60,
  maxSeconds: 24 * 60 * 60,
  /** The longest wait between tries of a script that keeps failing, unless its own is longer. */
  maxBackoffSeconds: 15 * 60,
  /** Scripts running at once, over every bot. */
  atOnce: 4,
} as const;

const Key = TrimmedNonEmptyString.check(
  Schema.isMaxLength(BOARD_WIDGET_LIMITS.keyChars),
  Schema.isPattern(/^[\w.-]+$/),
);

/** A live piece of a bot's card: a page the bot wrote, and the data its script last printed. */
export const BoardWidget = Schema.Struct({
  /** The bot's main thread, whose permissions and folder the script runs with. */
  threadId: ThreadId,
  key: Key,
  view: Schema.String,
  script: Schema.NullOr(Schema.String),
  everySeconds: Schema.Int,
  paused: Schema.Boolean,
  /** What the script last printed, as JSON; null until it has. */
  data: Schema.Unknown,
  /** When the script last worked. Data is as of then. */
  checkedAt: Schema.NullOr(IsoDateTime),
  /** Why the last run did not count; null while it works. */
  error: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
});
export type BoardWidget = typeof BoardWidget.Type;

/** What changed since the last update: whole widgets the client lacks, else only new fields. */
export const BoardWidgetsUpdate = Schema.Struct({
  /** The first update of a connection holds everything; what it leaves out is gone. */
  whole: Schema.Boolean,
  added: Schema.Array(BoardWidget),
  changed: Schema.Array(
    Schema.Struct({
      threadId: ThreadId,
      key: Key,
      fields: Schema.Record(Schema.String, Schema.Unknown),
    }),
  ),
  removed: Schema.Array(Schema.Struct({ threadId: ThreadId, key: Key })),
});
export type BoardWidgetsUpdate = typeof BoardWidgetsUpdate.Type;

export const BoardWidgetControlInput = Schema.Struct({
  threadId: ThreadId,
  key: Key,
  action: Schema.Literals(["pause", "resume", "refresh", "remove"]),
});
export type BoardWidgetControlInput = typeof BoardWidgetControlInput.Type;

const limits = BOARD_WIDGET_LIMITS;

export const BoardWidgetInput = Schema.Struct({
  key: Schema.optional(
    Key.annotate({ description: "Stable name. The same key updates that widget." }),
  ),
  view: Schema.optional(
    Schema.String.check(Schema.isMaxLength(limits.viewChars)).annotate({
      description: "HTML body. Required for a new key.",
    }),
  ),
  script: Schema.optional(
    Schema.String.check(Schema.isMaxLength(limits.scriptChars)).annotate({
      description:
        "Shell command that prints JSON. When it cannot get the data, let it exit non-zero: the widget then says so. Never print a stand-in such as 0. An empty string drops it.",
    }),
  ),
  everySeconds: Schema.optional(
    Schema.Int.check(
      Schema.isBetween({ minimum: limits.minSeconds, maximum: limits.maxSeconds }),
    ).annotate({ description: `Default ${limits.defaultSeconds}.` }),
  ),
  remove: Schema.optional(Schema.Boolean),
});
export type BoardWidgetInput = typeof BoardWidgetInput.Type;

export const BoardWidgetResult = Schema.Struct({
  widgets: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      everySeconds: Schema.optional(Schema.Int),
      status: Schema.Literals(["static", "working", "failing", "paused", "removed"]),
      checkedAt: Schema.optional(IsoDateTime),
      error: Schema.optional(Schema.String),
      data: Schema.optional(Schema.Unknown),
    }),
  ),
});
export type BoardWidgetResult = typeof BoardWidgetResult.Type;

export class BoardWidgetError extends Schema.TaggedError<BoardWidgetError>()("BoardWidgetError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}
