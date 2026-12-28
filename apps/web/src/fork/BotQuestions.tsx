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
import {
  earlierBotQuestions,
  type PendingBotReplyMessage,
} from "@t3tools/shared/fork/botQuestions";
import { T, useGT, useMessages } from "gt-react";
import { CircleHelpIcon } from "lucide-react";
import { useState } from "react";

import { InlineButton } from "../components/ui/button";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { connectionAtomRuntime } from "../connection/runtime";
import { useQuietThreadProjection, useQuietThreadShellSelector } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { requestBotMessageJump } from "./botMessageJump";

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
const NO_MESSAGES: readonly [] = [];
const NO_RUNS: readonly [] = [];

export const useBotQuestions = (threadRef: ScopedThreadRef | null) =>
  useQuietThreadShellSelector(threadRef, (shell) =>
    isBotConversation(shell?.group) ? (shell?.group?.questions ?? NONE) : NONE,
  );

/**
 * The bot's open questions that the conversation has moved on from, hidden while a user reply
 * after the question still has a queued, starting, or running turn.
 */
export function useEarlierBotQuestions(
  threadRef: ScopedThreadRef | null,
  lastMessageId: string | undefined,
  pendingUserMessages?: readonly PendingBotReplyMessage[],
): readonly BotQuestion[] {
  const questions = useBotQuestions(threadRef);
  const projection = useQuietThreadProjection(questions.length > 0 ? threadRef : null)?.projection;
  return earlierBotQuestions({
    questions,
    lastMessageId,
    messages: projection?.messages ?? NO_MESSAGES,
    runs: projection?.runs ?? NO_RUNS,
    pendingUserMessages,
  });
}

export function EarlierBotQuestions(props: {
  threadRef: ScopedThreadRef;
  questions: readonly BotQuestion[];
}) {
  const gt = useGT();
  return (
    <ul
      data-testid="earlier-bot-questions"
      aria-label={gt`Questions still waiting on you`}
      className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-1 px-1 pb-2 text-xs"
    >
      {props.questions.map((question) => (
        <li key={question.at} className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            aria-label={gt`Jump to open question: ${{ text: question.text }}`}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-sm text-left text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
            onClick={() => requestBotMessageJump(props.threadRef, question.messageId)}
          >
            <CircleHelpIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
            <span className="min-w-0 truncate" dir="auto">
              {question.text}
            </span>
          </button>
          <span className="shrink-0 text-muted-foreground">
            <DismissBotQuestion threadRef={props.threadRef} question={question} />
          </span>
        </li>
      ))}
    </ul>
  );
}
