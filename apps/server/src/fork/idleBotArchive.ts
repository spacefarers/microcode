import {
  isListedThreadLineage,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ConversationMessage,
} from "@t3tools/contracts";
import { asksQuestion } from "@t3tools/shared/fork/botHighlight";
import { isBotGroup } from "@t3tools/shared/fork/threadBots";
import * as DateTime from "effect/DateTime";

type Activity = Pick<
  OrchestrationV2ThreadShell,
  | "createdBy"
  | "creationSource"
  | "lineage"
  | "group"
  | "archivedAt"
  | "pinnedAt"
  | "settledOverride"
  | "autoSettleDisabledAt"
  | "snoozedAt"
  | "snoozedUntil"
  | "lastVisitedAt"
  | "unsettledAt"
  | "updatedAt"
  | "latestRunCompletedAt"
  | "latestUserMessageAt"
  | "status"
>;

export const usesBotArchivePolicy = (thread: Pick<Activity, "lineage" | "group">) =>
  isListedThreadLineage(thread.lineage) && isBotGroup(thread.group);

export function idleBotArchiveDue(thread: Activity, now: DateTime.Utc, days: number | null) {
  if (
    days === null ||
    !usesBotArchivePolicy(thread) ||
    thread.group?.launched !== true ||
    thread.group.adoptedAt !== undefined ||
    thread.createdBy !== "agent" ||
    thread.creationSource !== "mcp" ||
    thread.archivedAt !== null ||
    thread.settledOverride === "settled" ||
    thread.pinnedAt != null ||
    thread.autoSettleDisabledAt != null ||
    (thread.snoozedUntil != null && DateTime.isGreaterThan(thread.snoozedUntil, now)) ||
    thread.status !== "completed" ||
    thread.latestRunCompletedAt == null ||
    thread.lastVisitedAt == null ||
    DateTime.isLessThan(thread.lastVisitedAt, thread.latestRunCompletedAt)
  )
    return false;

  const activityAt = Math.max(
    ...[
      thread.updatedAt,
      thread.lastVisitedAt,
      thread.unsettledAt,
      thread.snoozedAt,
      thread.snoozedUntil,
      thread.latestUserMessageAt,
      thread.latestRunCompletedAt,
    ].map((at) => (at == null ? Number.NEGATIVE_INFINITY : DateTime.toEpochMillis(at))),
  );
  return activityAt <= DateTime.toEpochMillis(DateTime.subtract(now, { days }));
}

export function canIdleArchiveBotWork(
  thread: OrchestrationV2ThreadShell,
  now: DateTime.Utc,
  days: number | null,
  keepPullRequests: boolean,
) {
  return (
    idleBotArchiveDue(thread, now, days) &&
    thread.pendingRuntimeRequest === null &&
    !thread.hasActionableProposedPlan &&
    (thread.pendingGuestMessageCount ?? 0) === 0 &&
    (thread.pendingBackgroundTasks?.length ?? 0) === 0 &&
    (thread.runningSubagentCount ?? 0) === 0 &&
    thread.activeRunId === null &&
    thread.activityRunStatus == null &&
    !thread.handoffBlocked &&
    !thread.limitRecovery?.autoResume &&
    !thread.linkOrigin &&
    !thread.group?.askedAt &&
    (thread.group?.questions?.length ?? 0) === 0 &&
    !(
      keepPullRequests &&
      (thread.linkedPullRequest != null ||
        thread.branchPullRequest != null ||
        (thread.pullRequests?.length ?? 0) > 0)
    )
  );
}

export function hasReadBotResult(
  lastVisitedAt: DateTime.Utc | null | undefined,
  result: Pick<
    OrchestrationV2ConversationMessage,
    "text" | "updatedAt" | "streaming" | "chat"
  > | null,
) {
  return (
    result !== null &&
    !result.streaming &&
    !result.chat?.choices?.length &&
    !asksQuestion(result.text) &&
    lastVisitedAt != null &&
    !DateTime.isLessThan(lastVisitedAt, result.updatedAt)
  );
}
