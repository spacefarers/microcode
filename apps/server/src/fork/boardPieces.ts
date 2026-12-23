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
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as PubSub from "effect/PubSub";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";

import { redactCredentials } from "../feedback/scrubFeedback.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { botState } from "./bots.ts";
import { itemId, makeBotStore } from "./botStore.ts";
import { cleanJson } from "./cleanJson.ts";
import type { PieceBot } from "@t3tools/shared/fork/pieceBot";
import { PIECE_LIBRARY } from "@t3tools/shared/fork/pieceRuntime";
import { codeProblem, compileCode, editCode, lostKeys, unreadKeys, usesOf } from "./pieceCode.ts";
import { pieceLimiter } from "./pieceLimits.ts";

const LIMITS = BOARD_PIECE_LIMITS;
const ERROR_CHARS = 600;
const CREDENTIAL_IN_CODE =
  "The code holds what looks like a credential. Code in a section never has one: get signed-in data with a tool, through callTool.";
const TOO_MANY = `A section has at most ${LIMITS.perBot} pieces. Remove or reuse one.`;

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
    /** What code in the bot's section is told of the bot. */
    readonly bot: (threadId: ThreadId) => Effect.Effect<PieceBot, BoardPieceError>;
    /** Adds or changes one piece of the section of `threadId`. */
    readonly write: (
      threadId: ThreadId,
      input: Omit<BoardCardInput, "remove"> & { readonly name: string },
    ) => Effect.Effect<BoardPiece, BoardPieceError>;
    /** Removes a piece for its bot, unless that loses what the person entered. */
    readonly remove: (
      threadId: ThreadId,
      input: { readonly name: string; readonly forget?: boolean | undefined },
    ) => Effect.Effect<void, BoardPieceError>;
    /** What the person entered in the section, which outlives its pieces. */
    readonly saved: (threadId: ThreadId) => Effect.Effect<Readonly<Record<string, unknown>>>;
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

/** A site as the host a request is checked against, or null when it is not one. */
export function siteHost(site: string): string | null {
  const text = site.trim();
  const address = /^[a-z][\w+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(address)) return null;
  const { protocol, host, hostname } = new URL(address);
  return protocol === "https:" && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(hostname) ? host : null;
}

/** What a piece is, without what the person entered: that belongs to the whole section. */
const WrittenPiece = BoardPiece.mapFields(Struct.omit(["state", "saves"]));
type WrittenPiece = typeof WrittenPiece.Type;
/** What code in a bot's section keeps. It outlives the pieces, which the bot may split or merge. */
const SavedState = Schema.Struct({
  ...Struct.pick(BoardPiece.fields, ["threadId", "name", "saves", "createdAt"]),
  state: Schema.Record(Schema.String, Schema.Unknown),
});
type SavedState = typeof SavedState.Type;
const SAVED = "saved";

/** The saved keys a change to one piece would leave with nothing that reads them. */
function lostBy(
  saved: SavedState["state"],
  pieces: readonly WrittenPiece[],
  changed: { readonly name: string; readonly compiled: string | null },
): string[] {
  const others = pieces.filter(({ name }) => name !== changed.name);
  return lostKeys(
    Object.keys(saved),
    pieces.map(({ compiled }) => compiled),
    [...others.map(({ compiled }) => compiled), ...(changed.compiled ? [changed.compiled] : [])],
  );
}
const losing = (saved: SavedState["state"], lost: readonly string[]) => {
  const values = encodeJson(Object.fromEntries(lost.map((key) => [key, saved[key]])));
  const shown = values.length > ERROR_CHARS ? `${values.slice(0, ERROR_CHARS)}…` : values;
  const reads = lost.map((key) => `useSaved(${encodeJson(key)}, …)`).join(" and ");
  return `Nothing was changed. The user entered ${shown} here, and no piece would read it any more. Change the piece that takes over so it shows and keeps this with ${reads}, in the same shape, and then do this again.`;
};

