import {
  OrchestratorMcpFailure,
  type OrchestrationV2ThreadShell,
  type ThreadGroup,
  type ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { isBotConversation } from "@t3tools/shared/fork/botHighlight";
import { botMain, isBotGroup, launchedByBot } from "@t3tools/shared/fork/threadBots";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import { unavailable } from "../mcp/threadAccess.ts";
import type * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";

type Shell = Pick<OrchestrationV2ThreadShell, "id" | "group" | "createdAt">;
type Shells<E> = {
  readonly getThreadShell: (threadId: ThreadId) => Effect.Effect<Shell | null, E>;
  readonly getShellSnapshot: (options: {
    readonly location: "active";
    readonly groupId: string;
  }) => Effect.Effect<{ readonly threads: ReadonlyArray<Shell> }, E>;
};

const byAge = (threads: ReadonlyArray<Shell>) =>
  threads.map((thread) => ({ ...thread, createdAt: DateTime.formatIso(thread.createdAt) }));

const isOwnConversation = Effect.fnUntraced(function* <E>(
  shells: Shells<E>,
  thread: Pick<Shell, "id" | "group">,
) {
  const group = thread.group;
  if (!isBotGroup(group) || group.launched === true) return false;
  const { threads } = yield* shells.getShellSnapshot({ location: "active", groupId: group.id });
  return botMain(byAge(threads))?.id === thread.id;
});

/**
 * The one rule for filing a thread under a bot, from a drag, a bot's tool or the CLI: it joins as
 * a thread the bot launched, so it never becomes the bot's conversation, and a bot's conversation
 * joins no other bot. Undefined when `group` names no bot or the thread is already in it.
 */
export const fileUnderBot = Effect.fn("Bots.fileUnderBot")(function* <E>(
  shells: Shells<E>,
  threadId: ThreadId,
  group: ThreadGroup | null,
) {
  if (group === null) return undefined;
  const thread = yield* shells.getThreadShell(threadId);
  if (thread === null || thread.group?.id === group.id) return undefined;
  const { threads } = yield* shells.getShellSnapshot({ location: "active", groupId: group.id });
  const members = threads.filter((member) => member.id !== threadId && isBotGroup(member.group));
  if (members.length === 0 && !isBotGroup(group)) return undefined;
  if (yield* isOwnConversation(shells, thread))
    return {
      refused: `That thread is the bot "${thread.group!.name}"'s own conversation, so it cannot join another bot.`,
    } as const;
  const main = botMain(byAge(members));
  return { group: main?.group ? launchedByBot(main.group) : group, joinsKnownBot: !!main } as const;
});

const refuse = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

/**
 * Agents and linked machines move a thread under a bot in one call, never take a bot's own
 * conversation out of it, and file a linked machine's thread as one the bot launched.
 * Undefined to group the thread as upstream does.
 */
export const agentGroupMove = Effect.fn("Bots.agentGroupMove")(function* (
  threads: ThreadManagement.ThreadManagementService["Service"],
  thread: Pick<OrchestrationV2ThreadShell, "id" | "group">,
  action: "group" | "ungroup",
  group: ThreadGroup | undefined,
) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (scope.thread === undefined && scope.client?.linked !== true) return undefined;
  if (action === "ungroup") {
    if (!(yield* isOwnConversation(threads, thread).pipe(Effect.mapError(unavailable))))
      return undefined;
    return yield* refuse(
      `That thread is the bot "${thread.group!.name}"'s own conversation, so only the user can take it out, from the sidebar.`,
    );
  }
  if (group === undefined) return undefined;
  const filed = yield* fileUnderBot(threads, thread.id, group).pipe(Effect.mapError(unavailable));
  if (filed === undefined) return undefined;
  if ("refused" in filed) return yield* refuse(filed.refused);
  return !filed.joinsKnownBot && scope.client?.linked === true
    ? launchedByBot(filed.group)
    : filed.group;
});

/** What a bot may not do to its own conversation; the user does these from its menu. */
const SELF_PROTECTED_ACTIONS: ReadonlySet<string> = new Set([
  "settle",
  "archive",
  "snooze",
  "stop",
]);

export const refuseBotSelf = Effect.fn("Bots.refuseSelf")(function* (
  threads: ThreadManagement.ThreadManagementService["Service"],
  threadId: ThreadId | undefined,
  action: string,
) {
  if (!SELF_PROTECTED_ACTIONS.has(action)) return;
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const self = scope.thread?.threadId;
  if (self === undefined || (threadId !== undefined && threadId !== self)) return;
  const shell = yield* threads.getThreadShell(self).pipe(Effect.mapError(unavailable));
  if (!isBotConversation(shell?.group)) return;
  return yield* refuse(
    `This is your own conversation as a bot, so you cannot ${action} it. The user can, from the bot's menu in the sidebar.`,
  );
});
