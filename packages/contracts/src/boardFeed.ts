import * as Schema from "effect/Schema";

import { IsoDateTime, ThreadId } from "./baseSchemas.ts";
import { BoardPiece } from "./boardPiece.ts";

/** Every limit on what a bot's feeds run, send and keep, in one place. */
export const BOARD_FEED_LIMITS = {
  perBot: 6,
  /** Feeds running at once, over every bot. */
  atOnce: 12,
  scriptChars: 16_000,
  /** One value, which is one line. */
  lineBytes: 16_000,
  /** Values past either are left out, and the card says so. */
  linesPerSecond: 500,
  bytesPerSecond: 200_000,
  /** Updates to a viewer come at most this often, however fast values do. */
  batchMs: 250,
  /** Recent values kept, unless the bot asks for another number. */
  history: 300,
  maxHistory: 5_000,
  historyBytes: 500_000,
  /** How often history is saved while values come. */
  saveSeconds: 30,
  /** How long a feed goes on after its last viewer left, so a reload does not restart it. */
  lingerSeconds: 60,
  /** The longest time between runs. The shortest is one minute: anything more often is a stream. */
  maxEveryMinutes: 24 * 60,
  /** The longest wait before a feed that ended is started again. */
  maxBackoffSeconds: 60,
  /** One that ran this long starts over with short waits. */
  settledSeconds: 30,
  /** Without a new value for this long, and far longer than usual, the card says it is quiet. */
  quietSeconds: 15,
  /** How long a bot waits for the first values of what it wrote. */
  peekSeconds: 12,
} as const;

const limits = BOARD_FEED_LIMITS;
export const BoardFeedName = BoardPiece.fields.name;

/**
 * A script a bot wrote for its card, run by the server on the bot's machine. Each line it prints is
 * a value. The card's code only hears values, by the feed's name: it can neither start nor change one.
 */
export const BoardFeed = Schema.Struct({
  /** The bot's main thread, whose permissions, folder and accounts it runs with. */
  threadId: ThreadId,
  name: BoardFeedName,
  script: Schema.String,
  /** Null for one that stays up and streams; else it ends and is run again after this long. */
  everyMinutes: Schema.NullOr(Schema.Int),
  /** Runs with nobody looking, for the sake of its history. */
  keep: Schema.Boolean,
  history: Schema.Int,
  paused: Schema.Boolean,
  createdAt: IsoDateTime,
  writtenAt: IsoDateTime,
});
export type BoardFeed = typeof BoardFeed.Type;

export const BoardFeedState = Schema.Struct({
  status: Schema.Literals([
    /** Nobody is looking. */
    "idle",
    "starting",
    "live",
    /** Up, but silent for far longer than usual. */
    "quiet",
    /** Between two runs of one that runs at intervals. */
    "waiting",
    /** It ended or failed, and is started again shortly. */
    "reconnecting",
    "paused",
    /** It may not run now; `error` says why. */
    "blocked",
  ]),
  error: Schema.NullOr(Schema.String),
  /** Why some values were left out: they came too fast, or one was over the limit for a line. */
  leftOut: Schema.NullOr(Schema.Literals(["fast", "long"])),
});
export type BoardFeedState = typeof BoardFeedState.Type;

export const BoardFeedSample = Schema.Struct({
  /** When it came, in epoch milliseconds. */
  at: Schema.Number,
  /** The line, parsed when it is JSON. */
  value: Schema.Unknown,
});
export type BoardFeedSample = typeof BoardFeedSample.Type;

/** The first update holds the feed and its recent history; later ones only what is new. */
export const BoardFeedUpdate = Schema.Struct({
  /** Sent first, and again when the bot or the person changed it. Null once there is none. */
  feed: Schema.optional(Schema.NullOr(BoardFeed)),
  /** The history starts over with `samples`. */
  whole: Schema.Boolean,
  state: BoardFeedState,
  samples: Schema.Array(BoardFeedSample),
  /** How many of the newest values the history holds by now. */
  kept: Schema.Int,
});
export type BoardFeedUpdate = typeof BoardFeedUpdate.Type;

const Target = { threadId: ThreadId, name: BoardFeedName };

/** `piece` is the piece that shows it: a feed is only for the pieces whose bot named it there. */
export const BoardFeedSubscribeInput = Schema.Struct({
  ...Target,
  piece: BoardPiece.fields.name,
  /** Shows what the history holds without running the feed for it, as a paused piece does. */
  idle: Schema.Boolean,
});
export type BoardFeedSubscribeInput = typeof BoardFeedSubscribeInput.Type;

export const BoardFeedControlInput = Schema.Struct({
  ...Target,
  action: Schema.Literals(["pause", "resume", "restart", "remove"]),
});
export type BoardFeedControlInput = typeof BoardFeedControlInput.Type;

export const BoardFeedInput = Schema.Struct({
  name: Schema.optional(
    BoardFeedName.annotate({
      description: "A new name adds a feed, a known one changes it. What you leave out stays.",
    }),
  ),
  script: Schema.optional(
    Schema.String.check(Schema.isMaxLength(limits.scriptChars)).annotate({
      description: `Run by sh, or by what its first line names, such as \`#!/usr/bin/env python3\`. Prints one value per line, JSON or text, and flushes each. A line holds at most ${limits.lineBytes} bytes.`,
    }),
  ),
  everyMinutes: Schema.optional(
    Schema.NullOr(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: limits.maxEveryMinutes })),
    ).annotate({
      description:
        "The minutes between runs of a script that ends, only for what changes slowly. Null, as a new feed has, is a stream, a script that stays up. Left out, it stays as it is.",
    }),
  ),
  history: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: limits.maxHistory })).annotate({
      description: `Recent values kept, up to ${limits.historyBytes / 1000} KB of them. Default ${limits.history}.`,
    }),
  ),
  keep: Schema.optional(
    Schema.Boolean.annotate({
      description: "Run even while nobody looks: only when the user needs what happened meanwhile.",
    }),
  ),
  remove: Schema.optional(Schema.Boolean),
});
export type BoardFeedInput = typeof BoardFeedInput.Type;

export const BoardFeedResult = Schema.Struct({
  feeds: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      status: Schema.Union([BoardFeedState.fields.status, Schema.Literal("removed")]),
      error: Schema.optional(Schema.String),
      /** What it wrote as errors while it went on. */
      errors: Schema.optional(Schema.String),
      everyMinutes: Schema.optional(Schema.Int),
      keep: Schema.optional(Schema.Boolean),
      /** The newest values, oldest first. */
      recent: Schema.optional(Schema.Array(Schema.Unknown)),
      /** When the newest of them came. */
      newest: Schema.optional(Schema.String),
      note: Schema.optional(Schema.String),
      script: Schema.optional(Schema.String),
    }),
  ),
});
export type BoardFeedResult = typeof BoardFeedResult.Type;
