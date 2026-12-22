import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import { botHighlight, type BotHighlightKind } from "@t3tools/shared/fork/botHighlight";

type Message = OrchestrationV2ThreadProjection["messages"][number];
type Run = OrchestrationV2ThreadProjection["runs"][number];

/** A top-level piece of a reply: a paragraph, heading, list item, table or code block. */
export interface ReplyBlock {
  readonly key: string;
  readonly source: string;
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const LIST_ITEM = /^\s{0,3}(?:[-*+]|\d{1,9}[.)])\s/;
const HEADING = /^\s{0,3}#{1,6}\s/;

/** Splits Markdown into blocks a comment can point at, keeping fences and nested lines whole. */
export function replyBlocks(markdown: string): ReplyBlock[] {
  const blocks: string[] = [];
  let current: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    if (current.some((line) => line.trim() !== "")) blocks.push(current.join("\n"));
    current = [];
  };
  for (const line of markdown.split("\n")) {
    if (fence !== null) {
      current.push(line);
      if (line.trim().startsWith(fence)) {
        fence = null;
        flush();
      }
      continue;
    }
    const opens = FENCE.exec(line);
    if (opens) {
      flush();
      fence = opens[1]!;
      current.push(line);
      continue;
    }
    if (line.trim() === "") {
      flush();
      continue;
    }
    if (LIST_ITEM.test(line) || HEADING.test(line)) flush();
    current.push(line);
    if (HEADING.test(line)) flush();
  }
  flush();
  return blocks.map((source, index) => ({ key: `${index}`, source }));
}

const QUOTE_LIMIT = 280;
const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** An ordinary message that quotes the block it is about, so the thread reads it the same way. */
export function quotedComment(block: string, comment: string): string {
  const flat = squash(block);
  const quote = flat.length > QUOTE_LIMIT ? `${flat.slice(0, QUOTE_LIMIT - 1)}…` : flat;
  return `> ${quote}\n\n${comment.trim()}`;
}

/** The quote and comment of a message that opens by quoting something, or null. */
export function parseQuotedComment(text: string): { quote: string; comment: string } | null {
  const lines = text.split("\n");
  const quoted: string[] = [];
  while (lines.length > 0 && lines[0]!.startsWith(">")) quoted.push(lines.shift()!.slice(1));
  const comment = lines.join("\n").trim();
  if (quoted.length === 0 || comment === "") return null;
  return { quote: squash(quoted.join(" ")).replace(/…$/, ""), comment };
}

/** The block a quote came from, if the reply still holds it. */
export function blockOfQuote(blocks: readonly ReplyBlock[], quote: string): ReplyBlock | null {
  if (quote === "") return null;
  return blocks.find((block) => squash(block.source).startsWith(quote)) ?? null;
}

export interface BoardComment {
  readonly messageId: Message["id"];
  readonly blockKey: string;
  readonly comment: string;
  /** The bot's answer, once its turn has one. */
  readonly reply: string | null;
  readonly runStatus: Run["status"];
  readonly done: boolean;
}

export interface BoardReply {
  readonly messageId: Message["id"];
  readonly kind: BotHighlightKind;
  readonly blocks: readonly ReplyBlock[];
  readonly comments: readonly BoardComment[];
}

const lastAssistantText = (messages: readonly Message[], run: Run) => {
  let found: Message | null = null;
  for (const message of messages)
    if (message.role === "assistant" && message.runId === run.id && message.text.trim() !== "")
      found = message;
  return found;
};

/**
 * What a bot's card shows: the last reply of its latest turn that answered something other than
 * a comment on the card, and the comments on that reply with their answers. A comment is just a
 * message that quotes part of the shown reply; its turn's reply is the answer. One message, read
 * on the card and in the thread alike.
 */
export function boardReplyOf(projection: OrchestrationV2ThreadProjection): BoardReply | null {
  const messageById = new Map(projection.messages.map((message) => [message.id, message]));
  const runs = projection.runs.toSorted((a, b) => a.ordinal - b.ordinal);
  let shown: {
    message: Message;
    kind: BotHighlightKind;
    blocks: ReplyBlock[];
    comments: BoardComment[];
  } | null = null;
  for (const run of runs) {
    const asked = messageById.get(run.userMessageId);
    const answer = lastAssistantText(projection.messages, run);
    const quoted = asked?.role === "user" ? parseQuotedComment(asked.text) : null;
    const block = quoted && shown ? blockOfQuote(shown.blocks, quoted.quote) : null;
    if (shown && quoted && block) {
      shown.comments.push({
        messageId: run.userMessageId,
        blockKey: block.key,
        comment: quoted.comment,
        reply: answer?.text ?? null,
        runStatus: run.status,
        done: run.completedAt !== null,
      });
      continue;
    }
    if (run.completedAt === null || answer === null) continue;
    const highlight = botHighlight(answer.text, true)!;
    shown = {
      message: answer,
      kind: highlight.kind,
      blocks: replyBlocks(highlight.body),
      comments: [],
    };
  }
  return shown
    ? {
        messageId: shown.message.id,
        kind: shown.kind,
        blocks: shown.blocks,
        comments: shown.comments,
      }
    : null;
}
