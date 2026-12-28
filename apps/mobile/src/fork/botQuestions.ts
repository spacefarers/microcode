import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  createEnvironmentRpcCommand,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type BotQuestion,
  type EnvironmentId,
  type MessageId,
  type ScopedThreadRef,
  type ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";
import { earlierBotQuestions } from "@t3tools/shared/fork/botQuestions";
import { useGT, useMessages } from "gt-react-native";

import * as Dialog from "../components/ui/Dialog";
import { connectionAtomRuntime } from "../connection/runtime";
import type { ThreadStatusLineModel } from "../features/threads/thread-context-divider";
import { requestThreadMessageJump } from "../features/threads/threadMessageJump";
import { scopedThreadKey } from "../lib/scopedEntities";
import { acknowledgedThreadMessagesAtom } from "../state/acknowledged-thread-messages";
import { useEnvironmentScope } from "../state/session";
import type { QueuedThreadMessage } from "../state/thread-outbox-model";
import { environmentThreadShells } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useQuietThreadStructure } from "../state/use-thread-detail";

const dismissQuestions = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mobile:bots:dismiss-questions",
  tag: WS_METHODS.botsDismissQuestions,
});

/** Closes questions the person will not answer. The bot hears of it and drops what waited. */
export function useDismissBotQuestions() {
  const gt = useGT();
  const messages = useMessages();
  const dismiss = useAtomCommand(dismissQuestions, { reportFailure: false });
  return async (environmentId: EnvironmentId, threadId: ThreadId, questions: readonly string[]) => {
    const result = await dismiss({ environmentId, input: { threadId, questions } });
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    Dialog.alert(
      gt`Could not dismiss the question`,
      errorDisplayMessage(squashAtomCommandFailure(result), messages) ?? gt`Try again.`,
    );
  };
}

const NONE: readonly BotQuestion[] = [];
const NO_MESSAGES: readonly [] = [];
const NO_RUNS: readonly [] = [];

export const questionLineKey = (messageId: MessageId) => `question:${messageId}`;

/**
 * The bot's open questions that the conversation has moved on from, hidden while a user reply
 * after the question still has a queued, starting, or running turn. Tapping jumps to the card.
 */
export function useEarlierBotQuestions(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  detailRef: ScopedThreadRef | null,
  /** Every open question, for a screen that knows better which one it shows last. */
  every: boolean,
  queuedMessages: readonly QueuedThreadMessage[] = [],
): ThreadStatusLineModel[] {
  const gt = useGT();
  const dismiss = useDismissBotQuestions();
  const projection = useQuietThreadStructure(detailRef)?.projection;
  const lastId = projection?.messages.at(-1)?.id;
  const lastMessageId = every ? undefined : lastId;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const questions = useAtomValue(
    environmentThreadShells.quietThreadShellAtom(scopeThreadRef(environmentId, threadId)),
    (shell) => (isBotConversation(shell?.group) ? (shell?.group?.questions ?? NONE) : NONE),
  );
  const acknowledged = useAtomValue(acknowledgedThreadMessagesAtom);
  const threadKey = scopedThreadKey(environmentId, threadId);
  const pendingUserMessages = [
    ...queuedMessages,
    ...acknowledged.filter(
      (entry) => entry.environmentId === environmentId && entry.threadId === threadId,
    ),
  ];
  return earlierBotQuestions({
    questions,
    lastMessageId,
    messages: projection?.messages ?? NO_MESSAGES,
    runs: projection?.runs ?? NO_RUNS,
    pendingUserMessages,
  }).map(({ at, messageId, text }) => {
    const drop = () => void dismiss(environmentId, threadId, [at]);
    return {
      key: questionLineKey(messageId),
      icon: "questionmark.circle.fill",
      label: text,
      accessibilityLabel: gt`Jump to open question: ${{ text }}`,
      onOpen: () => requestThreadMessageJump(threadKey, messageId),
      action: {
        label: gt`Dismiss`,
        accessibilityLabel: gt`Dismiss the question: ${{ text }}`,
        disabled: !canOperate,
        onPress: drop,
      },
    };
  });
}
