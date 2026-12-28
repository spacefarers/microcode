import { EnvironmentId, MessageId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import {
  botGroup,
  launchedByBot,
  PRIMARY_BOT_NAME,
  withBotQuestions,
} from "@t3tools/shared/fork/threadBots";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { selectAttentionRailItems } from "./attentionRail.ts";
import type { EnvironmentThreadShell } from "./models.ts";

const NOW = "2026-12-28T12:00:00.000Z";
const BEFORE = "2026-12-28T10:00:00.000Z";
const AFTER = "2026-12-28T11:00:00.000Z";
const FUTURE = "2026-12-28T15:00:00.000Z";

function makeShell(
  id: string,
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  return {
    environmentId: EnvironmentId.make("env-1"),
    id: ThreadId.make(id),
    title: `Thread ${id}`,
    latestRun: null,
    runtime: null,
    latestUserMessageAt: null,
    latestUserAuthoredMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingUserInputAt: null,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    goal: null,
    createdAt: BEFORE,
    updatedAt: AFTER,
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    lastVisitedAt: BEFORE,
    group: null,
    source: { pendingRuntimeRequest: null } as unknown as EnvironmentThreadShell["source"],
    ...overrides,
  } as EnvironmentThreadShell;
}

describe("selectAttentionRailItems", () => {
  it("returns empty when only idle, working, waiting, or unread Done threads exist", () => {
    const doneUnread = makeShell("done-unread", {
      latestRun: { status: "completed", completedAt: AFTER } as never,
      lastVisitedAt: BEFORE,
    });
    const working = makeShell("working", {
      runtime: { status: "running", activeRunId: "r1", lastError: null, updatedAt: AFTER } as never,
    });
    const seenFailure = makeShell("seen-fail", {
      runtime: {
        status: "failed",
        activeRunId: null,
        lastError: "boom",
        updatedAt: BEFORE,
      } as never,
      latestRun: { status: "failed", completedAt: BEFORE } as never,
      lastVisitedAt: AFTER,
    });

    expect(
      selectAttentionRailItems({
        threads: [doneUnread, working, seenFailure],
        lastVisitedAtOf: (t) => t.lastVisitedAt,
        now: NOW,
      }),
    ).toEqual([]);
  });

  it("surfaces and ranks blocked/stalled items: page, approval, secret, question, input, limited, unseen failure", () => {
    const pageBot = makeShell("bot-page", {
      group: {
        ...botGroup("Ops Bot")!,
        page: {
          at: AFTER,
          question: "Approve prod cutover?",
          why: "Maintenance window closes in 10m",
          ifNoAnswer: "Hold cutover",
          answerBy: FUTURE,
        },
      },
    });
    const approvalThread = makeShell("worker-approval", {
      title: "eval-runner-04",
      group: launchedByBot(botGroup("Eval Bot")!),
      hasPendingApprovals: true,
    });
    const secretBot = makeShell("bot-secret", {
      group: withBotQuestions(botGroup("Deploy Bot")!, [
        {
          at: AFTER,
          messageId: MessageId.make("card-1"),
          text: "Secret card: TOGETHER_API_KEY",
          card: { label: "TOGETHER_API_KEY", reason: "Needed to resume training sweep" },
        },
      ]),
    });
    const questionBot = makeShell("bot-question", {
      group: withBotQuestions(botGroup("Eval Bot")!, [
        {
          at: AFTER,
          messageId: MessageId.make("msg-q1"),
          text: "Before Steps 3-4: should we enable 3d inactivity auto-archive?",
        },
      ]),
    });
    const inputThread = makeShell("thread-input", {
      title: "Migration script",
      hasPendingUserInput: true,
      pendingUserInputAt: AFTER,
      source: {
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make("req-1"),
          kind: "user_input",
          createdAt: DateTime.makeUnsafe(AFTER),
        },
      } as unknown as EnvironmentThreadShell["source"],
    });
    const limitedThread = makeShell("thread-limited", {
      title: "Long refactor",
      runtime: {
        status: "failed",
        lastErrorClass: "usage_limit",
        lastError: "Rate limit reached",
        updatedAt: AFTER,
      } as never,
      latestRun: { status: "failed", completedAt: AFTER } as never,
    });
    const failedThread = makeShell("thread-failed", {
      title: "Broken build",
      runtime: {
        status: "failed",
        lastError: "Process exited with code 1",
        updatedAt: AFTER,
      } as never,
      latestRun: { status: "failed", completedAt: AFTER } as never,
      lastVisitedAt: BEFORE,
    });

    const result = selectAttentionRailItems({
      threads: [
        failedThread,
        limitedThread,
        inputThread,
        questionBot,
        secretBot,
        approvalThread,
        pageBot,
      ],
      lastVisitedAtOf: (t) => t.lastVisitedAt,
      now: NOW,
    });

    expect(result.map((item) => [item.kind, item.title, item.messageId])).toEqual([
      ["page", "Ops Bot", null],
      ["approval", "Eval Bot · eval-runner-04", null],
      ["secret", "Deploy Bot", null],
      ["question", "Eval Bot", MessageId.make("msg-q1")],
      ["input", "Migration script", null],
      ["limited", "Long refactor", null],
      ["failed", "Broken build", null],
    ]);
    expect(result[2]?.preview).toBe("TOGETHER_API_KEY: Needed to resume training sweep");
    expect(result[3]?.preview).toBe(
      "Before Steps 3-4: should we enable 3d inactivity auto-archive?",
    );
  });

  it("excludes settled, archived, snoozed, hidden primary bot, and filtered-out environments", () => {
    const settled = makeShell("settled", {
      settledOverride: "settled",
      hasPendingApprovals: true,
    });
    const archived = makeShell("archived", {
      archivedAt: AFTER,
      hasPendingApprovals: true,
    });
    const snoozedLimited = makeShell("snoozed", {
      snoozedUntil: FUTURE,
      snoozedAt: AFTER,
      runtime: { status: "failed", lastErrorClass: "usage_limit", updatedAt: BEFORE } as never,
      latestRun: { status: "failed", completedAt: BEFORE } as never,
    });
    const hiddenPrimary = makeShell("primary", {
      group: withBotQuestions(botGroup(PRIMARY_BOT_NAME)!, [
        { at: AFTER, messageId: MessageId.make("mq"), text: "Ping?" },
      ]),
    });
    const otherEnv = makeShell("other-env", {
      environmentId: EnvironmentId.make("env-2"),
      hasPendingApprovals: true,
    });

    expect(
      selectAttentionRailItems({
        threads: [settled, archived, snoozedLimited, hiddenPrimary, otherEnv],
        lastVisitedAtOf: (t) => t.lastVisitedAt,
        now: NOW,
        hiddenPrimaryEnvironmentIds: new Set([EnvironmentId.make("env-1")]),
        excludedEnvironmentIds: new Set([EnvironmentId.make("env-2")]),
      }),
    ).toEqual([]);
  });
});
