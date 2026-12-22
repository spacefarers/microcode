import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import { botHighlight } from "@t3tools/shared/fork/botHighlight";

type Projection = OrchestrationV2ThreadProjection;
type Message = Projection["messages"][number];

/** A top-level piece of a reply: a paragraph, heading, list item, table or code block. */
export interface ReplyBlock {
  readonly key: string;
  readonly source: string;
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const STARTS_BLOCK = /^\s{0,3}(?:[-*+]|\d{1,9}[.)]|#{1,6})\s/;

/** Splits Markdown into the blocks a pin can sit on, keeping fences and nested lines whole. */
export function replyBlocks(markdown: string): ReplyBlock[] {
  const blocks: string[] = [];
  let current: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    if (current.length > 0) blocks.push(current.join("\n"));
    current = [];
  };
  for (const line of markdown.split("\n")) {
    if (fence === null && line.trim() === "") {
      flush();
      continue;
    }
    const opens: RegExpExecArray | null = fence === null ? FENCE.exec(line) : null;
    if (opens || (fence === null && STARTS_BLOCK.test(line))) flush();
    current.push(line);
    if (opens) fence = opens[1]!;
    else if (fence !== null && line.trim().startsWith(fence)) {
      fence = null;
      flush();
    }
  }
  flush();
  return blocks.map((source, index) => ({ key: `${index}`, source }));
}

/** The start of a block, flattened: what a pin's messages quote and how it finds its block again. */
export const quoteOf = (source: string) => source.replace(/\s+/g, " ").trim().slice(0, 280);

/** A message that quotes what it is about, so the thread reads the same as the Board. */
export const withQuote = (quote: string | null, text: string) =>
  quote ? `> ${quote}\n\n${text.trim()}` : text.trim();

const QUOTED = /^(?:>.*\n?)+/;
const withoutQuote = (text: string) => text.replace(QUOTED, "").trim();
/** Text as words only, so a quote matches its block whatever Markdown either one kept. */
const words = (text: string) =>
  text
    .replace(/[*_`#>|[\]()-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const lastReplies = (projection: Projection) => {
  const byRun = new Map<string, Message>();
  for (const message of projection.messages)
    if (message.role === "assistant" && message.runId && message.text.trim() !== "")
      byRun.set(message.runId, message);
  return byRun;
};

/**
 * What a bot's card shows: the last reply of its latest finished turn that was not answering one
 * of `pinned`. A later reply that opens by quoting part of it is the bot commenting there, so it
 * becomes a pin on that block instead of replacing the card.
 */
export function latestReply(projection: Projection, pinned: ReadonlySet<string>) {
  const replies = lastReplies(projection);
  let shown: {
    messageId: Message["id"];
    blocks: ReplyBlock[];
    botPins: { messageId: string; block: string }[];
  } | null = null;
  for (const run of projection.runs.toSorted((a, b) => a.ordinal - b.ordinal)) {
    const reply = replies.get(run.id);
    if (!reply || run.completedAt === null || pinned.has(run.userMessageId)) continue;
    const quoted = words(QUOTED.exec(reply.text)?.[0] ?? "").slice(0, 80);
    const block =
      quoted && shown?.blocks.find((candidate) => words(candidate.source).includes(quoted));
    if (shown && block) {
      shown.botPins.push({ messageId: reply.id, block: quoteOf(block.source) });
      continue;
    }
    const body = botHighlight(reply.text, true)?.body ?? reply.text;
    shown = { messageId: reply.id, blocks: replyBlocks(body), botPins: [] };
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
