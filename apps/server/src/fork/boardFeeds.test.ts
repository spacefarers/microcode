import { NodeServices } from "@effect/platform-node";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";

import { isQuiet, restartSeconds } from "./boardFeeds.ts";
import { interpreterOf, lineReader, runFeedProcess } from "./feedProcess.ts";

it("cuts what arrives in pieces into lines, and leaves out what is too long", () => {
  const read = lineReader(5);
  assert.deepStrictEqual(read("ab"), { lines: [], tooLong: 0 });
  assert.deepStrictEqual(read("c\r\n12345\n123456\n7"), { lines: ["abc", "12345"], tooLong: 1 });
  assert.deepStrictEqual(read("777777"), { lines: [], tooLong: 1 });
  assert.deepStrictEqual(read("7777777"), { lines: [], tooLong: 0 });
  assert.deepStrictEqual(read("7\nok\n"), { lines: ["ok"], tooLong: 0 });
});

it("runs a script by what its first line names", () => {
  assert.deepStrictEqual(interpreterOf("echo", false), ["/bin/sh"]);
  assert.deepStrictEqual(interpreterOf("#!/usr/bin/env -S python3 -u\n", false), ["python3", "-u"]);
  assert.deepStrictEqual(interpreterOf("#!/bin/bash -e\n", false), ["/bin/bash", "-e"]);
});

it("waits longer each time a feed fails, up to a limit", () => {
  assert.deepStrictEqual([1, 2, 4, 99].map(restartSeconds), [1, 2, 8, 60]);
});

it("notices silence by how often values usually come, whatever one long gap says", () => {
  const every = (seconds: number, from: number) =>
    Array.from({ length: 10 }, (_, index) => from + index * seconds * 1000);
  const times = [...every(5, 0), ...every(5, 10_000_000)];
  const last = times.at(-1)!;
  assert.isFalse(isQuiet(times, last + 24_000));
  assert.isTrue(isQuiet(times, last + 26_000));
  assert.isFalse(isQuiet(every(60, 0), 9 * 60_000 + 200_000));
  assert.isFalse(isQuiet([], last));
});

const STUBBORN = "(trap '' TERM; while :; do sleep 0.2; done) & echo $!";

/** Runs a script that prints the PID of something it leaves behind, which ignores being asked to end. */
const leaving = (rest: string) =>
  Effect.gen(function* () {
    const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const printed = yield* Queue.unbounded<string>();
    const running = yield* runFeedProcess({
      script: `${STUBBORN}\n${rest}`,
      file: (yield* Path.Path).join(folder, "feed.script"),
      cwd: folder,
      env: {},
      onText: (text) => Queue.offer(printed, text),
    }).pipe(Effect.forkChild);
    return { running, left: Number(yield* Queue.take(printed)) };
  });
const isUp = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const onUnix = it.live.skipIf(HostProcess.Platform.defaultValue() === "win32");

onUnix("leaves nothing running after a script ends", () =>
  Effect.gen(function* () {
    const { running, left } = yield* leaving("echo why >&2; exit 3");
    assert.deepStrictEqual(yield* Fiber.join(running), { code: 3, errors: "why" });
    assert.isFalse(isUp(left));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

onUnix("leaves nothing running after a feed is stopped", () =>
  Effect.gen(function* () {
    const { running, left } = yield* leaving("sleep 60");
    assert.isTrue(isUp(left));
    yield* Fiber.interrupt(running);
    assert.isFalse(isUp(left));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
