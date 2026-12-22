import {
  BOARD_WIDGET_LIMITS,
  BoardWidget,
  type BoardWidgetControlInput,
  BoardWidgetError,
  type BoardWidgetInput,
  type BoardWidgetsUpdate,
  type ThreadId,
} from "@t3tools/contracts";
import {
  boardWidgetId as idOf,
  sameJson as same,
  widgetsUpdate,
} from "@t3tools/shared/fork/boardWidgetUpdates";
import { isBotGroup } from "@t3tools/shared/fork/threadBots";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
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

import * as ServerConfig from "../config.ts";
import { redactCredentials } from "../feedback/scrubFeedback.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import { makeRunThreadCommand } from "./threadCommand.ts";

const LIMITS = BOARD_WIDGET_LIMITS;
const TICK = "1 second";
/** A run that changed nothing is saved this often, so a restart loses at most this much of its age. */
const SAVE_UNCHANGED_MS = 60_000;
const ERROR_CHARS = 600;
const CREDENTIAL_IN_TEXT =
  "It holds what looks like a credential. Read it where it is stored when the script runs, and never print it.";

const Saved = Schema.fromJsonString(Schema.Struct({ widgets: Schema.Array(BoardWidget) }));
const decodeSaved = Schema.decodeUnknownOption(Saved);
const encodeSaved = Schema.encodeSync(Saved);
const parseJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

/** The wait before the next run: as asked while it works, longer each time it fails in a row. */
export const nextRunDelaySeconds = (everySeconds: number, failures: number) =>
  Math.min(
    Math.max(everySeconds, LIMITS.maxBackoffSeconds),
    everySeconds * 2 ** Math.min(16, failures),
  );

/** The live pieces of bots' cards. Their scripts run only while someone has a Board open. */
export class BoardWidgetService extends Context.Service<
  BoardWidgetService,
  {
    readonly list: (
      threadId: ThreadId,
    ) => Effect.Effect<ReadonlyArray<BoardWidget>, BoardWidgetError>;
    /** Adds or changes one widget of `threadId`, after a run of its script that works. */
    readonly set: (
      threadId: ThreadId,
      input: BoardWidgetInput & { readonly key: string },
    ) => Effect.Effect<BoardWidget, BoardWidgetError>;
    readonly control: (input: BoardWidgetControlInput) => Effect.Effect<void, BoardWidgetError>;
    /** Everything, then what changes. Holding it open is what keeps scripts running. */
    readonly subscribe: () => Stream.Stream<BoardWidgetsUpdate, BoardWidgetError>;
  }
>()("t3/fork/boardWidgets/BoardWidgetService") {}

