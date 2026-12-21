/** Claude Code leaves its task tools off on current models; an instance's own value wins. */
export const CLAUDE_TASK_TOOLS_ENV = { CLAUDE_CODE_ENABLE_TODO_TOOLS: "1" };

interface HiddenTasks {
  readonly turn: object;
  readonly ids: ReadonlySet<string>;
}

const hiddenTasksBySession = new WeakMap<object, HiddenTasks>();

/**
 * Claude keeps one task list per thread, so a new request adds to the last one's. Once every task
 * is done, the next turn's list starts fresh; an unfinished list carries over whole.
 */
export function tasksForTurn<Task extends { readonly status: string }>(input: {
  readonly session: object;
  readonly turn: object;
  /** Read after the call when the server just restarted, so `touchedId` is judged as unfinished. */
  readonly before: ReadonlyMap<string, Task> | undefined;
  readonly tasks: ReadonlyMap<string, Task>;
  readonly created: boolean;
  readonly touchedId: unknown;
}): ReadonlyMap<string, Task> {
  const known = hiddenTasksBySession.get(input.session);
  let hidden = known?.ids ?? new Set<string>();
  if (known?.turn !== input.turn) {
    const before = [...(input.before ?? [])].filter(
      ([id]) => !(input.created && id === input.touchedId),
    );
    const done = before.every(
      ([id, task]) => task.status === "completed" && id !== input.touchedId,
    );
    if (done) hidden = new Set(before.map(([id]) => id));
    hiddenTasksBySession.set(input.session, { turn: input.turn, ids: hidden });
  }
  return new Map([...input.tasks].filter(([id]) => !hidden.has(id)));
}
