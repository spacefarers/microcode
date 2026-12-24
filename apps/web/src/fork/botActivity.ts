import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";

/** Bots whose work the person chose to see, for as long as the window is open. */
export const useActivityShown = create<{ readonly keys: ReadonlySet<string> }>(() => ({
  keys: new Set(),
}));

export const isBotActivityShown = (ref: ScopedThreadRef) =>
  useActivityShown.getState().keys.has(scopedThreadKey(ref));

export const toggleBotActivity = (ref: ScopedThreadRef) =>
  useActivityShown.setState(({ keys }) => {
    const next = new Set(keys);
    if (!next.delete(scopedThreadKey(ref))) next.add(scopedThreadKey(ref));
    return { keys: next };
  });
