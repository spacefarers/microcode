// oxlint-disable-next-line effecttsgo/node-builtin-import -- a name for a file, worked out where nothing can wait
import * as NodeCrypto from "node:crypto";

import {
  BOARD_FEED_LIMITS,
  BoardFeed,
  type BoardFeedControlInput,
  type BoardFeedInput,
  BoardFeedSample,
  BoardFeedState,
  type BoardFeedSubscribeInput,
  type BoardFeedUpdate,
  BoardPieceError,
  type ProviderInstanceId,
  resolveProjectProviderInstanceEnabled,
  type ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as HostProcess from "@t3tools/shared/HostProcess";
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
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { redactCredentials } from "../feedback/scrubFeedback.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ManagedProviders from "../policy/managedProviders.ts";
import { deriveProviderInstanceConfigMap } from "../provider/ProviderInstanceRegistryHydration.ts";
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
/** A shorter line of a secret, such as `}`, is no secret by itself. */
const SECRET_LINE_CHARS = 8;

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
    /**
     * Looks at a feed for as long as the stream is held, which is what keeps it running, unless the
     * viewer is `idle` and only wants what there is.
     */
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
  /** What the script wrote as errors lately, whether or not it went on. */
  readonly errors: string;
}

type Target = Pick<BoardFeed, "threadId" | "name">;

/** What a feed is doing, kept apart from what the bot wrote. */
interface Running {
  samples: BoardFeedSample[];
  /** What each sample weighs. */
  sizes: number[];
  bytes: number;
  /** How many values this history had, those it no longer holds included. */
  taken: number;
  /** Another script starts another history. */
  era: number;
  state: BoardFeedState;
  errors: string;
  viewers: number;
  fiber: Fiber.Fiber<void> | null;
  unsaved: boolean;
  readonly news: PubSub.PubSub<void>;
  /** Starting and stopping one feed take turns, as a script can take seconds to end. */
  readonly turns: Semaphore.Semaphore;
}

/** What a script runs as. It ends when any of this changes. */
interface Standing {
  readonly cwd: string;
  readonly instanceId: ProviderInstanceId;
  readonly account: string;
}

const IDLE: BoardFeedState = { status: "idle", error: null, leftOut: null };
const GONE: BoardFeedState = { ...IDLE, status: "blocked", error: "Its bot has no such feed now." };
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
  // Values printed together came once.
  const gaps = [...new Set(times)]
    .slice(-GAPS_SEEN)
    .map((time, index, recent) => time - (recent[index - 1] ?? time));
  const usual = gaps.slice(1).toSorted((a, b) => a - b)[Math.floor((gaps.length - 1) / 2)] ?? 0;
  return now - last > Math.max(LIMITS.quietSeconds * 1000, usual * QUIET_GAPS);
}

