import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { botGroup, withBotQuestions } from "@t3tools/shared/fork/threadBots";
import { expect, it } from "vite-plus/test";

import { resolveBotMark } from "./botMark.ts";
import type { EnvironmentThreadShell } from "./models.ts";

const VISITED = "2026-04-10T10:00:00.000Z";
const AFTER = "2026-04-10T11:00:00.000Z";

function shell(
  id: string,
  options: { completedAt?: string; askedAt?: string; input?: boolean } = {},
): EnvironmentThreadShell {
  const thread: Partial<EnvironmentThreadShell> = {
    id: ThreadId.make(id),
    environmentId: EnvironmentId.make("env-a"),
    group: { ...botGroup("Slack")!, ...(options.askedAt ? { askedAt: options.askedAt } : {}) },
    lastVisitedAt: VISITED,
    runtime: null,
    hasPendingApprovals: false,
    hasPendingUserInput: options.input === true,
    latestRun: options.completedAt
      ? ({ status: "completed", completedAt: options.completedAt } as never)
      : null,
  };
  return thread as EnvironmentThreadShell;
}

const mark = (threads: EnvironmentThreadShell[]) =>
  resolveBotMark(threads, threads[0]!, (thread) => thread.lastVisitedAt)?.kind;

it("marks a bot for its own unread reply, not for a thread it started finishing", () => {
  expect(mark([shell("main", { completedAt: AFTER })])).toBe("unread");
  expect(mark([shell("main"), shell("child", { completedAt: AFTER })])).toBeUndefined();
});

it("ranks a blocking request over an open question over an unread reply", () => {
  const asking = shell("main", { completedAt: AFTER, askedAt: AFTER });
  expect(mark([asking])).toBe("question");
  expect(mark([asking, shell("child", { input: true })])).toBe("status");
});

it("keeps showing an open question whatever the person writes and the bot does meanwhile", () => {
  const main = shell("main");
  const question = { at: VISITED, messageId: MessageId.make("asked"), text: "Ship it?" };
  const running = { status: "running", activeRunId: "run" } as never;
  const wrote = { ...main, runtime: running, latestUserAuthoredMessageAt: AFTER };
  const asking = (questions: readonly (typeof question)[]) => ({
    ...wrote,
    group: withBotQuestions(main.group!, questions),
  });
  expect(mark([asking([question])])).toBe("question");
  expect(mark([asking([])])).toBe("status");
});
