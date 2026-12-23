import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import {
  asShown,
  botHighlight,
  COMMENT_STAYS_KEY,
  withoutBoardBlocks,
} from "@t3tools/shared/fork/botHighlight";
import { QUOTED_LINES } from "@t3tools/shared/fork/pieceBot";
import { blockLines } from "@t3tools/shared/fork/cardLines";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import { compactDynamicToolOutput } from "@t3tools/shared/toolOutput";
import * as DateTime from "effect/DateTime";
import * as Predicate from "effect/Predicate";

type Projection = OrchestrationV2ThreadProjection;
type Message = Projection["messages"][number];

const withoutQuote = (text: string) => text.replace(QUOTED_LINES, "").trim();
/** Text as words only, so a quote matches whatever Markdown either side kept. */
const words = (text: string) =>
  text
    .replace(/[*_`#>|[\]()-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** A message that quotes what it is about, so the thread reads the same as the Board. */
export const withQuote = (quote: string, text: string) =>
  quote !== "" ? `${quote.replace(/^/gm, "> ")}\n\n${text.trim()}` : text.trim();

/** How long a comment a bot starts stays open before it resolves itself. A bot can set its own. */
const COMMENT_STAYS_SECONDS = 20;
const STAYS_FOREVER = "forever";

/** How many seconds a comment stays open while the person can see it, or null for as long as they like. */
function commentStays(text: string): number | null {
  const set = blockLines(text).findLast(({ key }) => key === COMMENT_STAYS_KEY)?.value;
  if (set === undefined) return COMMENT_STAYS_SECONDS;
  if (set.toLowerCase() === STAYS_FOREVER) return null;
  const seconds = Number.parseFloat(set);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : COMMENT_STAYS_SECONDS;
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

/** What OpenCode 2 reports a whole script of tool calls as. */
const SCRIPT_TOOL = "execute";
const THREAD_LINK_IN = /t3-thread:\/\/v2\//;
const THREAD_LINK = /t3-thread:\/\/v2\/([^/\s)]+)\/([^\s)]+)/g;

/**
 * Threads a run handed its request to, so a comment can follow it: those it sent to or launched,
 * and of several the ones its reply links to. A link alone is not enough, as models write them for
 * launches that failed.
 */
function routedThreads(projection: Projection, run: { readonly id: string }, reply: string) {
  let isScripted = false;
  const handed = projection.visibleTurnItems.flatMap(({ item }) => {
    if (item.type !== "dynamic_tool" || item.runId !== run.id) return [];
    if (item.toolName === SCRIPT_TOOL) isScripted = true;
    else if (!HANDS_ON.has(resolveT3McpToolId(item.toolName) ?? "")) return [];
    const id = compactDynamicToolOutput(item.output)?.threadId;
    const { input } = item;
    // Work can go to a linked machine; without one named it stays on this one.
    const on = Predicate.isObject(input) ? input.environmentId : undefined;
    return id ? [{ environmentId: typeof on === "string" ? on : null, id }] : [];
  });
  const all = [...new Map(handed.map((routed) => [routed.id, routed])).values()];
  const links = [...reply.matchAll(THREAD_LINK)].map(([, environmentId, id]) => ({
    environmentId: decodeURIComponent(environmentId!),
    id: decodeURIComponent(id!),
  }));
  // A script's result need not say what it called, and then the link is all there is.
  if (all.length === 0 && isScripted) return links;
  const linked = all.filter(({ id }) => links.some((link) => link.id === id));
  return linked.length > 0 ? linked : all;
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
    const quote = words(QUOTED_LINES.exec(reply.text)?.[0] ?? "").slice(0, 80);
    if (shown && quote && words(shown.text).includes(quote)) shown.botPins.push(reply.id);
    else
      shown = {
        text: withoutBoardBlocks(botHighlight(reply.text, true)?.body ?? reply.text),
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

/**
 * Whether the person has yet to read this message: they neither opened the thread nor wrote in it
 * since, other than in the comments of `elsewhere`.
 */
export function isUnread(
  projection: Projection,
  messageId: string,
  visitedAt: string | null | undefined,
  elsewhere: ReadonlySet<string>,
) {
  const at = projection.messages.findIndex(({ id }) => id === messageId);
  const message = projection.messages[at];
  if (!message) return false;
  const wrote = projection.messages.slice(at + 1).some(
    // The prompt of a scheduled task counts as theirs, but they were not there.
    ({ id, createdBy, scheduledTaskId }) =>
      createdBy === "user" && scheduledTaskId === undefined && !elsewhere.has(id),
  );
  return (
    !wrote && !(visitedAt && Date.parse(visitedAt) >= DateTime.toEpochMillis(message.createdAt))
  );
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
            reply: withoutBoardBlocks(withoutQuote(opener.text) || opener.text),
            sentAt: opener.createdAt,
            done: true,
            queued: false,
            isAstray: false,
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
      const isOver = run?.completedAt != null;
      // Known as soon as the work is handed on; what the reply links to once it is all there.
      const routes = run ? routedThreads(projection, run, isOver ? (reply ?? "") : "") : [];
      return [
        {
          messageId,
          text: withoutQuote(sent.text) as string | null,
          reply: reply === null ? null : withoutBoardBlocks(reply),
          sentAt: sent.createdAt,
          done: isOver,
          /** The bot is on something else first. */
          queued: run?.status === "queued",
          stays: null,
          routes,
          /** The reply says who has it, but it was handed to nobody. */
          isAstray: isOver && routes.length === 0 && THREAD_LINK_IN.test(reply ?? ""),
        },
      ];
    }),
  ];
}
