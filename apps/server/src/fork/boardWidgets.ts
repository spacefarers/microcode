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
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as PubSub from "effect/PubSub";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { redactCredentials } from "../feedback/scrubFeedback.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AgentSourceControlEnvironment from "../sourceControl/AgentSourceControlEnvironment.ts";
import { hasBoardCard } from "./bots.ts";
import { makeRunThreadCommand } from "./threadCommand.ts";

const LIMITS = BOARD_WIDGET_LIMITS;
const TICK = "1 second";
/** A run that changed nothing is saved this often, so a restart loses at most this much of its age. */
const SAVE_UNCHANGED_MS = 60_000;
const ERROR_CHARS = 600;
const CREDENTIAL_IN_TEXT =
  "It holds what looks like a credential. Read it where it is stored when the script runs, and never print it.";
const TOO_MANY = `A bot has at most ${LIMITS.perBot} widgets. Remove or reuse one.`;
const CHANGED_MEANWHILE = "The widget was removed or changed meanwhile, so nothing was saved.";

const Saved = Schema.fromJsonString(Schema.Struct({ widgets: Schema.Array(BoardWidget) }));
const decodeSaved = Schema.decodeUnknownOption(Saved);
const encodeSaved = Schema.encodeSync(Saved);
const parseJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

/** The same JSON with anything shaped like a credential taken out of its text. */
export function redactJson(value: unknown): unknown {
  if (typeof value === "string") return redactCredentials(value);
  if (Array.isArray(value)) return value.map(redactJson);
  if (!Predicate.isObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [redactCredentials(key), redactJson(entry)]),
  );
}

/** `{}` or `null`: a script's way of saying it got nothing. An empty list can be the answer. */
const isBlank = (value: unknown) =>
  value === null ||
  (Predicate.isObject(value) && !Array.isArray(value) && Object.keys(value).length === 0);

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

