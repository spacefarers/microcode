import type { BotQuestion, OrchestrationV2Run } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

const UNFINISHED_RUN_STATUSES: ReadonlySet<OrchestrationV2Run["status"]> = new Set([
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
]);

export interface EarlierBotQuestionMessage {
  readonly id: string;
  readonly role: "user" | "assistant" | "system";
  readonly runId: string | null;
  readonly createdAt: string | DateTime.Utc;
  readonly text: string;
  readonly creationSource?: string | undefined;
  readonly scheduledTaskId?: string | undefined;
  readonly idleCompaction?: unknown;
  readonly chat?: { readonly mirrored?: boolean | undefined } | undefined;
}

export interface EarlierBotQuestionRun {
  readonly id: string;
  readonly userMessageId: string;
  readonly status: OrchestrationV2Run["status"];
  readonly restartContinuationOfRunId?: string | undefined;
  readonly manualContinuationOfRunId?: string | undefined;
  readonly usageLimitContinuationOfRunId?: string | undefined;
}

export interface PendingBotReplyMessage {
  readonly id?: string | undefined;
  readonly messageId?: string | undefined;
  readonly text: string;
}

const toEpochMs = (value: string | DateTime.Utc): number =>
  typeof value === "string" ? Date.parse(value) : DateTime.toEpochMillis(value);

/** Whether a message is a user-authored reply that could answer an open bot question. */
function isUserReplyToBot(message: EarlierBotQuestionMessage): boolean {
  return (
    message.role === "user" &&
    message.creationSource !== "server" &&
    message.creationSource !== "provider" &&
    message.scheduledTaskId === undefined &&
    message.idleCompaction === undefined &&
    message.chat?.mirrored !== true &&
    !message.text.trimStart().startsWith("/")
  );
}

/** Run ids whose work is still in flight, including earlier runs continued by an active one. */
function collectUnfinishedRunIds(runs: readonly EarlierBotQuestionRun[]): ReadonlySet<string> {
  const byId = new Map(runs.map((run) => [run.id, run]));
  const unfinished = new Set<string>();
  for (const run of runs) {
    if (!UNFINISHED_RUN_STATUSES.has(run.status)) continue;
    let current: EarlierBotQuestionRun | undefined = run;
    for (let steps = 0; current !== undefined && steps <= runs.length; steps++) {
      if (unfinished.has(current.id)) break;
      unfinished.add(current.id);
      const previousId: string | undefined =
        current.restartContinuationOfRunId ??
        current.manualContinuationOfRunId ??
        current.usageLimitContinuationOfRunId;
      current = previousId === undefined ? undefined : byId.get(previousId);
    }
  }
  return unfinished;
}

/**
 * Open bot questions shown in the compact bottom jump line.
 *
 * Skips secret cards (anchored separately), the question already sitting as the last message, and
 * any question asked before a user reply whose own turn is still queued, starting, or running.
 * Server-authored turns (worker reports, wakes, scheduled tasks) never hide open questions.
 */
export function earlierBotQuestions(input: {
  readonly questions: readonly BotQuestion[];
  readonly lastMessageId: string | undefined;
  readonly messages: readonly EarlierBotQuestionMessage[];
  readonly runs: readonly EarlierBotQuestionRun[];
  /** Optimistic, outbox, or unprojected local user sends not yet echoed in `messages`. */
  readonly pendingUserMessages?: readonly PendingBotReplyMessage[] | undefined;
}): readonly BotQuestion[] {
  const candidates = input.questions.filter(
    ({ card, messageId }) => card === undefined && messageId !== input.lastMessageId,
  );
  if (candidates.length === 0) return candidates;

  const projectedIds = new Set(input.messages.map((message) => message.id));
  const hasUnprojectedPendingReply = (input.pendingUserMessages ?? []).some((pending) => {
    const id = pending.id ?? pending.messageId;
    return (id === undefined || !projectedIds.has(id)) && !pending.text.trimStart().startsWith("/");
  });
  if (hasUnprojectedPendingReply) return [];

  const unfinishedRuns = collectUnfinishedRunIds(input.runs);
  if (unfinishedRuns.size === 0) return candidates;

  const unfinishedByUserMessage = new Set<string>();
  for (const run of input.runs) {
    if (unfinishedRuns.has(run.id)) unfinishedByUserMessage.add(run.userMessageId);
  }

  let latestUnfinishedReplyMs = Number.NEGATIVE_INFINITY;
  for (const message of input.messages) {
    if (!isUserReplyToBot(message)) continue;
    const isUnfinished =
      (message.runId !== null && unfinishedRuns.has(message.runId)) ||
      unfinishedByUserMessage.has(message.id);
    if (!isUnfinished) continue;
    const createdAtMs = toEpochMs(message.createdAt);
    if (!Number.isNaN(createdAtMs) && createdAtMs > latestUnfinishedReplyMs) {
      latestUnfinishedReplyMs = createdAtMs;
    }
  }

  if (latestUnfinishedReplyMs === Number.NEGATIVE_INFINITY) return candidates;
  return candidates.filter((question) => {
    const askedAtMs = Date.parse(question.at);
    return Number.isNaN(askedAtMs) || askedAtMs > latestUnfinishedReplyMs;
  });
}
