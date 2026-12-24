import type { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { createContext } from "react";

import { scopedThreadKey } from "../lib/scopedEntities";

/** Set in a screen that shows one reply thread of a bot instead of the whole conversation. */
export const BotReplyRootContext = createContext<MessageId | null>(null);

const REPLY_DRAFT_MARKER = "~replies~";

/** A reply thread's composer keeps its words apart from the conversation's. */
export const replyDraftKey = (threadKey: string, replyTo: MessageId | null | undefined): string =>
  replyTo == null ? threadKey : `${threadKey}${REPLY_DRAFT_MARKER}${replyTo}`;

export const isReplyDraftKey = (threadKey: string, draftKey: string): boolean =>
  draftKey.startsWith(`${threadKey}${REPLY_DRAFT_MARKER}`);

/** The composer a message was written in, and goes back to when it cannot be sent. */
export const messageDraftKey = (message: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly chat?: { readonly replyTo: MessageId };
}): string =>
  replyDraftKey(scopedThreadKey(message.environmentId, message.threadId), message.chat?.replyTo);

/** A reply's own words and files, with the settings picked for the conversation. */
export function replyDraft<
  D extends { readonly text: string; readonly context?: unknown; readonly attachments: unknown },
>(conversation: D, reply: D): D {
  const { text, context, attachments } = reply;
  return { ...conversation, text, context, attachments };
}
