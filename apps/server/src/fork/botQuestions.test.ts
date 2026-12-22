import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { QUESTION_REMINDER_PREFIX, questionReminder } from "./botQuestions.ts";

const HOUR = 3_600_000;
const T0 = Date.parse("2026-12-22T00:00:00.000Z");
const at = (hours: number) => DateTime.formatIso(DateTime.makeUnsafe(T0 + hours * HOUR));
const row = (id: string, role: string, hours: number, text: string | null, extra = {}) => ({
  id,
  role,
  createdAt: at(hours),
  runId: `run:${id}`,
  text,
  createdBy: "agent",
  creationSource: role === "user" ? "server" : "provider",
  notified: role === "user" ? 1 : 0,
  scheduledTaskId: null,
  idleCompaction: null,
  ...extra,
});
const newestFirst = (...rows: ReturnType<typeof row>[]) => rows.toReversed();
const asked = row("q", "assistant", 0, "Result: p50 is 120ms.\n\nShip it to prod?");

describe("questionReminder", () => {
  it("reminds after the delay, then backs off and stops at the cap", () => {
    expect(questionReminder(newestFirst(asked), 120, T0 + 1 * HOUR)).toBeNull();
    const first = questionReminder(newestFirst(asked), 120, T0 + 2 * HOUR);
    expect(first?.text).toContain("Ship it to prod?");

    const reminder = { ...row(`${QUESTION_REMINDER_PREFIX}1`, "user", 2, "remind"), runId: "r1" };
    const reasked = { ...row("again", "assistant", 2.01, "Question: ship it?"), runId: "r1" };
    expect(questionReminder(newestFirst(asked, reminder, reasked), 120, T0 + 5 * HOUR)).toBeNull();
    expect(
      questionReminder(newestFirst(asked, reminder, reasked), 120, T0 + 6 * HOUR)?.key,
    ).toMatch(/:1$/);

    const capped = [1, 2, 3].map((n) => ({
      ...row(`${QUESTION_REMINDER_PREFIX}${n}`, "user", n * 10, "remind"),
      runId: `r${n}`,
    }));
    const reasks = [1, 2, 3].map((n) => ({
      ...row(`again${n}`, "assistant", n * 10 + 0.1, "Question: ship it?"),
      runId: `r${n}`,
    }));
    expect(
      questionReminder(
        newestFirst(asked, ...capped.flatMap((r, i) => [r, reasks[i]!])),
        120,
        T0 + 999 * HOUR,
      ),
    ).toBeNull();
  });

  it("says nothing once the person answers or the bot finds nothing waits", () => {
    const answer = row("a", "user", 1, "drop it", {
      createdBy: "user",
      creationSource: "web",
      notified: 0,
    });
    expect(questionReminder(newestFirst(asked, answer), 120, T0 + 9 * HOUR)).toBeNull();

    const reminder = { ...row(`${QUESTION_REMINDER_PREFIX}1`, "user", 2, "remind"), runId: "r1" };
    expect(questionReminder(newestFirst(asked, reminder), 120, T0 + 9 * HOUR)).toBeNull();

    const status = row("s", "assistant", 0, "I started a thread for it.");
    expect(questionReminder(newestFirst(status), 120, T0 + 9 * HOUR)).toBeNull();
  });
});
