import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import type { ScopedThreadRef, ThreadGroup } from "@t3tools/contracts";
import { botMove, botMoveTargets, type BotMoveRefusal } from "@t3tools/shared/fork/botMoves";
import { listBots, type ListedBot } from "@t3tools/shared/fork/threadBots";
import { type MessageResolver } from "../i18n/messages";
import { msg, useMessages } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { showThreadUndoNotice } from "../hooks/showThreadUndoNotice";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShell } from "../state/entities";
import { environmentThreadShells, threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";

type Thread = EnvironmentThreadShell;
type Change = { readonly thread: Thread; readonly group: ThreadGroup | null };

const BOT_DROP_ATTRIBUTE = "data-bot-drop";

/** Marks a bot's row as a place to drop threads. */
export const botDropTargetProps = (bot: ListedBot<Thread>) => ({
  [BOT_DROP_ATTRIBUTE]: bot.group.id,
});

const readBots = () =>
  listBots(appAtomRegistry.get(environmentThreadShells.navigationThreadShellsAtom));

/** The bots a thread's menu offers to move it under. */
export const botMenuTargets = (thread: Thread) =>
  botMoveTargets(thread, readBots()).map(({ group }) => ({ id: group.id, name: group.name }));

export const botRefusalMessage = (reason: BotMoveRefusal, m: MessageResolver) =>
  reason === "own-conversation"
    ? m(msg("A bot's own conversation can't join another bot"))
    : m(msg("That bot runs on another machine"));

let shownRow: HTMLElement | null = null;

/** Highlights the bot row a drag is over, the way the sidebar shows a project folder target. */
export function showBotDropRow(row: HTMLElement | null) {
  if (shownRow === row) return;
  shownRow?.removeAttribute("data-thread-move-over");
  row?.setAttribute("data-thread-move-over", "");
  shownRow = row;
}

/** What dropping threads here would do: its target row, the moves, or why it can't. */
export type BotDrop = {
  readonly row: HTMLElement | null;
  readonly changes: readonly Change[];
  readonly refusal: BotMoveRefusal | null;
};

/** Every move or none: a drop that would leave some threads behind is refused whole. */
function plan(
  threads: readonly Thread[],
  target: ListedBot<Thread> | null,
  row: HTMLElement | null,
) {
  const bots = readBots();
  const changes: Change[] = [];
  for (const thread of threads) {
    const move = botMove(thread, target, bots);
    if (move.kind === "refused") return { row, changes: [], refusal: move.reason };
    if (move.kind === "move") changes.push({ thread, group: move.group });
  }
  return changes.length === 0 ? null : { row, changes, refusal: null };
}

/**
 * Where a drag of `refs` at `point` goes: under the bot whose row is there, or, with
 * `outOfBots`, out of its bot when it is dropped elsewhere in the sidebar. Null when no move.
 */
export function botDropAt(
  point: { readonly x: number; readonly y: number },
  refs: readonly ScopedThreadRef[],
  options: { readonly outOfBots?: HTMLElement | null } = {},
): BotDrop | null {
  const threads = refs.flatMap((ref) => readThreadShell(ref) ?? []);
  if (threads.length === 0) return null;
  const under = document.elementFromPoint(point.x, point.y);
  const row = under?.closest<HTMLElement>(`[${BOT_DROP_ATTRIBUTE}]`) ?? null;
  if (row) {
    const target = readBots().find((bot) => bot.group.id === row.getAttribute(BOT_DROP_ATTRIBUTE));
    return target ? plan(threads, target, row) : null;
  }
  const { outOfBots } = options;
  return outOfBots && under?.closest('[data-sidebar="sidebar"]') && !outOfBots.contains(under)
    ? plan(threads, null, null)
    : null;
}

/** Moves threads between bots with `thread.group.set`, with the sidebar's undo notice. */
export function useBotThreadMoves() {
  const m = useMessages();
  const setGroup = useOrchestrationCommand(threadEnvironment.setGroup, { reportFailure: false });
  const send = (changes: readonly Change[]) =>
    Promise.all(
      changes.map(({ thread, group }) =>
        setGroup({
          environmentId: thread.environmentId,
          input: { threadId: thread.id, group, expectedGroup: thread.group ?? null },
        }),
      ),
    );

  const apply = async (drop: BotDrop) => {
    if (drop.refusal !== null) {
      toastManager.add({
        type: "warning",
        title: m(msg("Can't move here")),
        description: botRefusalMessage(drop.refusal, m),
      });
      return;
    }
    const results = await send(drop.changes);
    const failed = results.find((result) => result._tag === "Failure");
    if (failed) {
      toastManager.add({
        type: "error",
        title: m(msg("Failed to move threads")),
        description:
          thrownErrorMessage(squashAtomCommandFailure(failed), m) ?? m(msg("An error occurred.")),
      });
    }
    drop.changes.forEach(({ thread }, index) => {
      if (results[index]?._tag !== "Success") return;
      const ref = scopeThreadRef(thread.environmentId, thread.id);
      showThreadUndoNotice({
        action: "Moved",
        claim: ThreadUndo.begin("bot-move", scopedThreadKey(ref)),
        // Back to where it was, expecting the group it now holds (the server rewrites a bot's).
        undo: async () =>
          (
            await send([{ thread: readThreadShell(ref) ?? thread, group: thread.group ?? null }])
          )[0]!,
        failureTitle: m(msg("Failed to undo the move")),
      });
    });
  };

  /** Moves the thread under the bot with group `botId`, or out of its bot for null. */
  const moveThread = (thread: Thread, botId: string | null) => {
    const target =
      botId === null ? null : (readBots().find((bot) => bot.group.id === botId) ?? null);
    if (botId !== null && target === null) return;
    const drop = plan([thread], target, null);
    if (drop) void apply(drop);
  };

  return { apply, moveThread };
}
