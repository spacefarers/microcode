import { MessageId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { questionReminder, withAsked } from "./botQuestions.ts";

const HOUR = 3_600_000;
const T0 = Date.parse("2026-12-22T00:00:00.000Z");
const at = (hours: number) => DateTime.formatIso(DateTime.makeUnsafe(T0 + hours * HOUR));
const question = (hours: number, text: string) => ({
  at: at(hours),
  messageId: MessageId.make(`message:${hours}`),
  text,
});
const ship = question(0, "Ship it to prod?");
const logo = question(1, "Which logo?");

describe("questionReminder", () => {
  it("reminds after the delay, then backs off and stops at the cap", () => {
    expect(questionReminder([ship], 120, T0 + 1 * HOUR)).toBeNull();
    expect(questionReminder([ship], 120, T0 + 2 * HOUR)?.text).toContain("Ship it to prod?");

    const once = { ...ship, reminders: [at(2)] };
    expect(questionReminder([once], 120, T0 + 5 * HOUR)).toBeNull();
    expect(questionReminder([once], 120, T0 + 6 * HOUR)?.key).toMatch(/:1$/);

    const capped = { ...ship, reminders: [at(2), at(6), at(14)] };
    expect(questionReminder([capped], 120, T0 + 60 * HOUR)).toBeNull();
  });

  it("lists every open question once any of them is due, even one past its cap", () => {
    const capped = { ...ship, reminders: [at(0.1), at(0.2), at(0.3)] };
    const reminder = questionReminder([capped, logo], 120, T0 + 3 * HOUR);
    expect(reminder?.key).toBe(`${logo.at}:0`);
    expect(reminder?.text).toMatch(/Ship it to prod\?[^]*Which logo\?/);
  });
});

it("adds each question, and lets one asked after a reminder stand for those it listed", () => {
  const both = withAsked([ship], logo, null);
  expect(both).toEqual([ship, logo]);
  expect(withAsked(both, logo, null)).toBe(both);

  const reminded = both.map((one) => ({ ...one, reminders: [at(2)] }));
  const later = question(2.5, "Pay the bill?");
  const again = withAsked([...reminded, later], question(3, "Ship it, and which logo?"), at(2));
  expect(again).toEqual([
    later,
    {
      ...question(3, "Ship it, and which logo?"),
      asked: [ship.at, logo.at],
      reminders: [at(2)],
    },
  ]);
  expect(questionReminder(again.slice(1), 120, T0 + 5 * HOUR)).toBeNull();
  expect(questionReminder(again.slice(1), 120, T0 + 6 * HOUR)?.key).toMatch(/:1$/);
});
