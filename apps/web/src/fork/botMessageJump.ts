import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { MessageId, ScopedThreadRef } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import type { AssistantCitationRequest } from "../components/chat/AssistantCitationSource";
import { randomUUID } from "../lib/utils";

const PENDING_JUMP_MS = 30_000;

interface PendingBotMessageJump {
  readonly threadKey: string;
  readonly request: AssistantCitationRequest;
  readonly timer: ReturnType<typeof setTimeout>;
}

let pending: PendingBotMessageJump | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Finishes the active jump for `threadKey` when its activation key matches. */
function finishBotMessageJump(threadKey: string, key: string): void {
  if (pending === null || pending.threadKey !== threadKey || pending.request.key !== key) return;
  clearTimeout(pending.timer);
  pending = null;
  notify();
}

/**
 * Schedules a scroll jump to `messageId` in `threadRef` using the existing timeline citation
 * history-loader and row-scroll pipeline, without highlighting a quote range or showing quote toasts.
 */
export function requestBotMessageJump(threadRef: ScopedThreadRef, messageId: MessageId): void {
  if (pending !== null) clearTimeout(pending.timer);
  const threadKey = scopedThreadKey(threadRef);
  const key = `bot-jump:${randomUUID()}`;
  const request: AssistantCitationRequest = {
    key,
    wholeMessage: true,
    onSettled: () => finishBotMessageJump(threadKey, key),
    citation: {
      version: 1,
      environmentId: threadRef.environmentId,
      threadId: threadRef.threadId,
      messageId,
      text: " ",
      start: 0,
      end: 1,
      prefix: "",
      suffix: "",
    },
  };
  const timer = setTimeout(() => finishBotMessageJump(threadKey, key), PENDING_JUMP_MS);
  pending = { threadKey, request, timer };
  notify();
}

/** Active jump request for `threadRef`, or null when none is pending. */
export function useBotMessageJump(
  threadRef: ScopedThreadRef | null,
): AssistantCitationRequest | null {
  const current = useSyncExternalStore(subscribe, () => pending);
  if (threadRef === null || current === null) return null;
  return current.threadKey === scopedThreadKey(threadRef) ? current.request : null;
}
