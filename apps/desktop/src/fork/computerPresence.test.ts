import { expect, it } from "vite-plus/test";

import {
  type ComputerPresenceState,
  type ComputerReading,
  observeComputer,
} from "./computerPresence.ts";

/** Feeds readings through in order, `[second, reading]`, and returns what the server heard. */
function reports(readings: readonly (readonly [number, Partial<ComputerReading>])[]) {
  let state: ComputerPresenceState | null = null;
  return readings.flatMap(([second, reading]) => {
    const observed = observeComputer(
      state,
      { idleSeconds: 0, locked: false, suspended: false, ...reading },
      second * 1_000,
    );
    state = observed.state;
    const { idleSeconds, locked } = observed.presence;
    return observed.report ? [[second, locked ? "away" : idleSeconds]] : [];
  });
}

it("reports use now and then, says nothing while idle, and speaks up on return", () => {
  expect(
    reports([
      [100, {}],
      [115, {}],
      [130, { idleSeconds: 3 }],
      [145, { idleSeconds: 18 }],
      [160, { idleSeconds: 32 }],
      [900, { idleSeconds: 773 }],
      [915, { idleSeconds: 4 }],
    ]),
  ).toEqual([
    [100, 0],
    [130, 3],
    [915, 4],
  ]);
});

it("reports a lock and an unlock at once, however recent the last report", () => {
  expect(
    reports([
      [100, {}],
      [101, { locked: true }],
      [116, { locked: true }],
      [117, { locked: false }],
    ]),
  ).toEqual([
    [100, 0],
    [101, "away"],
    [117, 0],
  ]);
});

it("does not take input from before a sleep for the person's return", () => {
  // The idle counter stood still while the computer slept, so it still says 5 seconds.
  expect(
    reports([
      [100, { idleSeconds: 3 }],
      [102, { idleSeconds: 5, suspended: true }],
      [7_200, { idleSeconds: 5 }],
      [7_215, { idleSeconds: 19 }],
      [7_230, { idleSeconds: 2 }],
    ]),
  ).toEqual([
    [100, 3],
    [102, "away"],
    [7_200, 7_103],
    [7_230, 2],
  ]);
});
