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
import { useGT, useMessages } from "gt-react-native";

import * as Dialog from "../components/ui/Dialog";
import { connectionAtomRuntime } from "../connection/runtime";
import type { ThreadStatusLineModel } from "../features/threads/thread-context-divider";
import { useEnvironmentScope } from "../state/session";
import { environmentThreadShells } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useQuietThreadStructure } from "../state/use-thread-detail";
import { useOpenBotReplies } from "./useOpenBotReplies";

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

export const questionLineKey = (messageId: MessageId) => `question:${messageId}`;

/**
 * The bot's open questions that the conversation has moved on from, so none is scrolled away.
 * Tapping one opens the reply thread it stands in, or shows it whole.
 */
export function useEarlierBotQuestions(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  detailRef: ScopedThreadRef | null,
  /** Every open question, for a screen that knows better which one it shows last. */
  every: boolean,
): ThreadStatusLineModel[] {
  const gt = useGT();
  const dismiss = useDismissBotQuestions();
  const openReplies = useOpenBotReplies();
  const lastId = useQuietThreadStructure(detailRef)?.projection.messages.at(-1)?.id;
  const lastMessageId = every ? undefined : lastId;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const questions = useAtomValue(
    environmentThreadShells.quietThreadShellAtom(scopeThreadRef(environmentId, threadId)),
    (shell) => (isBotConversation(shell?.group) ? (shell?.group?.questions ?? NONE) : NONE),
  );
  return questions
    .filter(({ card, messageId }) => card === undefined && messageId !== lastMessageId)
    .map(({ at, messageId, replyTo, text }) => {
      const drop = () => void dismiss(environmentId, threadId, [at]);
      return {
        key: questionLineKey(messageId),
        icon: "questionmark.circle.fill",
        label: text,
        accessibilityLabel: gt`Waiting on you: ${{ text }}`,
        onOpen: () => {
          if (replyTo !== undefined) {
            openReplies({ environmentId, threadId }, replyTo);
            return;
          }
          Dialog.alert(gt`Waiting on you`, text, [
            { text: gt`Close`, style: "cancel" },
            ...(canOperate
              ? [{ text: gt`Dismiss`, style: "destructive" as const, onPress: drop }]
              : []),
          ]);
        },
        action: {
          label: gt`Dismiss`,
          accessibilityLabel: gt`Dismiss the question: ${{ text }}`,
          disabled: !canOperate,
          onPress: drop,
        },
      };
    });
}
