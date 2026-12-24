import type { ScopedThreadRef } from "@t3tools/contracts";
import { openBotQuestion } from "@t3tools/shared/fork/threadBots";

import type { EnvironmentThreadShell } from "./models.ts";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  resolveThreadListStatus,
  type ThreadListStatus,
} from "./threadStatus.ts";

/** What a bot's row shows: a thread's status, its open question, or its reply the person has not read. */
export type BotMarkState =
  | { readonly kind: "status"; readonly status: ThreadListStatus; readonly goal: boolean }
  | { readonly kind: "question" }
  | { readonly kind: "unread" };

// Anything that blocks on the person first, then what they have not seen, then activity.
const RANK: Partial<Record<ThreadListStatus | "question" | "unread", number>> = {
  input: 0,
  action: 0,
  approval: 1,
  request: 2,
  question: 3,
  limited: 4,
  failed: 4,
  unread: 5,
  preparing: 6,
  working: 6,
  waiting: 7,
};

/**
 * The most pressing mark among `threads`. Only `own` (the bot's conversation, or the one thread a
 * row lists) counts as unread or asking: a thread the bot started reports to the bot, and the
 * bot's reply is what the person reads. Its blocking requests still count, since only they can answer.
 */
export function resolveBotMark(
  threads: readonly EnvironmentThreadShell[],
  own: EnvironmentThreadShell,
  /** When the person last opened the thread, as this client knows it. */
  lastVisitedAtOf: (thread: EnvironmentThreadShell) => string | null | undefined,
): BotMarkState | null {
  const marks: { state: BotMarkState; rank: number | undefined }[] = [];
  for (const thread of threads) {
    const row = { ...thread, lastVisitedAt: lastVisitedAtOf(thread) };
    const status = resolveThreadListRowStatus(row);
    marks.push({
      state: { kind: "status", status, goal: thread.goal?.status === "active" },
      rank: RANK[status],
    });
    if (thread !== own) continue;
    if (openBotQuestion(thread) !== null)
      marks.push({ state: { kind: "question" }, rank: RANK.question });
    // A bot idles between turns, so its reply is unread whatever the runtime shows.
    if (hasUnseenCompletion(row)) marks.push({ state: { kind: "unread" }, rank: RANK.unread });
  }
  let best: (typeof marks)[number] | null = null;
  for (const mark of marks)
    if (mark.rank !== undefined && (best === null || mark.rank < best.rank!)) best = mark;
  return best?.state ?? null;
}

const RUNS: ReadonlySet<ThreadListStatus> = new Set(["preparing", "working", "waiting"]);

/**
 * The threads that run now apart from the bot's own, with the time their turn was asked for, one to
 * a line, so whoever listens hears only of a change. Without a connection nobody knows.
 */
export function runningThreads(
  threads: readonly EnvironmentThreadShell[],
  bot: ScopedThreadRef,
): string {
  return threads
    .flatMap((thread) =>
      thread.environmentId === bot.environmentId &&
      thread.id !== bot.threadId &&
      thread.latestRun?.requestedAt &&
      RUNS.has(resolveThreadListStatus(thread))
        ? [`${thread.latestRun.requestedAt} ${thread.id}`]
        : [],
    )
    .join("\n");
}
