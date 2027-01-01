// microcode: fork-owned. Ways into and out of side chats on the thread screen, kept out of
// ThreadRouteScreen so upstream merges there stay small.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { useGT } from "gt-react-native";
import { useRef } from "react";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { useQuietThreadShell } from "../../state/entities";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import type { useStartSideChat } from "./useStartSideChat";

/**
 * Starts an empty side chat of `thread` and opens it. Null when the thread cannot start one now;
 * `available` carries the composer's own side chat rules.
 */
export function useNewSideChat(input: {
  readonly startSideChat: ReturnType<typeof useStartSideChat>;
  readonly thread: EnvironmentThreadShell | null;
  readonly available: boolean;
  readonly runtimeMode: RuntimeMode | null;
  readonly modelSelection: ModelSelection | null;
}): (() => Promise<boolean>) | null {
  const startingRef = useRef(false);
  const { thread, modelSelection } = input;
  if (!input.available || thread === null || modelSelection === null) return null;
  // A promise chain, not try/finally: React Compiler skips a hook with a catch-less try.
  return () => {
    if (startingRef.current) return Promise.resolve(false);
    startingRef.current = true;
    return input.startSideChat
      .openEmpty(
        { environmentId: thread.environmentId, threadId: thread.id },
        { runtimeMode: input.runtimeMode ?? thread.runtimeMode, modelSelection },
      )
      .finally(() => {
        startingRef.current = false;
      });
  };
}

/** Names a side chat's parent in its header and offers the way back to it. */
export function useSideChatParent(thread: EnvironmentThreadShell | null): {
  readonly label: string;
  readonly openParentItem: AppBarMenuItem;
} | null {
  const gt = useGT();
  const openLinkedThread = useOpenLinkedThread();
  const parentThreadId = thread?.lineage.sideChat === true ? thread.lineage.parentThreadId : null;
  const parentRef =
    thread !== null && parentThreadId !== null
      ? scopeThreadRef(thread.environmentId, parentThreadId)
      : null;
  const parent = useQuietThreadShell(parentRef);
  if (parentRef === null) return null;
  const title = parent?.title ?? null;
  return {
    label: title === null ? gt`Side chat` : gt`Side chat of ${{ title }}`,
    openParentItem: {
      id: "open-side-chat-parent",
      title: title === null ? gt`Open parent chat` : gt`Open ${{ title }}`,
      icon: "arrow.uturn.backward",
      onPress: () =>
        openLinkedThread({ environmentId: parentRef.environmentId, threadId: parentRef.threadId }),
    },
  };
}
