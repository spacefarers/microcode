import {
  BOT_INSTRUCTIONS_MAX_LENGTH,
  OrchestratorMcpClientRequestId,
  OrchestratorMcpFailure,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import { botGroup, isPrimaryBot, withBotInstructions } from "@t3tools/shared/fork/threadBots";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { McpSchema, Tool } from "effect/ai";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { launchCommandId, readCaller, unavailable } from "../mcp/threadAccess.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { isBotMain } from "./bots.ts";
import { localBot } from "./botDirectory.ts";

export const BotCreateTool = Tool.make("bot_create", {
  description:
    "Create an idle bot only for a very large, ongoing structural responsibility that no existing bot covers. Reuse the current directory first. For one-off research, debugging or triage, use t3_thread_launch. Send the new bot work with t3_thread_send.",
  parameters: Schema.Struct({
    name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
    instructions: TrimmedNonEmptyString.check(Schema.isMaxLength(BOT_INSTRUCTIONS_MAX_LENGTH)),
    projectId: ProjectId,
    clientRequestId: OrchestratorMcpClientRequestId,
  }),
  success: Schema.Struct({ threadId: ThreadId, link: Schema.optional(Schema.String) }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagement.ThreadManagementService,
    ThreadLaunch.ThreadLaunchService,
    SecureRandom.SecureRandom,
    Digest.Digest,
  ],
})
  .annotate(Tool.Title, "Create a bot")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.primaryBotOnly);

const refuse = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

export const createBot = McpToolAccess.startsThreads(
  (_input: Tool.Parameters<typeof BotCreateTool>) => ({}),
  (input, { runtimeMode, interactionMode, linkOrigin }) =>
    Effect.gen(function* () {
      const { caller, threads, scope } = yield* readCaller();
      if (
        !caller ||
        linkOrigin ||
        !localBot(caller) ||
        !isPrimaryBot(caller.group) ||
        !(yield* isBotMain(threads, caller).pipe(Effect.mapError(unavailable)))
      )
        return yield* refuse("Only the main bot can create a bot here.");
      const group = botGroup(input.name);
      if (!group || isPrimaryBot(group)) return yield* refuse("Use a distinct bot name.");
      const commandId = yield* launchCommandId(scope.requestNamespace, input.clientRequestId);
      const threadId = ThreadId.make(commandId);
      const launches = yield* ThreadLaunch.ThreadLaunchService;
      const { projection } = yield* launches
        .launch({
          commandId,
          threadId,
          projectId: input.projectId,
          title: group.name,
          titleRenamed: true,
          group: withBotInstructions(group, input.instructions),
          modelSelection: caller.modelSelection,
          runtimeMode,
          interactionMode,
          ...(caller.toolOverrides ? { toolOverrides: caller.toolOverrides } : {}),
          workspaceStrategy: { type: "root" },
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(Effect.mapError((error) => refuse(error.message)));
      if (
        projection.thread.group?.id !== group.id ||
        projection.thread.projectId !== input.projectId
      )
        return yield* refuse("This request id already belongs to a different thread.");
      return { threadId, link: McpInvocationContext.threadLinkFor(scope, threadId, group.name) };
    }),
  { refused: "create bots from a linked environment" },
);
