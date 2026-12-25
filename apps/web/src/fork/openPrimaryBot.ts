import { isPrimaryBot } from "@t3tools/shared/fork/threadBots";
import type { AnyRouter } from "@tanstack/react-router";
import { dispatchSnapShotComposerFocus } from "../lib/desktopSnapShot";
import { readVisibleThreadShells } from "../state/entities";
import { readPrimaryEnvironmentId } from "../state/environments";

export function primaryBot() {
  const bots = readVisibleThreadShells().filter(
    (thread) =>
      isPrimaryBot(thread.group) &&
      !thread.linkOrigin &&
      thread.archivedAt === null &&
      thread.settledOverride !== "settled",
  );
  return (
    bots.find((thread) => thread.environmentId === readPrimaryEnvironmentId()) ??
    (bots.length === 1 ? bots[0] : undefined)
  );
}

/** Retain the existing draft, including on a repeated shortcut in the same chat. */
export function openPrimaryBot(router: AnyRouter) {
  const bot = primaryBot();
  if (!bot) return false;
  void router
    .navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: bot.environmentId, threadId: bot.id },
    })
    .then(() => requestAnimationFrame(dispatchSnapShotComposerFocus));
  return true;
}
