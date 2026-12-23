import * as Schema from "effect/Schema";

import { IsoDateTime, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** The piece a bot means when it names none. */
export const BOARD_PIECE_DEFAULT_NAME = "main";

/** How wide a piece is until its bot or its content says otherwise, in CSS pixels. */
export const BOARD_PIECE_WIDTH = 380;

/** Every limit on what the code on a bot's card holds, reaches and costs, in one place. */
export const BOARD_PIECE_LIMITS = {
  perBot: 12,
  /** How far a piece may be from the corner of its section, and how large it may be. */
  farthest: 6_000,
  minWidth: 40,
  maxWidth: 2_400,
  nameChars: 40,
  codeChars: 32_000,
  /** Sites, and tools, one piece may declare. */
  accessPerPiece: 12,
  livesPerPiece: 12,
  /** What one `useLive` may load. */
  resultBytes: 64_000,
  /** What the server passes to a page in one answer. */
  responseBytes: 1_000_000,
  /** What a page may send in one request. */
  requestBytes: 32_000,
  /** Its address alone. */
  urlChars: 4_000,
  timeoutSeconds: 30,
  /**
   * Requests of one piece under way at once, where more wait their turn, and in a minute, where
   * more are refused. Every device counts together.
   */
  atOnce: 6,
  perMinute: 90,
  minSeconds: 5,
  defaultSeconds: 60,
  maxSeconds: 24 * 60 * 60,
  /** The longest wait between tries of a load that keeps failing, unless its own is longer. */
  maxBackoffSeconds: 5 * 60,
  /** What a section may keep with `useSaved`. */
  stateBytes: 32_000,
  /** The shortest time between two saves of one piece. */
  saveEveryMs: 500,
} as const;

const Name = TrimmedNonEmptyString.check(
  Schema.isMaxLength(BOARD_PIECE_LIMITS.nameChars),
  // Code spells it in quotes.
  Schema.isPattern(/^[^\p{Cc}"'`\\]+$/u),
);

/** What a `useLive` of a piece loaded last, kept so a card shows it at once. */
export const BoardResult = Schema.Struct({
  data: Schema.Unknown,
  /** When it last loaded. Data is as of then. */
  checkedAt: Schema.NullOr(IsoDateTime),
  /** Why the last load failed; null while it works. */
  error: Schema.NullOr(Schema.String),
  everySeconds: Schema.Int,
});
export type BoardResult = typeof BoardResult.Type;

/** A named piece of a bot's card: code the bot wrote, what it may reach, and what it loaded last. */
export const BoardPiece = Schema.Struct({
  /** The bot's main thread, which the piece's tool calls act as. */
  threadId: ThreadId,
  name: Name,
  /** One React component in TSX, as its bot wrote it. */
  code: Schema.String,
  /** The same as plain JavaScript, which its sandboxed page runs. */
  compiled: Schema.String,
  /** The version of the library it was written for, and what of it the code names. */
  library: Schema.Int,
  uses: Schema.Array(Schema.String),
  /** The only sites and tools its page may reach, set with the code and never by it. */
  sites: Schema.Array(Schema.String),
  tools: Schema.Array(Schema.String),
  /** The bot's feeds its page may hear, by name. */
  feeds: Schema.Array(Schema.String),
  /** Where it is in its bot's section, or null to be below what is there. */
  at: Schema.NullOr(Schema.Struct({ x: Schema.Int, y: Schema.Int })),
  /** Null for the usual one. Content that is wider still gets the room it needs. */
  width: Schema.NullOr(Schema.Int),
  /** Lies under the others, as large as the section. */
  backdrop: Schema.Boolean,
  /** By the name of the `useLive`. */
  results: Schema.Record(Schema.String, BoardResult),
  /** What the code of the whole section keeps with `useSaved`; null until it has. */
  state: Schema.Unknown,
  /** How many times `state` changed, so a page knows whether it is newer than its own. */
  saves: Schema.Int,
  paused: Schema.Boolean,
  createdAt: IsoDateTime,
  /** When the bot last changed the code or what it may reach. */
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
      paused: Schema.optional(Schema.Boolean),
    }),
  ),
  /** What the sections keep, once for all pieces of each; `added` leaves it out. */
  saved: Schema.Array(
    Schema.Struct({ threadId: ThreadId, state: BoardPiece.fields.state, saves: Schema.Int }),
  ),
  removed: Schema.Array(Schema.Struct(Target)),
});
export type BoardPiecesUpdate = typeof BoardPiecesUpdate.Type;

export const BoardPieceControlInput = Schema.Struct({
  ...Target,
  action: Schema.Literals(["pause", "resume", "remove"]),
});
export type BoardPieceControlInput = typeof BoardPieceControlInput.Type;

/** A page of the code written at `writtenAt`; one of older code has no say any more. */
const Page = { ...Target, writtenAt: IsoDateTime };

/** Only the values that changed, as other devices may be changing others. */
export const BoardPieceSaveInput = Schema.Struct({
  threadId: ThreadId,
  state: Schema.Record(Schema.String, Schema.Unknown),
});
export type BoardPieceSaveInput = typeof BoardPieceSaveInput.Type;

export const BoardPieceResultInput = Schema.Struct({
  ...Page,
  live: Name,
  everySeconds: Schema.Int.check(
    Schema.isBetween({
      minimum: BOARD_PIECE_LIMITS.minSeconds,
      maximum: BOARD_PIECE_LIMITS.maxSeconds,
    }),
  ),
  /** What it loaded, or why it could not. */
  outcome: Schema.Union([
    Schema.Struct({ data: Schema.Unknown }),
    Schema.Struct({ error: Schema.String }),
  ]),
});
export type BoardPieceResultInput = typeof BoardPieceResultInput.Type;

