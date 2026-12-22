import {
  BOARD_PIECE_LIMITS,
  type BoardCardInput,
  BoardPiece,
  type BoardPieceControlInput,
  BoardPieceError,
  type BoardPieceResultInput,
  type BoardPieceSaveInput,
  type BoardPiecesUpdate,
  type BoardResult,
  type ThreadId,
} from "@t3tools/contracts";
import {
  boardPieceId as idOf,
  piecesUpdate,
  sameJson as same,
} from "@t3tools/shared/fork/boardPieceUpdates";
import { type CardLine, cardLines } from "@t3tools/shared/fork/cardLines";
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
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { redactCredentials } from "../feedback/scrubFeedback.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { cleanJson } from "./cleanJson.ts";
import { codeProblem, editCode } from "./pieceCode.ts";

const LIMITS = BOARD_PIECE_LIMITS;
/** News that changed nothing is saved this often, so a restart loses at most this much of its age. */
const SAVE_UNCHANGED_MS = 60_000;
const ERROR_CHARS = 600;
const CREDENTIAL_IN_CODE =
  "The code holds what looks like a credential. Code on a card never has one: get signed-in data with a tool, through board.call.";
const TOO_MANY = `A card has at most ${LIMITS.perBot} pieces. Remove or reuse one.`;

const SavedFile = Schema.fromJsonString(Schema.Struct({ pieces: Schema.Array(Schema.Unknown) }));
const decodeFile = Schema.decodeUnknownOption(SavedFile);
const decodePiece = Schema.decodeUnknownOption(BoardPiece);
const encodeFile = Schema.encodeSync(
  Schema.fromJsonString(Schema.Struct({ pieces: Schema.Array(BoardPiece) })),
);
const encodeJson = Schema.encodeUnknownSync(Schema.fromJsonString(Schema.Unknown));
const bytesOf = (value: unknown) => Buffer.byteLength(encodeJson(value));

/**
 * The code on bots' cards and what it loaded and saved last. The code runs in the clients that show
 * the Board; what it may reach is checked in pieceRequests.ts.
 */