type Widgets = ReadonlyMap<string, BoardWidget>;
const ofThread = (all: Widgets, threadId: ThreadId) =>
  [...all.values()]
    .filter((widget) => widget.threadId === threadId)
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const { managedPolicy } = yield* ServerSettings.ServerSettingsService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const forges = yield* AgentSourceControlEnvironment.AgentSourceControlEnvironment;
  const processRunner = yield* Effect.serviceOption(ProcessRunner.ProcessRunner);
  const scope = yield* Effect.scope;
  // Only the news that something changed: each subscriber works out what it lacks.
  const changes = yield* PubSub.sliding<void>(1);
  const writes = yield* Semaphore.make(1);
  const runCommand = makeRunThreadCommand({
    sql,
    processRunner,
    getThread: (threadId) =>
      projections.getThreadShell(threadId).pipe(Effect.orElseSucceed(() => null)),
    maxRuntimeMode: managedPolicy?.limits?.maxRuntimeMode,
    environmentOf: (cwd) =>
      forges.forCheckout(cwd).pipe(Effect.map(Record.map((value) => Redacted.value(value)))),
  });

  // One file per bot, beside its notes. The files are small and the map is what everything reads.
  const directory = path.join(stateDir, "board-widgets");
  const fileOf = (threadId: ThreadId) =>
    path.join(directory, `${encodeURIComponent(threadId)}.json`);
  let widgets: Widgets | null = null;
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

  /**
   * Changes the map at once, then the file. `next` sees the widget as it is by then, and answers
   * null to remove it or undefined to leave it.
   */
  const change = Effect.fn("BoardWidgets.change")(function* (
    target: Pick<BoardWidget, "threadId" | "key">,
    next: (current: BoardWidget | undefined, all: Widgets) => BoardWidget | null | undefined,
    options?: { readonly quiet?: boolean },
  ) {
    const all = widgets ?? (yield* load);
    const id = idOf(target);
    const after = next(all.get(id), all);
    if (after === undefined) return;
    const copy = new Map(all);
    if (after === null) copy.delete(id);
    else copy.set(id, after);
    widgets = copy;
    yield* PubSub.publish(changes, undefined);
    const nowMs = yield* Clock.currentTimeMillis;
    if (options?.quiet && nowMs - (savedAt.get(target.threadId) ?? 0) < SAVE_UNCHANGED_MS) return;
    yield* writes
      .withPermit(save(target.threadId))
      .pipe(Effect.mapError((cause) => fail("Could not save the widget.", cause)));
  }, Effect.uninterruptible);

  let watching = 0;
  /** When each script runs next, and how often it failed in a row. */
  const schedule = new Map<string, { readonly at: number; readonly failures: number }>();
  /** Scripts the clock started that have not ended. */
  const running = new Set<string>();
  const slots = yield* Semaphore.make(LIMITS.atOnce);
  const locks = new Map<string, Semaphore.Semaphore>();
  /** A widget's script never runs beside itself, whether the clock or the bot started it. */
  const alone = (id: string) => {
    const lock = locks.get(id) ?? Semaphore.makeUnsafe(1);
    locks.set(id, lock);
    return <A, E, R>(run: Effect.Effect<A, E, R>) => lock.withPermit(slots.withPermit(run));
  };

  /** One run: the JSON it printed, or why it did not count. Credentials never leave it. */
  const runScript = (threadId: ThreadId, script: string) =>
    runCommand(threadId, script, LIMITS).pipe(
      Effect.map((ran): Result.Result<unknown, string> => {
        if (Result.isFailure(ran))
          return Result.fail(redactCredentials(ran.failure.message).slice(0, ERROR_CHARS));
        const parsed = parseJson(ran.success);
        // Parsed first: escapes in the text could hide a credential, and a cut could break the JSON.
        if (Result.isSuccess(parsed) && !isBlank(parsed.success))
          return Result.succeed(redactJson(parsed.success));
        const printed = redactCredentials(ran.success).slice(0, 200) || "(nothing)";
        return Result.fail(
          `It must print the data as JSON and nothing else, or exit non-zero without it. It printed: ${printed}`,
        );
      }),
    );

  const later = (widget: BoardWidget, failures: number) =>
    Clock.currentTimeMillis.pipe(
      Effect.map((now) => {
        const at = now + nextRunDelaySeconds(widget.everySeconds, failures) * 1000;
        schedule.set(idOf(widget), { at, failures });
      }),
    );

  /** The widget, when its script should run now. A script that just worked waits, restart or not. */
  const dueNow = (id: string) =>
    Clock.currentTimeMillis.pipe(
      Effect.map((now) => {
        const widget = widgets?.get(id);
        if (watching === 0 || !widget || widget.paused || widget.script === null) return null;
        const at =
          schedule.get(id)?.at ??
          (widget.checkedAt === null
            ? 0
            : Date.parse(widget.checkedAt) + widget.everySeconds * 1000);
        return at <= now ? { ...widget, script: widget.script } : null;
      }),
    );

  const runDue = Effect.fn("BoardWidgets.runDue")(function* (id: string) {
    // Anything may have changed while it waited for its turn.
    const due = yield* dueNow(id);
    if (due === null) return;
    const thread = yield* projections.getThreadShell(due.threadId);
    // An archived bot, or a thread that is no bot's main one now, keeps its widgets but runs nothing.
    if (
      thread === null ||
      thread.archivedAt !== null ||
      thread.settledOverride === "settled" ||
      !(yield* hasBoardCard(projections, due.threadId))
    )
      return yield* later(due, 0);
    const result = yield* runScript(due.threadId, due.script);
    const current = widgets?.get(id);
    // An edit or removal while it ran wins over its result, and starts with a clean slate.
    if (current?.script !== due.script || current.createdAt !== due.createdAt) return;
    yield* later(current, Result.isSuccess(result) ? 0 : (schedule.get(id)?.failures ?? 0) + 1);
    if (current.paused) return;
    const next: BoardWidget = Result.isSuccess(result)
      ? {
          ...current,
          data: same(result.success, current.data) ? current.data : result.success,
          checkedAt: DateTime.formatIso(yield* DateTime.now),
          error: null,
        }
      : { ...current, error: result.failure };
    if (same(next, current)) return;
    yield* change(due, (latest) => (latest === current ? next : undefined), {
      quiet: next.data === current.data && next.error === current.error,
    });
  });

  const tick = Effect.gen(function* () {
    for (const [id, widget] of yield* load) {
      if (running.has(id) || (yield* dueNow(id)) === null) continue;
      running.add(id);
      // Not awaited: a slow script must not hold up the others.
      yield* alone(id)(runDue(id)).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("A widget's script could not run", { key: widget.key, cause }).pipe(
            Effect.andThen(later(widget, 0)),
          ),
        ),
        Effect.ensuring(Effect.sync(() => running.delete(id))),
        Effect.forkIn(scope),
      );
    }
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("Board widgets could not be checked", cause)),
  );

  /** A deleted bot's widgets go with it, whether they run anything or not. */
  const dropOrphans = Effect.gen(function* () {
    const all = yield* load;
    for (const threadId of new Set([...all.values()].map((widget) => widget.threadId))) {
      if ((yield* projections.getThreadShell(threadId)) !== null) continue;
      for (const widget of ofThread(all, threadId)) yield* change(widget, () => null);
    }
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("Old widgets could not be dropped", cause)),
  );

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
      return dropOrphans.pipe(Effect.andThen(loop), Effect.forkIn(scope), Effect.asVoid);
    }),
    () => Effect.sync(() => void watching--),
  );

  const subscribe: BoardWidgetService["Service"]["subscribe"] = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribed before the first read, so a change between the two is not lost.
        const news = yield* PubSub.subscribe(changes);
        yield* load;
        yield* watch;
        let sent: Widgets | null = null;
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
    const id = idOf({ threadId, key });
    const all = yield* load;
    const before = all.get(id);
    if (before === undefined) {
      if (!view?.trim()) return yield* fail(`"${key}" is new, so pass its view.`);
      if (ofThread(all, threadId).length >= LIMITS.perBot) return yield* fail(TOO_MANY);
    }
    for (const text of [view, script])
      if (text !== undefined && redactCredentials(text) !== text)
        return yield* fail(CREDENTIAL_IN_TEXT);
    const nextScript = script === undefined ? (before?.script ?? null) : script.trim() || null;
    const ran =
      nextScript === null || (before?.script === nextScript && before.error === null)
        ? null
        : yield* alone(id)(runScript(threadId, nextScript));
    if (ran !== null && Result.isFailure(ran))
      return yield* fail(`The script did not work, so nothing was saved. ${ran.failure}`);
    const now = DateTime.formatIso(yield* DateTime.now);
    const outcome: { saved?: BoardWidget; refused?: string } = {};
    yield* change({ threadId, key }, (current, latest) => {
      // The person or another call may have acted while the script ran, and they win.
      if (
        before !== undefined &&
        (current?.createdAt !== before.createdAt || current.script !== before.script)
      ) {
        outcome.refused = CHANGED_MEANWHILE;
        return undefined;
      }
      if (current === undefined && ofThread(latest, threadId).length >= LIMITS.perBot) {
        outcome.refused = TOO_MANY;
        return undefined;
      }
      const known = nextScript === null ? undefined : current;
      outcome.saved = {
        threadId,
        key,
        view: view ?? current?.view ?? "",
        script: nextScript,
        everySeconds: everySeconds ?? current?.everySeconds ?? LIMITS.defaultSeconds,
        paused: current?.paused ?? false,
        data: ran === null ? (known?.data ?? null) : ran.success,
        checkedAt: ran === null ? (known?.checkedAt ?? null) : now,
        error: ran === null ? (known?.error ?? null) : null,
        createdAt: current?.createdAt ?? now,
      };
      return outcome.saved;
    });
    if (outcome.saved === undefined) return yield* fail(outcome.refused ?? CHANGED_MEANWHILE);
    if (ran === null) schedule.delete(id);
    else yield* later(outcome.saved, 0);
    return outcome.saved;
  });

  const control: BoardWidgetService["Service"]["control"] = Effect.fn("BoardWidgets.control")(
    function* ({ action, ...target }) {
      const id = idOf(target);
      if (!(yield* load).has(id)) return yield* fail(`There is no widget "${target.key}".`);
      if (action === "remove") {
        schedule.delete(id);
        return yield* change(target, () => null);
      }
      if (action !== "refresh")
        yield* change(target, (current) => current && { ...current, paused: action === "pause" });
      if (action !== "pause")
        schedule.set(id, { at: 0, failures: schedule.get(id)?.failures ?? 0 });
    },
  );

  return BoardWidgetService.of({ list, set, control, subscribe });
});

export const layer = Layer.effect(BoardWidgetService, make);
