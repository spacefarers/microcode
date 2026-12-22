import {
  BOARD_PIECE_LIMITS,
  type BoardCardInput,
  type BoardCommand,
  type BoardCommandResult,
  BoardPiece,
  type BoardPieceControlInput,
  BoardPieceError,
  type BoardPieceSaveInput,
  type BoardPiecesUpdate,
  type ThreadId,
} from "@t3tools/contracts";
import {
  boardPieceId as idOf,
  piecesUpdate,
  sameJson as same,
} from "@t3tools/shared/fork/boardPieceUpdates";
import { type CardLine, cardLines } from "@t3tools/shared/fork/cardLines";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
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
import { makeAgentShellEnvironment } from "./agentShellEnvironment.ts";
import { hasBoardCard } from "./bots.ts";
import { codeProblem, editCode, namesCommand } from "./pieceCode.ts";
import { type CommandOutput, makeRunThreadCommand } from "./threadCommand.ts";

const LIMITS = BOARD_PIECE_LIMITS;
const TICK = "1 second";
/** A run that changed nothing is saved this often, so a restart loses at most this much of its age. */
const SAVE_UNCHANGED_MS = 60_000;
const ERROR_CHARS = 600;
const CREDENTIAL_IN_TEXT =
  "It holds what looks like a credential. Have a command read it where it is stored, and never print it.";
const TOO_MANY = `A card has at most ${LIMITS.perBot} pieces. Remove or reuse one.`;
const CHANGED_MEANWHILE = "The piece was changed or removed meanwhile, so nothing was saved.";

const SavedFile = Schema.fromJsonString(Schema.Struct({ pieces: Schema.Array(Schema.Unknown) }));
const decodeFile = Schema.decodeUnknownOption(SavedFile);
const decodePiece = Schema.decodeUnknownOption(BoardPiece);
const encodeFile = Schema.encodeSync(
  Schema.fromJsonString(Schema.Struct({ pieces: Schema.Array(BoardPiece) })),
);
const encodeJson = Schema.encodeUnknownSync(Schema.fromJsonString(Schema.Unknown));
const parseJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

/** No data worth drawing nests this deep, and what does could exhaust the stack. */
const DEEPEST = 100;
const TOO_DEEP = "It is nested too deeply.";

/** The same JSON with its texts cleaned, or why it cannot be used. */
export function cleanJson(
  value: unknown,
  clean: (text: string) => string = redactCredentials,
): Result.Result<unknown, string> {
  const walk = (at: unknown, depth: number): unknown => {
    if (depth > DEEPEST) throw new RangeError(TOO_DEEP);
    if (typeof at === "string") return clean(at);
    if (typeof at === "number") {
      const cleaned = clean(String(at));
      return cleaned === String(at) ? at : cleaned;
    }
    if (Array.isArray(at)) return at.map((entry) => walk(entry, depth + 1));
    if (!Predicate.isObject(at)) return at;
    return Object.fromEntries(
      Object.entries(at).map(([key, entry]) => [clean(key), walk(entry, depth + 1)]),
    );
  };
  return Result.try({ try: () => walk(value, 0), catch: () => TOO_DEEP });
}

/**
 * What a command printed: JSON when it is, else its text. Nothing counts as a failure; an empty
 * list does not, since that can be the answer.
 */
export function readOutput({ text, clean }: CommandOutput): Result.Result<unknown, string> {
  const parsed = parseJson(text);
  const value = Result.isSuccess(parsed) ? parsed.success : text;
  const blank =
    value === "" ||
    value === null ||
    (Predicate.isObject(value) && !Array.isArray(value) && Object.keys(value).length === 0);
  if (blank) return Result.fail(`It printed ${text || "nothing"}, so there is no data to show.`);
  // Parsed first: escapes in the text could hide a credential, and a cut could break the JSON.
  return cleanJson(value, (part) => redactCredentials(clean(part)));
}

/** The wait before the next run: as asked while it works, longer each time it fails in a row. */
export const nextRunDelaySeconds = (everySeconds: number, failures: number) =>
  Math.min(
    Math.max(everySeconds, LIMITS.maxBackoffSeconds),
    everySeconds * 2 ** Math.min(16, failures),
  );

