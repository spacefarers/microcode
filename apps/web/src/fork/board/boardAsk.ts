import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import {
  CommandId,
  type EnvironmentId,
  ORCHESTRATION_V2_WS_METHODS,
  type ThreadId,
} from "@t3tools/contracts";
import type { BoardAnswer, BoardComment } from "@t3tools/contracts";
import {
  BOARD_ANSWER_JSON_SCHEMA,
  boardQuestionText,
  decodeBoardAnswer,
} from "@t3tools/shared/fork/board";
import * as Option from "effect/Option";

import { connectionAtomRuntime } from "../../connection/runtime";
import { newMessageId, randomUUID } from "../../lib/utils";
import { useEnvironmentThread } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";

const boardDispatch = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "microcode:board:ask",
  tag: ORCHESTRATION_V2_WS_METHODS.dispatchCommand,
});

/**
 * Sends a Board question to a bot's main thread as an ordinary message that asks for a result as
 * data. The schema rides in the message, so the bot's instructions and tools stay as they were.
 */
export function useSendBoardQuestion() {
  const dispatch = useOrchestrationCommand(boardDispatch);
  return async (input: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly topic: string | null;
    readonly current: string | null;
    readonly anchor: readonly string[];
    readonly question: string;
  }) => {
    const messageId = newMessageId();
    const result = await dispatch({
      environmentId: input.environmentId,
      input: {
        type: "message.dispatch",
        commandId: CommandId.make(randomUUID()),
        threadId: input.threadId,
        messageId,
        text: boardQuestionText(input),
        attachments: [],
        createdBy: "user",
        creationSource: "web",
        outputSchema: BOARD_ANSWER_JSON_SCHEMA,
        // A run asked for a result never joins a running turn; it waits for the bot's next one.
        dispatchMode: { type: "queue_after_active" },
      },
    });
    return result._tag === "Success" ? messageId : null;
  };
}

export type BoardAskProgress =
  | { readonly phase: "waiting"; readonly status: string | null; readonly since: string }
  | { readonly phase: "answered"; readonly answer: BoardAnswer }
  | { readonly phase: "unanswered"; readonly status: string };

/** Follows the bot's run for this question until it submits an answer or ends without one. */
export function useBoardAskProgress(ask: BoardComment): BoardAskProgress {
  const state = useEnvironmentThread(ask.environmentId as EnvironmentId, ask.threadId as ThreadId);
  const run = Option.getOrUndefined(state.data)?.runs.find(
    (candidate) => candidate.userMessageId === ask.messageId,
  );
  if (run?.output) {
    const answer = decodeBoardAnswer(run.output.value);
    if (Option.isSome(answer)) return { phase: "answered", answer: answer.value };
    return { phase: "unanswered", status: "unreadable" };
  }
  if (run && run.completedAt !== null) return { phase: "unanswered", status: run.status };
  return { phase: "waiting", status: run?.status ?? null, since: ask.askedAt };
}
