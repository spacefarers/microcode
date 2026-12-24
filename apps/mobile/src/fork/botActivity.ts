import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "../state/atom-registry";

/** Bots whose work the person chose to see, for as long as the app runs. */
export const botActivityShownAtom = Atom.make<Readonly<Record<string, true>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:fork:bot-activity-shown"),
);

export function toggleBotActivity({ environmentId, threadId }: ScopedThreadRef) {
  const key = scopedThreadKey(environmentId, threadId);
  const { [key]: shown, ...rest } = appAtomRegistry.get(botActivityShownAtom);
  appAtomRegistry.set(botActivityShownAtom, shown ? rest : { ...rest, [key]: true });
}
