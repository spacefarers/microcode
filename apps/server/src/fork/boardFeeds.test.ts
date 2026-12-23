import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  type BoardFeedSample,
  type BoardPiecesUpdate,
  EventId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadGroup,
  ThreadId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { makePersistenceLayers, makeThread } from "../../testkit/PersistenceFixtures.ts";
import * as ServerConfig from "../config.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as SecretResolver from "../secrets/SecretResolver.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AgentSourceControlEnvironment from "../sourceControl/AgentSourceControlEnvironment.ts";
import * as BoardFeeds from "./boardFeeds.ts";
import * as BoardPieces from "./boardPieces.ts";
import { interpreterOf, lineReader, runFeedProcess } from "./feedProcess.ts";

const { isQuiet, restartSeconds, withoutSecrets } = BoardFeeds;

it("cuts what arrives in pieces into lines, and leaves out what is too long", () => {
  const read = lineReader(5);
  assert.deepStrictEqual(read("ab"), { lines: [], tooLong: 0 });
  assert.deepStrictEqual(read("c\r\n12345\n123456\n7"), { lines: ["abc", "12345"], tooLong: 1 });
  assert.deepStrictEqual(read("777777"), { lines: [], tooLong: 1 });
  assert.deepStrictEqual(read("7777777"), { lines: [], tooLong: 0 });
  assert.deepStrictEqual(read("7\nok\n"), { lines: ["ok"], tooLong: 0 });
});

it("runs a script by what its first line names", () => {
  assert.deepStrictEqual(interpreterOf("echo"), ["/bin/sh"]);
  assert.deepStrictEqual(interpreterOf("#!/usr/bin/env -S python3 -u\n"), ["python3", "-u"]);
  assert.deepStrictEqual(interpreterOf("#!/bin/bash -e\n"), ["/bin/bash", "-e"]);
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
    assert.deepStrictEqual(yield* Fiber.join(running), { failure: "with code 3", errors: "why" });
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

it("takes a secret out by its lines, and not by what every file has", () => {
  const clean = withoutSecrets(["{\n  first-long-line\n  second-long-line\n}", "p&ss<rd"]);
  assert.strictEqual(clean("saw second-long-line {}"), "saw [redacted] {}");
  assert.strictEqual(clean("p&ss<rd"), "[redacted]");
});

const BOT = ThreadId.make("bot");
const CREATED = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");

/** A bot in a project folder, with a card that hears its one feed. */
const withFeeds = <A, E>(
  settings: Parameters<typeof ServerSettings.ServerSettingsService.layerTest>[0],
  test: (
    feeds: BoardFeeds.BoardFeedService["Service"],
  ) => Effect.Effect<A, E, Scope.Scope | BoardPieces.BoardPieceService>,
) => {
  const layerCard = BoardPieces.layer.pipe(
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "board-feeds-" })),
    Layer.provideMerge(makePersistenceLayers().layerAll),
    Layer.provideMerge(NodeCrypto.layerSecureRandom),
    Layer.provideMerge(NodeServices.layer),
  );
  const layerFeeds = BoardFeeds.layer.pipe(
    Layer.provide(AgentSourceControlEnvironment.layerNone),
    Layer.provide(SecretResolver.layer),
    Layer.provide(ServerSettings.ServerSettingsService.layerTest(settings)),
    Layer.provideMerge(layerCard),
  );
  return Effect.gen(function* () {
    const events = yield* EventSink.EventSinkV2;
    const thread = {
      ...makeThread(BOT, CREATED, { worktreePath: process.cwd() }),
      group: ThreadGroup.make({ id: "group", name: "Bot", bot: true }),
    };
    yield* events.write({
      events: [
        {
          id: EventId.make("seed"),
          type: "thread.created",
          threadId: BOT,
          occurredAt: CREATED,
          payload: thread,
        },
      ],
    });
    const card = yield* BoardPieces.BoardPieceService;
    yield* card.write(BOT, { name: "card", code: "export default () => null;", feeds: ["feed"] });
    return yield* test(yield* BoardFeeds.BoardFeedService);
  }).pipe(Effect.scoped, Effect.provide(layerFeeds));
};
const OPEN = { threadId: BOT, name: "feed", piece: "card", idle: false };

