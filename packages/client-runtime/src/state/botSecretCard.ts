import { type BotQuestion, type ThreadId, TurnItemId } from "@t3tools/contracts";

import type { SecretRequestItem } from "../secretRequest.ts";

/** What a card needs to be shown and answered, from the conversation or from the bot's list. */
export type SecretCardItem = Pick<
  SecretRequestItem,
  | "type"
  | "id"
  | "threadId"
  | "label"
  | "reason"
  | "url"
  | "placeholder"
  | "delivery"
  | "fields"
  | "secretStatus"
  /** Only the one in the conversation has it. */
  | "outlivesRun"
>;

/**
 * The bot's open secret cards, answered at the end of the conversation: it goes on without them, so
 * the place that asked scrolls away, and a form there would go with what was typed into it.
 */
export const openSecretCards = (
  threadId: ThreadId,
  questions: readonly BotQuestion[],
): readonly SecretCardItem[] =>
  questions.flatMap(({ card, messageId }) =>
    card === undefined
      ? []
      : [
          {
            ...card,
            type: "secret_request",
            id: TurnItemId.make(messageId),
            threadId,
            secretStatus: "pending",
          },
        ],
  );
