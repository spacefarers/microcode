import type { BotMarkState } from "@t3tools/client-runtime/state/bot-mark";
import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";

/** Thread states only the person can move on, such as an approval or an answer. */
export const NEEDS_PERSON: ReadonlySet<ThreadListStatus> = new Set([
  "input",
  "action",
  "approval",
  "request",
]);

/** Whether work waits on the person: an open question, or a request only they can answer. */
export const needsPerson = (mark: BotMarkState | null) =>
  mark?.kind === "question" || (mark?.kind === "status" && NEEDS_PERSON.has(mark.status));
