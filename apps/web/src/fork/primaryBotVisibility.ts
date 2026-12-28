import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { environmentCatalog } from "../connection/catalog";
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
