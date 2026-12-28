import { MessageId, type BotQuestion } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  earlierBotQuestions,
  type EarlierBotQuestionMessage,
  type EarlierBotQuestionRun,
} from "./botQuestions.ts";

const T1 = "2026-12-28T10:00:00.000Z";
const T2 = "2026-12-28T10:01:00.000Z";
const T3 = "2026-12-28T10:02:00.000Z";
const T4 = "2026-12-28T10:03:00.000Z";

const question = (id: string, at: string, extra: Partial<BotQuestion> = {}): BotQuestion => ({
  at,
  messageId: MessageId.make(id),
  text: `Question ${id}?`,
  ...extra,
});

const userMessage = (
  id: string,
  createdAt: string,
  runId: string | null,
  extra: Partial<EarlierBotQuestionMessage> = {},
): EarlierBotQuestionMessage => ({
  id,
  role: "user",
  runId,
  createdAt,
  text: "1. Yes, enable 3d auto-archive",
  creationSource: "web",
  ...extra,
});

const run = (
  id: string,
  userMessageId: string,
  status: EarlierBotQuestionRun["status"],
  extra: Partial<EarlierBotQuestionRun> = {},
): EarlierBotQuestionRun => ({
  id,
  userMessageId,
  status,
  ...extra,
});

describe("earlierBotQuestions", () => {
  it.each(["queued", "preparing", "starting", "running", "waiting"] as const)(
    "hides an open question while the user reply's turn is %s",
    (status) => {
      const q = question("q1", T1);
      expect(
        earlierBotQuestions({
          questions: [q],
          lastMessageId: "reply-1",
          messages: [userMessage("reply-1", T2, "run-1")],
          runs: [run("run-1", "reply-1", status)],
        }),
      ).toEqual([]);
    },
  );

  it("hides immediately while a local user reply has not reached the projection yet", () => {
    const q = question("q1", T1);
    expect(
      earlierBotQuestions({
        questions: [q],
        lastMessageId: "reply-opt",
        messages: [],
        runs: [],
        pendingUserMessages: [{ id: "reply-opt", text: "Yes" }],
      }),
    ).toEqual([]);
  });

  it("shows the question again once the reply turn ends without closing it", () => {
    const q = question("q1", T1);
    expect(
      earlierBotQuestions({
        questions: [q],
        lastMessageId: "bot-followup",
        messages: [userMessage("reply-1", T2, "run-1")],
        runs: [run("run-1", "reply-1", "completed")],
      }),
    ).toEqual([q]);
  });

  it("does not hide or flicker when a worker report starts a later running turn", () => {
    const q = question("q1", T1);
    expect(
      earlierBotQuestions({
        questions: [q],
        lastMessageId: "bot-followup",
        messages: [
          userMessage("reply-1", T2, "run-1"),
          userMessage("worker-report", T3, "run-2", { creationSource: "server" }),
        ],
        runs: [run("run-1", "reply-1", "completed"), run("run-2", "worker-report", "running")],
      }),
    ).toEqual([q]);
  });

  it("ignores slash commands, scheduled tasks, and mirrored copies", () => {
    const q = question("q1", T1);
    expect(
      earlierBotQuestions({
        questions: [q],
        lastMessageId: "other",
        messages: [
          userMessage("cmd", T2, "run-cmd", { text: "/compact" }),
          userMessage("sched", T2, "run-sched", { scheduledTaskId: "task-1" }),
          userMessage("mirror", T2, "run-mirror", { chat: { mirrored: true } }),
        ],
        runs: [
          run("run-cmd", "cmd", "running"),
          run("run-sched", "sched", "running"),
          run("run-mirror", "mirror", "running"),
        ],
        pendingUserMessages: [{ id: "pending-cmd", text: "/compact" }],
      }),
    ).toEqual([q]);
  });

  it("keeps hiding across restart continuations of the reply turn", () => {
    const q = question("q1", T1);
    expect(
      earlierBotQuestions({
        questions: [q],
        lastMessageId: "reply-1",
        messages: [userMessage("reply-1", T2, "run-1")],
        runs: [
          run("run-1", "reply-1", "interrupted"),
          run("run-2", "server-resume", "running", { restartContinuationOfRunId: "run-1" }),
        ],
      }),
    ).toEqual([]);
  });

  it("only hides questions asked before the unfinished reply and skips secret cards and lastMessageId", () => {
    const q1 = question("q1", T1);
    const q2 = question("q2", T3);
    const secret = question("s1", T1, { card: { label: "API_KEY", reason: "Needed" } });
    const latest = question("q3", T4);
    expect(
      earlierBotQuestions({
        questions: [q1, secret, q2, latest],
        lastMessageId: "q3",
        messages: [userMessage("reply-1", T2, "run-1")],
        runs: [run("run-1", "reply-1", "running")],
      }),
    ).toEqual([q2]);
  });
});
