import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts";
import { isBotChat } from "@t3tools/shared/fork/threadBots";
import { Atom } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import { serverEnvironment } from "../state/server";

type Threads = ReadonlyArray<EnvironmentThreadShell>;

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
  Atom.withLabel("mobile:fork:hidden-primary-bot-environments"),
);

/** The person's own threads, keeping the array while a bot's thread changes. */
export const threadsOutsideBotsAtom = (threads: Atom.Atom<Threads>) =>
  Atom.make((get): Threads => {
    const all = get(threads);
    return all.some(isBotChat) ? all.filter((thread) => !isBotChat(thread)) : all;
  }).pipe(
    Atom.withEquality<Threads>(
      (a, b) => a.length === b.length && a.every((thread, index) => thread === b[index]),
    ),
    Atom.withLabel("mobile:fork:threads-outside-bots"),
  );
