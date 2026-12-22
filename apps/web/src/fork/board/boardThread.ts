import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import { botHighlight } from "@t3tools/shared/fork/botHighlight";
import * as DateTime from "effect/DateTime";

type Projection = OrchestrationV2ThreadProjection;
type Message = Projection["messages"][number];

const QUOTED = /^(?:>.*\n?)+/;
const withoutQuote = (text: string) => text.replace(QUOTED, "").trim();
/** Text as words only, so a quote matches whatever Markdown either side kept. */
const words = (text: string) =>
  text
    .replace(/[*_`#>|[\]()-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** A message that quotes what it is about, so the thread reads the same as the Board. */
export const withQuote = (quote: string | null, text: string) =>
  quote ? `${quote.replace(/^/gm, "> ")}\n\n${text.trim()}` : text.trim();

/** A bot's card parts: a fenced `board` block of `key: value` lines, which a later one updates. */
const PARTS = /```board[ \t]*\n([\s\S]*?)```/g;
const withoutParts = (text: string) =>
  text.replace(/```board(?:-layout)?[ \t]*\n[\s\S]*?```/g, "").trim();

export interface CardPart {
  readonly key: string;
  readonly value: string;
  /** Set or changed by the latest reply that wrote parts. */
  readonly updated: boolean;
}

/** The parts a bot wrote for its card, in the order it first wrote them, each at its last value. */
export function cardParts(projection: Projection): CardPart[] {
  const parts = new Map<string, string>();
  let latest = new Set<string>();
  for (const message of projection.messages) {
    if (message.role !== "assistant") continue;
    const written = new Set<string>();
    for (const [, block] of message.text.matchAll(PARTS))
      for (const line of block!.split("\n")) {
        const at = line.indexOf(":");
        const key = line.slice(0, at).trim();
        const value = line.slice(at + 1).trim();
        if (at < 1 || value === "") continue;
        if (parts.get(key) !== value) written.add(key);
        parts.set(key, value);
      }
    if (written.size > 0) latest = written;
  }
  return [...parts].map(([key, value]) => ({ key, value, updated: latest.has(key) }));
}

/**
 * The Board bot's latest arrangement: a fenced `board-layout` block, one line per group of cards
 * that belong together, named as the cards are, most important first. A later block replaces it.
 */
export function boardLayout(projection: Projection) {
  for (const message of projection.messages.toReversed()) {
    if (message.role !== "assistant") continue;
    const block = /```board-layout[ \t]*\n([\s\S]*?)```/.exec(message.text)?.[1];
    if (block === undefined) continue;
    const groups = block
      .split("\n")
      .map((line) =>
        line
          .replace(/^[-*\s]+/, "")
          .split(",")
          .map((name) => name.trim())
          .filter(Boolean),
      )
      .filter((names) => names.length > 0);
    return { id: message.id, groups };
  }
  return null;
}

/** Threads a reply links to, the way agents mention them, so a comment can follow its request. */
export const linkedThreads = (text: string) =>
  [...text.matchAll(/t3-thread:\/\/v2\/([^/\s)]+)\/([^\s)]+)/g)].map(([, environmentId, id]) => ({
    environmentId: decodeURIComponent(environmentId!),
    id: decodeURIComponent(id!),
  }));

/** A thread's latest finished answer after `since`, or null while it has none. */
export function answerSince(projection: Projection, since?: DateTime.Utc) {
  const replies = lastReplies(projection);
  const after = since ? DateTime.toEpochMillis(since) : 0;
  const run = projection.runs
    .filter(
      (run) =>
        run.completedAt !== null &&
        DateTime.toEpochMillis(run.completedAt) > after &&
        replies.has(run.id),
    )
    .toSorted((a, b) => b.ordinal - a.ordinal)[0];
  if (!run) return null;
  const text = replies.get(run.id)!.text;
  return withoutParts(botHighlight(text, true)?.body ?? text);
}

const lastReplies = (projection: Projection) => {
  const byRun = new Map<string, Message>();
  for (const message of projection.messages)
    if (message.role === "assistant" && message.runId && message.text.trim() !== "")
      byRun.set(message.runId, message);
  return byRun;
};

/**
 * What a bot's card shows: the last reply of its latest finished turn that was not answering one
 * of `pinned`. A later reply that opens by quoting it is the bot commenting on it, so it becomes a
 * pin on the card instead of replacing it. `labeled` is its latest Result: and Question: replies,
 * which become pins on a card that shows parts instead of answers.
 */
export function latestReply(projection: Projection, pinned: ReadonlySet<string>) {
  const replies = lastReplies(projection);
  let shown: { text: string; botPins: string[] } | null = null;
  const labeled: string[] = [];
  for (const run of projection.runs.toSorted((a, b) => a.ordinal - b.ordinal)) {
    const reply = replies.get(run.id);
    if (!reply || run.completedAt === null || pinned.has(run.userMessageId)) continue;
    if (botHighlight(reply.text) !== null) labeled.push(reply.id);
    const quote = words(QUOTED.exec(reply.text)?.[0] ?? "").slice(0, 80);
    if (shown && quote && words(shown.text).includes(quote)) shown.botPins.push(reply.id);
    else
      shown = {
        text: withoutParts(botHighlight(reply.text, true)?.body ?? reply.text),
        botPins: [],
      };
  }
  return shown && { ...shown, labeled: labeled.slice(-5) };
}

/** A pin's exchanges, read live: the bot's opening comment if it started it, then each message sent and its turn's reply. */
export function pinExchanges(
  projection: Projection,
  messageIds: readonly string[],
  openedBy?: string,
) {
  const replies = lastReplies(projection);
  const find = (id: string) => projection.messages.find((message) => message.id === id);
  const opener = openedBy ? find(openedBy) : undefined;
  return [
    ...(opener
      ? [
          {
            messageId: opener.id,
            text: null,
            reply: withoutParts(withoutQuote(opener.text) || opener.text),
            sentAt: opener.createdAt,
            done: true,
          },
        ]
      : []),
    ...messageIds.flatMap((messageId) => {
      const sent = find(messageId);
      if (!sent) return [];
      const run = projection.runs.find((candidate) => candidate.userMessageId === messageId);
      return [
        {
          messageId,
          text: withoutQuote(sent.text) as string | null,
          reply: run && replies.has(run.id) ? withoutParts(replies.get(run.id)!.text) : null,
          sentAt: sent.createdAt,
          done: run?.completedAt != null,
        },
      ];
    }),
  ];
}
