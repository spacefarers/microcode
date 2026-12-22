import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ProjectId, ThreadGroup, ThreadId } from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { botGroup, listBots, withBotInstructions } from "@t3tools/shared/fork/threadBots";

import { readEnvironmentSettings } from "../../hooks/useSettings";
import { newMessageId, newThreadId } from "../../lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "../../providerInstances";
import { readEnvironmentProviders } from "../../state/environments";
import { readThreadShells } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "../../types";

/**
 * The Board bot's role travels in its own instructions, so only its prompt carries it. The opening
 * line also marks the group as the Board's, which keeps it out of the bot list without a new field.
 */
const MARK = "You are the Board bot.";
const INSTRUCTIONS = `${MARK} Every message is a comment the person left on the Microcode Board, a canvas of live cards for their bots and threads. It opens with quoted lines saying where it was left: which card or thread row (with thread ids) and the text under the pointer.

For each comment, either:
- answer it yourself when you can from what you can read, or
- route it: send it to the bot or thread it is about with t3_thread_send (use the ids in the quote), or launch a new thread for new work. Pass the comment and its context along in full.

Then reply in one or two short lines: your answer, or where the request went. The reply shows under the comment on the Board. Do not do routed work yourself.`;

export const isBoardBot = (group: ThreadGroup) => group.instructions?.startsWith(MARK) === true;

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
 * Sends a comment as its own turn, so that turn's reply answers it. With no thread yet it goes to
 * the environment's Board bot, which the first comment starts.
 */
export function useSendComment() {
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn);
  return async (home: CommentHome, text: string) => {
    const { environmentId, projectId } = home;
    const message = { messageId: newMessageId(), role: "user" as const, text, attachments: [] };
    const shells = readThreadShells();
    const target = home.thread
      ? shells.find((shell) => shell.environmentId === environmentId && shell.id === home.thread)
      : boardBotIn(shells, environmentId)?.main;
    if (target) {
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
      return result._tag === "Failure" ? null : { thread: target.id, messageId: message.messageId };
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
    const group = botGroup("Board bot");
    if (!modelSelection || !group) return null;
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
    return result._tag === "Failure" ? null : { thread: threadId, messageId: message.messageId };
  };
}
