import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";
import { serverEnvironment } from "../state/server";

const KEY = "microcode:teammate-view:v1";
const read = () => readLocalStorageValue(KEY, false, Schema.Boolean);

/** A display preference on this device. It never changes the bot or its running turns. */
export const teammateModeAtom = Atom.make((get) => {
  get.addFinalizer(subscribeLocalStorageKey(KEY, () => get.setSelf(read())));
  return read();
});

export const setTeammateMode = (enabled: boolean) =>
  writeLocalStorageValue(KEY, enabled, false, Schema.Boolean, { keepRejected: true });

export const supportsTeammate = Atom.family((id: EnvironmentId) =>
  Atom.make(
    (get) => get(serverEnvironment.configValueAtom(id))?.environment.capabilities.teammate === true,
  ),
);

export const teammateViewAtom = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => get(teammateModeAtom) && get(supportsTeammate(id))),
);

const off = Atom.make(false);
export const useTeammateView = (id: EnvironmentId | null) =>
  useAtomValue(id === null ? off : teammateViewAtom(id));
