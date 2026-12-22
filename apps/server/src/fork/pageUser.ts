import { OrchestratorMcpFailure, PageUserInput, PageUserResult } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as BotNotifications from "./botNotifications.ts";

const PageUserTool = Tool.make("page_user", {
  description:
    "Page the user like an on-call engineer: it shows on their computer, then sounds on their phone again and again until they answer or silence it. Only for a decision that is theirs alone, when waiting until they next look would soon cost something real: money, lost data, an outage, a missed deadline. Finished work, results, blocked but harmless work and ordinary questions are never urgent: ask those in a `Question:` message, which reaches them on its own. All fields but `choices` are required. Page once per matter, for all of it together. If it stops mattering, call with `stop: true`.",
  parameters: PageUserInput,
  success: PageUserResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Title, "Page the user")
  // Deferred, a bot would not find it in the minute it matters.
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.botConversationsOnly);

/** Offered to a bot's own conversation alone, so every other thread keeps its cached tool list. */
export const PageUserToolkit = Toolkit.make(PageUserTool);

export const layer = McpToolAccess.toLayer(PageUserToolkit, {
  page_user: McpToolAccess.actsAsCaller((input, activeRunId) =>
    Effect.gen(function* () {
      const { thread } = yield* McpInvocationContext.McpInvocationContext;
      const bots = yield* BotNotifications.BotNotifications;
      return yield* bots.page(thread!.threadId, activeRunId, input);
    }),
  ),
});
