import { expect, it } from "vite-plus/test";

import { nextRunDelaySeconds, redactJson } from "./boardWidgets.ts";

it("backs off a failing script, but never runs a slow one sooner than asked", () => {
  expect([0, 1, 2, 20].map((failures) => nextRunDelaySeconds(60, failures))).toEqual([
    60, 120, 240, 900,
  ]);
  expect(nextRunDelaySeconds(3600, 3)).toBe(3600);
});

it("takes credentials out of data wherever they hide, and leaves the JSON whole", () => {
  const token = `ghp_${"a1B2".repeat(9)}`;
  expect(
    redactJson({
      log: `env:\n${token}`,
      remote: "ssh://git@github.com/o/r.git",
      db: ["postgres://user:pw@host/db"],
      ahead: 3,
    }),
  ).toEqual({
    log: "env:\n[redacted]",
    remote: "ssh://git@github.com/o/r.git",
    db: ["[redacted]"],
    ahead: 3,
  });
});