/** The code on bots' cards. Its commands run only while someone has a Board open. */
export class BoardPieceService extends Context.Service<
  BoardPieceService,
  {
    readonly list: (
      threadId: ThreadId,
    ) => Effect.Effect<ReadonlyArray<BoardPiece>, BoardPieceError>;
    /** The values its replies put on the card without code. */
    readonly lines: (threadId: ThreadId) => Effect.Effect<ReadonlyArray<CardLine>, BoardPieceError>;
    /** Adds or changes one piece of `threadId`'s card, after a run of each new command that works. */
    readonly write: (
      threadId: ThreadId,
      input: Omit<BoardCardInput, "remove"> & { readonly name: string },
    ) => Effect.Effect<BoardPiece, BoardPieceError>;
    readonly control: (input: BoardPieceControlInput) => Effect.Effect<void, BoardPieceError>;
    /** Keeps what a piece's code asked to, for every device that shows it. */
    readonly save: (input: BoardPieceSaveInput) => Effect.Effect<number, BoardPieceError>;
    /** Everything, then what changes. Holding it open is what keeps commands running. */
    readonly subscribe: () => Stream.Stream<BoardPiecesUpdate, BoardPieceError>;
  }
>()("t3/fork/boardPieces/BoardPieceService") {}

const fail = (message: string, cause?: unknown) =>
  new BoardPieceError({ message, ...(cause === undefined ? {} : { cause }) });

type Pieces = ReadonlyMap<string, BoardPiece>;
const ofThread = (all: Pieces, threadId: ThreadId) =>
  [...all.values()]
    .filter((piece) => piece.threadId === threadId)
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
const runIdOf = (pieceId: string, command: Pick<BoardCommand, "name">) =>
  `${pieceId}\n${command.name}`;
