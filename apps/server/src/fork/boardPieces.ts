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
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { redactCredentials } from "../feedback/scrubFeedback.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { itemId, makeBotStore } from "./botStore.ts";
import { cleanJson } from "./cleanJson.ts";
import { PIECE_LIBRARY } from "@t3tools/shared/fork/pieceRuntime";
import { codeProblem, compileCode, editCode } from "./pieceCode.ts";
import { pieceLimiter } from "./pieceLimits.ts";

const LIMITS = BOARD_PIECE_LIMITS;
const ERROR_CHARS = 600;
const CREDENTIAL_IN_CODE =
  "The code holds what looks like a credential. Code on a card never has one: get signed-in data with a tool, through callTool.";
const REWRITTEN = "The bot has rewritten this piece.";
const TOO_MANY = `A card has at most ${LIMITS.perBot} pieces. Remove or reuse one.`;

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

/** A site as the host a request is checked against, or null when it is not one. */
export function siteHost(site: string): string | null {
  const text = site.trim();
  const address = /^[a-z][\w+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(address)) return null;
  const { protocol, host, hostname } = new URL(address);
  return protocol === "https:" && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(hostname) ? host : null;
}

const make = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const store = yield* makeBotStore({ folder: "board-pieces", schema: BoardPiece });
  const { load, ofThread } = store;
  const change = (...given: Parameters<typeof store.change>) =>
    store
      .change(...given)
      .pipe(Effect.mapError((cause) => fail("Could not save the card.", cause)));

  const subscribe: BoardPieceService["Service"]["subscribe"] = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribed before the first read, so a change between the two is not lost.
        const news = yield* PubSub.subscribe(store.changes);
        yield* store.dropOrphans;
        let sent: Pieces | null = null;
        const lacks = Effect.gen(function* () {
          const current = yield* load;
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
    { name, code: newCode, edits, sites: asked, tools: newTools, feeds: newFeeds },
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
    const feeds = [...new Set(newFeeds ?? before?.feeds ?? [])];
    const problem = codeProblem(code, { sites, tools, feeds });
    if (problem !== null) return yield* fail(problem);
    const compiled = compileCode(code);
    if (Result.isFailure(compiled)) return yield* fail(compiled.failure);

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
        compiled: compiled.success,
        library: PIECE_LIBRARY,
        sites,
        tools,
        feeds,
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
    writtenAt,
    ...target
  }) {
    if ((yield* get(target)).writtenAt !== writtenAt) return yield* fail(REWRITTEN);
    const cleaned = cleanJson(state ?? null);
    if (Result.isFailure(cleaned)) return yield* fail(cleaned.failure);
    const kept = cleaned.success;
    if (bytesOf(kept) > LIMITS.stateBytes)
      return yield* fail(`A piece can save at most ${LIMITS.stateBytes} bytes.`);
    let saves = 0;
    yield* change(target, (current) => {
      if (current?.writtenAt !== writtenAt) return undefined;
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
            refused = `A piece has at most ${LIMITS.livesPerPiece} useLive.`;
            return undefined;
          }
          return { ...current, results: { ...current.results, [live]: result } };
        },
        { quiet: known?.error === result.error && same(known.data, result.data) },
      );
      if (refused !== null) return yield* fail(refused);
    },
  );

  const limited = pieceLimiter(LIMITS);
  return BoardPieceService.of({
    list,
    get,
    lines,
    write,
    control,
    save: Effect.fnUntraced(function* (input) {
      return yield* limited(itemId(input), save(input));
    }),
    loaded: Effect.fnUntraced(function* (input) {
      return yield* limited(itemId(input), loaded(input));
    }),
    subscribe,
  });
});

export const layer = Layer.effect(BoardPieceService, make);
