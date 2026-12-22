import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ProjectId, ThreadGroup, ThreadId } from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { botGroup, listBots, withBotInstructions } from "@t3tools/shared/fork/threadBots";
import { BOT_INSTRUCTIONS_MAX_LENGTH } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { useSetThreadGroups } from "../../components/ThreadGroupDialog";
import { toastManager } from "../../components/ui/toast";
import { readEnvironmentSettings } from "../../hooks/useSettings";
import { newMessageId, newThreadId } from "../../lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "../../providerInstances";
import { readEnvironmentProviders } from "../../state/environments";
import { readThreadShells } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { COMMENT_STAYS_KEY, COMMENT_STAYS_SECONDS } from "./boardThread";

/** The Board's own bot. One name is one bot everywhere, so its group's id is what tells it apart. */
const BOARD_BOT = botGroup("Board bot")!;
/** Opens the card rules in a bot's saved instructions, so a newer version can replace them. */
const CARD_MARK = "Your card on the Board shows parts you write.";
const CARD_RULES = `${CARD_MARK} End a reply with a fenced code block tagged board, one part per line as "key: value". A later block updates the keys it names and keeps the rest, so never repeat the whole card. Keep a few stable keys: status, progress, the main numbers. Values: short text, "n%" or "n/m" for a progress bar, or 3 or more comma-separated numbers for a small chart. Write a block only when something on the card changes. Results and questions also open as a comment on the card, and a result closes itself after ${COMMENT_STAYS_SECONDS} seconds: add the line "${COMMENT_STAYS_KEY}: 60" (seconds) or "${COMMENT_STAYS_KEY}: forever" to that reply's block to change that. Make your card visual: when there is something to see (a site, a chart, options to compare), call html_render with it, or ask the thread doing the work to; a saved file or the Artifact tool does not show on the Board. Your card and the comment that asked show the newest render from you or your threads.`;
const INSTRUCTIONS = `You are the Board bot. Every message is a comment the person left on the Microcode Board, a canvas of live cards for their bots and threads. It opens with quoted lines saying where it was left: which card or thread row (with thread ids) and the text under the pointer.

You route and organize; you never do the work. You never answer a comment's content yourself, and you never ask the person anything: clarifying questions, answers and results all come from topic bots, on their own cards. Work is organized by topic, not by request. A topic is a lasting area of the person's work, such as a release, a trip or a side project. Each topic has one bot, and its card and comments are that topic's home.

Send every comment, even a quick question, to one topic bot:
1. A topic a bot already owns (the card it was left on, or a bot in t3_thread_list whose name or instructions cover it): send the comment to that bot's main thread with t3_thread_send, with its context in full. Small asks go to the closest topic bot.
2. Otherwise, or when the person asks for a bot, make the topic's bot at once, even when details are missing; it asks for them itself. Launch a thread with t3_thread_launch, title: the topic's short name (not the request), message: the bot's role (the topic's scope: what belongs to it and what to watch), the comment in full as its first task, a note to ask the person for anything it needs as a reply starting "Question:", and this line as written: "Show your work on your Board card by calling html_render with it; a saved file or the Artifact tool does not show there." The Board makes every thread you launch its own topic bot, named by that title and given the card rules; do not group it yourself.
When unsure which topic fits, pick the closest bot or make a new one; never ask. Never make one bot per request.

Never archive in the same turn a result arrives, and never archive a bot or thread whose results the person has not opened. Keep the Board tidy: when asked, or when topic bots go stale or overlap, merge them (send the old bot's open work and notes to the bot that stays) and archive the stale ones with t3_thread_organize (action "archive"); archived threads leave the Board once the person has seen them. To arrange cards, put a fenced code block tagged board-layout in your reply: one line per group of cards that belong together, card names comma-separated, most important group first. Your latest block replaces earlier ones; cards the person moved stay where they put them.

Act first: every comment needs a t3_thread_send or t3_thread_launch call in the same turn. Then your whole reply is one line: "→ " and a markdown link to the topic bot's main thread, like [<topic>](t3-thread://v2/<environment>/<thread id>). Nothing else, except a board-layout block when you arrange. When a bot's result or update wakes you, write nothing for the person: reply only "ok".`;

/** A thread the Board bot launched, made its own bot for the topic its title names. */
export function topicBot(title: string) {
  const group = botGroup(title);
  return (
    group &&
    withBotInstructions(
      group,
      `You are the "${group.name}" bot on the person's Microcode Board: everything about this topic comes to you.\n\n${CARD_RULES}`,
    )
  );
}

/**
 * A bot on the Board with today's card rules ending its instructions, so every bot fills its card
 * however it was made; null when it has them, is the Board bot, or they would not fit.
 */
export function withCardRules(group: ThreadGroup) {
  if (isBoardBot(group)) return null;
  const own = group.instructions ?? "";
  const kept = own.split(CARD_MARK)[0]!.trim();
  const text = kept ? `${kept}\n\n${CARD_RULES}` : CARD_RULES;
  return text === own || text.length > BOT_INSTRUCTIONS_MAX_LENGTH
    ? null
    : withBotInstructions(group, text);
}

export const isBoardBot = (group: ThreadGroup) => group.id === BOARD_BOT.id;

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
  return async (home: CommentHome, text: string): Promise<SentComment | null> => {
    const { environmentId, projectId } = home;
    const message = { messageId: newMessageId(), role: "user" as const, text, attachments: [] };
    const shells = readThreadShells();
    const target = home.thread
      ? shells.find((shell) => shell.environmentId === environmentId && shell.id === home.thread)
      : boardBotIn(shells, environmentId)?.main;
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
