import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  openSecretCards,
  type SecretCardItem,
} from "@t3tools/client-runtime/state/bot-secret-card";
import type { BotQuestion, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";

import { environmentThreadShells } from "../state/threads";

const NONE: readonly BotQuestion[] = [];

/** The bot's open secret cards, whose forms are at the end of its conversation. */
export function useOpenSecretCards(environmentId: EnvironmentId, threadId: ThreadId) {
  const questions = useAtomValue(
    environmentThreadShells.quietThreadShellAtom(scopeThreadRef(environmentId, threadId)),
    (shell) => (isBotConversation(shell?.group) ? (shell?.group?.questions ?? NONE) : NONE),
  );
  return openSecretCards(threadId, questions);
}

/** Whether the end of the conversation has the form, so the place that asked shows only a line. */
export const useAnsweredBelow = (environmentId: EnvironmentId, item: SecretCardItem) =>
  useOpenSecretCards(environmentId, item.threadId).some(({ id }) => id === item.id) &&
  item.outlivesRun === true;
