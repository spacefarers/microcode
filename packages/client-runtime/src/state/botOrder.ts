import { botTier, type ListedBot } from "@t3tools/shared/fork/threadBots";

import type { EnvironmentThreadShell } from "./models.ts";
import { threadOrderAfterMove } from "./threadOrder.ts";
import { planPinnedReorder } from "./threadSort.ts";

type Main = Pick<EnvironmentThreadShell, "id" | "environmentId" | "pinnedAt" | "activeOrderKey">;

export type BotMoveDestination =
  | "up"
  | "down"
  | { readonly targetId: string; readonly placement: "before" | "after" };

/** A bot's place is its main thread's Active order key, which the server keeps and syncs. */
export type BotOrderWrite<T extends Main> = { readonly main: T; readonly orderKey: string };

/**
 * The keys that put the bot with group `movedId` where `destination` says, within its own run
 * (pinned or not), or null when that is no move. Bots the person never placed get keys too, so
 * the order on screen is the order saved. Keys sort as plain strings, so bots on different
 * environments interleave.
 */
export function planBotMove<T extends Main>(
  bots: readonly ListedBot<T>[],
  movedId: string,
  destination: BotMoveDestination,
): BotOrderWrite<T>[] | null {
  const moved = bots.find((bot) => bot.group.id === movedId);
  const tier = moved ? botTier(moved) : null;
  if (tier === null) return null;
  const run = bots.filter((bot) => botTier(bot) === tier);
  if (typeof destination === "object" && !run.some((bot) => bot.group.id === destination.targetId))
    return null;
  const orderedIds = threadOrderAfterMove(
    run.map((bot) => bot.group.id),
    movedId,
    destination,
  );
  if (orderedIds === null) return null;
  const byId = new Map(run.map((bot) => [bot.group.id, bot.main]));
  const writes = planPinnedReorder({
    orderedIds,
    keysById: new Map(run.map((bot) => [bot.group.id, bot.main.activeOrderKey ?? null])),
    movedId,
  }).map(({ id, orderKey }) => ({ main: byId.get(id)!, orderKey }));
  return writes.length === 0 ? null : writes;
}

/** Moves the client shows before the server confirms them: the key written, and the one it replaced. */
export type PendingBotOrder = ReadonlyMap<
  string,
  { readonly before: string | null; readonly orderKey: string }
>;

export const botOrderThreadKey = (main: Main) => `${main.environmentId}:${main.id}`;

export function pendingBotOrder(
  pending: PendingBotOrder,
  writes: readonly BotOrderWrite<Main>[],
): PendingBotOrder {
  const next = new Map(pending);
  for (const { main, orderKey } of writes)
    next.set(botOrderThreadKey(main), { before: main.activeOrderKey ?? null, orderKey });
  return next;
}

/**
 * `threads` with moves still on their way shown in place, so the list and its shortcuts follow a
 * move at once. A move stops applying once its key arrives, or once another write replaced it.
 */
export function applyPendingBotOrder<T extends Main>(
  threads: readonly T[],
  pending: PendingBotOrder,
): readonly T[] {
  if (pending.size === 0) return threads;
  return threads.map((thread) => {
    const move = pending.get(botOrderThreadKey(thread));
    return move !== undefined && (thread.activeOrderKey ?? null) === move.before
      ? { ...thread, activeOrderKey: move.orderKey }
      : thread;
  });
}
