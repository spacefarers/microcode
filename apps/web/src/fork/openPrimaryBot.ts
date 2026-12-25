import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import type { EnvironmentId } from "@t3tools/contracts";
import { isHiddenPrimaryBot, isPrimaryBot } from "@t3tools/shared/fork/threadBots";
import type { AnyRouter } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { environmentCatalog } from "../connection/catalog";
import { dispatchSnapShotComposerFocus } from "../lib/desktopSnapShot";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readVisibleThreadShells } from "../state/entities";
import { readPrimaryEnvironmentId } from "../state/environments";
import { serverEnvironment } from "../state/server";

const sameEnvironmentIds = (a: ReadonlySet<EnvironmentId>, b: ReadonlySet<EnvironmentId>) =>
  a.size === b.size && [...a].every((id) => b.has(id));

/** Enabled environments whose top-level bot is hidden from the UI. */
export const hiddenPrimaryBotEnvironmentIdsAtom = Atom.make((get): ReadonlySet<EnvironmentId> => {
  const hidden = new Set<EnvironmentId>();
  for (const environmentId of enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom))) {
    if (get(serverEnvironment.hidePrimaryBotAtom(environmentId))) hidden.add(environmentId);
  }
  return hidden;
}).pipe(
  Atom.withEquality(sameEnvironmentIds),
  Atom.withLabel("web:fork:hidden-primary-bot-environments"),
);

export function primaryBot(
  hiddenEnvironments: ReadonlySet<EnvironmentId> = appAtomRegistry.get(
    hiddenPrimaryBotEnvironmentIdsAtom,
  ),
) {
  const bots = readVisibleThreadShells().filter(
    (thread) =>
      isPrimaryBot(thread.group) &&
      !isHiddenPrimaryBot(thread, hiddenEnvironments.has(thread.environmentId)) &&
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