/** Takes exact secrets out of text, each line of one that has several too, the longest first. */
export function withoutSecrets(secrets: readonly string[]) {
  const whole = secrets.map((secret) => secret.trim());
  const spellings = [
    ...new Set([
      ...whole,
      ...whole.map((secret) => encodeText(secret).slice(1, -1)),
      ...whole.flatMap((secret) =>
        secret
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line.length >= SECRET_LINE_CHARS),
      ),
    ]),
  ]
    .filter((spelling) => spelling !== "")
    .toSorted((a, b) => b.length - a.length);
  return (text: string) =>
    spellings.reduce((kept, spelling) => kept.replaceAll(spelling, "[redacted]"), text);
}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* ServerSettings.ServerSettingsService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const pieces = yield* BoardPieces.BoardPieceService;
  const scope = yield* Effect.scope;
  const windows = yield* HostProcess.isWindows;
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

  /** One per feed looked at since the server started, a removed one included: others may hold it. */
  const runs = new Map<string, Running>();
  // A name can be longer than a file's may be, once it is spelled in what those allow.
  const fileOf = (target: Target, kind: string) => {
    const hash = NodeCrypto.createHash("sha256").update(itemId(target)).digest("hex").slice(0, 32);
    return path.join(store.directory, `${hash}.${kind}`);
  };
  const feedOf = (target: Target) => store.load.pipe(Effect.map((all) => all.get(itemId(target))));

  /** The feed's run, with the history it had when the server last stopped. */
  const runOf = Effect.fn("BoardFeeds.runOf")(function* (target: Target) {
    const id = itemId(target);
    const known = runs.get(id);
    if (known !== undefined) return known;
    const saved = yield* fs.readFileString(fileOf(target, HISTORY)).pipe(
      Effect.map(decodeHistory),
      Effect.orElseSucceed(() => Option.none()),
    );
    const samples = [...Option.getOrElse(saved, () => [])];
    const sizes = samples.map((sample) => Buffer.byteLength(encodeHistory([sample])));
    const run: Running = {
      samples,
      sizes,
      bytes: sizes.reduce((sum, size) => sum + size, 0),
      taken: samples.length,
      era: 0,
      state: IDLE,
      errors: "",
      viewers: 0,
      fiber: null,
      unsaved: false,
      news: yield* PubSub.sliding<void>(1),
      turns: yield* Semaphore.make(1),
    };
    const raced = runs.get(id);
    if (raced !== undefined) return raced;
    runs.set(id, run);
    return run;
  });
  const setState = (run: Running, next: Partial<BoardFeedState>) => {
    run.state = { ...run.state, ...next };
    return PubSub.publish(run.news, undefined);
  };
  const stateOf = (feed: BoardFeed | undefined, run: Running): BoardFeedState =>
    feed === undefined ? GONE : feed.paused ? { ...IDLE, status: "paused" } : run.state;

  const saveHistory = Effect.fn("BoardFeeds.saveHistory")(
    function* (target: Target, run: Running) {
      if (!run.unsaved) return;
      run.unsaved = false;
      yield* fs.makeDirectory(store.directory, { recursive: true });
      yield* fs.writeFileString(fileOf(target, HISTORY), encodeHistory(run.samples), {
        mode: 0o600,
      });
    },
    Effect.catch((cause) => Effect.logWarning("A feed's history could not be saved", { cause })),
  );

  /** What the script would run as, or why it may not run. Asked again and again, as bots change. */
  const standingOf = Effect.fn("BoardFeeds.standingOf")(function* (threadId: ThreadId) {
    const no = (blocked: string): Result.Result<Standing, string> => Result.fail(blocked);
    if (windows) return no("Feeds run on macOS and Linux.");
    const thread = yield* projections
      .getThreadShell(threadId)
      .pipe(Effect.orElseSucceed(() => null));
    if (
      thread === null ||
      thread.archivedAt !== null ||
      thread.settledOverride === "settled" ||
      !(yield* hasBoardCard(projections, threadId))
    )
      return no("Its bot is archived.");
    // The server runs it itself, outside the bot's sandbox and approvals, so the bot must be one
    // that may run any command without asking.
    const { managedPolicy } = settings;
    if (
      projectCommandsForAgent(thread.linkOrigin, thread, managedPolicy?.limits?.maxRuntimeMode) !==
      "permitted"
    )
      return no("Its bot needs full access, and not be in plan mode.");
    const { instanceId } = thread.modelSelection;
    const current = yield* settings.getSettings.pipe(Effect.orElseSucceed(() => null));
    const instance = current && deriveProviderInstanceConfigMap(current)[instanceId];
    if (
      !instance ||
      !resolveProjectProviderInstanceEnabled(current, thread.projectId, instanceId) ||
      ManagedProviders.disallowedDriverReason(managedPolicy, instance.driver) !== undefined
    )
      return no("Its bot's provider is turned off.");
    const [project] = yield* sql<{ readonly workspace_root: string }>`
      SELECT workspace_root FROM projection_projects
      WHERE project_id = ${thread.projectId} AND deleted_at IS NULL
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.orElseSucceed(() => []),
    );
    const cwd = thread.worktreePath ?? project?.workspace_root;
    if (cwd === undefined) return no("Its bot's project folder could not be found.");
    const account = encodeAny([cwd, instanceId, instance, current?.sourceControlHosts]);
    return Result.succeed({ cwd, instanceId, account } satisfies Standing);
  });

  /** Adds what the script printed, within what a card can show and the server can keep. */
  const taker = (feed: BoardFeed, run: Running, clean: (text: string) => string) => {
    const read = lineReader(LIMITS.lineBytes);
    let second = 0;
    let lines = 0;
    let bytes = 0;
    let wasTooLong = false;
    const isFast = () => lines > LIMITS.linesPerSecond || bytes > LIMITS.bytesPerSecond;
    const take = Effect.fnUntraced(function* (text: string) {
      const now = yield* Clock.currentTimeMillis;
      let { leftOut } = run.state;
      if (now - second >= 1000) {
        // A whole second without leaving anything out, and the card stops saying so.
        if (!isFast()) leftOut = null;
        second = now;
        lines = 0;
        bytes = 0;
      }
      const taken = read(text);
      if (taken.tooLong > 0) leftOut = "long";
      wasTooLong ||= taken.tooLong > 0;
      const before = run.taken;
      for (const line of taken.lines) {
        if (line.trim() === "") continue;
        const size = Buffer.byteLength(line);
        lines += 1;
        bytes += size;
        if (isFast()) {
          leftOut = "fast";
          continue;
        }
        // Parsed first: JSON can spell a secret in ways that only match once it is read.
        const parsed = Option.getOrElse(parseJson(line), () => line);
        // A long number loses digits as it is read, so what is known of the line counts too.
        const hides = clean(line) !== line;
        const cleaned = cleanJson(parsed, clean);
        const value =
          hides && Result.isSuccess(cleaned) && encodeAny(cleaned.success) === encodeAny(parsed)
            ? Result.succeed<unknown>(clean(line))
            : cleaned;
        if (Result.isFailure(value)) {
          leftOut = "long";
          continue;
        }
        run.samples.push({ at: now, value: value.success });
        run.sizes.push(size);
        run.bytes += size;
        run.taken += 1;
      }
      let extra = 0;
      while (run.samples.length - extra > feed.history || run.bytes > LIMITS.historyBytes)
        run.bytes -= run.sizes[extra++]!;
      run.samples.splice(0, extra);
      run.sizes.splice(0, extra);
      if (run.taken > before) run.unsaved = true;
      else if (leftOut === run.state.leftOut) return;
      yield* setState(run, { status: "live", error: null, leftOut });
    });
    return {
      /** Whether any line of this run was over the limit. */
      wasTooLong: () => wasTooLong,
      onText: Effect.fnUntraced(function* (text: string) {
        yield* take(text);
        // Not reading on makes the script wait, where dropping alone would keep the server busy with it.
        if (isFast())
          yield* Effect.sleep(Math.max(0, second + 1000 - (yield* Clock.currentTimeMillis)));
      }),
    };
  };

  /** One run of the script. Answers why it failed, or null when it did what it should. */
  const runOnce = Effect.fn("BoardFeeds.runOnce")(function* (
    feed: BoardFeed,
    run: Running,
    { cwd, instanceId }: Standing,
  ) {
    const resolved = yield* Effect.result(shellEnvironment(cwd, instanceId));
    if (Result.isFailure(resolved)) return resolved.failure;
    const { env, secrets } = resolved.success;
    const clean = withoutSecrets(secrets);
    const before = run.taken;
    run.errors = "";
    const taking = taker(feed, run, clean);
    const running = runFeedProcess({
      script: feed.script,
      file: fileOf(feed, SCRIPT),
      cwd,
      env,
      onText: taking.onText,
      onErrors: (errors) => {
        run.errors = redactCredentials(clean(errors)).trim().slice(-ERROR_CHARS);
      },
    });
    const { everyMinutes } = feed;
    const ended = yield* (
      everyMinutes === null
        ? running
        : // A run that hangs would keep the next from ever starting.
          running.pipe(
            Effect.timeoutOrElse({
              duration: `${everyMinutes} minutes`,
              orElse: () =>
                Effect.succeed({
                  failure: `after running for ${everyMinutes} minutes`,
                  errors: "",
                }),
            }),
          )
    ).pipe(Effect.provideContext(services), Effect.result);
    if (Result.isFailure(ended)) return `It could not start: ${ended.failure.message}`;
    const { failure, errors } = ended.success;
    // A pipe hides the failure of all but its last command, so silence counts as one too.
    const silent = run.taken === before;
    if (failure === null && !silent && feed.everyMinutes !== null) return null;
    const how = `It ended${failure === null ? "" : ` ${failure}`}`;
    const what = !silent
      ? ""
      : taking.wasTooLong()
        ? `: every value was over the limit of ${LIMITS.lineBytes} bytes a line`
        : " without printing a value";
    return redactCredentials(clean(`${how}${what}. ${errors}`.trim())).slice(0, ERROR_CHARS);
  });

  const othersRunning = (run: Running) =>
    [...runs.values()].filter((other) => other !== run && BUSY.has(other.state.status)).length;

  /** Ends when the script may no longer run as it does. Meanwhile it notices silence, and saves. */
  const watch = Effect.fn("BoardFeeds.watch")(function* (
    feed: BoardFeed,
    run: Running,
    standing: Standing,
  ) {
    const startedAt = yield* Clock.currentTimeMillis;
    let savedAt = startedAt;
    for (;;) {
      yield* Effect.sleep(CHECK);
      const next = yield* standingOf(feed.threadId);
      if (Result.isFailure(next) || next.success.account !== standing.account) return;
      const now = yield* Clock.currentTimeMillis;
      const { status } = run.state;
      const isSilent =
        status === "starting"
          ? now - startedAt > LIMITS.quietSeconds * 1000
          : status === "live" &&
            isQuiet(
              run.samples.map((sample) => sample.at),
              now,
            );
      if (isSilent) yield* setState(run, { status: "quiet", error: run.errors || null });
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
      const standing = yield* standingOf(feed.threadId);
      const blocked = Result.isFailure(standing)
        ? standing.failure
        : othersRunning(run) >= LIMITS.atOnce
          ? "Too many feeds are running. Pause one."
          : null;
      if (blocked !== null || Result.isFailure(standing)) {
        if (run.state.status !== "blocked" || run.state.error !== blocked)
          yield* setState(run, { status: "blocked", error: blocked, leftOut: null });
        yield* Effect.sleep(CHECK);
        continue;
      }
      const startedAt = yield* Clock.currentTimeMillis;
      const before = run.taken;
      const isBlocked = run.state.status === "blocked";
      yield* setState(run, {
        status: "starting",
        leftOut: null,
        ...(isBlocked ? { error: null } : {}),
      });
      const why = yield* Effect.raceFirst(
        runOnce(feed, run, standing.success),
        watch(feed, run, standing.success),
      );
      yield* saveHistory(feed, run);
      if (why === undefined) continue;
      if (why === null) {
        failures = 0;
        yield* setState(run, { status: "waiting", error: null });
        yield* Effect.sleep(`${feed.everyMinutes ?? 1} minutes`);
        continue;
      }
      const lived = (yield* Clock.currentTimeMillis) - startedAt;
      const worked = lived >= LIMITS.settledSeconds * 1000 && run.taken > before;
      failures = worked ? 1 : failures + 1;
      yield* setState(run, { status: "reconnecting", error: why });
      yield* Effect.sleep(`${restartSeconds(failures)} seconds`);
    }
  });

  /**
   * One at a time per feed, and to the end even when whoever asked is gone. What it starts or stops
   * is the feed as saved by then, which is why it reads the feed itself.
   */
  const inTurn = Effect.fn("BoardFeeds.inTurn")(function* <A, E>(
    target: Target,
    use: (run: Running, feed: BoardFeed | undefined) => Effect.Effect<A, E>,
  ) {
    const run = yield* runOf(target);
    return yield* run.turns.withPermit(
      Effect.gen(function* () {
        return yield* use(run, yield* feedOf(target));
      }),
    );
  }, Effect.uninterruptible);

  const start = Effect.fn("BoardFeeds.start")(function* (
    run: Running,
    feed: BoardFeed | undefined,
  ) {
    if (run.fiber !== null || feed === undefined || feed.paused) return;
    run.fiber = yield* keepRunning(feed, run).pipe(
      Effect.interruptible,
      Effect.catchCause((cause) => Effect.logWarning("A feed stopped", { cause })),
      Effect.forkIn(scope),
    );
  });
  /** Ends its processes before it answers. */
  const stop = Effect.fn("BoardFeeds.stop")(function* (run: Running, target: Target) {
    if (run.fiber !== null) yield* Fiber.interrupt(run.fiber);
    run.fiber = null;
    yield* saveHistory(target, run);
    yield* setState(run, IDLE);
  });
  const isWatched = (run: Running, feed: BoardFeed) => run.viewers > 0 || feed.keep;

  /** Counts a viewer for as long as the scope lasts. The last one to leave is waited for a while. */
  const viewer = Effect.fn("BoardFeeds.viewer")(function* (target: Target) {
    const run = yield* runOf(target);
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        run.viewers += 1;
      }),
      () =>
        Effect.sync(() => {
          run.viewers -= 1;
        }).pipe(
          Effect.andThen(
            Effect.sleep(`${LIMITS.lingerSeconds} seconds`).pipe(
              Effect.andThen(
                inTurn(target, (_, feed) =>
                  run.fiber !== null && !(feed && isWatched(run, feed))
                    ? stop(run, target)
                    : Effect.void,
                ),
              ),
              Effect.ignore,
              Effect.interruptible,
              Effect.forkIn(scope),
            ),
          ),
        ),
    );
    yield* inTurn(target, start).pipe(cannotSave);
    return run;
  });

  const known = Effect.fn("BoardFeeds.known")(function* (target: Target) {
    return (yield* feedOf(target)) ?? (yield* fail(`There is no feed "${target.name}".`));
  });

  const subscribe: BoardFeedService["Service"]["subscribe"] = ({ threadId, name, piece, idle }) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const { feeds } = yield* pieces.get({ threadId, name: piece });
        if (!feeds.includes(name))
          return yield* fail(`This piece may not hear "${name}": its bot did not name it.`);
        const target = { threadId, name };
        const run = yield* idle ? runOf(target) : viewer(target);
        const news = yield* PubSub.subscribe(run.news);
        const storeNews = yield* PubSub.subscribe(store.changes);
        let had: { era: number; taken: number; state: BoardFeedState } | null = null;
        let shown: BoardFeed | null | undefined;
        /** What this viewer lacks by now, or null when that is nothing. */
        const lacks = Effect.gen(function* () {
          const feed = (yield* feedOf(target)) ?? null;
          const state = stateOf(feed ?? undefined, run);
          const { era, taken, samples } = run;
          const fresh = had?.era === era ? taken - had.taken : Infinity;
          const whole = fresh > samples.length;
          if (had !== null && feed === shown && fresh === 0 && same(state, had.state)) return null;
          const update: BoardFeedUpdate = {
            ...(feed === shown ? {} : { feed }),
            whole,
            state,
            samples: whole ? [...samples] : samples.slice(samples.length - fresh),
            kept: samples.length,
          };
          had = { era, taken, state };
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
        ).pipe(Stream.filter((update) => update !== null));
      }),
    );

  const viewOf = Effect.fn("BoardFeeds.viewOf")(function* (feed: BoardFeed) {
    const run = yield* runOf(feed);
    return {
      feed,
      state: stateOf(feed, run),
      samples: [...run.samples],
      errors: run.errors,
    } satisfies FeedView;
  });

  const list: BoardFeedService["Service"]["list"] = Effect.fn("BoardFeeds.list")(function* (
    threadId,
  ) {
    return yield* Effect.forEach(store.ofThread(yield* store.load, threadId), viewOf);
  }, cannotSave);

  const peek: BoardFeedService["Service"]["peek"] = Effect.fn("BoardFeeds.peek")(function* (
    target,
  ) {
    const run = yield* viewer(yield* known(target));
    const deadline = (yield* Clock.currentTimeMillis) + LIMITS.peekSeconds * 1000;
    const isEarly = Effect.gen(function* () {
      const { status } = stateOf(yield* known(target), run);
      return (
        (status === "idle" || status === "starting") && (yield* Clock.currentTimeMillis) < deadline
      );
    });
    while (yield* isEarly) yield* Effect.sleep("200 millis");
    // A moment more, so several values, or one of each device, are in.
    if (run.state.status === "live") yield* Effect.sleep("1 second");
    return yield* viewOf(yield* known(target));
  }, Effect.scoped);

  const write: BoardFeedService["Service"]["write"] = Effect.fn("BoardFeeds.write")(function* (
    threadId,
    { name, script, everyMinutes, history, keep },
  ) {
    const target = { threadId, name };
    if (script !== undefined && redactCredentials(script) !== script)
      return yield* fail(
        "The script holds what looks like a credential. Have it read one where it is stored, and never print it.",
      );
    if (script !== undefined && HIDES_ERRORS.test(script))
      return yield* fail(
        "The script throws its errors away (2>/dev/null). Leave them: you get them back, and your section shows them when no values come.",
      );
    const standing = yield* standingOf(threadId);
    if (Result.isFailure(standing)) return yield* fail(standing.failure);
    const now = DateTime.formatIso(yield* DateTime.now);
    yield* inTurn(target, (run, before) =>
      Effect.gen(function* () {
        const next = script ?? before?.script;
        if (!next?.trim()) return yield* fail(`"${name}" is new, so pass its script.`);
        const all = yield* store.load;
        if (before === undefined && store.ofThread(all, threadId).length >= LIMITS.perBot)
          return yield* fail(`A bot has at most ${LIMITS.perBot} feeds. Remove or reuse one.`);
        const feed: BoardFeed = {
          threadId,
          name,
          script: next,
          // How often it runs is part of what the script is, so another one starts from the default.
          everyMinutes: everyMinutes === undefined ? (before?.everyMinutes ?? null) : everyMinutes,
          keep: keep ?? before?.keep ?? false,
          history: history ?? before?.history ?? LIMITS.history,
          paused: before?.paused ?? false,
          createdAt: before?.createdAt ?? now,
          writtenAt: now,
        };
        yield* store.change(target, () => feed).pipe(cannotSave);
        yield* stop(run, target);
        // What another script printed may not fit what this one does.
        if (before?.script !== feed.script) yield* forget(run, target);
        if (isWatched(run, feed)) yield* start(run, feed);
      }),
    );
    return yield* peek(target);
  });

  /** Starts its history over. */
  const forget = Effect.fn("BoardFeeds.forget")(function* (run: Running, target: Target) {
    Object.assign(run, { samples: [], sizes: [], bytes: 0, taken: 0, era: run.era + 1 });
    run.unsaved = false;
    yield* fs.remove(fileOf(target, HISTORY), { force: true }).pipe(Effect.ignore);
    yield* setState(run, {});
  });

  const control: BoardFeedService["Service"]["control"] = Effect.fn("BoardFeeds.control")(
    function* ({ action, ...target }) {
      yield* known(target);
      yield* inTurn(target, (run, feed) =>
        Effect.gen(function* () {
          if (feed === undefined) return;
          // Saved first, so nothing that starts feeds finds it as it was.
          if (action === "remove") {
            const saved = yield* Effect.exit(store.change(target, () => null).pipe(cannotSave));
            // Even when that failed: what the person ended must not go on.
            yield* stop(run, target);
            yield* forget(run, target);
            return yield* saved;
          }
          const next = { ...feed, paused: action === "pause" };
          const saved = yield* Effect.exit(store.change(target, () => next).pipe(cannotSave));
          yield* stop(run, target);
          if (isWatched(run, next)) yield* start(run, next);
          return yield* saved;
        }),
      );
    },
  );

  /** Whether a piece of the bot's card names the feed; without one there is nothing to run it for. */
  const isShown = Effect.fn("BoardFeeds.isShown")(function* (feed: BoardFeed) {
    const card = yield* pieces.list(feed.threadId).pipe(Effect.orElseSucceed(() => []));
    return card.some((piece) => !piece.paused && piece.feeds.includes(feed.name));
  });

  /** Those that run for their history start with the server, and stop with the card that shows them. */
  const tend = Effect.gen(function* () {
    for (const { keep, ...target } of (yield* store.load).values()) {
      if (!keep) continue;
      yield* inTurn(target, (run, feed) =>
        Effect.gen(function* () {
          if (feed === undefined || run.viewers > 0) return;
          if (yield* isShown(feed)) return yield* start(run, feed);
          if (run.fiber !== null) yield* stop(run, target);
        }),
      );
    }
  }).pipe(Effect.catchCause((cause) => Effect.logWarning("Feeds could not be checked", { cause })));

  /** What deleted bots' feeds printed, and scripts a crash left behind. */
  const dropFiles = Effect.gen(function* () {
    const kept = new Set([...(yield* store.load).values()].map((feed) => fileOf(feed, HISTORY)));
    for (const name of yield* fs.readDirectory(store.directory)) {
      const file = path.join(store.directory, name);
      const isOld = name.endsWith(`.${HISTORY}`) ? !kept.has(file) : name.includes(`.${SCRIPT}`);
      if (isOld) yield* fs.remove(file, { force: true });
    }
  }).pipe(Effect.ignore);

  yield* store.dropOrphans.pipe(
    Effect.andThen(dropFiles),
    Effect.andThen(Effect.forever(tend.pipe(Effect.andThen(Effect.sleep(CHECK))))),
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

const HIDES_ERRORS = /(?:2|&)>+\s*\/dev\/null/;
const HISTORY = "history";
const SCRIPT = "script";
const encodeText = Schema.encodeSync(Schema.fromJsonString(Schema.String));
const encodeAny = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const same = Schema.toEquivalence(BoardFeedState);
const BUSY: ReadonlySet<BoardFeedState["status"]> = new Set([
  "starting",
  "live",
  "quiet",
  "waiting",
  "reconnecting",
]);

export const layer = Layer.effect(BoardFeedService, make);
