import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import { botHighlight } from "@t3tools/shared/fork/botHighlight";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import { compactDynamicToolOutput } from "@t3tools/shared/toolOutput";
import * as DateTime from "effect/DateTime";
import * as Predicate from "effect/Predicate";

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

/** How long a comment a bot starts stays open before it resolves itself. A bot can set its own. */
export const COMMENT_STAYS_SECONDS = 20;
/** The line of a card block that says how long that reply's comment stays: seconds, or `forever`. */
export const COMMENT_STAYS_KEY = "comment-stays";
const STAYS_FOREVER = "forever";

/** The `key: value` lines of a message's card blocks. */
const blockLines = (text: string) =>
  [...text.matchAll(PARTS)].flatMap(([, block]) =>
    block!.split("\n").flatMap((line) => {
      const at = line.indexOf(":");
      const value = line.slice(at + 1).trim();
      return at < 1 || value === "" ? [] : [{ key: line.slice(0, at).trim(), value }];
    }),
  );

/** How many seconds a comment stays open while the person can see it, or null for as long as they like. */
function commentStays(text: string): number | null {
  const set = blockLines(text).findLast(({ key }) => key === COMMENT_STAYS_KEY)?.value;
  if (set === undefined) return COMMENT_STAYS_SECONDS;
  if (set.toLowerCase() === STAYS_FOREVER) return null;
  const seconds = Number.parseFloat(set);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : COMMENT_STAYS_SECONDS;
}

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
    for (const { key, value } of blockLines(message.text)) {
      if (key === COMMENT_STAYS_KEY) continue;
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

const HANDS_ON = new Set(["t3_thread_send", "t3_thread_launch"]);

/**
 * Threads a run handed its request to, so a comment can follow it: the ones its reply links to,
 * else the ones it sent to or launched, since models do not always link them.
 */
function routedThreads(projection: Projection, run: { readonly id: string }, reply: string) {
  const linked = [...reply.matchAll(/t3-thread:\/\/v2\/([^/\s)]+)\/([^\s)]+)/g)].map(
    ([, environmentId, id]) => ({
      environmentId: decodeURIComponent(environmentId!),
      id: decodeURIComponent(id!),
    }),
  );
  if (linked.length > 0) return linked;
  const ids = projection.visibleTurnItems.flatMap(({ item }) => {
    if (item.type !== "dynamic_tool" || item.runId !== run.id) return [];
    if (!HANDS_ON.has(resolveT3McpToolId(item.toolName) ?? "")) return [];
    const id = compactDynamicToolOutput(item.output)?.threadId;
    const { input } = item;
    // Work can go to a linked machine; without one named it stays on this one.
    const on = Predicate.isObject(input) ? input.environmentId : undefined;
    return id ? [{ environmentId: typeof on === "string" ? on : null, id }] : [];
  });
  return [...new Map(ids.map((routed) => [routed.id, routed])).values()];
}

/** A finished reply as it reads on the Board: no label or card parts, and whether it asks. */
export function asShown(text: string, final = true) {
  const highlight = botHighlight(text, final);
  return {
    body: withoutParts(highlight?.body ?? text),
    question: highlight?.kind === "question",
  };
}

/** A thread's latest finished answer after `since` (and by `until`, epoch ms), or null while it has none. */
export function answerSince(projection: Projection, since?: DateTime.Utc, until = Infinity) {
  const replies = lastReplies(projection);
  const after = since ? DateTime.toEpochMillis(since) : 0;
  const run = projection.runs
    .filter(
      (run) =>
        run.completedAt !== null &&
        DateTime.toEpochMillis(run.completedAt) > after &&
        DateTime.toEpochMillis(run.completedAt) <= until &&
        replies.has(run.id),
    )
    .toSorted((a, b) => b.ordinal - a.ordinal)[0];
  return run ? asShown(replies.get(run.id)!.text) : null;
}

const lastReplies = (projection: Projection) => {
  const byRun = new Map<string, Message>();
  for (const message of projection.messages)
    if (message.role === "assistant" && message.runId && message.text.trim() !== "")
      byRun.set(message.runId, message);
  return byRun;
};

/** Replies a bot labelled for the person that its card keeps as comments, besides the newest. */
const LABELED_KEPT = 5;

/**
 * What a bot's card shows: its latest finished reply not answering one of `pinned`. A reply that
 * quotes it, an open question (`asking`, the reply sent at `askedAt`) and, on a card with parts,
 * `told` become pins on the card instead: the newest reply, labelled or not, and labelled ones.
 */
export function latestReply(
  projection: Projection,
  pinned: ReadonlySet<string>,
  askedAt: string | null,
) {
  const replies = lastReplies(projection);
  let shown: { text: string; botPins: string[] } | null = null;
  let told: string[] = [];
  let newest: Message | null = null;
  let asking: string | null = null;
  for (const run of projection.runs.toSorted((a, b) => a.ordinal - b.ordinal)) {
    const reply = replies.get(run.id);
    if (!reply || run.completedAt === null || pinned.has(run.userMessageId)) continue;
    if (botHighlight(reply.text) !== null) told.push(reply.id);
    // A reply that only updates the card says nothing to read.
    if (asShown(reply.text).body !== "") newest = reply;
    if (askedAt !== null && DateTime.toEpochMillis(reply.createdAt) === Date.parse(askedAt))
      asking = reply.id;
    if (asShown(reply.text).question) continue;
    const quote = words(QUOTED.exec(reply.text)?.[0] ?? "").slice(0, 80);
    if (shown && quote && words(shown.text).includes(quote)) shown.botPins.push(reply.id);
    else
      shown = {
        text: withoutParts(botHighlight(reply.text, true)?.body ?? reply.text),
        botPins: [],
      };
  }
  told = told.slice(-LABELED_KEPT);
  if (newest && !told.includes(newest.id)) told.push(newest.id);
  return {
    text: shown?.text ?? null,
    botPins: shown?.botPins ?? [],
    told,
    asking,
  };
}

/** Whether this message is the question the bot still waits on, asked at `askedAt`. */
export const isAskedAt = (projection: Projection, messageId: string, askedAt: string | null) =>
  askedAt !== null &&
  projection.messages.some(
    ({ id, createdAt }) =>
      id === messageId && DateTime.toEpochMillis(createdAt) === Date.parse(askedAt),
  );

/** Whether the person has yet to read this message: they neither opened the thread nor wrote in it since. */
export function isUnread(
  projection: Projection,
  messageId: string,
  readAt: readonly (string | null | undefined)[],
) {
  const message = projection.messages.find(({ id }) => id === messageId);
  if (!message) return false;
  const sent = DateTime.toEpochMillis(message.createdAt);
  return readAt.every((at) => !at || Date.parse(at) < sent);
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
            stays: commentStays(opener.text),
            routes: [],
          },
        ]
      : []),
    ...messageIds.flatMap((messageId) => {
      const sent = find(messageId);
      if (!sent) return [];
      const run = projection.runs.find((candidate) => candidate.userMessageId === messageId);
      const reply = run && replies.has(run.id) ? replies.get(run.id)!.text : null;
      return [
        {
          messageId,
          text: withoutQuote(sent.text) as string | null,
          reply: reply === null ? null : withoutParts(reply),
          sentAt: sent.createdAt,
          done: run?.completedAt != null,
          stays: null,
          routes:
            run?.completedAt != null && reply !== null ? routedThreads(projection, run, reply) : [],
        },
      ];
    }),
  ];
}
