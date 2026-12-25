import {
  OrchestratorMcpFailure,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
  type ThreadGroup,
  type ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { isTeammate } from "@t3tools/shared/fork/teammate";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";
import {
  botMain,
  isBotGroup,
  launchedByBot,
  withBotStampsOf,
} from "@t3tools/shared/fork/threadBots";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import type * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";

// Not threadAccess.ts's: that loads ThreadManagementService, which loads the Orchestrator, which
// loads this file.
const unavailable = () =>
  new OrchestratorMcpFailure({
    code: "orchestration_error",
    message: "The operation could not be completed.",
  });

type Shell = Pick<OrchestrationV2ThreadShell, "id" | "group" | "createdAt" | "archivedAt">;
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

/** Threads taken out of a bot by this server, newest last. Bounded: only runs then under way need it. */
const releases = new Map<ThreadId, { readonly groupId: string; readonly at: number }>();
const RELEASES_KEPT = 1_000;

/**
 * The one rule for filing a thread under a bot: it joins as launched, stamped `adoptedAt` unless it
 * is the bot's launch, and a bot's conversation joins no other bot. One that stays put keeps its
 * questions and page, unless the server `stamps` it. `moved` runs once the change is stored.
 * Undefined when the change involves no bot.
 */
export const fileUnderBot = Effect.fn("Bots.fileUnderBot")(function* <E>(
  shells: Shells<E>,
  threadId: ThreadId,
  group: ThreadGroup | null,
  stamps = false,
) {
  const thread = yield* shells.getThreadShell(threadId);
  if (thread === null) return undefined;
  const current = yield* DateTime.now;
  // Older clients write back a group without the role. Keep it on the same conversation and
  // its workers, including during renames, and never repurpose an existing bot.
  if (thread.group?.teammate) {
    if (group?.id !== thread.group.id || !isBotGroup(group))
      return { refused: "A teammate and its work must stay together." } as const;
    group = {
      ...group,
      teammate: true,
      ...(thread.group.launched ? { launched: true } : {}),
    };
    if (isTeammate(thread.group) && group.launched)
      return { refused: "The teammate cannot become a worker." } as const;
  } else if (group?.teammate && group.launched !== true) {
    return { refused: "Start a new conversation for a teammate." } as const;
  }
  if (thread.group?.id === group?.id) {
    const before = thread.group;
    if (stamps) return group?.teammate ? { group, moved: () => {} } : undefined;
    if (!group || !before || !(isBotGroup(before) || isBotGroup(group))) return undefined;
    const kept = withBotStampsOf(group, before);
    // What it asked as a regular group was never a bot's question.
    const returns = isBotGroup(group) && !isBotGroup(before) && kept.questions !== undefined;
    return {
      group: returns ? { ...kept, questionsReadTo: DateTime.formatIso(current) } : kept,
      joinsKnownBot: true,
      moved: () => {},
    };
  }
  const left = isBotGroup(thread.group) ? thread.group.id : undefined;
  const release = (at: number) => () => {
    releases.delete(threadId);
    if (left !== undefined) releases.set(threadId, { groupId: left, at });
    if (releases.size > RELEASES_KEPT) releases.delete(releases.keys().next().value!);
  };
  const { threads } =
    group === null
      ? { threads: [] }
      : yield* shells.getShellSnapshot({ location: "active", groupId: group.id });
  const members = threads.filter((member) => member.id !== threadId && isBotGroup(member.group));
  const now = DateTime.toEpochMillis(current);
  if (group === null || (members.length === 0 && !isBotGroup(group)))
    return left === undefined ? undefined : { group, moved: release(now) };
  if (yield* isOwnConversation(shells, thread))
    return {
      refused: `That thread is the bot "${thread.group!.name}"'s own conversation, so it cannot join another bot.`,
    } as const;
  const main = botMain(byAge(members));
  if (main?.group?.teammate && group.launched !== true)
    return { refused: "A teammate files its own threads." } as const;
  // A bot's launch joins a new thread as already launched; only a move is stamped.
  const launch = thread.group == null && group.launched === true;
  const joined = main?.group ? launchedByBot(main.group) : group;
  return {
    group: main?.group && !launch ? { ...joined, adoptedAt: DateTime.formatIso(current) } : joined,
    joinsKnownBot: !!main,
    moved: () => releases.delete(threadId),
  } as const;
});

/**
 * Who hears how a thread's run ended or that it asks something: the bots that asked for the run,
 * cut to the bot the thread is under, which also hears a run that was under way when the thread
 * moved to it (`handedOver`). A bot the thread was taken out of hears no more of work asked before.
 */
export const reportRecipients = Effect.fn("Bots.reportRecipients")(function* <E>(
  shells: Shells<E>,
  thread: Pick<Shell, "id" | "group">,
  run: Pick<OrchestrationV2Run, "requestedAt" | "completedAt">,
  asked: ReadonlyArray<ThreadId>,
) {
  const groupOf = (id: ThreadId) =>
    shells.getThreadShell(id).pipe(Effect.map((shell) => shell?.group?.id));
  const requested = DateTime.toEpochMillis(run.requestedAt);
  const group = thread.group;
  if (!isBotGroup(group) || group.launched !== true) {
    const released = releases.get(thread.id);
    if (released === undefined || requested >= released.at)
      return { bots: [...asked], handedOver: false };
    const kept: ThreadId[] = [];
    for (const id of asked) if ((yield* groupOf(id)) !== released.groupId) kept.push(id);
    return { bots: kept, handedOver: false };
  }
  const kept: ThreadId[] = [];
  for (const id of asked) if ((yield* groupOf(id)) === group.id) kept.push(id);
  const adoptedAt = group.adoptedAt === undefined ? Number.NaN : Date.parse(group.adoptedAt);
  const ended = run.completedAt === null ? Infinity : DateTime.toEpochMillis(run.completedAt);
  if (!(requested < adoptedAt && ended >= adoptedAt)) return { bots: kept, handedOver: false };
  const { threads } = yield* shells.getShellSnapshot({ location: "active", groupId: group.id });
  const owner = botMain(byAge(threads));
  if (
    owner === undefined ||
    owner.group?.launched === true ||
    owner.archivedAt !== null ||
    kept.includes(owner.id)
  )
    return { bots: kept, handedOver: false };
  return { bots: [...kept, owner.id], handedOver: true };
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
  const filed = yield* fileUnderBot(threads, thread.id, group, true).pipe(
    Effect.mapError(unavailable),
  );
  if (filed === undefined) return undefined;
  if ("refused" in filed) return yield* refuse(filed.refused);
  if (filed.joinsKnownBot === undefined || filed.group === null) return undefined;
  // The orchestrator files a thread under a bot it knows; the group is passed on for it to read.
  if (filed.joinsKnownBot) return group;
  return scope.client?.linked === true ? launchedByBot(filed.group) : filed.group;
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
