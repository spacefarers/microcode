import type { EnvironmentId, MessageId } from "@t3tools/contracts";
import { isBotConversation } from "@t3tools/shared/fork/botHighlight";
import {
  botThreadTitle,
  isHiddenPrimaryBot,
  openBotPage,
  openBotQuestion,
} from "@t3tools/shared/fork/threadBots";
import * as DateTime from "effect/DateTime";

import type { EnvironmentThreadShell } from "./models.ts";
import { effectiveSnoozed } from "./threadSettled.ts";
import { resolveThreadListRowStatus } from "./threadStatus.ts";

/** Blocked or stalled item categories promoted into the Quiet Rail. */
export type AttentionRailKind =
  | "page"
  | "approval"
  | "secret"
  | "question"
  | "input"
  | "request"
  | "limited"
  | "failed";

export interface AttentionRailItem {
  readonly key: string;
  readonly kind: AttentionRailKind;
  readonly thread: EnvironmentThreadShell;
  /** Bot name, "Bot · Worker", or thread title. */
  readonly title: string;
  /** Plain single-line preview when already present on the loaded thread shell; null otherwise. */
  readonly preview: string | null;
  /** Set for open bot questions so clicking opens the thread and jumps directly to the card. */
  readonly messageId: MessageId | null;
  /** ISO timestamp used for ordering within the same urgency rank. */
  readonly at: string;
}

export interface SelectAttentionRailOptions {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly lastVisitedAtOf: (thread: EnvironmentThreadShell) => string | null | undefined;
  readonly now: string;
  readonly hiddenPrimaryEnvironmentIds?: ReadonlySet<EnvironmentId> | undefined;
  readonly excludedEnvironmentIds?: ReadonlySet<EnvironmentId> | undefined;
  readonly environmentId?: EnvironmentId | null | undefined;
}

const ATTENTION_RANK: Readonly<Record<AttentionRailKind, number>> = {
  page: 0,
  approval: 1,
  secret: 2,
  question: 3,
  input: 4,
  request: 5,
  limited: 6,
  failed: 7,
};

const PREVIEW_MAX = 300;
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

function isAfterSnooze(at: string, snoozedAt: string | null): boolean {
  if (snoozedAt === null) return true;
  const atMs = Date.parse(at);
  const snoozedMs = Date.parse(snoozedAt);
  return Number.isNaN(atMs) || Number.isNaN(snoozedMs) || atMs > snoozedMs;
}

/**
 * Selects only blocked or stalled items from already-loaded thread shells (zero extra RPCs).
 * Ordinary unread completed ("Done"), working, and waiting threads are intentionally excluded.
 */
export function selectAttentionRailItems(
  options: SelectAttentionRailOptions,
): readonly AttentionRailItem[] {
  const {
    threads,
    lastVisitedAtOf,
    now,
    hiddenPrimaryEnvironmentIds,
    excludedEnvironmentIds,
    environmentId,
  } = options;
  const items: AttentionRailItem[] = [];

  for (const thread of threads) {
    if (thread.archivedAt !== null || thread.deletedAt !== null) continue;
    if (thread.settledOverride === "settled") continue;
    if (environmentId != null && thread.environmentId !== environmentId) continue;
    if (excludedEnvironmentIds?.has(thread.environmentId)) continue;
    if (
      hiddenPrimaryEnvironmentIds !== undefined &&
      isHiddenPrimaryBot(thread, hiddenPrimaryEnvironmentIds.has(thread.environmentId))
    ) {
      continue;
    }

    const snoozed = effectiveSnoozed(thread, { now });
    const title = botThreadTitle(thread);
    const scopeKey = `${thread.environmentId}:${thread.id}`;
    const botChat = isBotConversation(thread.group);
    let emittedBotSecret = false;

    if (botChat) {
      const page = openBotPage(thread);
      if (page !== null && (!snoozed || isAfterSnooze(page.at, thread.snoozedAt))) {
        items.push({
          key: `${scopeKey}:page:${page.at}`,
          kind: "page",
          thread,
          title,
          preview: compactLine(page.question, PREVIEW_MAX),
          messageId: null,
          at: page.at,
        });
      }

      const listedQuestions = thread.group?.questions;
      if (listedQuestions !== undefined) {
        for (const question of listedQuestions) {
          if (snoozed && !isAfterSnooze(question.at, thread.snoozedAt)) continue;
          if (question.card !== undefined) {
            emittedBotSecret = true;
            const reason = question.card.reason.trim();
            const rawPreview = reason ? `${question.card.label}: ${reason}` : question.card.label;
            items.push({
              key: `${scopeKey}:secret:${question.at}`,
              kind: "secret",
              thread,
              title,
              preview: compactLine(rawPreview, PREVIEW_MAX),
              messageId: null,
              at: question.at,
            });
          } else {
            items.push({
              key: `${scopeKey}:question:${question.at}`,
              kind: "question",
              thread,
              title,
              preview: compactLine(question.text, PREVIEW_MAX),
              messageId: question.messageId,
              at: question.at,
            });
          }
        }
      } else {
        const askedAt = openBotQuestion(thread);
        if (askedAt !== null && (!snoozed || isAfterSnooze(askedAt, thread.snoozedAt))) {
          items.push({
            key: `${scopeKey}:question:${askedAt}`,
            kind: "question",
            thread,
            title,
            preview: null,
            messageId: null,
            at: askedAt,
          });
        }
      }
    }

    if (snoozed) continue;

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
        messageId: null,
        at: pendingRequestAt(thread) ?? thread.updatedAt,
      });
    } else if (status === "input" || status === "action") {
      const runtimeRequest = thread.source?.pendingRuntimeRequest ?? null;
      if (emittedBotSecret && runtimeRequest === null) continue;
      const kind: AttentionRailKind = runtimeRequest?.userOnly === true ? "secret" : "input";
      items.push({
        key: `${scopeKey}:${kind}`,
        kind,
        thread,
        title,
        preview: null,
        messageId: null,
        at: thread.pendingUserInputAt ?? pendingRequestAt(thread) ?? thread.updatedAt,
      });
    } else if (status === "request") {
      items.push({
        key: `${scopeKey}:request`,
        kind: "request",
        thread,
        title,
        preview: null,
        messageId: null,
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
        messageId: null,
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
        messageId: null,
        at: thread.latestRun?.completedAt ?? thread.runtime?.updatedAt ?? thread.updatedAt,
      });
    }
  }

  items.sort((a, b) => {
    const rankDiff = ATTENTION_RANK[a.kind] - ATTENTION_RANK[b.kind];
    if (rankDiff !== 0) return rankDiff;
    const timeDiff = a.kind === "page" ? a.at.localeCompare(b.at) : b.at.localeCompare(a.at);
    return timeDiff !== 0 ? timeDiff : a.key.localeCompare(b.key);
  });

  return items;
}
