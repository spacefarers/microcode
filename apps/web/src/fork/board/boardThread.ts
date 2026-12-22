import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import { botHighlight } from "@t3tools/shared/fork/botHighlight";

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
 * pin on the card instead of replacing it.
 */
export function latestReply(projection: Projection, pinned: ReadonlySet<string>) {
  const replies = lastReplies(projection);
  let shown: { text: string; botPins: string[] } | null = null;
  for (const run of projection.runs.toSorted((a, b) => a.ordinal - b.ordinal)) {
    const reply = replies.get(run.id);
    if (!reply || run.completedAt === null || pinned.has(run.userMessageId)) continue;
    const quote = words(QUOTED.exec(reply.text)?.[0] ?? "").slice(0, 80);
    if (shown && quote && words(shown.text).includes(quote)) shown.botPins.push(reply.id);
    else shown = { text: botHighlight(reply.text, true)?.body ?? reply.text, botPins: [] };
  }
  return shown;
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
            reply: withoutQuote(opener.text) || opener.text,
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
          reply: (run && replies.get(run.id)?.text) ?? null,
          done: run?.completedAt != null,
        },
      ];
    }),
  ];
}
