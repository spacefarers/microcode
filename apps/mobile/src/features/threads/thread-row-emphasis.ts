import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";

/** microcode: No card dims. A busy thread's ring sets it apart; see ThreadActivityRing. */
export function shouldFadeThreadRow(_input: {
  readonly status: ThreadListStatus;
  readonly selected: boolean;
}): boolean {
  return false;
}
