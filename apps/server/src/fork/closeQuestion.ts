import {
  type BotQuestion,
  CloseQuestionInput,
  CloseQuestionResult,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { unavailable } from "../mcp/threadAccess.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { openBotQuestions } from "@t3tools/shared/fork/threadBots";
import { reactAsBot } from "./botChatTools.ts";
import { changeQuestions, without } from "./botQuestions.ts";
import { closeSecretCards } from "./botSecretCards.ts";

const CloseQuestionTool = Tool.make("close_question", {
  description:
    "Close your open questions once the user has answered or dropped them, or when they no longer matter. A `Question:` you ask stays open in front of the user until you close it here or they dismiss it: nothing else closes it. If an answer settles only part of one, close it and ask the rest as a new `Question:`. Returns what is still open.",
  parameters: CloseQuestionInput,
  success: CloseQuestionResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    SecureRandom.SecureRandom,
  ],
})
  .annotate(Tool.Title, "Close a question")
  // Deferred, a bot would leave answered questions open rather than look for it.
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.botConversationsOnly);

/** Offered to a bot's own conversation alone, so every other thread keeps its cached tool list. */
export const CloseQuestionToolkit = Toolkit.make(CloseQuestionTool);

export const layer = McpToolAccess.toLayer(CloseQuestionToolkit, {
  close_question: McpToolAccess.actsAsCaller(({ ids = [] }) =>
    Effect.gen(function* () {
      const { thread } = yield* McpInvocationContext.McpInvocationContext;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const { threadId } = thread!;
      const closed: BotQuestion[] = [];
      const closes = ({ at }: BotQuestion) => ids.includes(at);
      const open = yield* Effect.gen(function* () {
        const shell = yield* threads.getThreadShell(threadId);
        const picked = openBotQuestions({ group: shell?.group }).filter(closes);
        yield* closeSecretCards(threads, threadId, picked, "cancelled");
        closed.push(...picked.filter(({ card }) => card === undefined));
        return yield* changeQuestions(threads, threadId, (questions) => without(questions, closes));
      }).pipe(Effect.mapError(unavailable));
      for (const { messageId } of closed) yield* reactAsBot(threads, threadId, messageId, "✅");
      return { open: open.map(({ at, text }) => ({ id: at, question: text })) };
    }),
  ),
});
