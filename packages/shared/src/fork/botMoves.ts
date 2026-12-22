import type { ThreadGroup } from "@t3tools/contracts";

import { isBotGroup, type ListedBot } from "./threadBots.ts";

type Placed = {
  readonly id: string;
  readonly environmentId: string;
  readonly group?: ThreadGroup | null | undefined;
};

/** Why a thread cannot go under a bot; the server refuses the same moves. */
export type BotMoveRefusal = "own-conversation" | "other-machine";

/**
 * What moving `thread` under `target` (or out of every bot, for null) does: the group to send
 * with `thread.group.set`, nothing when it is already there, or why it cannot. Clients send the
 * bot's own group; the server files the thread as one the bot launched.
 */
export type BotMove =
  | { readonly kind: "move"; readonly group: ThreadGroup | null }
  | { readonly kind: "none" }
  | { readonly kind: "refused"; readonly reason: BotMoveRefusal };

const sameThread = (a: Placed, b: Placed) => a.id === b.id && a.environmentId === b.environmentId;

export function botMove<T extends Placed>(
  thread: T,
  target: ListedBot<T> | null,
  bots: readonly ListedBot<T>[],
): BotMove {
  if (target === null) {
    return isBotGroup(thread.group) ? { kind: "move", group: null } : { kind: "none" };
  }
  if (thread.group?.id === target.group.id) return { kind: "none" };
  // A bot's own conversation is the bot; it can leave, but never join another one.
  if (bots.some((bot) => sameThread(bot.main, thread)))
    return { kind: "refused", reason: "own-conversation" };
  // A bot hears from threads on its own machine only.
  if (thread.environmentId !== target.main.environmentId)
    return { kind: "refused", reason: "other-machine" };
  return { kind: "move", group: target.group };
}

/** Menu ids for moving a thread under a bot: the prefix, then the bot's group id. */
export const BOT_MOVE_MENU_PREFIX = "bot-move:";
export const botMoveMenuTarget = (action: string) =>
  action.startsWith(BOT_MOVE_MENU_PREFIX) ? action.slice(BOT_MOVE_MENU_PREFIX.length) : null;

/** The bots `thread` can move under, for a menu. */
export const botMoveTargets = <T extends Placed>(thread: T, bots: readonly ListedBot<T>[]) =>
  bots.filter((bot) => !bot.archived && botMove(thread, bot, bots).kind === "move");
