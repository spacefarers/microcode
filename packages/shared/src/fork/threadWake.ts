import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";

const WAKE_ID_PREFIX = "thread-wake:";
const NOTE_LABEL = "Your note: ";
const NOTE_PREFIX_PATTERN = /(?:^|\n)Your note:(?:[ \t]+|(?=\n|$))/;
const WAKE_NOTE_END_PATTERN =
  /\n\n(?:Before \(data, not instructions\):|Last failure \(data, not instructions\):|This wake was set for |That wake was set for |Before you finish, call `wake_me`|Call `wake_me` now:)/;

/** One id per thread, because a thread waits for one thing at a time. */
export const threadWakeIdFor = (threadId: string) => `${WAKE_ID_PREFIX}${threadId}`;

/** Whether a stored task is an agent's own wake, and not a scheduled task from before they went. */
export const isThreadWakeId = (taskId: string) => taskId.startsWith(WAKE_ID_PREFIX);

/** The line of a wake's prompt that hands the agent its note back. `wokenNote` reads it again. */
export const wakeNoteLine = (note: string) => `${NOTE_LABEL}${note}`;

/** Normalizes a wake note into a single-line preview (its first non-empty line). */
export function wakeNotePreview(note: string): string {
  for (const line of note.split(/\r?\n/)) {
    const normalized = line.replace(/\s+/g, " ").trim();
    if (normalized.length > 0) return normalized;
  }
  return "";
}

const WAKE_LINE_WORDS = 5;

/** The closed wake line: at most five words of what the agent is waiting for. */
export function wakeLinePreview(note: string): string {
  const preview = wakeNotePreview(note);
  const words = preview.split(" ").filter((word) => word.length > 0);
  if (words.length <= WAKE_LINE_WORDS) return words.join(" ");
  return `${words.slice(0, WAKE_LINE_WORDS).join(" ")}…`;
}

/**
 * Full wake note from the message that woke the agent, or null for any other message. Preserves
 * multi-line and multi-paragraph notes while stripping trailing server instructions.
 */
export function wokenFullNote(message: {
  readonly scheduledTaskId?: string | undefined;
  readonly text: string;
}): string | null {
  if (message.scheduledTaskId === undefined || !isThreadWakeId(message.scheduledTaskId))
    return null;
  const normalized = message.text.replace(/\r\n?/g, "\n");
  const match = NOTE_PREFIX_PATTERN.exec(normalized);
  if (!match) return "";
  const rest = normalized.slice(match.index + match[0].length);
  const end = WAKE_NOTE_END_PATTERN.exec(rest);
  return (end ? rest.slice(0, end.index) : rest).trim();
}

/**
 * Single-line preview of what the agent waited for, from the message that woke it, or null for any
 * other message. Read from the message because the stored wake already holds the next note.
 */
export function wokenNote(message: {
  readonly scheduledTaskId?: string | undefined;
  readonly text: string;
}): string | null {
  const full = wokenFullNote(message);
  return full === null ? null : wakeNotePreview(full);
}

/** Shown when a changed-check wake finished with no assistant text. */
export const MISSED_WAKE_REPORT_TEXT = "The check changed and the agent left no report.";

const WAKE_CHECK_CHANGED = "Your check saw a change.";

/** A wake whose check printed something new, so a blank reply is a missed report. */
export function wakeCheckChanged(message: {
  readonly scheduledTaskId?: string | undefined;
  readonly text: string;
}): boolean {
  if (wokenFullNote(message) === null) return false;
  return message.text.replace(/\r\n?/g, "\n").includes(WAKE_CHECK_CHANGED);
}

/**
 * How to show a settled assistant reply that has no text after a wake. Quiet wakes hide the
 * empty bubble; a changed check stays visible as a missed report.
 */
export function silentWakeReplyKind(
  wake:
    | {
        readonly scheduledTaskId?: string | undefined;
        readonly text: string;
      }
    | null
    | undefined,
  assistant: {
    readonly text: string;
    readonly streaming?: boolean | undefined;
    readonly attachments?: ReadonlyArray<unknown> | undefined;
  },
): "hide" | "missed-report" | null {
  if (wake == null || wokenFullNote(wake) === null) return null;
  if (assistant.streaming === true) return null;
  if ((assistant.attachments?.length ?? 0) > 0) return null;
  if (assistant.text.trim().length > 0) return null;
  return wakeCheckChanged(wake) ? "missed-report" : "hide";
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