const commandNamed = (piece: BoardPiece | undefined, name: string) =>
  piece?.commands.find((command) => command.name === name);

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const settings = yield* ServerSettings.ServerSettingsService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const processRunner = yield* Effect.serviceOption(ProcessRunner.ProcessRunner);
  const scope = yield* Effect.scope;
  // Only the news that something changed: each subscriber works out what it lacks.
  const changes = yield* PubSub.sliding<void>(1);
  const writes = yield* Semaphore.make(1);
  const shellEnvironment = makeAgentShellEnvironment({
    settings,
    path,
    forges: yield* AgentSourceControlEnvironment.AgentSourceControlEnvironment,
    secrets: yield* SecretResolver.SecretResolver,
  });
  const getThread = (threadId: ThreadId) =>
    projections.getThreadShell(threadId).pipe(Effect.orElseSucceed(() => null));
  const runCommand = makeRunThreadCommand({
    sql,
    processRunner,
    getThread,
    maxRuntimeMode: settings.managedPolicy?.limits?.maxRuntimeMode,
    environmentOf: (cwd, threadId) =>
      getThread(threadId).pipe(
        Effect.flatMap((thread) =>
          thread === null
            ? Effect.fail("The thread is gone.")
            : shellEnvironment(cwd, thread.modelSelection.instanceId),
        ),
      ),
  });

  // One file per bot, beside its notes. The files are small and the map is what everything reads.
  const directory = path.join(stateDir, "board-pieces");
  const fileOf = (threadId: ThreadId) =>
    path.join(directory, `${encodeURIComponent(threadId)}.json`);
  let pieces: Pieces | null = null;
  const savedAt = new Map<ThreadId, number>();

  const load = writes.withPermit(
    Effect.gen(function* () {
      if (pieces !== null) return pieces;
      const names = yield* fs.readDirectory(directory).pipe(Effect.orElseSucceed(() => []));
      const loaded = new Map<string, BoardPiece>();
      for (const name of names) {
        if (!name.endsWith(".json")) continue;
        const file = path.join(directory, name);
        const saved = yield* fs.readFileString(file).pipe(
          Effect.map(decodeFile),
          Effect.orElseSucceed(() => Option.none()),
        );
        const read = Option.match(saved, {
          onNone: () => [],
          onSome: (content) => content.pieces.map((piece) => decodePiece(piece)),
        });
        if (Option.isNone(saved) || read.some(Option.isNone)) {
          // The next save writes over the file, so what this version cannot read is kept beside it.
          yield* Effect.logWarning("Some of a bot's card could not be read", { name });
          yield* fs.copyFile(file, `${file}.unreadable`).pipe(Effect.ignore);
        }
        for (const piece of read)
          if (Option.isSome(piece)) loaded.set(idOf(piece.value), piece.value);
      }
      pieces = loaded;
      return loaded;
    }),
  );

  const save = Effect.fn("BoardPieces.saveFile")(function* (threadId: ThreadId) {
    const file = fileOf(threadId);
    const mine = ofThread(pieces ?? new Map(), threadId);
    savedAt.set(threadId, yield* Clock.currentTimeMillis);
    if (mine.length === 0) return yield* fs.remove(file, { force: true });
    yield* fs.makeDirectory(directory, { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    // Commands and data are for this user alone, like the database beside them.
    yield* fs.writeFileString(temporary, encodeFile({ pieces: mine }), { mode: 0o600 });
    yield* fs.rename(temporary, file);
  });

  /**
   * Changes the map at once, then the file. `next` sees the piece as it is by then, and answers
   * null to remove it or undefined to leave it.
   */
  const change = Effect.fn("BoardPieces.change")(function* (
    target: Pick<BoardPiece, "threadId" | "name">,
    next: (current: BoardPiece | undefined, all: Pieces) => BoardPiece | null | undefined,
    options?: { readonly quiet?: boolean },
  ) {
    const all = pieces ?? (yield* load);
    const id = idOf(target);
    const after = next(all.get(id), all);
    if (after === undefined) return;
    const copy = new Map(all);
    if (after === null) copy.delete(id);
    else copy.set(id, after);
    pieces = copy;
    yield* PubSub.publish(changes, undefined);
    const nowMs = yield* Clock.currentTimeMillis;
    if (options?.quiet && nowMs - (savedAt.get(target.threadId) ?? 0) < SAVE_UNCHANGED_MS) return;
    yield* writes
      .withPermit(save(target.threadId))
      .pipe(Effect.mapError((cause) => fail("Could not save the card.", cause)));
  }, Effect.uninterruptible);

  let watching = 0;
  /** When each command runs next, and how often it failed in a row. */
  const schedule = new Map<string, { readonly at: number; readonly failures: number }>();
  /** Commands the clock started that have not ended. */
  const running = new Set<string>();
  const slots = yield* Semaphore.make(LIMITS.atOnce);
  const locks = new Map<string, Semaphore.Semaphore>();
  /** A command never runs beside itself, whether the clock or the bot started it. */
  const alone = (runId: string) => {
    const lock = locks.get(runId) ?? Semaphore.makeUnsafe(1);
    locks.set(runId, lock);
    return <A, E, R>(run: Effect.Effect<A, E, R>) => lock.withPermit(slots.withPermit(run));
  };

  /** One run: what it printed, or why it did not count. Credentials never leave it. */
  const runOnce = (threadId: ThreadId, run: string) =>
    runCommand(threadId, run, LIMITS).pipe(
      Effect.map((ran): Result.Result<unknown, string> => {
        const read = Result.isFailure(ran)
          ? Result.fail(redactCredentials(ran.failure.message))
          : readOutput(ran.success);
        return Result.mapError(read, (message) => message.slice(0, ERROR_CHARS));
      }),
    );

  const later = (runId: string, everySeconds: number, failures: number) =>
    Clock.currentTimeMillis.pipe(
      Effect.map((now) => {
        schedule.set(runId, {
          at: now + nextRunDelaySeconds(everySeconds, failures) * 1000,
          failures,
        });
      }),
    );

  /** The command, when it should run now. One that just worked waits, restart or not. */
  const dueNow = (pieceId: string, name: string) =>
    Clock.currentTimeMillis.pipe(
      Effect.map((now) => {
        const piece = pieces?.get(pieceId);
        const command = commandNamed(piece, name);
        if (watching === 0 || !piece || !command || piece.paused) return null;
        const checkedAt = piece.results[name]?.checkedAt ?? null;
        const at =
          schedule.get(runIdOf(pieceId, command))?.at ??
          (checkedAt === null ? 0 : Date.parse(checkedAt) + command.everySeconds * 1000);
        return at <= now ? { piece, command } : null;
      }),
    );

  const runDue = Effect.fn("BoardPieces.runDue")(function* (pieceId: string, name: string) {
    // Anything may have changed while it waited for its turn.
    const due = yield* dueNow(pieceId, name);
    if (due === null) return;
    const { piece, command } = due;
    const runId = runIdOf(pieceId, command);
    const thread = yield* projections.getThreadShell(piece.threadId);
    // An archived bot, or a thread that is no bot's main one now, keeps its card but runs nothing.
    if (
      thread === null ||
      thread.archivedAt !== null ||
      thread.settledOverride === "settled" ||
      !(yield* hasBoardCard(projections, piece.threadId))
    )
      return yield* later(runId, Math.min(command.everySeconds, LIMITS.defaultSeconds), 0);
    const ran = yield* runOnce(piece.threadId, command.run);
    const now = DateTime.formatIso(yield* DateTime.now);
    /** The piece now, unless an edit or removal while it ran made this result old news. */
    const still = (latest: BoardPiece | undefined) =>
      latest?.createdAt === piece.createdAt && commandNamed(latest, name)?.run === command.run
        ? latest
        : undefined;
    const current = still(pieces?.get(pieceId));
    if (current === undefined) return;
    const failures = Result.isSuccess(ran) ? 0 : (schedule.get(runId)?.failures ?? 0) + 1;
    yield* later(runId, commandNamed(current, name)!.everySeconds, failures);
    const known = current.results[name];
    const result: BoardCommandResult = Result.isSuccess(ran)
      ? { data: ran.success, checkedAt: now, error: null }
      : { data: known?.data ?? null, checkedAt: known?.checkedAt ?? null, error: ran.failure };
    if (same(result, known)) return;
    yield* change(
      piece,
      (latest) => {
        const kept = still(latest);
        return kept && !kept.paused
          ? { ...kept, results: { ...kept.results, [name]: result } }
          : undefined;
      },
      { quiet: known?.error === result.error && same(known.data, result.data) },
    );
  });

  const tick = Effect.gen(function* () {
    for (const [pieceId, piece] of yield* load) {
      for (const command of piece.commands) {
        const runId = runIdOf(pieceId, command);
        if (running.has(runId) || (yield* dueNow(pieceId, command.name)) === null) continue;
        running.add(runId);
        // Not awaited: a slow command must not hold up the others.
        yield* alone(runId)(runDue(pieceId, command.name)).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("A command on a card could not run", {
              piece: piece.name,
              cause,
            }).pipe(Effect.andThen(later(runId, command.everySeconds, 0))),
          ),
          Effect.ensuring(Effect.sync(() => running.delete(runId))),
          Effect.forkIn(scope),
        );
      }
    }
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("Board cards could not be checked", cause)),
  );

  /** A deleted bot's pieces go with it, whether they run anything or not. */
  const dropOrphans = Effect.gen(function* () {
    const all = yield* load;
    for (const threadId of new Set([...all.values()].map((piece) => piece.threadId))) {
      if ((yield* projections.getThreadShell(threadId)) !== null) continue;
      for (const piece of ofThread(all, threadId)) yield* change(piece, () => null);
    }
  }).pipe(Effect.catchCause((cause) => Effect.logWarning("Old cards could not be dropped", cause)));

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

  const subscribe: BoardPieceService["Service"]["subscribe"] = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribed before the first read, so a change between the two is not lost.
        const news = yield* PubSub.subscribe(changes);
        yield* load;
        yield* watch;
        let sent: Pieces | null = null;
        const lacks = Effect.sync(() => {
          const current = pieces!;
          const update = { whole: sent === null, ...piecesUpdate(sent ?? new Map(), current) };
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

  const list: BoardPieceService["Service"]["list"] = (threadId) =>
    load.pipe(Effect.map((all) => ofThread(all, threadId)));

  const lines: BoardPieceService["Service"]["lines"] = Effect.fn("BoardPieces.lines")(
    function* (threadId) {
      const names = new Set(ofThread(yield* load, threadId).map((piece) => piece.name));
      const { messages } = yield* projections
        .getThreadRecords(threadId, ["messages"])
        .pipe(Effect.mapError((cause) => fail("Its replies could not be read.", cause)));
      return cardLines(messages, names);
    },
  );

  const write: BoardPieceService["Service"]["write"] = Effect.fn("BoardPieces.write")(function* (
    threadId,
    { name, code: newCode, edits, commands: asked = [] },
  ) {
    const id = idOf({ threadId, name });
    const all = yield* load;
    const before = all.get(id);
    if (before === undefined && ofThread(all, threadId).length >= LIMITS.perBot)
      return yield* fail(TOO_MANY);
    const base = newCode ?? before?.code;
    if (!base?.trim()) return yield* fail(`"${name}" is new, so pass its code.`);
    const edited = editCode(base, edits ?? []);
    if (Result.isFailure(edited)) return yield* fail(edited.failure);
    const code = edited.success;

    const wanted = new Map(before?.commands.map((command) => [command.name, command]));
    for (const { name: called, run, every } of asked) {
      const known = wanted.get(called);
      const text = run?.trim() || known?.run;
      if (text === undefined)
        return yield* fail(`Command "${called}" is new, so pass its \`run\`.`);
      if (!namesCommand(code, called))
        return yield* fail(`The code never uses "${called}": call board.live("${called}", ...).`);
      wanted.set(called, {
        name: called,
        run: text,
        everySeconds: every ?? known?.everySeconds ?? LIMITS.defaultSeconds,
      });
    }
    const commands = [...wanted.values()].filter((command) => namesCommand(code, command.name));
    if (commands.length > LIMITS.commandsPerPiece)
      return yield* fail(`A piece has at most ${LIMITS.commandsPerPiece} commands.`);
    for (const text of [code, ...commands.map((command) => command.run)])
      if (redactCredentials(text) !== text) return yield* fail(CREDENTIAL_IN_TEXT);
    const problem = codeProblem(
      code,
      commands.map((command) => command.name),
    );
    if (problem !== null) return yield* fail(problem);

    const fresh = commands.filter(
      (command) =>
        commandNamed(before, command.name)?.run !== command.run ||
        before?.results[command.name]?.error !== null,
    );
    const ran = yield* Effect.forEach(
      fresh,
      (command) =>
        alone(runIdOf(id, command))(runOnce(threadId, command.run)).pipe(
          Effect.map((result) => ({ command, result })),
        ),
      { concurrency: LIMITS.atOnce },
    );
    const broken = ran.flatMap(({ command, result }) =>
      Result.isFailure(result) ? [`"${command.name}": ${result.failure}`] : [],
    );
    if (broken.length > 0)
      return yield* fail(`A command did not work, so nothing was saved. ${broken.join(" ")}`);
    const now = DateTime.formatIso(yield* DateTime.now);
    const outcome: { saved?: BoardPiece; refused?: string } = {};
    yield* change({ threadId, name }, (current, latest) => {
      // The person or another call may have acted while the commands ran, and they win.
      if (
        current?.createdAt !== before?.createdAt ||
        current?.code !== before?.code ||
        current?.commands !== before?.commands
      ) {
        outcome.refused = CHANGED_MEANWHILE;
        return undefined;
      }
      if (current === undefined && ofThread(latest, threadId).length >= LIMITS.perBot) {
        outcome.refused = TOO_MANY;
        return undefined;
      }
      const results = new Map(
        ran.flatMap(({ command, result }) =>
          Result.isSuccess(result)
            ? [[command.name, { data: result.success, checkedAt: now, error: null }] as const]
            : [],
        ),
      );
      outcome.saved = {
        threadId,
        name,
        code,
        commands,
        results: Object.fromEntries(
          commands.flatMap((command) => {
            const result = results.get(command.name) ?? current?.results[command.name];
            return result === undefined ? [] : [[command.name, result]];
          }),
        ),
        state: current?.state ?? null,
        saves: current?.saves ?? 0,
        paused: current?.paused ?? false,
        createdAt: current?.createdAt ?? now,
        writtenAt: now,
      };
      return outcome.saved;
    });
    if (outcome.saved === undefined) return yield* fail(outcome.refused ?? CHANGED_MEANWHILE);
    // Each command starts over from what just ran, on the times now asked for.
    for (const command of [...(before?.commands ?? []), ...commands])
      schedule.delete(runIdOf(id, command));
    return outcome.saved;
  });

  const control: BoardPieceService["Service"]["control"] = Effect.fn("BoardPieces.control")(
    function* ({ action, ...target }) {
      const id = idOf(target);
      const piece = (yield* load).get(id);
      if (piece === undefined) return yield* fail(`There is no piece "${target.name}".`);
      if (action === "remove") {
        for (const command of piece.commands) schedule.delete(runIdOf(id, command));
        return yield* change(target, () => null);
      }
      if (action !== "refresh")
        yield* change(target, (current) => current && { ...current, paused: action === "pause" });
      if (action === "pause") return;
      for (const command of piece.commands) {
        const runId = runIdOf(id, command);
        schedule.set(runId, { at: 0, failures: schedule.get(runId)?.failures ?? 0 });
      }
    },
  );

  const saveState: BoardPieceService["Service"]["save"] = Effect.fn("BoardPieces.save")(function* ({
    state,
    ...target
  }) {
    if (!(yield* load).has(idOf(target))) return yield* fail(`There is no piece "${target.name}".`);
    const cleaned = cleanJson(state ?? null);
    if (Result.isFailure(cleaned)) return yield* fail(cleaned.failure);
    const kept = cleaned.success;
    if (Buffer.byteLength(encodeJson(kept)) > LIMITS.stateBytes)
      return yield* fail(`A piece can save at most ${LIMITS.stateBytes} bytes.`);
    let saves = 0;
    yield* change(target, (current) => {
      if (current === undefined) return undefined;
      const changed = !same(current.state, kept);
      saves = current.saves + (changed ? 1 : 0);
      return changed ? { ...current, state: kept, saves } : undefined;
    });
    return saves;
  });

  return BoardPieceService.of({ list, lines, write, control, save: saveState, subscribe });
});

export const layer = Layer.effect(BoardPieceService, make);
