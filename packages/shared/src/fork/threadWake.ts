import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";

const WAKE_ID_PREFIX = "thread-wake:";
const NOTE_LABEL = "Your note: ";

/** One id per thread, because a thread waits for one thing at a time. */
export const threadWakeIdFor = (threadId: string) => `${WAKE_ID_PREFIX}${threadId}`;

/** Whether a stored task is an agent's own wake, and not a scheduled task from before they went. */
export const isThreadWakeId = (taskId: string) => taskId.startsWith(WAKE_ID_PREFIX);

/** The line of a wake's prompt that hands the agent its note back. `wokenNote` reads it again. */
export const wakeNoteLine = (note: string) => `${NOTE_LABEL}${note}`;

/**
 * What the agent waited for, from the message that woke it, or null for any other message. Read from
 * the message because the stored wake already holds the next note.
 */
export function wokenNote(message: {
  readonly scheduledTaskId?: string | undefined;
  readonly text: string;
}): string | null {
  if (message.scheduledTaskId === undefined || !isThreadWakeId(message.scheduledTaskId))
    return null;
  const line = message.text.split("\n").find((candidate) => candidate.startsWith(NOTE_LABEL));
  return line?.slice(NOTE_LABEL.length).trim() ?? "";
}

export type ShownWake = {
  readonly task: ScheduledTask;
  readonly note: string;
  /**
   * `retrying`: the woken turn failed, and the server wakes the agent again. `lost`: the agent ended
   * without a next wake, also when asked for one. `paused`: the user stopped the woken turn or
   * paused the wake.
   */
  readonly state: "sleeping" | "watching" | "retrying" | "lost" | "paused";
  /** Checks in a row that saw no change. */
  readonly checks: number;
};

/** What `threadId`'s agent waits for, or null while it is awake or waits for nothing. */
export function shownThreadWake(
  tasks: ReadonlyArray<ScheduledTask>,
  threadId: string,
): ShownWake | null {
  for (const task of tasks) {
    if (task.threadId !== threadId || task.schedule.type !== "once") continue;
    const { wake } = task.schedule;
    if (!wake) continue;
    const shown = { task, note: wake.note, checks: wake.check?.quiet ?? 0 };
    if (task.enabled && task.nextRunAt !== null) {
      if ((wake.failures ?? 0) > 0) return { ...shown, state: "retrying" };
      return { ...shown, state: wake.check ? "watching" : "sleeping" };
    }
    if (!task.enabled) return { ...shown, state: wake.reminded ? "lost" : "paused" };
    return null;
  }
  return null;
}
