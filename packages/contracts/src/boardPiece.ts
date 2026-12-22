import * as Schema from "effect/Schema";

import { IsoDateTime, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** The piece a bot means when it names none. */
export const BOARD_PIECE_DEFAULT_NAME = "main";

/** How wide a card is until its content needs more, in CSS pixels. */
export const BOARD_CARD_WIDTH = 380;

/** Every limit on what the code on a bot's card holds and costs, in one place. */
export const BOARD_PIECE_LIMITS = {
  perBot: 12,
  nameChars: 40,
  codeChars: 32_000,
  commandsPerPiece: 6,
  commandChars: 4_000,
  /** What one run may print. */
  outputBytes: 16_000,
  timeoutSeconds: 30,
  minSeconds: 5,
  defaultSeconds: 60,
  maxSeconds: 24 * 60 * 60,
  /** The longest wait between tries of a command that keeps failing, unless its own is longer. */
  maxBackoffSeconds: 15 * 60,
  /** Commands running at once, over every bot. */
  atOnce: 4,
  /** What a piece may keep with `board.save`. */
  stateBytes: 8_000,
  /** The shortest time between two saves of one piece. */
  saveEveryMs: 500,
} as const;

const Name = TrimmedNonEmptyString.check(
  Schema.isMaxLength(BOARD_PIECE_LIMITS.nameChars),
  // Code spells it in quotes.
  Schema.isPattern(/^[^\p{Cc}"'`\\]+$/u),
);

/** A command the server runs for a piece. It is set with the code, never by the code. */
export const BoardCommand = Schema.Struct({
  name: Name,
  run: Schema.String,
  everySeconds: Schema.Int,
});
export type BoardCommand = typeof BoardCommand.Type;

export const BoardCommandResult = Schema.Struct({
  /** What the command last printed, parsed when it is JSON; null until it has. */
  data: Schema.Unknown,
  /** When the command last worked. Data is as of then. */
  checkedAt: Schema.NullOr(IsoDateTime),
  /** Why the last run did not count; null while it works. */
  error: Schema.NullOr(Schema.String),
});
export type BoardCommandResult = typeof BoardCommandResult.Type;

/** A named piece of a bot's card: code the bot wrote, and what its commands last printed. */
export const BoardPiece = Schema.Struct({
  /** The bot's main thread, whose permissions and folder the commands run with. */
  threadId: ThreadId,
  name: Name,
  /** HTML with scripts, run in a sandboxed page. */
  code: Schema.String,
  commands: Schema.Array(BoardCommand),
  /** By command name. */
  results: Schema.Record(Schema.String, BoardCommandResult),
  /** What the code keeps with `board.save`; null until it has. */
  state: Schema.Unknown,
  /** How many times `state` changed, so a page knows whether it is newer than its own. */
  saves: Schema.Int,
  paused: Schema.Boolean,
  createdAt: IsoDateTime,
  /** When the bot last changed the code or its commands. */
  writtenAt: IsoDateTime,
});
export type BoardPiece = typeof BoardPiece.Type;

const Target = { threadId: ThreadId, name: Name };

/** What changed since the last update: whole pieces the client lacks, else only what is new. */
export const BoardPiecesUpdate = Schema.Struct({
  /** The first update of a connection holds everything; what it leaves out is gone. */
  whole: Schema.Boolean,
  added: Schema.Array(BoardPiece),
  changed: Schema.Array(
    Schema.Struct({
      ...Target,
      /** Only the results that changed. */
      results: Schema.optional(BoardPiece.fields.results),
      saved: Schema.optional(Schema.Struct({ state: Schema.Unknown, saves: Schema.Int })),
      paused: Schema.optional(Schema.Boolean),
    }),
  ),
  removed: Schema.Array(Schema.Struct(Target)),
});
export type BoardPiecesUpdate = typeof BoardPiecesUpdate.Type;

export const BoardPieceControlInput = Schema.Struct({
  ...Target,
  action: Schema.Literals(["pause", "resume", "refresh", "remove"]),
});
export type BoardPieceControlInput = typeof BoardPieceControlInput.Type;

export const BoardPieceSaveInput = Schema.Struct({ ...Target, state: Schema.Unknown });
export type BoardPieceSaveInput = typeof BoardPieceSaveInput.Type;

const limits = BOARD_PIECE_LIMITS;

export const BoardCardInput = Schema.Struct({
  name: Schema.optional(
    Name.annotate({
      description: `The piece: a new name adds one, a known one changes it. Default ${BOARD_PIECE_DEFAULT_NAME}.`,
    }),
  ),
  code: Schema.optional(
    Schema.String.check(Schema.isMaxLength(limits.codeChars)).annotate({
      description: "All of its HTML and scripts. Required for a new piece.",
    }),
  ),
  edits: Schema.optional(
    Schema.Array(Schema.Struct({ find: Schema.String, replace: Schema.String })).annotate({
      description: "Small changes instead of `code`. Each `find` must be in the code exactly once.",
    }),
  ),
  commands: Schema.optional(
    Schema.Array(
      Schema.Struct({
        name: Name.annotate({ description: "What the code calls it in `board.live`." }),
        run: Schema.optional(
          Schema.String.check(Schema.isMaxLength(limits.commandChars)).annotate({
            description:
              "Shell command. When it cannot get the data, let it exit non-zero: the card then says so. Never print a stand-in such as 0.",
          }),
        ),
        every: Schema.optional(
          Schema.Int.check(
            Schema.isBetween({ minimum: limits.minSeconds, maximum: limits.maxSeconds }),
          ).annotate({ description: `Seconds. Default ${limits.defaultSeconds}.` }),
        ),
      }),
    ).annotate({
      description: "Commands to add or change. One the code no longer names is dropped.",
    }),
  ),
  remove: Schema.optional(Schema.Boolean),
});
export type BoardCardInput = typeof BoardCardInput.Type;

export const BoardCardResult = Schema.Struct({
  pieces: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      status: Schema.Literals(["shown", "paused", "removed"]),
      commands: Schema.optional(
        Schema.Array(
          Schema.Struct({
            name: Schema.String,
            every: Schema.Int,
            run: Schema.optional(Schema.String),
            checkedAt: Schema.optional(IsoDateTime),
            error: Schema.optional(Schema.String),
            data: Schema.optional(Schema.Unknown),
          }),
        ),
      ),
      saved: Schema.optional(Schema.Unknown),
      code: Schema.optional(Schema.String),
    }),
  ),
  /** What `name: value` lines in its replies put on the card, beside the code. */
  lines: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  /** What its page complained of when it was drawn with its data. */
  mistakes: Schema.optional(Schema.Array(Schema.String)),
  /** Why there is no picture, so its absence does not read as approval. */
  unseen: Schema.optional(Schema.String),
  /** The one piece asked about, as it looks now. */
  screenshot: Schema.optional(
    Schema.Struct({
      mimeType: Schema.Literal("image/png"),
      data: Schema.String,
      width: Schema.Int,
      height: Schema.Int,
    }),
  ),
});
export type BoardCardResult = typeof BoardCardResult.Type;

export class BoardPieceError extends Schema.TaggedError<BoardPieceError>()("BoardPieceError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}
