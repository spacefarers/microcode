import * as Schema from "effect/Schema";

// microcode: the Board, a canvas of bot-owned topics. Answers come back as run outputs; this
// document holds only what the person placed and kept, saved in the server's settings.

const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max));
const List = <S extends Schema.Top>(item: S, max: number) =>
  Schema.Array(item).check(Schema.isMaxLength(max));

const Tone = Schema.Literals(["good", "bad", "neutral"]);

/** The fixed components an answer can show. The server turns down anything else. */
export const BoardBlock = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("kpis"),
    items: List(
      Schema.Struct({ label: Text(60), value: Text(30), tone: Schema.optional(Tone) }),
      4,
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("bars"),
    label: Text(120),
    unit: Schema.optional(Text(12)),
    items: List(
      Schema.Struct({ label: Text(30), value: Schema.Number, tone: Schema.optional(Tone) }),
      12,
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("table"),
    columns: List(Text(40), 5),
    rows: List(List(Text(80), 5), 12),
  }),
  Schema.Struct({
    kind: Schema.Literal("progress"),
    label: Text(120),
    done: Schema.Number,
    total: Schema.Number,
  }),
  Schema.Struct({
    kind: Schema.Literal("checks"),
    items: List(
      Schema.Struct({ label: Text(120), state: Schema.Literals(["done", "pending", "failed"]) }),
      8,
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("finding"),
    text: Text(600),
    tone: Schema.optional(Schema.Literals(["info", "warning", "critical"])),
  }),
]);
export type BoardBlock = typeof BoardBlock.Type;

export const BoardAnswerState = Schema.Literals(["answered", "needs_you", "cant_tell"]);
export type BoardAnswerState = typeof BoardAnswerState.Type;

/** A topic's current view: what a saved answer, or its `topicUpdate`, puts on the card. */
export const BoardTopicView = Schema.Struct({
  headline: Text(400),
  state: BoardAnswerState,
  blocks: List(BoardBlock, 3),
});
export type BoardTopicView = typeof BoardTopicView.Type;

/** What the owning bot submits with `t3_submit_output` for a Board question. */
export const BoardAnswer = Schema.Struct({
  headline: Text(400),
  state: BoardAnswerState,
  blocks: List(BoardBlock, 3),
  sources: List(Schema.Struct({ threadId: Text(200), label: Text(120) }), 6),
  suggestions: List(Text(80), 3),
  steered: List(Schema.Struct({ threadId: Text(200), text: Text(400) }), 4),
  topicUpdate: Schema.NullOr(BoardTopicView),
});
export type BoardAnswer = typeof BoardAnswer.Type;

/** Where an item sits on the canvas, in canvas units. */
export const BoardFrame = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  w: Schema.Number,
});
export type BoardFrame = typeof BoardFrame.Type;

/** A bot, by its environment and group id; its main thread is looked up when needed. */
export const BoardOwner = Schema.Struct({
  environmentId: Schema.String,
  botGroupId: Schema.String,
});
export type BoardOwner = typeof BoardOwner.Type;

export const BoardTopic = Schema.Struct({
  id: Schema.String,
  title: Text(120),
  owner: BoardOwner,
  frame: BoardFrame,
  /** Saved answers, newest last; only the last few are kept. */
  versions: List(Schema.Struct({ view: BoardTopicView, savedAt: Schema.String }), 5),
});
export type BoardTopic = typeof BoardTopic.Type;

/** A question placed on the canvas. Its answer is the run output of `messageId` on `threadId`. */
export const BoardComment = Schema.Struct({
  id: Schema.String,
  question: Text(2000),
  /** The topic it was asked on, or null for the whole Board. */
  topicId: Schema.NullOr(Schema.String),
  /** What it points at, outermost first, as the person saw it. */
  anchor: List(Text(200), 6),
  environmentId: Schema.String,
  threadId: Schema.String,
  messageId: Schema.String,
  askedAt: Schema.String,
  savedAt: Schema.optional(Schema.String),
  frame: BoardFrame,
});
export type BoardComment = typeof BoardComment.Type;

export const BoardDocument = Schema.Struct({
  topics: List(BoardTopic, 40),
  comments: List(BoardComment, 100),
  /** The bot that answers questions about the whole Board. */
  desk: Schema.NullOr(BoardOwner),
});
export type BoardDocument = typeof BoardDocument.Type;

export const EMPTY_BOARD_DOCUMENT: BoardDocument = { topics: [], comments: [], desk: null };
