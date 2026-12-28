import { type EnvironmentId, type ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import type { BotWorkActivity } from "@t3tools/shared/fork/botChat";
import { openBotQuestion } from "@t3tools/shared/fork/threadBots";
import { type M, mSource, msg } from "gt-i18n";

import { resolveWorkEntryToolPresentation } from "../work-log/presentation.ts";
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

export const MAX_BOT_WAITING_LINKS = 3;

/** Short human status text beside a bot's active-turn mark. */
export function botWorkActivityLabel(
  activity: BotWorkActivity | undefined,
  resolve: M = mSource,
): string {
  if (activity === undefined) return resolve(msg("Working"));
  switch (activity.kind) {
    case "starting":
      return resolve(msg("Starting"));
    case "compacting":
      return resolve(msg("Compacting context"));
    case "thinking":
      return resolve(msg("Thinking"));
    case "reading":
      return resolve(msg("Reading files"));
    case "editing":
      return resolve(msg("Editing files"));
    case "searching":
      return resolve(msg("Searching"));
    case "running-command":
      return resolve(msg("Running a command"));
    case "delegating":
      return resolve(msg("Delegating a child task"));
    case "tool":
      return (
        resolveWorkEntryToolPresentation(
          {
            label: "",
            toolTitle: activity.toolName,
            toolData: { input: activity.input },
            toolLifecycleStatus: "inProgress",
          },
          "inProgress",
          resolve,
        )?.displayName ?? activity.label
      );
  }
}

/**
 * Resolves titles for `threadIds` on `environmentId`, preserving handover order and skipping
 * unloaded or archived threads. Serialized as lines so atom selectors only re-render on changes.
 */
export function serializeBotWaitingThreads(
  threads: readonly EnvironmentThreadShell[],
  environmentId: EnvironmentId,
  threadIds: readonly string[],
): string {
  if (threadIds.length === 0) return "";
  const byId = new Map<string, string>();
  for (const thread of threads) {
    if (thread.environmentId === environmentId && thread.archivedAt === null) {
      byId.set(thread.id, thread.title.trim());
    }
  }
  const lines: string[] = [];
  for (const id of threadIds) {
    const title = byId.get(id);
    if (title !== undefined) {
      lines.push(`${id}\0${title.replaceAll("\n", " ")}`);
    }
  }
  return lines.join("\n");
}

export function parseBotWaitingThreads(
  serialized: string,
): ReadonlyArray<{ readonly id: ThreadId; readonly title: string }> {
  if (serialized === "") return [];
  return serialized.split("\n").map((line) => {
    const sep = line.indexOf("\0");
    return {
      id: ThreadId.make(line.slice(0, sep)),
      title: line.slice(sep + 1),
    };
  });
}