/** What a page asks the server for: a web address, or one of the bot's tools. */
export const BoardPieceRequest = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("fetch"),
    url: Schema.String,
    method: Schema.String,
    headers: Schema.Record(Schema.String, Schema.String),
    body: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("call"),
    tool: Schema.String,
    input: Schema.Record(Schema.String, Schema.Unknown),
  }),
]);
export type BoardPieceRequest = typeof BoardPieceRequest.Type;

export const BoardPieceRequestInput = Schema.Struct({
  ...Page,
  request: BoardPieceRequest,
  /** The person allowed this very request in a dialog of the app, which a page cannot draw. */
  confirmed: Schema.optional(Schema.Boolean),
});
export type BoardPieceRequestInput = typeof BoardPieceRequestInput.Type;

export const BoardPieceAnswer = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("response"),
    url: Schema.String,
    status: Schema.Int,
    headers: Schema.Record(Schema.String, Schema.String),
    /** Text as it is, anything else as Base64. */
    body: Schema.String,
    encoded: Schema.Boolean,
  }),
  Schema.Struct({ kind: Schema.Literal("result"), value: Schema.Unknown }),
  /** It would change something, so the person has to allow it first. */
  Schema.Struct({ kind: Schema.Literal("confirm"), what: Schema.String }),
]);
export type BoardPieceAnswer = typeof BoardPieceAnswer.Type;

const limits = BOARD_PIECE_LIMITS;
const Place = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: limits.farthest }));

export const BoardCardInput = Schema.Struct({
  name: Schema.optional(
    Name.annotate({
      description: `The piece: a new name adds one, a known one changes it. Default ${BOARD_PIECE_DEFAULT_NAME}.`,
    }),
  ),
  code: Schema.optional(
    Schema.String.check(Schema.isMaxLength(limits.codeChars)).annotate({
      description: "Its whole TSX module. Required for a new piece.",
    }),
  ),
  edits: Schema.optional(
    Schema.Array(Schema.Struct({ find: Schema.String, replace: Schema.String })).annotate({
      description: "Small changes instead of `code`. Each `find` must be in the code exactly once.",
    }),
  ),
  sites: Schema.optional(
    Schema.Array(Schema.String).check(Schema.isMaxLength(limits.accessPerPiece)).annotate({
      description: 'Hosts `fetch` may reach, such as "api.github.com". Replaces the list.',
    }),
  ),
  tools: Schema.optional(
    Schema.Array(Schema.String)
      .check(Schema.isMaxLength(limits.accessPerPiece))
      .annotate({ description: "Your tools `callTool` may use, by name. Replaces the list." }),
  ),
  feeds: Schema.optional(
    Schema.Array(Schema.String)
      .check(Schema.isMaxLength(limits.accessPerPiece))
      .annotate({ description: "Your feeds `useFeed` may hear, by name. Replaces the list." }),
  ),
  x: Schema.optional(
    Schema.NullOr(Place).annotate({ description: "Pixels from the left of your section." }),
  ),
  y: Schema.optional(
    Schema.NullOr(Place).annotate({
      description: "Pixels from its top. With no place, or null for both, it goes below the rest.",
    }),
  ),
  width: Schema.optional(
    Schema.Int.check(
      Schema.isBetween({ minimum: limits.minWidth, maximum: limits.maxWidth }),
    ).annotate({ description: `Pixels. Default ${BOARD_PIECE_WIDTH}.` }),
  ),
  backdrop: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "Lies under your other pieces, as large as the section: fill it with `position: fixed; inset: 0`. One per section.",
    }),
  ),
  remove: Schema.optional(Schema.Boolean),
  forget: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "Only when the user asked for it: also drops what they entered that nothing reads after this change.",
    }),
  ),
});
export type BoardCardInput = typeof BoardCardInput.Type;

export const BoardCardResult = Schema.Struct({
  pieces: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      status: Schema.Literals(["shown", "paused", "removed"]),
      sites: Schema.optional(Schema.Array(Schema.String)),
      tools: Schema.optional(Schema.Array(Schema.String)),
      feeds: Schema.optional(Schema.Array(Schema.String)),
      x: Schema.optional(Schema.Int),
      y: Schema.optional(Schema.Int),
      width: Schema.optional(Schema.Int),
      backdrop: Schema.optional(Schema.Boolean),
      live: Schema.optional(
        Schema.Array(
          Schema.Struct({
            name: Schema.String,
            every: Schema.Int,
            checkedAt: Schema.optional(IsoDateTime),
            error: Schema.optional(Schema.String),
            data: Schema.optional(Schema.Unknown),
          }),
        ),
      ),
      code: Schema.optional(Schema.String),
    }),
  ),
  /** What the user entered in the section, by the key of its `useSaved`. */
  saved: Schema.optional(Schema.Unknown),
  note: Schema.optional(Schema.String),
  /** What its page complained of when it ran. */
  mistakes: Schema.optional(Schema.Array(Schema.String)),
  /** Why there is no picture, so its absence does not read as approval. */
  unseen: Schema.optional(Schema.String),
  /** The whole section as it looks now. */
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
  /** Nothing is wrong: it just may not happen now, such as while a piece is paused. */
  notNow: Schema.optional(Schema.Boolean),
  cause: Schema.optional(Schema.Defect()),
}) {}
