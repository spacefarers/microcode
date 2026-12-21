import { describe, expect, it } from "vite-plus/test";
import { claudeTaskStepInstructions, tasksForTurn } from "./claudeTaskSteps.ts";

const list = (...tasks: Array<[string, string]>) =>
  new Map(tasks.map(([id, status]) => [id, { status }]));

describe("tasksForTurn", () => {
  it("starts a fresh list after a finished one and carries an unfinished one over", () => {
    const session = {};
    const shown = (input: Omit<Parameters<typeof tasksForTurn>[0], "session">) => [
      ...tasksForTurn({ session, ...input }).keys(),
    ];
    const first = list(["1", "completed"], ["2", "completed"]);
    const second = new Map([...first, ["3", { status: "pending" }]]);
    const secondTurn = {};
    expect(
      shown({ turn: secondTurn, before: first, tasks: second, created: true, touchedId: "3" }),
    ).toEqual(["3"]);
    const third = new Map([...second, ["4", { status: "pending" }]]);
    expect(
      shown({ turn: secondTurn, before: second, tasks: third, created: true, touchedId: "4" }),
    ).toEqual(["3", "4"]);
    const oneDone = new Map(third).set("3", { status: "completed" });
    expect(
      shown({ turn: {}, before: oneDone, tasks: oneDone, created: false, touchedId: "4" }),
    ).toEqual(["3", "4"]);
  });

  it("keeps the task a restarted thread is finishing", () => {
    const stored = list(["1", "completed"], ["2", "completed"]);
    expect([
      ...tasksForTurn({
        session: {},
        turn: {},
        before: stored,
        tasks: stored,
        created: false,
        touchedId: "2",
      }).keys(),
    ]).toEqual(["1", "2"]);
  });
});

describe("claudeTaskStepInstructions", () => {
  it("is silent when the instance turns the task tools off", () => {
    expect(claudeTaskStepInstructions({ CLAUDE_CODE_ENABLE_TODO_TOOLS: "0" })).toBe("");
    expect(claudeTaskStepInstructions({})).not.toBe("");
  });
});
