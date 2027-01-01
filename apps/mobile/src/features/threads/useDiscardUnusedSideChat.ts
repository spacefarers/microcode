// microcode: fork-owned. An empty side chat this device started (the pull gesture or the header
// menu) is deleted when its screen goes away unused, like closing an unused side chat tab on web.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { sideChatHasStarted } from "@t3tools/client-runtime/unconfirmed-side-chat-fork";
import type {
  EnvironmentId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useEffect } from "react";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { getComposerDraftSnapshot } from "../../state/use-composer-drafts";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";

/**
 * Leaving can be a remount of the same thread (a pane maximizing, a dev double effect), so the
 * delete waits this long for the thread to show again.
 */
const DISCARD_DELAY_MS = 1500;

const emptyStarts = new Set<string>();
const pendingDiscards = new Map<string, ReturnType<typeof setTimeout>>();
/** Live screens per side chat, so one closing while another still shows it deletes nothing. */
const mountedScreens = new Map<string, number>();

/**
 * Only what the user typed or attached counts: the empty start itself seeds the draft's model,
 * so the composer's own emptiness check would always keep the side chat.
 */
function hasTypedDraft(key: string) {
  const draft = getComposerDraftSnapshot(key);
  return (
    draft.text.trim().length > 0 ||
    draft.attachments.length > 0 ||
    (draft.context?.records.length ?? 0) > 0
  );
}

export function markEmptySideChat(ref: ScopedThreadRef) {
  emptyStarts.add(scopedThreadKey(ref.environmentId, ref.threadId));
}

function discardIfUnused(ref: ScopedThreadRef, key: string) {
  pendingDiscards.delete(key);
  if ((mountedScreens.get(key) ?? 0) > 0) return;
  const shell = appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref));
  if (shell === null || shell.archivedAt !== null || sideChatHasStarted(shell)) {
    emptyStarts.delete(key);
    return;
  }
  // A typed but unsent question keeps it; the chip above the parent's composer leads back.
  if (hasTypedDraft(key)) return;
  emptyStarts.delete(key);
  // The server keeps it if a message reached it first.
  void runAtomCommand(
    appAtomRegistry,
    threadEnvironment.delete,
    { environmentId: ref.environmentId, input: { threadId: ref.threadId, onlyIfUnused: true } },
    { reportFailure: false, reportDefect: false },
  );
}

export function useDiscardUnusedSideChat(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- schedules the delete of an unused empty side chat when its screen unmounts or switches threads
  useEffect(() => {
    if (environmentId === null || threadId === null) return;
    const key = scopedThreadKey(environmentId, threadId);
    const pending = pendingDiscards.get(key);
    if (pending !== undefined) {
      clearTimeout(pending);
      pendingDiscards.delete(key);
    }
    if (!emptyStarts.has(key)) return;
    const ref = scopeThreadRef(environmentId, threadId);
    mountedScreens.set(key, (mountedScreens.get(key) ?? 0) + 1);
    return () => {
      const mounted = (mountedScreens.get(key) ?? 1) - 1;
      if (mounted > 0) mountedScreens.set(key, mounted);
      else mountedScreens.delete(key);
      if (mounted > 0 || !emptyStarts.has(key)) return;
      pendingDiscards.set(
        key,
        setTimeout(() => discardIfUnused(ref, key), DISCARD_DELAY_MS),
      );
    };
  }, [environmentId, threadId]);
}
