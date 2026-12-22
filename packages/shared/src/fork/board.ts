import { BoardAnswer, type BoardTopicView } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const toJsonSchema = (schema: Schema.Top): Record<string, Schema.Json> => {
  const document = Schema.toJsonSchemaDocument(Schema.toType(schema), {
    onExcessProperty: "error",
  });
  const definitions = document.definitions ?? {};
  return (
    Object.keys(definitions).length > 0
      ? { ...document.schema, $defs: definitions }
      : document.schema
  ) as Record<string, Schema.Json>;
};

/** Sent as the run's `outputSchema`, so the server checks the answer before any client sees it. */
export const BOARD_ANSWER_JSON_SCHEMA = toJsonSchema(BoardAnswer);

export const decodeBoardAnswer = Schema.decodeUnknownOption(BoardAnswer);

/** The topic view an answer leaves when saved: its `topicUpdate`, or the answer itself. */
export const topicViewOf = (answer: BoardAnswer): BoardTopicView =>
  answer.topicUpdate ?? { headline: answer.headline, state: answer.state, blocks: answer.blocks };

/**
 * The message a Board question becomes on the owning bot's main thread. A run asked for a result
 * never steers, so the bot passes any direction on to its worker itself, as its own message.
 */
export function boardQuestionText(input: {
  /** Null for a question about the whole Board, sent to its desk bot. */
  readonly topic: string | null;
  readonly current: string | null;
  /** What on the Board the question points at, outermost first. */
  readonly anchor: readonly string[];
  readonly question: string;
}): string {
  return [
    input.topic === null
      ? "Board question about the whole Board."
      : `Board question on the topic "${input.topic}".`,
    input.current ? `The topic currently shows: ${input.current}` : null,
    input.anchor.length > 0 ? `It is about: ${input.anchor.join(" › ")}` : null,
    "",
    input.question,
    "",
    "Answer from what you and your threads know; check them if you need to. Keep the headline to one or two sentences and use at most 3 blocks.",
    "If the question gives direction for one of your worker threads, pass it on with t3_thread_send (mode steer) before you submit, and list it under `steered`.",
    "Use `state` needs_you when the person must decide something, cant_tell when you could not find out. Set `topicUpdate` only when the topic's headline should change.",
  ]
    .filter((line) => line !== null)
    .join("\n");
}

const words = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length > 2),
  );

/** The bot whose name and instructions share the most words with the topic, or null with none. */
export function suggestBotFor<T extends { readonly name: string; readonly instructions?: string }>(
  title: string,
  bots: readonly T[],
): T | null {
  const wanted = words(title);
  let best: { bot: T; score: number } | null = null;
  for (const bot of bots) {
    const own = words(bot.name);
    const told = words(bot.instructions ?? "");
    let score = 0;
    for (const word of wanted) score += own.has(word) ? 3 : told.has(word) ? 1 : 0;
    if (score > 0 && (best === null || score > best.score)) best = { bot, score };
  }
  return best?.bot ?? null;
}
