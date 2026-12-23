import {
  BOARD_FEED_LIMITS,
  BoardFeed,
  type BoardFeedControlInput,
  type BoardFeedInput,
  BoardFeedSample,
  type BoardFeedState,
  type BoardFeedSubscribeInput,
  type BoardFeedUpdate,
  BoardPieceError,
  type ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { redactCredentials } from "../feedback/scrubFeedback.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AgentSourceControlEnvironment from "../sourceControl/AgentSourceControlEnvironment.ts";
import { projectCommandsForAgent } from "../workspace/TaskFolders.ts";
import { makeAgentShellEnvironment } from "./agentShellEnvironment.ts";
import * as BoardPieces from "./boardPieces.ts";
import { itemId, makeBotStore } from "./botStore.ts";
import { hasBoardCard } from "./bots.ts";
import { cleanJson } from "./cleanJson.ts";
import { lineReader, runFeedProcess } from "./feedProcess.ts";

const LIMITS = BOARD_FEED_LIMITS;
/** How often a running feed is checked: whether it still may, and whether it went quiet. */
const CHECK = "5 seconds";
/** Silence this many times the usual gap between values is worth saying. */
const QUIET_GAPS = 5;
const GAPS_SEEN = 40;
const ERROR_CHARS = 600;

/** The scripts behind bots' cards, and what they print. */
export class BoardFeedService extends Context.Service<
  BoardFeedService,
  {
    readonly list: (threadId: ThreadId) => Effect.Effect<ReadonlyArray<FeedView>, BoardPieceError>;
    /** Adds or changes one feed, and answers with what it prints first. */
    readonly write: (
      threadId: ThreadId,
      input: Omit<BoardFeedInput, "remove"> & { readonly name: string },
    ) => Effect.Effect<FeedView, BoardPieceError>;
    readonly control: (input: BoardFeedControlInput) => Effect.Effect<void, BoardPieceError>;
    /** Looks at a feed for as long as the stream is held, which is what keeps it running. */
    readonly subscribe: (
      input: BoardFeedSubscribeInput,
    ) => Stream.Stream<BoardFeedUpdate, BoardPieceError>;
    /** The feed once it has values, or what it is by the time one would have waited long enough. */
    readonly peek: (
      target: Pick<BoardFeed, "threadId" | "name">,
    ) => Effect.Effect<FeedView, BoardPieceError>;
  }
>()("t3/fork/boardFeeds/BoardFeedService") {}

export interface FeedView {
  readonly feed: BoardFeed;
  readonly state: BoardFeedState;
  readonly samples: ReadonlyArray<BoardFeedSample>;
}

/** What a feed is doing, kept apart from what the bot wrote. */
interface Running {
  samples: BoardFeedSample[];
  /** What each sample weighs, and the number of the first one kept. */
  sizes: number[];
  bytes: number;
  first: number;
  state: BoardFeedState;
  viewers: number;
  fiber: Fiber.Fiber<void> | null;
  unsaved: boolean;
  readonly news: PubSub.PubSub<void>;
}

const IDLE: BoardFeedState = { status: "idle", error: null, dropping: false };
const fail = (message: string, cause?: unknown) =>
  new BoardPieceError({ message, ...(cause === undefined ? {} : { cause }) });
const cannotSave = Effect.mapError((cause: unknown) => fail("Could not save the feed.", cause));

const SavedHistory = Schema.fromJsonString(Schema.Array(BoardFeedSample));
const decodeHistory = Schema.decodeUnknownOption(SavedHistory);
const encodeHistory = Schema.encodeSync(SavedHistory);
const parseJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

/** The wait before a feed that keeps ending is started again. */
export const restartSeconds = (failures: number) =>
  Math.min(LIMITS.maxBackoffSeconds, 2 ** Math.min(16, Math.max(0, failures - 1)));

/** Whether silence since `last` stands out from how often values came before it. */
export function isQuiet(times: readonly number[], now: number): boolean {
  const last = times.at(-1);
  if (last === undefined) return false;
  // The middle one, as a single long gap, such as a night without viewers, says nothing.
  const gaps = times
    .slice(-GAPS_SEEN)
    .map((time, index, recent) => time - (recent[index - 1] ?? time));
  const usual = gaps.slice(1).toSorted((a, b) => a - b)[Math.floor((gaps.length - 1) / 2)] ?? 0;
  return now - last > Math.max(LIMITS.quietSeconds * 1000, usual * QUIET_GAPS);
}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* ServerSettings.ServerSettingsService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const pieces = yield* BoardPieces.BoardPieceService;
  const scope = yield* Effect.scope;
  const services = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
  >();
  const store = yield* makeBotStore({ folder: "board-feeds", schema: BoardFeed });
  const shellEnvironment = makeAgentShellEnvironment({
    settings,
    path,
    forges: yield* AgentSourceControlEnvironment.AgentSourceControlEnvironment,
    secrets: yield* SecretResolver.SecretResolver,
  });

  const runs = new Map<string, Running>();
  const fileOf = ({ threadId, name }: Pick<BoardFeed, "threadId" | "name">, kind: string) =>
    path.join(
      store.directory,
      `${encodeURIComponent(threadId)}.${encodeURIComponent(name)}.${kind}`,
    );

  /** The feed's run, with the history it had when the server last stopped. */
  const runOf = Effect.fn("BoardFeeds.runOf")(function* (feed: BoardFeed) {
    const id = itemId(feed);
    const known = runs.get(id);
    if (known !== undefined) return known;
    const saved = yield* fs.readFileString(fileOf(feed, "history")).pipe(
      Effect.map(decodeHistory),
      Effect.orElseSucceed(() => Option.none()),
    );
    const samples = [...Option.getOrElse(saved, () => [])];
    const sizes = samples.map((sample) => Buffer.byteLength(encodeHistory([sample])));
    const run: Running = {
      samples,
      sizes,
      bytes: sizes.reduce((sum, size) => sum + size, 0),
      first: 0,
      state: feed.paused ? { ...IDLE, status: "paused" } : IDLE,
      viewers: 0,
      fiber: null,
      unsaved: false,
      news: yield* PubSub.sliding<void>(1),
    };
    const raced = runs.get(id);
    if (raced !== undefined) return raced;
    runs.set(id, run);
    return run;
  });
  const tell = (run: Running) => PubSub.publish(run.news, undefined);
  const setState = (run: Running, next: Partial<BoardFeedState>) => {
    run.state = { ...run.state, ...next };
    return tell(run);
  };

  const saveHistory = Effect.fn("BoardFeeds.saveHistory")(
    function* (feed: BoardFeed, run: Running) {
      if (!run.unsaved) return;
      run.unsaved = false;
      yield* fs.makeDirectory(store.directory, { recursive: true });
      yield* fs.writeFileString(fileOf(feed, "history"), encodeHistory(run.samples), {
        mode: 0o600,
      });
    },
    Effect.catch((cause) => Effect.logWarning("A feed's history could not be saved", { cause })),
  );

  const feedOf = (target: Pick<BoardFeed, "threadId" | "name">) =>
    store.load.pipe(Effect.map((all) => all.get(itemId(target))));

  /** Why the feed may not run now, or null. Asked again and again, as its bot can change. */
  const blockedBy = Effect.fn("BoardFeeds.blockedBy")(function* (threadId: ThreadId) {
    const thread = yield* projections
      .getThreadShell(threadId)
      .pipe(Effect.orElseSucceed(() => null));
    if (
      thread === null ||
      thread.archivedAt !== null ||
      thread.settledOverride === "settled" ||
      !(yield* hasBoardCard(projections, threadId))
    )
      return "Its bot is archived.";
    // The server runs it itself, outside the bot's sandbox and approvals, so the bot must be one
    // that may run any command without asking.
    return projectCommandsForAgent(
      thread.linkOrigin,
      thread,
      settings.managedPolicy?.limits?.maxRuntimeMode,
    ) === "permitted"
      ? null
      : "Its bot needs full access, and not be in plan mode.";
  });

  /** Adds what the script printed, within what a card can show and the server can keep. */
  const taker = (feed: BoardFeed, run: Running, clean: (text: string) => string) => {
    const read = lineReader(LIMITS.lineBytes);
    let second = 0;
    let lines = 0;
    let bytes = 0;
    const take = Effect.fnUntraced(function* (text: string) {
      const now = yield* Clock.currentTimeMillis;
      if (now - second >= 1000) {
        // A whole second without leaving anything out, and the card stops saying so.
        if (run.state.dropping && lines <= LIMITS.linesPerSecond && bytes <= LIMITS.bytesPerSecond)
          run.state = { ...run.state, dropping: false };
        second = now;
        lines = 0;
        bytes = 0;
      }
      const taken = read(text);
      const before = run.first + run.samples.length;
      let dropping = run.state.dropping || taken.tooLong > 0;
      for (const line of taken.lines) {
        if (line.trim() === "") continue;
        const size = Buffer.byteLength(line);
        lines += 1;
        bytes += size;
        if (lines > LIMITS.linesPerSecond || bytes > LIMITS.bytesPerSecond) {
          dropping = true;
          continue;
        }
        const spelled = clean(line);
        const value = cleanJson(Option.getOrElse(parseJson(spelled), () => spelled));
        if (Result.isFailure(value)) {
          dropping = true;
          continue;
        }
        run.samples.push({ at: now, value: value.success });
        run.sizes.push(size);
        run.bytes += size;
      }
      let extra = 0;
      while (run.samples.length - extra > feed.history || run.bytes > LIMITS.historyBytes)
        run.bytes -= run.sizes[extra++]!;
      if (extra > 0) {
        run.samples.splice(0, extra);
        run.sizes.splice(0, extra);
        run.first += extra;
      }
      const added = run.first + run.samples.length > before;
      if (!added && dropping === run.state.dropping) return;
      if (!added) return yield* setState(run, { dropping });
      run.unsaved = true;
      yield* setState(run, { status: "live", error: null, dropping });
    });
    return Effect.fnUntraced(function* (text: string) {
      yield* take(text);
      // Not reading on makes the script wait, where dropping alone would keep the server busy with it.
      if (lines > LIMITS.linesPerSecond || bytes > LIMITS.bytesPerSecond)
        yield* Effect.sleep(Math.max(0, second + 1000 - (yield* Clock.currentTimeMillis)));
    });
  };

  /** One run of the script. Answers why it ended, or null when it did what it should. */
  const runOnce = Effect.fn("BoardFeeds.runOnce")(function* (feed: BoardFeed, run: Running) {
    const thread = yield* projections
      .getThreadShell(feed.threadId)
      .pipe(Effect.orElseSucceed(() => null));
    if (thread === null) return "Its bot is gone.";
    const [project] = yield* sql<{ readonly workspace_root: string }>`
      SELECT workspace_root FROM projection_projects
      WHERE project_id = ${thread.projectId} AND deleted_at IS NULL
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.orElseSucceed(() => []),
    );
    const cwd = thread.worktreePath ?? project?.workspace_root;
    if (cwd === undefined) return "Its bot's project folder could not be found.";
    const resolved = yield* Effect.result(shellEnvironment(cwd, thread.modelSelection.instanceId));
    if (Result.isFailure(resolved)) return resolved.failure;
    const { env, secrets } = resolved.success;
    // Exact values, since a password looks like nothing in particular, the longest first.
    const spellings = [
      ...new Set(
        secrets.flatMap((secret) => [secret.trim(), encodeText(secret.trim()).slice(1, -1)]),
      ),
    ].toSorted((a, b) => b.length - a.length);
    const clean = (text: string) =>
      spellings.reduce((kept, spelling) => kept.replaceAll(spelling, "[redacted]"), text);
    const before = run.first + run.samples.length;
    const ended = yield* runFeedProcess({
      script: feed.script,
      file: fileOf(feed, "script"),
      cwd,
      env,
      onText: taker(feed, run, clean),
    }).pipe(Effect.provideContext(services), Effect.result);
    if (Result.isFailure(ended)) return `It could not start: ${ended.failure.message}`;
    const { code, errors } = ended.success;
    // A pipe hides the failure of all but its last command, so silence counts as one too.
    const silent = run.first + run.samples.length === before;
    if (code === 0 && !silent && feed.everySeconds !== null) return null;
    const how = code === 0 ? "It ended" : `It ended with code ${code}`;
    return redactCredentials(
      clean(`${how}${silent ? " without printing a value" : ""}. ${errors}`.trim()),
    ).slice(0, ERROR_CHARS);
  });

  const running = () => [...runs.values()].filter((run) => BUSY.has(run.state.status)).length;

  /** Ends when the feed may no longer run, and meanwhile notices silence and saves its history. */
  const watch = Effect.fn("BoardFeeds.watch")(function* (feed: BoardFeed, run: Running) {
    let savedAt = yield* Clock.currentTimeMillis;
    for (;;) {
      yield* Effect.sleep(CHECK);
      if ((yield* blockedBy(feed.threadId)) !== null) return null;
      const now = yield* Clock.currentTimeMillis;
      const times = run.samples.map((sample) => sample.at);
      if (run.state.status === "live" && isQuiet(times, now))
        yield* setState(run, { status: "quiet" });
      if (now - savedAt >= LIMITS.saveSeconds * 1000) {
        savedAt = now;
        yield* saveHistory(feed, run);
      }
    }
  });

  /** Keeps the feed running until the fiber is ended: again after it ends, later each time it fails. */
  const keepRunning = Effect.fn("BoardFeeds.keepRunning")(function* (
    feed: BoardFeed,
    run: Running,
  ) {
    let failures = 0;
    for (;;) {
      const blocked =
        (yield* blockedBy(feed.threadId)) ??
        (running() >= LIMITS.atOnce ? "Too many feeds are running. Pause one." : null);
      if (blocked !== null) {
        yield* setState(run, { status: "blocked", error: blocked });
        yield* Effect.sleep(CHECK);
        continue;
      }
      const startedAt = yield* Clock.currentTimeMillis;
      const before = run.first + run.samples.length;
      yield* setState(run, { status: "starting" });
      const why = yield* Effect.raceFirst(runOnce(feed, run), watch(feed, run));
      yield* saveHistory(feed, run);
      if (why === null) {
        failures = 0;
        if (feed.everySeconds === null) continue;
        yield* setState(run, { status: "waiting", error: null });
        yield* Effect.sleep(`${feed.everySeconds} seconds`);
        continue;
      }
      const lived = (yield* Clock.currentTimeMillis) - startedAt;
      const worked =
        lived >= LIMITS.settledSeconds * 1000 && run.first + run.samples.length > before;
      failures = worked ? 1 : failures + 1;
      yield* setState(run, { status: "reconnecting", error: why });
      yield* Effect.sleep(`${restartSeconds(failures)} seconds`);
    }
  });

  const start = Effect.fn("BoardFeeds.start")(function* (feed: BoardFeed) {
    const run = yield* runOf(feed);
    if (run.fiber !== null || feed.paused) return;
    run.fiber = yield* keepRunning(feed, run).pipe(
      Effect.catchCause((cause) => Effect.logWarning("A feed stopped", { cause })),
      Effect.forkIn(scope),
    );
  });
  /** Ends its processes before it answers. */
  const stop = Effect.fn("BoardFeeds.stop")(function* (
    feed: BoardFeed,
    status: BoardFeedState["status"],
  ) {
    const run = yield* runOf(feed);
    const { fiber } = run;
    run.fiber = null;
    if (fiber !== null) yield* Fiber.interrupt(fiber);
    yield* saveHistory(feed, run);
    yield* setState(run, { status, ...(status === "idle" ? {} : { error: null }) });
  });

  /** Whether a piece of the bot's card names the feed; without one there is nothing to run it for. */
  const isShown = Effect.fn("BoardFeeds.isShown")(function* (feed: BoardFeed) {
    const card = yield* pieces.list(feed.threadId).pipe(Effect.orElseSucceed(() => []));
    return card.some((piece) => !piece.paused && piece.feeds.includes(feed.name));
  });

  /** Counts a viewer for as long as the scope lasts. The last one to leave is waited for a while. */
  const viewer = Effect.fn("BoardFeeds.viewer")(function* (feed: BoardFeed) {
    const run = yield* runOf(feed);
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        run.viewers += 1;
      }),
      () =>
        Effect.sync(() => {
          run.viewers -= 1;
        }).pipe(
          Effect.andThen(
            Effect.gen(function* () {
              yield* Effect.sleep(`${LIMITS.lingerSeconds} seconds`);
              const now = yield* feedOf(feed);
              if (now !== undefined && !now.keep && run.viewers === 0 && run.fiber !== null)
                yield* stop(now, "idle");
            }).pipe(Effect.ignore, Effect.forkIn(scope)),
          ),
        ),
    );
    yield* start(feed);
    return run;
  });

  const known = Effect.fn("BoardFeeds.known")(function* (
    target: Pick<BoardFeed, "threadId" | "name">,
  ) {
    return (yield* feedOf(target)) ?? (yield* fail(`There is no feed "${target.name}".`));
  });

  const subscribe: BoardFeedService["Service"]["subscribe"] = ({ threadId, name, piece }) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const { feeds } = yield* pieces.get({ threadId, name: piece });
        if (!feeds.includes(name))
          return yield* fail(`This piece may not hear "${name}": its bot did not name it.`);
        const run = yield* viewer(yield* known({ threadId, name }));
        const news = yield* PubSub.subscribe(run.news);
        const storeNews = yield* PubSub.subscribe(store.changes);
        let sent = -1;
        let shown: BoardFeed | null = null;
        const lacks = Effect.gen(function* () {
          const feed = yield* known({ threadId, name });
          const whole = sent < run.first;
          const update: BoardFeedUpdate = {
            ...(feed === shown ? {} : { feed }),
            whole,
            state: run.state,
            samples: run.samples.slice(whole ? 0 : sent - run.first),
          };
          sent = run.first + run.samples.length;
          shown = feed;
          return update;
        });
        return Stream.concat(
          Stream.fromEffect(lacks),
          // One waiting piece of news is enough: what came meanwhile goes out together.
          Stream.merge(Stream.fromSubscription(news), Stream.fromSubscription(storeNews)).pipe(
            Stream.mapEffect(() =>
              Effect.sleep(`${LIMITS.batchMs} millis`).pipe(Effect.andThen(lacks)),
            ),
          ),
        );
      }),
    );

  const viewOf = Effect.fn("BoardFeeds.viewOf")(function* (feed: BoardFeed) {
    const run = yield* runOf(feed);
    return { feed, state: run.state, samples: [...run.samples] } satisfies FeedView;
  });

  const list: BoardFeedService["Service"]["list"] = Effect.fn("BoardFeeds.list")(function* (
    threadId,
  ) {
    return yield* Effect.forEach(store.ofThread(yield* store.load, threadId), viewOf);
  }, cannotSave);

  const peek: BoardFeedService["Service"]["peek"] = Effect.fn("BoardFeeds.peek")(function* (
    target,
  ) {
    const feed = yield* known(target);
    const run = yield* viewer(feed);
    const deadline = (yield* Clock.currentTimeMillis) + LIMITS.peekSeconds * 1000;
    const ready = new Set<BoardFeedState["status"]>([
      "live",
      "waiting",
      "reconnecting",
      "paused",
      "blocked",
    ]);
    while (!ready.has(run.state.status) && (yield* Clock.currentTimeMillis) < deadline)
      yield* Effect.sleep("200 millis");
    // A moment more, so several values, or one of each device, are in.
    if (run.state.status === "live") yield* Effect.sleep("1 second");
    return yield* viewOf(feed);
  }, Effect.scoped);

  const write: BoardFeedService["Service"]["write"] = Effect.fn("BoardFeeds.write")(function* (
    threadId,
    { name, script, every, history, keep },
  ) {
    const before = yield* feedOf({ threadId, name });
    const next = script ?? before?.script;
    if (!next?.trim()) return yield* fail(`"${name}" is new, so pass its script.`);
    if (every !== undefined && every !== null && every < LIMITS.minEverySeconds)
      return yield* fail(
        `Every ${every} seconds is a stream: leave out \`every\`, and have the script stay up and print again and again by itself. Runs that end are at least ${LIMITS.minEverySeconds} seconds apart.`,
      );
    if (redactCredentials(next) !== next)
      return yield* fail(
        "The script holds what looks like a credential. Have it read one where it is stored, and never print it.",
      );
    const blocked = yield* blockedBy(threadId);
    if (blocked !== null) return yield* fail(blocked);
    const now = DateTime.formatIso(yield* DateTime.now);
    const outcome: { feed?: BoardFeed } = {};
    yield* store
      .change({ threadId, name }, (current, all) => {
        if (current === undefined && store.ofThread(all, threadId).length >= LIMITS.perBot)
          return undefined;
        outcome.feed = {
          threadId,
          name,
          script: next,
          everySeconds: every === undefined ? (current?.everySeconds ?? null) : every,
          keep: keep ?? current?.keep ?? false,
          history: history ?? current?.history ?? LIMITS.history,
          paused: current?.paused ?? false,
          createdAt: current?.createdAt ?? now,
          writtenAt: now,
        };
        return outcome.feed;
      })
      .pipe(cannotSave);
    const { feed } = outcome;
    if (feed === undefined)
      return yield* fail(`A bot has at most ${LIMITS.perBot} feeds. Remove or reuse one.`);
    // Whoever is looking sees the new script at once; its history may not fit what it prints now.
    const run = yield* runOf(feed);
    yield* stop(feed, "idle");
    if (before !== undefined && before.script !== feed.script) {
      run.first += run.samples.length;
      run.samples = [];
      run.sizes = [];
      run.bytes = 0;
      run.unsaved = true;
    }
    return yield* peek(feed);
  });

  const control: BoardFeedService["Service"]["control"] = Effect.fn("BoardFeeds.control")(
    function* ({ action, ...target }) {
      const feed = yield* known(target);
      if (action === "remove") {
        yield* stop(feed, "idle");
        yield* store.change(target, () => null).pipe(cannotSave);
        runs.delete(itemId(feed));
        yield* fs.remove(fileOf(feed, "history"), { force: true }).pipe(Effect.ignore);
        return;
      }
      const paused = action === "pause";
      yield* store
        .change(target, (current) => (current ? { ...current, paused } : undefined))
        .pipe(cannotSave);
      yield* stop(feed, paused ? "paused" : "idle");
      const run = yield* runOf(feed);
      if (!paused && (run.viewers > 0 || feed.keep)) yield* start({ ...feed, paused });
    },
  );

  // Those that run for their history start with the server, and stop with the card that shows them.
  yield* store.dropOrphans.pipe(
    Effect.andThen(
      Effect.forever(
        Effect.gen(function* () {
          for (const feed of (yield* store.load).values()) {
            if (!feed.keep) continue;
            const run = yield* runOf(feed);
            const shown = yield* isShown(feed);
            if (shown && run.fiber === null) yield* start(feed);
            else if (!shown && run.fiber !== null && run.viewers === 0) yield* stop(feed, "idle");
          }
        }).pipe(
          Effect.catchCause((cause) => Effect.logWarning("Feeds could not be checked", { cause })),
          Effect.andThen(Effect.sleep(CHECK)),
        ),
      ),
    ),
    Effect.forkIn(scope),
  );
  yield* Effect.addFinalizer(() =>
    store.load.pipe(
      Effect.flatMap((all) =>
        Effect.forEach(
          all.values(),
          (feed) => {
            const run = runs.get(itemId(feed));
            return run === undefined ? Effect.void : saveHistory(feed, run);
          },
          { discard: true },
        ),
      ),
      Effect.ignore,
    ),
  );

  return BoardFeedService.of({ list, write, control, subscribe, peek });
});

const encodeText = Schema.encodeSync(Schema.fromJsonString(Schema.String));
const BUSY: ReadonlySet<BoardFeedState["status"]> = new Set([
  "starting",
  "live",
  "quiet",
  "waiting",
  "reconnecting",
]);

export const layer = Layer.effect(BoardFeedService, make);