const fail = (message: string, cause?: unknown) =>
  new BoardWidgetError({ message, ...(cause === undefined ? {} : { cause }) });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const processRunner = yield* Effect.serviceOption(ProcessRunner.ProcessRunner);
  const scope = yield* Effect.scope;
  // Only the news that something changed: each subscriber works out what it lacks.
  const changes = yield* PubSub.sliding<void>(1);
  const runs = yield* Semaphore.make(LIMITS.atOnce);
  const writes = yield* Semaphore.make(1);

  const getThread = (threadId: ThreadId) =>
    projections.getThreadShell(threadId).pipe(Effect.orElseSucceed(() => null));
  const runCommand = makeRunThreadCommand({ sql, processRunner, getThread });

  // One file per bot, beside its notes. The files are small and the map is what everything reads.
  const directory = path.join(stateDir, "board-widgets");
  const fileOf = (threadId: ThreadId) =>
    path.join(directory, `${encodeURIComponent(threadId)}.json`);
  let widgets: ReadonlyMap<string, BoardWidget> | null = null;
  /** When each script runs next, how often it failed in a row, and whether it runs now. */
  const schedule = new Map<string, { at: number; failures: number; running: boolean }>();
  const savedAt = new Map<ThreadId, number>();

  const load = writes.withPermit(
    Effect.gen(function* () {
      if (widgets !== null) return widgets;
      const names = yield* fs.readDirectory(directory).pipe(Effect.orElseSucceed(() => []));
      const loaded = new Map<string, BoardWidget>();
      for (const name of names) {
        if (!name.endsWith(".json")) continue;
        const saved = yield* fs.readFileString(path.join(directory, name)).pipe(
          Effect.map(decodeSaved),
          Effect.orElseSucceed(() => Option.none()),
        );
        if (Option.isNone(saved)) {
          yield* Effect.logWarning("A bot's saved widgets could not be read", { name });
          continue;
        }
        for (const widget of saved.value.widgets) loaded.set(idOf(widget), widget);
      }
      widgets = loaded;
      return loaded;
    }),
  );
  const ofThread = (all: ReadonlyMap<string, BoardWidget>, threadId: ThreadId) =>
    [...all.values()]
      .filter((widget) => widget.threadId === threadId)
      .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));

  const save = Effect.fn("BoardWidgets.save")(function* (threadId: ThreadId) {
    const file = fileOf(threadId);
    const mine = ofThread(widgets ?? new Map(), threadId);
    savedAt.set(threadId, yield* Clock.currentTimeMillis);
    if (mine.length === 0) return yield* fs.remove(file, { force: true });
    yield* fs.makeDirectory(directory, { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    // Scripts and data are for this user alone, like the database beside them.
    yield* fs.writeFileString(temporary, encodeSaved({ widgets: mine }), { mode: 0o600 });
    yield* fs.rename(temporary, file);
  });
  /** Changes the map at once, then the file. `next` gets the widget as it is by then. */
  const change = Effect.fn("BoardWidgets.change")(function* (
    widget: Pick<BoardWidget, "threadId" | "key">,
    next: (current: BoardWidget | undefined) => BoardWidget | null | undefined,
    options?: { readonly quiet?: boolean },
  ) {
    yield* load;
    const id = idOf(widget);
    const before = widgets!.get(id);
    const after = next(before);
    if (after === before || after === undefined) return before;
    const copy = new Map(widgets);
    if (after === null) copy.delete(id);
    else copy.set(id, after);
    widgets = copy;
    yield* PubSub.publish(changes, undefined);
    const nowMs = yield* Clock.currentTimeMillis;
    if (options?.quiet && nowMs - (savedAt.get(widget.threadId) ?? 0) < SAVE_UNCHANGED_MS)
      return after;
    yield* writes
      .withPermit(save(widget.threadId))
      .pipe(Effect.mapError((cause) => fail("Could not save the widget.", cause)));
    return after;
  }, Effect.uninterruptible);

  /** One run: the JSON it printed, or why it did not count. Credentials never leave it. */
  const runScript = (threadId: ThreadId, script: string) =>
    runCommand(threadId, script, LIMITS).pipe(
      Effect.map((ran): Result.Result<unknown, string> => {
        if (Result.isFailure(ran))
          return Result.fail(redactCredentials(ran.failure.message).slice(0, ERROR_CHARS));
        const printed = redactCredentials(ran.success);
        const parsed = parseJson(printed);
        return Result.isSuccess(parsed)
          ? Result.succeed(parsed.success)
          : Result.fail(
              `It must print JSON and nothing else. It printed: ${printed.slice(0, 200) || "(nothing)"}`,
            );
      }),
    );

  const runDue = Effect.fn("BoardWidgets.runDue")(function* (due: BoardWidget) {
    const id = idOf(due);
    const entry = schedule.get(id) ?? { at: 0, failures: 0, running: false };
    const thread = yield* projections.getThreadShell(due.threadId);
    if (thread === null) {
      yield* change(due, () => null);
      schedule.delete(id);
      return;
    }
    const now = yield* Clock.currentTimeMillis;
    // An archived bot, or a thread that stopped being one, keeps its widgets but runs nothing.
    const stopped =
      !isBotGroup(thread.group) ||
      thread.archivedAt !== null ||
      thread.settledOverride === "settled";
    if (stopped || due.script === null) {
      schedule.set(id, { ...entry, at: now + due.everySeconds * 1000, running: false });
      return;
    }
    const result = yield* runScript(due.threadId, due.script);
    const at = yield* Clock.currentTimeMillis;
    const failures = Result.isSuccess(result) ? 0 : entry.failures + 1;
    schedule.set(id, {
      at: at + nextRunDelaySeconds(due.everySeconds, failures) * 1000,
      failures,
      running: false,
    });
    const checkedAt = DateTime.formatIso(DateTime.makeUnsafe(at));
    const unchanged = Result.isSuccess(result)
      ? due.error === null && same(result.success, due.data)
      : due.error === result.failure;
    yield* change(
      due,
      (current) =>
        // An edit, pause or removal while it ran wins over its result.
        current === undefined || current.script !== due.script || current.paused
          ? undefined
          : Result.isSuccess(result)
            ? {
                ...current,
                data: same(result.success, current.data) ? current.data : result.success,
                checkedAt,
                error: null,
              }
            : current.error === result.failure
              ? undefined
              : { ...current, error: result.failure },
      { quiet: unchanged },
    );
  });

  const tick = Effect.gen(function* () {
    const all = yield* load;
    const now = yield* Clock.currentTimeMillis;
    for (const widget of all.values()) {
      if (widget.script === null || widget.paused) continue;
      const id = idOf(widget);
      const entry = schedule.get(id) ?? {
        // A script that worked less than its interval ago is not run again just for a restart.
        at:
          widget.checkedAt === null ? 0 : Date.parse(widget.checkedAt) + widget.everySeconds * 1000,
        failures: 0,
        running: false,
      };
      if (entry.running || entry.at > now) {
        schedule.set(id, entry);
        continue;
      }
      schedule.set(id, { ...entry, running: true });
      // Not awaited: a slow script must not hold up the others.
      yield* runs.withPermit(runDue(widget)).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("A widget's script could not run", { key: widget.key, cause }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            const left = schedule.get(id);
            if (left?.running)
              schedule.set(id, { ...left, at: now + widget.everySeconds * 1000, running: false });
          }),
        ),
        Effect.forkIn(scope),
      );
    }
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("Board widgets could not be checked", cause)),
  );

  let watching = 0;
  let ticking = false;
  const loop: Effect.Effect<void> = Effect.suspend(() => {
    if (watching === 0) {
      ticking = false;
      return Effect.void;
    }
    return tick.pipe(Effect.andThen(Effect.sleep(TICK)), Effect.andThen(loop));
  });
  const watch = Effect.acquireRelease(
    Effect.suspend(() => {
      watching++;
      if (ticking) return Effect.void;
      ticking = true;
      return loop.pipe(Effect.forkIn(scope), Effect.asVoid);
    }),
    () =>
      Effect.sync(() => {
        watching--;
      }),
  );

  const subscribe: BoardWidgetService["Service"]["subscribe"] = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribed before the first read, so a change between the two is not lost.
        const news = yield* PubSub.subscribe(changes);
        yield* load;
        yield* watch;
        let sent: ReadonlyMap<string, BoardWidget> | null = null;
        const lacks = Effect.sync(() => {
          const current = widgets!;
          const update = { whole: sent === null, ...widgetsUpdate(sent ?? new Map(), current) };
          sent = current;
          return update;
        });
        return Stream.concat(
          Stream.fromEffect(lacks),
          Stream.fromSubscription(news).pipe(
            Stream.mapEffect(() => lacks),
            Stream.filter(
              ({ added, changed, removed }) =>
                added.length > 0 || changed.length > 0 || removed.length > 0,
            ),
          ),
        );
      }),
    );

  const list: BoardWidgetService["Service"]["list"] = (threadId) =>
    load.pipe(Effect.map((all) => ofThread(all, threadId)));

  const set: BoardWidgetService["Service"]["set"] = Effect.fn("BoardWidgets.set")(function* (
    threadId,
    { key, view, script, everySeconds },
  ) {
    const all = yield* load;
    const before = all.get(idOf({ threadId, key }));
    if (before === undefined) {
      if (!view?.trim()) return yield* fail(`"${key}" is new, so pass its view.`);
      if (ofThread(all, threadId).length >= LIMITS.perBot)
        return yield* fail(`A bot has at most ${LIMITS.perBot} widgets. Remove or reuse one.`);
    }
    for (const text of [view, script])
      if (text !== undefined && redactCredentials(text) !== text)
        return yield* fail(CREDENTIAL_IN_TEXT);
    const nextScript = script === undefined ? (before?.script ?? null) : script.trim() || null;
    const now = DateTime.formatIso(yield* DateTime.now);
    const ran =
      nextScript === null || (before?.script === nextScript && before.error === null)
        ? null
        : yield* runs.withPermit(runScript(threadId, nextScript));
    if (ran !== null && Result.isFailure(ran))
      return yield* fail(`The script did not work, so nothing was saved. ${ran.failure}`);
    const saved = yield* change({ threadId, key }, (current) => ({
      threadId,
      key,
      view: view ?? current?.view ?? "",
      script: nextScript,
      everySeconds: everySeconds ?? current?.everySeconds ?? LIMITS.defaultSeconds,
      paused: current?.paused ?? false,
      ...(nextScript === null
        ? { data: null, checkedAt: null, error: null }
        : ran === null
          ? {
              data: current?.data ?? null,
              checkedAt: current?.checkedAt ?? null,
              error: current?.error ?? null,
            }
          : { data: ran.success, checkedAt: now, error: null }),
      createdAt: current?.createdAt ?? now,
    }));
    // Due an interval from this run, with no failures held against it.
    schedule.delete(idOf({ threadId, key }));
    return saved!;
  });

  const control: BoardWidgetService["Service"]["control"] = Effect.fn("BoardWidgets.control")(
    function* ({ action, ...target }) {
      const all = yield* load;
      if (!all.has(idOf(target))) return yield* fail(`There is no widget "${target.key}".`);
      if (action === "remove") {
        yield* change(target, () => null);
        schedule.delete(idOf(target));
        return;
      }
      if (action !== "refresh")
        yield* change(target, (current) =>
          current === undefined ? undefined : { ...current, paused: action === "pause" },
        );
      const entry = schedule.get(idOf(target));
      if (action !== "pause" && !entry?.running)
        schedule.set(idOf(target), { at: 0, failures: entry?.failures ?? 0, running: false });
    },
  );

  return BoardWidgetService.of({ list, set, control, subscribe });
});

export const layer = Layer.effect(BoardWidgetService, make);
