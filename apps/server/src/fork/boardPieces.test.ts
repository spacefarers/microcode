import { expect, it } from "vite-plus/test";

import * as Result from "effect/Result";

import { cleanJson, nextRunDelaySeconds, readOutput } from "./boardPieces.ts";
import { codeProblem, editCode } from "./pieceCode.ts";

it("backs off a failing script, but never runs a slow one sooner than asked", () => {
  expect([0, 1, 2, 20].map((failures) => nextRunDelaySeconds(60, failures))).toEqual([
    60, 120, 240, 900,
  ]);
  expect(nextRunDelaySeconds(3600, 3)).toBe(3600);
});

it("takes credentials out of data wherever they hide, and leaves the JSON whole", () => {
  const token = `ghp_${"a1B2".repeat(9)}`;
  expect(
    cleanJson({
      log: `env:\n${token}`,
      remote: "ssh://git@github.com/o/r.git",
      db: ["postgres://user:pw@host/db"],
      ahead: 3,
    }),
  ).toEqual(
    Result.succeed({
      log: "env:\n[redacted]",
      remote: "ssh://git@github.com/o/r.git",
      db: ["[redacted]"],
      ahead: 3,
    }),
  );
  // JSON spells some characters of a password another way.
  const password = 'Tr0ub"4dor&3x';
  const clean = (text: string) => text.replaceAll(password, "[redacted]");
  expect(readOutput({ text: JSON.stringify({ password }), clean })).toEqual(
    Result.succeed({ password: "[redacted]" }),
  );
  const pin = (text: string) => text.replaceAll("48213377", "[redacted]");
  expect(readOutput({ text: '{"pin":48213377,"n":5}', clean: pin })).toEqual(
    Result.succeed({ pin: "[redacted]", n: 5 }),
  );
});

it("reads what a command printed, and takes nothing for nothing", () => {
  const read = (text: string) => readOutput({ text, clean: (part) => part });
  expect(read('[{"n":1}]')).toEqual(Result.succeed([{ n: 1 }]));
  expect(read("up 3 days")).toEqual(Result.succeed("up 3 days"));
  expect(read("[]")).toEqual(Result.succeed([]));
  for (const nothing of ["", "{}", "null", "[".repeat(5000) + "]".repeat(5000)])
    expect(Result.isFailure(read(nothing))).toBe(true);
});

it("edits code only where the change is plain", () => {
  expect(editCode("a b a", [{ find: "b", replace: "$&c" }])).toEqual(Result.succeed("a $&c a"));
  expect(Result.isFailure(editCode("a b a", [{ find: "a", replace: "c" }]))).toBe(true);
  expect(Result.isFailure(editCode("a", [{ find: "z", replace: "c" }]))).toBe(true);
});

it("tells the bot what its code gets wrong before the person sees it", () => {
  const live = `<script>board.live("prs", (prs) => {})</script>`;
  expect(codeProblem(live, ["prs"])).toBeNull();
  expect(codeProblem(live, [])).toContain(`board.live("prs") has no command`);
  expect(codeProblem("<script>const a = ;</script>", [])).toContain("does not parse");
  expect(codeProblem("<script>localStorage.a = 1</script>", [])).toContain("board.save");
  expect(codeProblem(`<script src="https://cdn/x.js"></script>`, [])).toContain("no network");
});