const make = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const store = yield* makeBotStore({ folder: "board-pieces", schema: WrittenPiece });
  const kept = yield* makeBotStore({ folder: "board-saved", schema: SavedState });
  /** Each piece with what is kept for it, the same object while neither changed. */
  const joined = new WeakMap<
    WrittenPiece,
    { readonly saved: SavedState | undefined; readonly piece: BoardPiece }
  >();
  const join = (piece: WrittenPiece, saved: SavedState | undefined): BoardPiece => {
    const known = joined.get(piece);
    if (known !== undefined && known.saved === saved) return known.piece;
    const whole = { ...piece, state: saved?.state ?? null, saves: saved?.saves ?? 0 };
    joined.set(piece, { saved, piece: whole });
    return whole;
  };
  const load: Effect.Effect<Pieces> = Effect.gen(function* () {
    const saved = yield* kept.load;
    return new Map(
      [...(yield* store.load)].map(([id, piece]) => [
        id,
        join(piece, saved.get(itemId({ threadId: piece.threadId, name: SAVED }))),
      ]),
    );
  });
  const ofThread = (all: Pieces, threadId: ThreadId) =>
    [...all.values()]
      .filter((piece) => piece.threadId === threadId)
      .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
  const change = (...given: Parameters<typeof store.change>) =>
    store
      .change(...given)
      .pipe(Effect.mapError((cause) => fail("Could not save the piece.", cause)));

  const subscribe: BoardPieceService["Service"]["subscribe"] = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribed before the first read, so a change between the two is not lost.
        const news = Stream.merge(
          Stream.fromSubscription(yield* PubSub.subscribe(store.changes)),
          Stream.fromSubscription(yield* PubSub.subscribe(kept.changes)),
        );
        yield* store.dropOrphans;
        yield* kept.dropOrphans;
        let sent: Pieces | null = null;
        const lacks = Effect.gen(function* () {
          const current = yield* load;
          const update = { whole: sent === null, ...piecesUpdate(sent ?? new Map(), current) };
          sent = current;
          return update;
        });
        return Stream.concat(
          Stream.fromEffect(lacks),
          news.pipe(
            Stream.mapEffect(() => lacks),
            Stream.filter(({ added, changed, saved, removed }) =>
              [added, changed, saved, removed].some((part) => part.length > 0),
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

  const savedBy = (threadId: ThreadId) =>
    kept.load.pipe(Effect.map((all) => all.get(itemId({ threadId, name: SAVED }))?.state ?? {}));
  /** Drops what the change left unread, and what nothing read before it either. */
  const forgetLost = Effect.fnUntraced(function* (threadId: ThreadId, lost: readonly string[]) {
    const codes = (yield* list(threadId)).map(({ compiled }) => compiled);
    yield* kept
      .change({ threadId, name: SAVED }, (current) => {
        if (current === undefined) return undefined;
        const gone = new Set([...lost, ...unreadKeys(Object.keys(current.state), codes)]);
        if (gone.size === 0) return undefined;
        const state = Object.fromEntries(
          Object.entries(current.state).filter(([key]) => !gone.has(key)),
        );
        return { ...current, state, saves: current.saves + 1 };
      })
      .pipe(Effect.mapError((cause) => fail("Could not forget it.", cause)));
  });

  const write: BoardPieceService["Service"]["write"] = Effect.fn("BoardPieces.write")(function* (
    threadId,
    {
      name,
      code: newCode,
      edits,
      sites: asked,
      tools: newTools,
      feeds: newFeeds,
      forget,
      ...place
    },
  ) {
    const before = (yield* load).get(idOf({ threadId, name }));
    const base = newCode ?? before?.code;
    if (!base?.trim()) return yield* fail(`"${name}" is new, so pass its code.`);
    const edited = editCode(base, edits ?? []);
    if (Result.isFailure(edited)) return yield* fail(edited.failure);
    const code = edited.success;
    if (code.length > LIMITS.codeChars)
      return yield* fail(`A piece holds at most ${LIMITS.codeChars} characters of code.`);
    if (redactCredentials(code) !== code) return yield* fail(CREDENTIAL_IN_CODE);
    const hosts = (asked ?? before?.sites ?? []).map((site) => ({ site, host: siteHost(site) }));
    const odd = hosts.find(({ host }) => host === null);
    if (odd !== undefined)
      return yield* fail(`"${odd.site}" is not a public https host such as "api.github.com".`);
    const sites = [...new Set(hosts.flatMap(({ host }) => (host === null ? [] : [host])))];
    const tools = [...new Set(newTools ?? before?.tools ?? [])];
    const feeds = [...new Set(newFeeds ?? before?.feeds ?? [])];
    const problem = codeProblem(code, { sites, tools, feeds });
    if (problem !== null) return yield* fail(problem);
    const compiled = compileCode(code);
    if (Result.isFailure(compiled)) return yield* fail(compiled.failure);

    const now = DateTime.formatIso(yield* DateTime.now);
    const saved = yield* savedBy(threadId);
    const outcome: { saved?: WrittenPiece; refused?: string; lost?: readonly string[] } = {};
    yield* change({ threadId, name }, (current, latest) => {
      if (current?.createdAt !== before?.createdAt || current?.writtenAt !== before?.writtenAt) {
        outcome.refused = "The piece was changed or removed meanwhile, so nothing was saved.";
        return undefined;
      }
      if (current === undefined && store.ofThread(latest, threadId).length >= LIMITS.perBot) {
        outcome.refused = TOO_MANY;
        return undefined;
      }
      const under = store
        .ofThread(latest, threadId)
        .find((piece) => piece.backdrop && piece.name !== name);
      if (under !== undefined && (place.backdrop ?? current?.backdrop)) {
        outcome.refused = `"${under.name}" is the backdrop already, and one would cover the other.`;
        return undefined;
      }
      const lost = lostBy(saved, store.ofThread(latest, threadId), {
        name,
        compiled: compiled.success,
      });
      if (lost.length > 0 && !forget) {
        outcome.refused = losing(saved, lost);
        return undefined;
      }
      outcome.lost = lost;
      outcome.saved = {
        threadId,
        name,
        code,
        compiled: compiled.success,
        library: PIECE_LIBRARY,
        uses: usesOf(code),
        sites,
        tools,
        feeds,
        at:
          place.x === undefined && place.y === undefined
            ? (current?.at ?? null)
            : place.x === null && place.y === null
              ? null
              : { x: place.x ?? current?.at?.x ?? 0, y: place.y ?? current?.at?.y ?? 0 },
        width: place.width ?? current?.width ?? null,
        backdrop: place.backdrop ?? current?.backdrop ?? false,
        // What other code loaded may not have the shape this code draws.
        results: current?.code === code ? current.results : {},
        paused: current?.paused ?? false,
        createdAt: current?.createdAt ?? now,
        writtenAt: now,
      };
      return outcome.saved;
    });
    if (outcome.saved === undefined)
      return yield* fail(outcome.refused ?? "The piece could not be saved.");
    if (forget) yield* forgetLost(threadId, outcome.lost ?? []);
    return yield* get({ threadId, name });
  });

  const remove: BoardPieceService["Service"]["remove"] = Effect.fn("BoardPieces.remove")(function* (
    threadId,
    { name, forget },
  ) {
    yield* get({ threadId, name });
    const saved = yield* savedBy(threadId);
    const outcome: { refused?: string; lost?: readonly string[] } = {};
    yield* change({ threadId, name }, (_current, latest) => {
      const lost = lostBy(saved, store.ofThread(latest, threadId), { name, compiled: null });
      if (lost.length === 0 || forget) {
        outcome.lost = lost;
        return null;
      }
      outcome.refused = losing(saved, lost);
      return undefined;
    });
    if (outcome.refused !== undefined) return yield* fail(outcome.refused);
    if (forget) yield* forgetLost(threadId, outcome.lost ?? []);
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
    threadId,
    state,
  }) {
    // It belongs to the section, so a bot that changes the piece meanwhile is no reason to lose it.
    if ((yield* list(threadId)).length === 0) return yield* fail("There is no such section.");
    const cleaned = cleanJson(state);
    if (Result.isFailure(cleaned)) return yield* fail(cleaned.failure);
    const values = cleaned.success;
    if (!Predicate.isObject(values)) return yield* fail("There is nothing to keep.");
    const now = DateTime.formatIso(yield* DateTime.now);
    const outcome = { saves: 0, isTooBig: false };
    yield* kept
      .change({ threadId, name: SAVED }, (current) => {
        const before = current?.state ?? {};
        const state = { ...before, ...values };
        outcome.isTooBig = bytesOf(state) > LIMITS.stateBytes;
        const changed = !outcome.isTooBig && !same(before, state);
        outcome.saves = (current?.saves ?? 0) + (changed ? 1 : 0);
        if (!changed) return undefined;
        const createdAt = current?.createdAt ?? now;
        return { threadId, name: SAVED, createdAt, state, saves: outcome.saves };
      })
      .pipe(Effect.mapError((cause) => fail("Could not save it.", cause)));
    if (outcome.isTooBig)
      return yield* fail(`A section can keep at most ${LIMITS.stateBytes} bytes.`);
    return outcome.saves;
  });

  const loaded: BoardPieceService["Service"]["loaded"] = Effect.fn("BoardPieces.loaded")(
    function* ({ threadId, name, writtenAt, live, everySeconds, outcome }) {
      const target = { threadId, name };
      const now = DateTime.formatIso(yield* DateTime.now);
      const piece = yield* get(target);
      // What came of a load the pause cut short is no news about the piece.
      if (piece.paused || piece.writtenAt !== writtenAt) return;
      const known = piece.results[live];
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
                  : `It loaded over ${LIMITS.resultBytes} bytes. Have \`load\` return only what is drawn.`,
              ).slice(0, ERROR_CHARS),
              everySeconds,
            };
      yield* change(
        target,
        (current) => {
          if (current?.writtenAt !== writtenAt) return undefined;
          // Code can name its loads after what is on show, so the one unused the longest makes room.
          const others = Object.entries(current.results)
            .filter(([other]) => other !== live)
            .toSorted(([, a], [, b]) => (b.checkedAt ?? "").localeCompare(a.checkedAt ?? ""))
            .slice(0, LIMITS.livesPerPiece - 1);
          return { ...current, results: { ...Object.fromEntries(others), [live]: result } };
        },
        { quiet: known?.error === result.error && same(known.data, result.data) },
      );
    },
  );

  const limited = pieceLimiter(LIMITS);
  const bot: BoardPieceService["Service"]["bot"] = (threadId) =>
    botState(projections, threadId).pipe(
      Effect.mapError((cause) => fail("The bot could not be read.", cause)),
    );

  return BoardPieceService.of({
    bot,
    list,
    get,
    write,
    remove,
    saved: savedBy,
    control,
    // The app sends one save at a time and paces them, and refusing one loses what was typed.
    save,
    loaded: Effect.fnUntraced(function* (input) {
      return yield* limited(itemId(input), loaded(input));
    }),
    subscribe,
  });
});

export const layer = Layer.effect(BoardPieceService, make);
