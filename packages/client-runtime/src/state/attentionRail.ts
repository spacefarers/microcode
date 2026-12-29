import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";

import type { EnvironmentThreadShell } from "./models.ts";
import { effectiveSnoozed } from "./threadSettled.ts";
import { resolveThreadListRowStatus } from "./threadStatus.ts";

/** Blocked or stalled item categories promoted into the Quiet Rail. */
export type AttentionRailKind = "approval" | "secret" | "input" | "request" | "limited" | "failed";

export interface AttentionRailItem {
  readonly key: string;
  readonly kind: AttentionRailKind;
  readonly thread: EnvironmentThreadShell;
  readonly title: string;
  /** Plain single-line preview when already present on the loaded thread shell; null otherwise. */
  readonly preview: string | null;
  /** ISO timestamp used for ordering within the same urgency rank. */
  readonly at: string;
}

export interface SelectAttentionRailOptions {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly lastVisitedAtOf: (thread: EnvironmentThreadShell) => string | null | undefined;
  readonly now: string;
  readonly excludedEnvironmentIds?: ReadonlySet<EnvironmentId> | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
}

const ATTENTION_RANK: Readonly<Record<AttentionRailKind, number>> = {
  approval: 0,
  secret: 1,
  input: 2,
  request: 3,
  limited: 4,
  failed: 5,
};

const ERROR_PREVIEW_MAX = 240;

/** Collapses whitespace into one readable line without stripping underscores from env/code names. */
function compactLine(text: string, max: number): string | null {
  const line = text.replaceAll(/\s+/g, " ").trim();
  if (line === "") return null;
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

function pendingRequestAt(thread: EnvironmentThreadShell): string | null {
  const createdAt = thread.source?.pendingRuntimeRequest?.createdAt;
  return createdAt ? DateTime.formatIso(createdAt) : null;
}

/**
 * Selects only blocked or stalled items from already-loaded thread shells (zero extra RPCs).
 * Ordinary unread completed ("Done"), working, and waiting threads are intentionally excluded.
 */
export function selectAttentionRailItems(
  options: SelectAttentionRailOptions,
): readonly AttentionRailItem[] {
  const { threads, lastVisitedAtOf, now, excludedEnvironmentIds, environmentId } = options;
  const items: AttentionRailItem[] = [];

  for (const thread of threads) {
    if (thread.archivedAt !== null || thread.deletedAt !== null) continue;
    if (thread.settledOverride === "settled") continue;
    if (environmentId != null && thread.environmentId !== environmentId) continue;
    if (excludedEnvironmentIds?.has(thread.environmentId)) continue;
    if (effectiveSnoozed(thread, { now })) continue;

    const title = thread.title;
    const scopeKey = `${thread.environmentId}:${thread.id}`;
    const status = resolveThreadListRowStatus({
      ...thread,
      lastVisitedAt: lastVisitedAtOf(thread),
    });

    if (status === "approval") {
      items.push({
        key: `${scopeKey}:approval`,
        kind: "approval",
        thread,
        title,
        preview: null,
        at: pendingRequestAt(thread) ?? thread.updatedAt,
      });
    } else if (status === "input" || status === "action") {
      const runtimeRequest = thread.source?.pendingRuntimeRequest ?? null;
      const kind: AttentionRailKind = runtimeRequest?.userOnly === true ? "secret" : "input";
      items.push({
        key: `${scopeKey}:${kind}`,
        kind,
        thread,
        title,
        preview: null,
        at: thread.pendingUserInputAt ?? pendingRequestAt(thread) ?? thread.updatedAt,
      });
    } else if (status === "request") {
      items.push({
        key: `${scopeKey}:request`,
        kind: "request",
        thread,
        title,
        preview: null,
        at: thread.updatedAt,
      });
    } else if (status === "limited") {
      items.push({
        key: `${scopeKey}:limited`,
        kind: "limited",
        thread,
        title,
        preview: thread.runtime?.lastError
          ? compactLine(thread.runtime.lastError, ERROR_PREVIEW_MAX)
          : null,
        at: thread.latestRun?.completedAt ?? thread.runtime?.updatedAt ?? thread.updatedAt,
      });
    } else if (status === "failed") {
      items.push({
        key: `${scopeKey}:failed`,
        kind: "failed",
        thread,
        title,
        preview: thread.runtime?.lastError
          ? compactLine(thread.runtime.lastError, ERROR_PREVIEW_MAX)
          : null,
        at: thread.latestRun?.completedAt ?? thread.runtime?.updatedAt ?? thread.updatedAt,
      });
    }
  }

  items.sort((a, b) => {
    const rankDiff = ATTENTION_RANK[a.kind] - ATTENTION_RANK[b.kind];
    if (rankDiff !== 0) return rankDiff;
    const timeDiff = b.at.localeCompare(a.at);
    return timeDiff !== 0 ? timeDiff : a.key.localeCompare(b.key);
  });

  return items;
}
