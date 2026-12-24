import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  createEnvironmentRpcCommand,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type BotQuestion,
  type ScopedThreadRef,
  WS_METHODS,
} from "@t3tools/contracts";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";
import { T, useGT, useMessages } from "gt-react";
import { CircleHelpIcon } from "lucide-react";
import { useState } from "react";

import { InlineButton } from "../components/ui/button";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { connectionAtomRuntime } from "../connection/runtime";
import { openReplies } from "./BotChat";
import { useQuietThreadShellSelector } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";

const dismissQuestions = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "web:bots:dismiss-questions",
  tag: WS_METHODS.botsDismissQuestions,
});

/** Closes questions the person will not answer. The bot hears of it and drops what waited. */
export function useDismissBotQuestions() {
  const gt = useGT();
  const m = useMessages();
  const dismiss = useAtomCommand(dismissQuestions, { reportFailure: false });
  return async ({ environmentId, threadId }: ScopedThreadRef, questions: readonly string[]) => {
    const result = await dismiss({ environmentId, input: { threadId, questions } });
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not dismiss the question`,
        description: thrownErrorMessage(squashAtomCommandFailure(result), m),
      }),
    );
  };
}

export function DismissBotQuestion(props: { threadRef: ScopedThreadRef; question: BotQuestion }) {
  const { threadRef } = props;
  const { at, text } = props.question;
  const gt = useGT();
  const dismiss = useDismissBotQuestions();
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const [busy, setBusy] = useState(false);
  return (
    <InlineButton
      aria-label={gt`Dismiss the question: ${{ text }}`}
      disabled={!canOperate || busy}
      onClick={() => {
        setBusy(true);
        void dismiss(threadRef, [at]).finally(() => setBusy(false));
      }}
    >
      <T>Dismiss</T>
    </InlineButton>
  );
}

const NONE: readonly BotQuestion[] = [];

export const useBotQuestions = (threadRef: ScopedThreadRef | null) =>
  useQuietThreadShellSelector(threadRef, (shell) =>
    isBotConversation(shell?.group) ? (shell?.group?.questions ?? NONE) : NONE,
  );

/** The bot's open questions that the conversation has moved on from, so none is scrolled away. */
export function useEarlierBotQuestions(
  threadRef: ScopedThreadRef | null,
  lastMessageId: string | undefined,
): readonly BotQuestion[] {
  return useBotQuestions(threadRef).filter(
    ({ card, messageId }) => card === undefined && messageId !== lastMessageId,
  );
}

export function EarlierBotQuestions(props: {
  threadRef: ScopedThreadRef;
  questions: readonly BotQuestion[];
}) {
  const gt = useGT();
  return (
    <ul
      aria-label={gt`Questions still waiting on you`}
      className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-1.5 px-1 pb-2 text-xs"
    >
      {props.questions.map((question) => (
        <li key={question.at} className="flex items-baseline gap-1.5">
          <CircleHelpIcon
            aria-hidden
            className="mt-0.5 size-3.5 shrink-0 self-start text-primary"
          />
          {question.replyTo === undefined ? (
            <span className="line-clamp-3 min-w-0 wrap-anywhere" dir="auto">
              {question.text}
            </span>
          ) : (
            <button
              type="button"
              className="line-clamp-3 min-w-0 rounded-sm text-start wrap-anywhere hover:underline focus-visible:outline-2 focus-visible:outline-ring"
              dir="auto"
              onClick={() => openReplies(props.threadRef, question.replyTo!)}
            >
              {question.text}
            </button>
          )}
          <span className="shrink-0 text-muted-foreground">
            <DismissBotQuestion threadRef={props.threadRef} question={question} />
          </span>
        </li>
      ))}
    </ul>
  );
}