onUnix("starts an open card over when its bot writes another script", () =>
  withFeeds({}, (feeds) =>
    Effect.gen(function* () {
      yield* feeds.write(BOT, { name: "feed", script: "echo 1; sleep 60" });
      const first = yield* Deferred.make<void>();
      const history = yield* feeds.subscribe(OPEN).pipe(
        Stream.scan(
          (): readonly BoardFeedSample[] => [],
          (shown, update) =>
            [...(update.whole ? [] : shown), ...update.samples].slice(-update.kept),
        ),
        Stream.map((shown) => shown.map(({ value }) => value)),
        Stream.tap((shown) => (shown[0] === 1 ? Deferred.succeed(first, undefined) : Effect.void)),
        Stream.filter((shown) => typeof shown.at(-1) === "object"),
        Stream.runHead,
        Effect.forkChild,
      );
      yield* Deferred.await(first);
      yield* feeds.write(BOT, { name: "feed", script: `echo '{"a":1}'; sleep 60` });
      assert.deepStrictEqual(yield* Fiber.join(history), Option.some([{ a: 1 }]));
    }),
  ),
);

onUnix("leaves nothing of a removed feed, even when someone opens it as it ends", () =>
  withFeeds({}, (feeds) =>
    Effect.gen(function* () {
      const script = "trap '' TERM\necho $$\nwhile :; do sleep 0.2; done";
      const { samples } = yield* feeds.write(BOT, { name: "feed", script, keep: true });
      const pid = Number(samples[0]?.value);
      assert.isTrue(isUp(pid));
      const removed = feeds.control({ threadId: BOT, name: "feed", action: "remove" });
      const opened = feeds.subscribe(OPEN).pipe(
        Stream.filter(({ state }) => state.status === "blocked"),
        Stream.runHead,
      );
      yield* Effect.all([removed, opened], { concurrency: "unbounded" });
      assert.isFalse(isUp(pid));
      assert.deepStrictEqual(yield* feeds.list(BOT), []);
    }),
  ),
);

const codex = { driver: ProviderDriverKind.make("codex"), enabled: false };
onUnix("runs nothing for a bot whose provider is turned off", () =>
  withFeeds({ providerInstances: { [ProviderInstanceId.make("codex")]: codex } }, (feeds) =>
    Effect.gen(function* () {
      const written = yield* feeds
        .write(BOT, { name: "feed", script: "echo 1" })
        .pipe(Effect.result);
      assert.isTrue(Result.isFailure(written));
    }),
  ),
);

it.effect("refuses a change that loses what the person entered, unless they want it gone", () =>
  withFeeds({}, () =>
    Effect.gen(function* () {
      const section = yield* BoardPieces.BoardPieceService;
      const save = (state: Record<string, unknown>) => section.save({ threadId: BOT, state });
      const both =
        'import { useSaved } from "board"; export default () => { const [a] = useSaved("done", []); const [b] = useSaved(`note ${a.length}`, ""); return <p>{b}</p>; };';
      const one = 'export default () => <p>{useSaved<Array<(string | null)>>("done", [])[0]}</p>;';
      const name = (yield* section.list(BOT))[0]!.name;
      const whole = yield* section.write(BOT, { name, code: both });
      const updates = yield* Queue.unbounded<BoardPiecesUpdate>();
      yield* section.subscribe().pipe(
        Stream.runForEach((update) => Queue.offer(updates, update)),
        Effect.forkScoped,
      );
      yield* Queue.take(updates);
      yield* save({ done: ["milk"], "note 1": "call Ann" });
      // Other devices, and the section's other pieces, hear of it though no piece changed.
      const { saved } = yield* Queue.take(updates);
      assert.deepStrictEqual(saved[0]?.state, { done: ["milk"], "note 1": "call Ann" });
      // Moving it is no reason to refuse what is being typed.
      yield* section.write(BOT, { name, x: 40 });
      yield* save({ done: ["jam"] });
      // A similar key reads something else.
      yield* section.write(BOT, { name: "part", code: one.replace("done", "don") });

      const rewritten = section.write(BOT, { name, code: one });
      const refused = (yield* Effect.flip(rewritten)).message;
      assert.include(refused, '{"note 1":"call Ann"}');
      assert.include(refused, 'useSaved("note 1", …)');
      assert.include((yield* Effect.flip(section.remove(BOT, { name }))).message, "jam");
      assert.strictEqual((yield* section.list(BOT))[0]?.code, whole.code);

      // A component of the bot's own that takes the key reads it too.
      const Kept = "const Kept = ({ k }) => <p>{useSaved(k, [])[0]}</p>;";
      const code = `${Kept} export default () => <Kept k="done" />;`;
      yield* section.write(BOT, { name, code, forget: true });
      assert.deepStrictEqual(yield* section.saved(BOT), { done: ["jam"] });

      // What the person took away themselves is not in the way later, and can be cleared.
      yield* section.control({ threadId: BOT, name, action: "remove" });
      yield* section.write(BOT, { name: "part", x: 9 });
      assert.deepStrictEqual(yield* section.saved(BOT), { done: ["jam"] });
      yield* section.write(BOT, { name: "part", forget: true });
      assert.deepStrictEqual(yield* section.saved(BOT), {});
    }),
  ),
);
