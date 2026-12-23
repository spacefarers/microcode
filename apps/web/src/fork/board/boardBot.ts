import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { resolveBotMark } from "@t3tools/client-runtime/state/bot-mark";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ProjectId, ThreadGroup, ThreadId } from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import {
  BOARD_BOT,
  isBoardBot,
  isBoardRouter,
  keepsBoardCard,
  listBots,
  openBotQuestion,
  withBotInstructions,
} from "@t3tools/shared/fork/threadBots";
import { useGT } from "gt-react";

import { useSetThreadGroups } from "../../components/ThreadGroupDialog";
import { toastManager } from "../../components/ui/toast";
import { readEnvironmentSettings } from "../../hooks/useSettings";
import { newMessageId, newThreadId } from "../../lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "../../providerInstances";
import {
  readEnvironmentProviders,
  useEnvironmentConnected,
  useEnvironmentLabel,
} from "../../state/environments";
import { readThreadShells, useThreadShell, useThreadStatus } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { withQuote } from "./boardThread";
import { needsPerson } from "./needs";

/** Where earlier Boards wrote card rules into a bot's own instructions; the server gives them now. */
const OLD_CARD_RULES = "Your card on the Board shows parts you write.";
const INSTRUCTIONS = `You are the Board bot. Every message is a comment the person left on the open canvas of the Microcode Board, where each of their bots has a section of its own; comments on a section go to its bot without you. It opens with quoted lines saying where it was left, such as whose section is nearest (with its thread id).

You route and organize; you never do the work. You never answer a comment's content yourself, and you never ask the person anything: clarifying questions, answers and results all come from topic bots, in their own sections. Work is organized by topic, not by request. A topic is a lasting area of the person's work, such as a release, a trip or a side project. Each topic has one bot, and its section and comments are that topic's home.

Send every comment, even a quick question, to one topic bot:
1. A topic a bot already owns (a bot in t3_thread_list whose name or instructions cover it, not one that is only nearby): send the comment to that bot's main thread with t3_thread_send, with its context in full. Small asks on a topic go to its bot too.
2. Otherwise, or when the person asks for a bot, make the topic's bot at once, even when details are missing; it asks for them itself. Launch a thread with t3_thread_launch, title: the topic's short name (not the request), message: the bot's role (the topic's scope: what belongs to it and what to watch), the comment in full as its first task, and a note to ask the person for anything it needs as a reply starting "Question:". Every thread you launch is its own topic bot from the start, named by that title, and already knows how to use its section; do not group it yourself.
When no bot's topic covers it, make a new one; never ask, and never hand a bot what is not its topic. A second request on a topic is not a new topic.

Never archive in the same turn a result arrives, and never archive a bot or thread whose results the person has not opened. Keep the Board tidy: when asked, or when topic bots go stale or overlap, merge them (send the old bot's open work and notes to the bot that stays) and archive the stale ones with t3_thread_organize (action "archive"); archived threads leave the Board once the person has seen them. To arrange the sections, put a fenced code block tagged board-layout in your reply: one line per group that belongs together, bot names comma-separated, most important group first. Your latest block replaces earlier ones; those the person moved stay where they put them.

Act first: every comment needs a t3_thread_send or t3_thread_launch call in the same turn, before anything else. They are tools of yours, not shell commands: if you do not see them, search your tools for their names. Then your whole reply is one line: "→ " and a markdown link to the topic bot's main thread, like [<topic>](t3-thread://v2/<environment>/<thread id>). Nothing else, except a board-layout block when you arrange. When a bot's result or update wakes you, write nothing for the person: reply only "ok".`;

/** Said with a comment on something else than what the bot waits to know. */
const STILL_OPEN =
  "This does not answer your open question. If you still need the answer, ask it again at the end of your reply.";

/** The bot without the card rules an earlier Board added to its instructions, or null when it has none. */
export function withoutOldCardRules(group: ThreadGroup) {
  const own = group.instructions ?? "";
  return own.includes(OLD_CARD_RULES)
    ? withBotInstructions(group, own.split(OLD_CARD_RULES)[0]!)
    : null;
}

/**
 * The person's bots, the Board bot left out. The sidebar lists these and the Board gives each
 * one card, so both read this one list and cannot drift apart.
 */
export const personBots = (threads: readonly EnvironmentThreadShell[]) =>
  listBots(threads).filter((bot) => !isBoardBot(bot.group));

/** Where a bot's card sits on the Board, and what Locate on canvas looks for. */
export const botCardKey = (bot: { main: EnvironmentThreadShell; group: ThreadGroup }) =>
  `${bot.main.environmentId}:${bot.group.id}`;

/** Each machine's Board bot. Bots of one name merge across machines, so each is listed apart. */
export function boardBots(threads: readonly EnvironmentThreadShell[]) {
  const ids = new Set(
    listBots(threads).flatMap((bot) => (isBoardBot(bot.group) ? [bot.group.id] : [])),
  );
  const machines = new Set(
    threads.flatMap((thread) =>
      thread.group && ids.has(thread.group.id) ? [thread.environmentId] : [],
    ),
  );
  return [...machines].flatMap((environmentId) =>
    listBots(threads.filter((thread) => thread.environmentId === environmentId)).filter((bot) =>
      isBoardBot(bot.group),
    ),
  );
}

const boardBotIn = (threads: readonly EnvironmentThreadShell[], environmentId: string) =>
  boardBots(threads).find((bot) => bot.main.environmentId === environmentId);

