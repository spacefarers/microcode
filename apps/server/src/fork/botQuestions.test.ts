import { MessageId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { questionReminder, withAsked } from "./botQuestions.ts";
import {
  movedQuestions,
  QUESTION_DISMISSED_PREFIX,
  withOpenQuestions,
} from "./openQuestionsNote.ts";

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
  // One asked before the reminder went out, but too late for its list, is not replaced.
  const reminder = questionReminder(both, 120, T0 + 2 * HOUR)!.text;
  const again = withAsked([...reminded, later], question(3, "Ship it, and which logo?"), reminder);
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

it("keeps every question readable however often reminders merge them", () => {
  const long = [0, 1, 2].map((hour) => question(hour, `${hour}: ${"word ".repeat(35)}end${hour}?`));
  let open = long.reduce(
    (questions, one) => withAsked(questions, one, null),
    [] as ReturnType<typeof withAsked>,
  );
  const all = `Question: ${long.map(({ text }) => text).join("\n")}`;
  for (const hour of [5, 10, 20]) {
    open = withAsked(open, question(hour, all), questionReminder(open, 1, T0 + hour * HOUR)!.text);
    expect(open).toHaveLength(1);
    expect(open[0]!.text).toContain("end2?");
  }
});

it("names what is open where the bot may have to close something, and nowhere else", () => {
  const bot = { id: "bot-ops", name: "Ops", bot: true as const, questions: [ship] };
  const message = (id: string, text: string, creationSource: "web" | "server") => ({
    id: MessageId.make(id),
    text,
    attachments: [],
    creationSource,
  });
  const noted = (id: string, text: string, source: "web" | "server" = "web") =>
    withOpenQuestions(text, message(id, text, source), bot).includes(ship.at);
  expect(noted("message:1", "Yes")).toBe(true);
  expect(noted("message:2", "Reminder", "server")).toBe(false);
  // The bot may have asked again while the person dismissed it.
  expect(noted(`${QUESTION_DISMISSED_PREFIX}1`, "Dismissed", "server")).toBe(true);
  // A stopped turn that goes on is told to continue only when its text is empty.
  expect(noted("message:3", "")).toBe(false);
  // On another machine its list starts empty, so it hears what to ask again.
  expect(movedQuestions(bot)).toContain(ship.text);
  expect(movedQuestions({ ...bot, questions: [] })).toBe("");
});
