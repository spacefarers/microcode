import type { ScheduledTask } from "@t3tools/contracts";

export type ShownWake = {
  readonly task: ScheduledTask;
  readonly note: string;
  /** `lost`: the agent ended its turn, or failed, without a next wake. */
  readonly state: "sleeping" | "watching" | "lost";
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
      return { ...shown, state: wake.check ? "watching" : "sleeping" };
    }
    return task.lastRunStatus === "failed" ? { ...shown, state: "lost" } : null;
  }
  return null;
}