export class BoardPieceService extends Context.Service<
  BoardPieceService,
  {
    readonly list: (
      threadId: ThreadId,
    ) => Effect.Effect<ReadonlyArray<BoardPiece>, BoardPieceError>;
    readonly get: (
      target: Pick<BoardPiece, "threadId" | "name">,
    ) => Effect.Effect<BoardPiece, BoardPieceError>;
    /** The values its replies put on the card without code. */
    readonly lines: (threadId: ThreadId) => Effect.Effect<ReadonlyArray<CardLine>, BoardPieceError>;
    /** Adds or changes one piece of `threadId`'s card. */
    readonly write: (
      threadId: ThreadId,
      input: Omit<BoardCardInput, "remove"> & { readonly name: string },
    ) => Effect.Effect<BoardPiece, BoardPieceError>;
    readonly control: (input: BoardPieceControlInput) => Effect.Effect<void, BoardPieceError>;
    /** Keeps what a piece's code asked to, for every device that shows it. */
    readonly save: (input: BoardPieceSaveInput) => Effect.Effect<number, BoardPieceError>;
    /** Keeps what a piece loaded, so every device shows it at once. */
    readonly loaded: (input: BoardPieceResultInput) => Effect.Effect<void, BoardPieceError>;
    /** Everything, then what changes. */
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

/** A site as the host a request is checked against, or null when it is not one. */
export function siteHost(site: string): string | null {
  const text = site.trim();
  const address = /^[a-z][\w+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(address)) return null;
  const { protocol, host, hostname } = new URL(address);
  return protocol === "https:" && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(hostname) ? host : null;
}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  // Only the news that something changed: each subscriber works out what it lacks.
  const changes = yield* PubSub.sliding<void>(1);
  const writes = yield* Semaphore.make(1);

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

  const saveFile = Effect.fn("BoardPieces.saveFile")(function* (threadId: ThreadId) {
    const file = fileOf(threadId);
    const mine = ofThread(pieces ?? new Map(), threadId);
    savedAt.set(threadId, yield* Clock.currentTimeMillis);
    if (mine.length === 0) return yield* fs.remove(file, { force: true });
    yield* fs.makeDirectory(directory, { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    // What pieces loaded is for this user alone, like the database beside it.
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
      .withPermit(saveFile(target.threadId))
      .pipe(Effect.mapError((cause) => fail("Could not save the card.", cause)));
  }, Effect.uninterruptible);

  /** A deleted bot's pieces go with it. */
  const dropOrphans = Effect.gen(function* () {
    const all = yield* load;
    for (const threadId of new Set([...all.values()].map((piece) => piece.threadId))) {
      if ((yield* projections.getThreadShell(threadId)) !== null) continue;
      for (const piece of ofThread(all, threadId)) yield* change(piece, () => null);
    }
  }).pipe(Effect.catchCause((cause) => Effect.logWarning("Old cards could not be dropped", cause)));

  const subscribe: BoardPieceService["Service"]["subscribe"] = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribed before the first read, so a change between the two is not lost.
        const news = yield* PubSub.subscribe(changes);
        yield* dropOrphans;
        yield* load;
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

  const get: BoardPieceService["Service"]["get"] = Effect.fn("BoardPieces.get")(function* (target) {
    const piece = (yield* load).get(idOf(target));
    return piece ?? (yield* fail(`There is no piece "${target.name}".`));
  });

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
    { name, code: newCode, edits, sites: asked, tools: newTools },
  ) {
    const before = (yield* load).get(idOf({ threadId, name }));
    const base = newCode ?? before?.code;
    if (!base?.trim()) return yield* fail(`"${name}" is new, so pass its code.`);
    const edited = editCode(base, edits ?? []);
    if (Result.isFailure(edited)) return yield* fail(edited.failure);
    const code = edited.success;
    if (redactCredentials(code) !== code) return yield* fail(CREDENTIAL_IN_CODE);
    const hosts = (asked ?? before?.sites ?? []).map((site) => ({ site, host: siteHost(site) }));
    const odd = hosts.find(({ host }) => host === null);
    if (odd !== undefined)
      return yield* fail(`"${odd.site}" is not a public https host such as "api.github.com".`);
    const sites = [...new Set(hosts.flatMap(({ host }) => (host === null ? [] : [host])))];
    const tools = [...new Set(newTools ?? before?.tools ?? [])];
    const problem = codeProblem(code, { sites, tools });
    if (problem !== null) return yield* fail(problem);

    const now = DateTime.formatIso(yield* DateTime.now);
    const outcome: { saved?: BoardPiece; refused?: string } = {};
    yield* change({ threadId, name }, (current, latest) => {
      if (current?.createdAt !== before?.createdAt || current?.writtenAt !== before?.writtenAt) {
        outcome.refused = "The piece was changed or removed meanwhile, so nothing was saved.";
        return undefined;
      }
      if (current === undefined && ofThread(latest, threadId).length >= LIMITS.perBot) {
        outcome.refused = TOO_MANY;
        return undefined;
      }
      outcome.saved = {
        threadId,
        name,
        code,
        sites,
        tools,
        // What other code loaded may not have the shape this code draws.
        results: current?.code === code ? current.results : {},
        state: current?.state ?? null,
        saves: current?.saves ?? 0,
        paused: current?.paused ?? false,
        createdAt: current?.createdAt ?? now,
        writtenAt: now,
      };
      return outcome.saved;
    });
    return outcome.saved ?? (yield* fail(outcome.refused ?? "The piece could not be saved."));
  });

  const control: BoardPieceService["Service"]["control"] = Effect.fn("BoardPieces.control")(
    function* ({ action, ...target }) {
      yield* get(target);
      yield* change(target, (current) =>
        action === "remove" ? null : current && { ...current, paused: action === "pause" },
      );
    },
  );

  const save: BoardPieceService["Service"]["save"] = Effect.fn("BoardPieces.save")(function* ({
    state,
    ...target
  }) {
    yield* get(target);
    const cleaned = cleanJson(state ?? null);
    if (Result.isFailure(cleaned)) return yield* fail(cleaned.failure);
    const kept = cleaned.success;
    if (bytesOf(kept) > LIMITS.stateBytes)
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

  const loaded: BoardPieceService["Service"]["loaded"] = Effect.fn("BoardPieces.loaded")(
    function* ({ threadId, name, writtenAt, live, everySeconds, outcome }) {
      const target = { threadId, name };
      const now = DateTime.formatIso(yield* DateTime.now);
      const known = (yield* get(target)).results[live];
      const read = "data" in outcome ? cleanJson(outcome.data) : Result.fail(outcome.error);
      const tooBig = Result.isSuccess(read) && bytesOf(read.success) > LIMITS.resultBytes;
      const result: BoardResult =
        Result.isSuccess(read) && !tooBig
          ? { data: read.success, checkedAt: now, error: null, everySeconds }
          : {
              data: known?.data ?? null,
              checkedAt: known?.checkedAt ?? null,
              error: redactCredentials(
                Result.isFailure(read)
                  ? read.failure
                  : `It loaded over ${LIMITS.resultBytes} bytes. Have \`load\` return only what the card draws.`,
              ).slice(0, ERROR_CHARS),
              everySeconds,
            };
      let refused: string | null = null;
      yield* change(
        target,
        (current) => {
          if (current?.writtenAt !== writtenAt) return undefined;
          if (
            !(live in current.results) &&
            Object.keys(current.results).length >= LIMITS.livesPerPiece
          ) {
            refused = `A piece has at most ${LIMITS.livesPerPiece} board.live.`;
            return undefined;
          }
          return { ...current, results: { ...current.results, [live]: result } };
        },
        { quiet: known?.error === result.error && same(known.data, result.data) },
      );
      if (refused !== null) return yield* fail(refused);
    },
  );

  return BoardPieceService.of({ list, get, lines, write, control, save, loaded, subscribe });
});

export const layer = Layer.effect(BoardPieceService, make);