/** Where a comment's conversation lives: a thread, or none yet when the Board bot starts with it. */
export interface CommentHome {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly thread: ThreadId | null;
}

/**
 * Who a comment goes to, the one rule for it: one that is under way stays with the bot it is with,
 * wherever it is dragged; a new one goes to the bot whose section it sits on, and on the open
 * canvas to the Board bot, at `canvas`.
 */
export function commentHome(
  comment: CommentHome & {
    readonly from?: string | undefined;
    readonly messageIds: readonly string[];
  },
  section: EnvironmentThreadShell | undefined,
  canvas: Omit<CommentHome, "thread"> | null | undefined,
): CommentHome {
  if (comment.from !== undefined || comment.messageIds.length > 0) return comment;
  const { environmentId, projectId } = section ?? canvas ?? comment;
  return { environmentId, projectId, thread: section?.id ?? null };
}

/** Whom a comment is with, by name, and why it cannot get there now, if so. */
export function useAddressee({ environmentId, thread }: CommentHome) {
  const gt = useGT();
  const ref = thread && scopeThreadRef(environmentId, thread);
  const shell = useThreadShell(ref);
  const isDeleted = useThreadStatus(ref) === "deleted";
  const connected = useEnvironmentConnected(environmentId);
  const machine = useEnvironmentLabel(environmentId);
  const group = shell?.group;
  const isBoards = thread === null || isBoardRouter(group);
  const name = isBoards
    ? gt`the Board bot`
    : isDeleted
      ? gt`a deleted bot`
      : ((keepsBoardCard(group) ? group?.name : shell?.title) ?? gt`its bot`);
  const isArchived = !isBoards && shell?.settledOverride === "settled";
  const trouble = !connected
    ? gt`${{ machine: machine ?? environmentId }} is not connected, so ${{ name }} can't get this now.`
    : isDeleted
      ? gt`The bot this comment is with was deleted, so nobody can answer here.`
      : isArchived
        ? gt`${{ name }} is archived, so it won't get this.`
        : null;
  // Something only the person can answer; the Board bot has no section that would say so.
  const mark = shell && resolveBotMark([shell], shell, () => null);
  const waits = mark?.kind === "status" && needsPerson(mark);
  return { name, waits, trouble, archived: isArchived && connected ? ref : null };
}

/** A comment on its way: the message, and where its conversation now lives. */
export interface SentComment extends CommentHome {
  readonly thread: ThreadId;
  readonly messageId: string;
}

/**
 * Sends a comment as its own turn, so that turn's reply answers it. With no thread yet it goes to
 * the environment's Board bot, which the first comment starts.
 */
export function useSendComment() {
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn);
  const setGroups = useSetThreadGroups();
  const gt = useGT();
  return async (
    home: CommentHome,
    quote: string | null,
    comment: string,
    /** It says what the bot asked to know, or goes on from there. */
    answers = false,
  ): Promise<SentComment | null> => {
    const { environmentId, projectId } = home;
    const shells = readThreadShells();
    const target = home.thread
      ? shells.find((shell) => shell.environmentId === environmentId && shell.id === home.thread)
      : boardBotIn(shells, environmentId)?.main;
    // Any message of the person's counts as their answer, so the bot has to ask again.
    const isOpen = target !== undefined && !answers && openBotQuestion(target) !== null;
    const text = withQuote([quote, isOpen ? STILL_OPEN : null].filter(Boolean).join("\n"), comment);
    const message = { messageId: newMessageId(), role: "user" as const, text, attachments: [] };
    if (target) {
      // A Board bot made by an older Board learns the current role before its next comment.
      const group = target.group;
      if (!home.thread && group && group.instructions !== INSTRUCTIONS)
        await setGroups([{ thread: target, group: withBotInstructions(group, INSTRUCTIONS) }]);
      const result = await startTurn({
        environmentId,
        input: {
          threadId: target.id,
          message,
          runtimeMode: target.runtimeMode,
          interactionMode: target.interactionMode,
          dispatchMode: "queue",
        },
      });
      return result._tag === "Failure"
        ? null
        : {
            environmentId,
            projectId: target.projectId,
            thread: target.id,
            messageId: message.messageId,
          };
    }
    // Its thread is gone or its machine is away; the answer must not start another Board bot.
    if (home.thread) {
      toastManager.add({
        type: "error",
        title: gt`The bot this comment is with cannot be reached`,
      });
      return null;
    }
    const settings = readEnvironmentSettings(environmentId);
    const defaults = resolveProjectSettings(settings, projectId).settings;
    const modelSelection =
      defaults.defaultModelSelection ??
      resolveProjectDefaultProviderModelSelection(
        readEnvironmentProviders(environmentId) ?? [],
        settings,
        projectId,
      );
    const group = BOARD_BOT;
    if (!modelSelection) return null;
    const threadId = newThreadId();
    const createdAt = new Date().toISOString();
    const thread = {
      modelSelection,
      runtimeMode: defaults.defaultRuntimeMode,
      interactionMode: DEFAULT_INTERACTION_MODE,
    };
    const result = await startTurn({
      environmentId,
      input: {
        threadId,
        message,
        ...thread,
        titleSeed: group.name,
        dispatchMode: "queue",
        createdAt,
        bootstrap: {
          createThread: {
            ...thread,
            projectId,
            title: group.name,
            branch: null,
            worktreePath: null,
            createdAt,
            group: withBotInstructions(group, INSTRUCTIONS),
          },
        },
      },
    });
    return result._tag === "Failure"
      ? null
      : { environmentId, projectId, thread: threadId, messageId: message.messageId };
  };
}
