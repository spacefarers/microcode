import { expect, it } from "vite-plus/test";

import { nextRunDelaySeconds } from "./boardWidgets.ts";

it("backs off a failing script, but never runs a slow one sooner than asked", () => {
  expect([0, 1, 2, 20].map((failures) => nextRunDelaySeconds(60, failures))).toEqual([
    60, 120, 240, 900,
  ]);
  expect(nextRunDelaySeconds(3600, 3)).toBe(3600);
});
