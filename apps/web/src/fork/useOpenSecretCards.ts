import {
  openSecretCards,
  type SecretCardItem,
} from "@t3tools/client-runtime/state/bot-secret-card";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";

import { useBotQuestions } from "./BotQuestions";

const NONE: readonly SecretCardItem[] = [];

/** The bot's open secret cards, whose forms are at the end of its conversation. */
export function useOpenSecretCards(threadRef: ScopedThreadRef | null) {
  const questions = useBotQuestions(threadRef);
  return threadRef === null ? NONE : openSecretCards(threadRef.threadId, questions);
}

/** Whether the end of the conversation has the form, so the place that asked shows only a line. */
export const useAnsweredBelow = (environmentId: EnvironmentId, item: SecretCardItem) =>
  useOpenSecretCards(item.outlivesRun ? { environmentId, threadId: item.threadId } : null).some(
    ({ id }) => id === item.id,
  );
